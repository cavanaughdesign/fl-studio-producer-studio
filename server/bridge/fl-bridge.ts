import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  BridgeCapabilities,
  PianoRollState,
  StudioEvent,
} from '../shared/types.js';
import type {
  BridgeCommandResult,
  BridgeEventListener,
  BridgeStatus,
  FLBridgeAdapter,
  PianoRollExecutionResult,
  PianoRollOperation,
} from './types.js';

const execFileAsync = promisify(execFile);

export function defaultFlSettingsDir(): string {
  if (process.platform === 'darwin' || process.platform === 'win32') {
    return path.join(os.homedir(), 'Documents', 'Image-Line', 'FL Studio', 'Settings');
  }
  return path.join(os.homedir(), '.fl-studio', 'Settings');
}

export interface LiveBridgeOptions {
  hardwareDir?: string;
  scriptsDir?: string;
  pollIntervalMs?: number;
  defaultTimeoutMs?: number;
  watchEvents?: boolean;
}

async function fileExists(target: string): Promise<boolean> {
  try {
    await fs.promises.access(target);
    return true;
  } catch {
    return false;
  }
}

async function atomicWriteJson(target: string, payload: unknown): Promise<void> {
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.${crypto.randomUUID().slice(0, 6)}.tmp`;
  await fs.promises.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8');
  await fs.promises.rename(tmp, target);
}

function hashNotes(notes: Array<{ midi: number; time: number; duration: number; velocity?: number }>): string {
  const canonical = [...notes]
    .sort((a, b) => a.time - b.time || a.midi - b.midi || a.duration - b.duration)
    .map((n) => [n.midi, Number(n.time.toFixed(4)), Number(n.duration.toFixed(4)), Number((n.velocity ?? 0.8).toFixed(3))]);
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 16);
}

/**
 * Real FL Studio Bridge:
 * - Serialized FIFO command queue with UUID request_id matching
 * - Atomic queue/<id>.json -> responses/<id>.json exchange
 * - True handshake via system.ping + system.getCapabilities
 * - Verified Piano Roll execution (request_id + state_hash readback)
 * - JSONL event tailing from FL Studio OnRefresh/OnProjectLoad/OnUpdateMeters
 */
export class LiveFLBridge implements FLBridgeAdapter {
  readonly mode = 'live' as const;
  private readonly hardwareDir: string;
  private readonly scriptsDir: string;
  private readonly queueDir: string;
  private readonly responsesDir: string;
  private readonly eventsFile: string;
  private readonly prRequestFile: string;
  private readonly prResponseFile: string;
  private readonly prStateFile: string;
  private readonly pollIntervalMs: number;
  private readonly defaultTimeoutMs: number;
  private readonly listeners = new Set<BridgeEventListener>();

  private commandChain: Promise<unknown> = Promise.resolve();
  private connected = false;
  private lastHandshakeAt: string | null = null;
  private lastError: string | null = null;
  private cachedCapabilities: BridgeCapabilities | null = null;
  private eventSeq = 0;
  private lastEventOffset = 0;
  private eventTimer: NodeJS.Timeout | null = null;
  private eventPollInFlight = false;
  private readonly watchEvents: boolean;

  constructor(options: LiveBridgeOptions = {}) {
    const base = defaultFlSettingsDir();
    this.hardwareDir = options.hardwareDir ?? path.join(base, 'Hardware', 'FLStudioMCP');
    this.scriptsDir = options.scriptsDir ?? path.join(base, 'Piano roll scripts');
    this.queueDir = path.join(this.hardwareDir, 'queue');
    this.responsesDir = path.join(this.hardwareDir, 'responses');
    this.eventsFile = path.join(this.hardwareDir, 'events.jsonl');
    this.prRequestFile = path.join(this.scriptsDir, 'mcp_request.json');
    this.prResponseFile = path.join(this.scriptsDir, 'mcp_response.json');
    this.prStateFile = path.join(this.scriptsDir, 'piano_roll_state.json');
    this.pollIntervalMs = options.pollIntervalMs ?? 20;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 2500;
    this.watchEvents = options.watchEvents ?? true;
  }

  private ensureDirs(): void {
    fs.mkdirSync(this.queueDir, { recursive: true });
    fs.mkdirSync(this.responsesDir, { recursive: true });
    fs.mkdirSync(this.scriptsDir, { recursive: true });
  }

  async connect(): Promise<boolean> {
    this.ensureDirs();
    const hs = await this.handshake();
    this.connected = hs.ok;
    if (hs.ok && this.watchEvents) {
      this.startEventWatcher();
    }
    return hs.ok;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    if (this.eventTimer) {
      clearInterval(this.eventTimer);
      this.eventTimer = null;
    }
  }

  private startEventWatcher(): void {
    if (this.eventTimer) return;
    if (fs.existsSync(this.eventsFile)) {
      try {
        this.lastEventOffset = fs.statSync(this.eventsFile).size;
      } catch {
        this.lastEventOffset = 0;
      }
    }
    this.eventTimer = setInterval(() => {
      void this.pollEventsFile();
    }, 200);
    this.eventTimer.unref?.();
  }

  private async pollEventsFile(): Promise<void> {
    if (this.eventPollInFlight) return;
    this.eventPollInFlight = true;
    try {
      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(this.eventsFile);
      } catch {
        return;
      }
      if (stat.size < this.lastEventOffset) {
        this.lastEventOffset = 0;
      }
      if (stat.size === this.lastEventOffset) return;
      const len = stat.size - this.lastEventOffset;
      const fh = await fs.promises.open(this.eventsFile, 'r');
      const buf = Buffer.alloc(len);
      try {
        await fh.read(buf, 0, len, this.lastEventOffset);
      } finally {
        await fh.close();
      }
      this.lastEventOffset = stat.size;
      const lines = buf.toString('utf8').split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        try {
          const parsed = JSON.parse(line) as {
            seq?: number;
            type?: string;
            timestamp?: number;
            data?: Record<string, unknown>;
          };
          if (!parsed.type) continue;
          const mappedType = this.mapFlEventType(parsed.type);
          if (!mappedType) continue;
          this.eventSeq += 1;
          const event: StudioEvent = {
            seq: parsed.seq ?? this.eventSeq,
            type: mappedType,
            timestamp: parsed.timestamp
              ? new Date(parsed.timestamp * 1000).toISOString()
              : new Date().toISOString(),
            data: parsed.data ?? {},
          };
          for (const listener of this.listeners) {
            listener(event);
          }
        } catch {
          // ignore partial line
        }
      }
    } catch {
      // ignore transient read error
    } finally {
      this.eventPollInFlight = false;
    }
  }

  private mapFlEventType(raw: string): StudioEvent['type'] | null {
    const allowed: StudioEvent['type'][] = [
      'project.loaded',
      'pattern.changed',
      'channel.selected',
      'mixer.changed',
      'mixer.meters',
      'transport.changed',
      'plugin.changed',
      'piano_roll.changed',
      'bridge.initialized',
    ];
    return allowed.includes(raw as StudioEvent['type']) ? (raw as StudioEvent['type']) : null;
  }

  async handshake(): Promise<{ ok: boolean; capabilities?: BridgeCapabilities; error?: string }> {
    this.ensureDirs();
    const echo = `hs-${crypto.randomUUID().slice(0, 8)}`;
    const ping = await this.sendCommand('system.ping', { echo }, 900);
    if (!ping.success || ping.pong !== true || ping.echo !== echo) {
      this.connected = false;
      this.lastError =
        ping.error ??
        'FL Studio handshake failed: controller script did not respond to system.ping.';
      return { ok: false, error: this.lastError };
    }
    const capsRes = await this.sendCommand('system.getCapabilities', {}, 1200);
    const caps: BridgeCapabilities = {
      protocol_version: String(capsRes.protocol_version ?? ping.protocol_version ?? '2.0'),
      fl_version: String(capsRes.fl_version ?? ping.fl_version ?? 'unknown'),
      project_title: String(capsRes.project_title ?? ping.project_title ?? 'FL Studio Project'),
      mode: 'live',
      live_connected: true,
      supports_queue: Boolean(capsRes.supports_queue ?? true),
      supports_batch: Boolean(capsRes.supports_batch ?? true),
      supports_events: Boolean(capsRes.supports_events ?? true),
      supports_step_params: Boolean(capsRes.supports_step_params ?? false),
      supports_pattern_clone: Boolean(capsRes.supports_pattern_clone ?? false),
      supports_pattern_select: Boolean(capsRes.supports_pattern_select ?? false),
      supports_pattern_length: Boolean(capsRes.supports_pattern_length ?? false),
      supports_mixer_routing: Boolean(capsRes.supports_mixer_routing ?? false),
      supports_peak_meters: Boolean(capsRes.supports_peak_meters ?? false),
      supports_plugin_loading: false,
      supports_playlist_clip_editing: false,
      supports_stem_rendering: false,
      supports_live_audio_buffers: false,
      actions: Array.isArray(capsRes.actions) ? (capsRes.actions as string[]) : [],
    };
    this.cachedCapabilities = caps;
    this.connected = true;
    this.lastHandshakeAt = new Date().toISOString();
    this.lastError = null;
    return { ok: true, capabilities: caps };
  }

  /** Serialized FIFO execution ensuring strict request_id correlation. */
  sendCommand(
    action: string,
    params: Record<string, unknown> = {},
    timeoutMs: number = this.defaultTimeoutMs
  ): Promise<BridgeCommandResult> {
    const next = this.commandChain.then(() => this.executeQueuedCommand(action, params, timeoutMs));
    this.commandChain = next.catch(() => undefined);
    return next;
  }

  private async executeQueuedCommand(
    action: string,
    params: Record<string, unknown>,
    timeoutMs: number
  ): Promise<BridgeCommandResult> {
    this.ensureDirs();
    const requestId = `req_${crypto.randomUUID()}`;
    const reqPath = path.join(this.queueDir, `${requestId}.json`);
    const respPath = path.join(this.responsesDir, `${requestId}.json`);

    // Remove stale response if somehow present
    await fs.promises.unlink(respPath).catch(() => undefined);

    try {
      await atomicWriteJson(reqPath, {
        request_id: requestId,
        action,
        params,
        created_at: Date.now() / 1000,
      });
    } catch (err) {
      return {
        success: false,
        request_id: requestId,
        error: `Failed to enqueue command: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await fileExists(respPath)) {
        try {
          const raw = await fs.promises.readFile(respPath, 'utf8');
          const parsed = JSON.parse(raw) as BridgeCommandResult;
          if (parsed.request_id !== requestId) {
            return {
              success: false,
              request_id: requestId,
              error: `Mismatched response request_id: expected ${requestId}, got ${String(parsed.request_id)}`,
            };
          }
          await fs.promises.unlink(respPath).catch(() => undefined);
          return parsed;
        } catch (err) {
          return {
            success: false,
            request_id: requestId,
            error: `Invalid JSON response from FL bridge: ${err instanceof Error ? err.message : String(err)}`,
          };
        }
      }
      await new Promise((r) => setTimeout(r, this.pollIntervalMs));
    }

    // Clean up orphaned request file on timeout
    await fs.promises.unlink(reqPath).catch(() => undefined);

    return {
      success: false,
      request_id: requestId,
      error: `Timeout waiting for FL Studio response (${requestId}) after ${timeoutMs}ms. Verify FL Studio is running with FLStudioMCP controller enabled.`,
    };
  }

  async executeBatch(
    commands: Array<{ action: string; params?: Record<string, unknown> }>,
    stopOnError = false
  ): Promise<BridgeCommandResult> {
    return this.sendCommand('batch.execute', { commands, stop_on_error: stopOnError });
  }

  async getCapabilities(): Promise<BridgeCapabilities> {
    if (this.cachedCapabilities) return this.cachedCapabilities;
    return {
      protocol_version: '2.0',
      fl_version: 'unknown',
      project_title: 'FL Studio (Disconnected)',
      mode: 'live',
      live_connected: this.connected,
      reason: this.lastError ?? 'No handshake completed yet',
      supports_queue: true,
      supports_batch: true,
      supports_events: true,
      supports_step_params: false,
      supports_pattern_clone: false,
      supports_pattern_select: false,
      supports_pattern_length: false,
      supports_mixer_routing: false,
      supports_peak_meters: false,
      supports_plugin_loading: false,
      supports_playlist_clip_editing: false,
      supports_stem_rendering: false,
      supports_live_audio_buffers: false,
      actions: [],
    };
  }

  getStatus(): BridgeStatus {
    return {
      connected: this.connected,
      mode: 'live',
      live_connected: this.connected,
      port_name: this.connected ? 'FLStudioMCP Queue Bridge' : null,
      available_ports: [],
      hardware_dir: this.hardwareDir,
      scripts_dir: this.scriptsDir,
      queue_dir: this.queueDir,
      protocol_version: this.cachedCapabilities?.protocol_version ?? '2.0',
      fl_version: this.cachedCapabilities?.fl_version ?? 'unknown',
      project_title: this.cachedCapabilities?.project_title ?? 'FL Studio Project',
      last_handshake_at: this.lastHandshakeAt,
      error: this.lastError,
    };
  }

  async executePianoRoll(
    operations: PianoRollOperation[],
    options: { autoTrigger?: boolean; verify?: boolean; timeoutMs?: number } = {}
  ): Promise<PianoRollExecutionResult> {
    this.ensureDirs();
    const requestId = `pr_${crypto.randomUUID()}`;
    const autoTrigger = options.autoTrigger ?? true;
    const verify = options.verify ?? true;
    const timeoutMs = options.timeoutMs ?? 4500;

    // Remove previous response so we only match fresh acknowledgements
    await fs.promises.unlink(this.prResponseFile).catch(() => undefined);

    await atomicWriteJson(this.prRequestFile, {
      request_id: requestId,
      operations,
      created_at: Date.now() / 1000,
    });

    let triggered = false;
    let triggerMsg = 'Queued (auto_trigger disabled).';
    if (autoTrigger) {
      const res = await this.triggerPianoRollScript();
      triggered = res.triggered;
      triggerMsg = res.message;
    }

    if (!verify) {
      return {
        success: true,
        request_id: requestId,
        queued: true,
        triggered,
        verified: false,
        status_message: `Queued ${operations.length} operation(s). ${triggerMsg} (Verification skipped.)`,
      };
    }

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await fileExists(this.prResponseFile)) {
        try {
          const resp = JSON.parse(await fs.promises.readFile(this.prResponseFile, 'utf8')) as {
            request_id?: string;
            status?: string;
            message?: string;
            notes_added?: number;
            notes_deleted?: number;
            note_count?: number;
            state_hash?: string;
          };
          if (resp.request_id !== requestId) {
            await new Promise((r) => setTimeout(r, 50));
            continue;
          }
          if (resp.status !== 'success') {
            return {
              success: false,
              request_id: requestId,
              queued: true,
              triggered,
              verified: false,
              status_message: `Piano Roll script reported error: ${resp.message ?? 'unknown'}`,
              error: resp.message ?? 'unknown',
            };
          }

          const state = await this.getPianoRollState();
          const mismatches: string[] = [];
          if (state && resp.state_hash && state.state_hash !== resp.state_hash) {
            mismatches.push(
              `State hash mismatch: ack=${resp.state_hash}, disk=${state.state_hash}`
            );
          }
          if (state && typeof resp.note_count === 'number' && state.noteCount !== resp.note_count) {
            mismatches.push(
              `Note count mismatch: ack=${resp.note_count}, disk=${state.noteCount}`
            );
          }

          return {
            success: mismatches.length === 0,
            request_id: requestId,
            queued: true,
            triggered,
            verified: mismatches.length === 0,
            status_message:
              mismatches.length === 0
                ? `Verified Piano Roll update (${requestId}): +${resp.notes_added ?? 0}/-${resp.notes_deleted ?? 0} notes, total ${resp.note_count ?? state?.noteCount ?? 0}.`
                : `Piano Roll acknowledgement mismatch: ${mismatches.join('; ')}`,
            notes_added: resp.notes_added,
            notes_deleted: resp.notes_deleted,
            note_count: resp.note_count ?? state?.noteCount,
            state_hash: resp.state_hash ?? state?.state_hash,
            mismatches,
            state,
          };
        } catch {
          // retry until deadline
        }
      }
      await new Promise((r) => setTimeout(r, 50));
    }

    return {
      success: false,
      request_id: requestId,
      queued: true,
      triggered,
      verified: false,
      status_message: `Unverified: FL Studio did not acknowledge ${requestId} within ${timeoutMs}ms. ${triggerMsg} Press ${this.triggerKeystroke()} in FL Studio Piano Roll to execute.`,
      error: `Acknowledgement timeout (${requestId})`,
    };
  }

  async getPianoRollState(): Promise<PianoRollState | null> {
    if (!(await fileExists(this.prStateFile))) return null;
    try {
      const data = JSON.parse(await fs.promises.readFile(this.prStateFile, 'utf8')) as PianoRollState;
      if (!data.state_hash && Array.isArray(data.notes)) {
        data.state_hash = hashNotes(data.notes);
      }
      return data;
    } catch {
      return null;
    }
  }

  async clearPianoRollQueue(): Promise<void> {
    await fs.promises.unlink(this.prRequestFile).catch(() => undefined);
  }

  private triggerKeystroke(): string {
    if (process.platform === 'darwin') return 'Cmd+Opt+Y';
    if (process.platform === 'win32') return 'Ctrl+Alt+Y';
    return 'manual script run';
  }

  async triggerPianoRollScript(): Promise<{ triggered: boolean; message: string }> {
    try {
      if (process.platform === 'darwin') {
        await execFileAsync('osascript', [
          '-e',
          'tell application "FL Studio" to activate',
          '-e',
          'delay 0.25',
          '-e',
          'tell application "System Events" to keystroke "y" using {command down, option down}',
        ], { timeout: 6000 });
        return { triggered: true, message: 'Sent Cmd+Opt+Y to FL Studio.' };
      }
      if (process.platform === 'win32') {
        const ps = [
          '$w = New-Object -ComObject WScript.Shell',
          '$ok = $w.AppActivate("FL Studio")',
          'if (-not $ok) { exit 2 }',
          'Start-Sleep -Milliseconds 250',
          '$w.SendKeys("^%y")',
        ].join('; ');
        await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
          timeout: 6000,
        });
        return { triggered: true, message: 'Sent Ctrl+Alt+Y to FL Studio.' };
      }
      return { triggered: false, message: `Auto-trigger unsupported on ${process.platform}.` };
    } catch {
      return {
        triggered: false,
        message: `Could not auto-trigger FL Studio. Press ${this.triggerKeystroke()} manually.`,
      };
    }
  }

  getPianoRollInfo(): Record<string, unknown> {
    return {
      platform: process.platform,
      auto_trigger_supported: process.platform === 'win32' || process.platform === 'darwin',
      trigger_keystroke: this.triggerKeystroke(),
      scripts_dir: this.scriptsDir,
      request_file: this.prRequestFile,
      response_file: this.prResponseFile,
      state_file: this.prStateFile,
      request_file_exists: fs.existsSync(this.prRequestFile),
      state_file_exists: fs.existsSync(this.prStateFile),
    };
  }

  onEvent(listener: BridgeEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

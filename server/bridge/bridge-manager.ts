import { loadConfig } from '../config.js';
import type {
  BridgeCapabilities,
  BridgeMode,
  ChannelInfo,
  MixerRoutingEdge,
  MixerTrack,
  PatternInfo,
  PlaylistTrack,
  PluginInfo,
  ProjectState,
  StudioEvent,
  TransportState,
} from '../shared/types.js';
import { LiveFLBridge } from './fl-bridge.js';
import { SimulatorFLBridge } from './simulator-bridge.js';
import type {
  BridgeCommandResult,
  BridgeEventListener,
  BridgeStatus,
  FLBridgeAdapter,
  PianoRollExecutionResult,
  PianoRollOperation,
} from './types.js';

export interface BridgeManagerOptions {
  mode?: BridgeMode;
  liveBridge?: LiveFLBridge;
  simulatorBridge?: SimulatorFLBridge;
}

/**
 * Coordinates Live FL Studio bridge and stateful Simulator fallback.
 * Guarantees honest mode reporting (`live` vs `simulator`), monotonic
 * `projectRevision` tracking, and event fan-out to MCP Events/Subscriptions.
 */
export class BridgeManager {
  private readonly requestedMode: BridgeMode;
  private readonly live: LiveFLBridge;
  private readonly simulator: SimulatorFLBridge;
  private active: FLBridgeAdapter;
  private revision = 1;
  private fallbackReason: string | undefined;
  private readonly listeners = new Set<BridgeEventListener>();
  private readonly eventLog: StudioEvent[] = [];
  private seq = 0;

  constructor(options: BridgeManagerOptions = {}) {
    this.requestedMode = options.mode ?? loadConfig().bridgeMode;
    this.live = options.liveBridge ?? new LiveFLBridge();
    this.simulator = options.simulatorBridge ?? new SimulatorFLBridge();
    this.active = this.requestedMode === 'live' ? this.live : this.simulator;

    const forward = (evt: StudioEvent) => this.emit(evt.type, evt.data);
    this.live.onEvent(forward);
    this.simulator.onEvent(forward);
  }

  get adapter(): FLBridgeAdapter {
    return this.active;
  }

  get currentRevision(): number {
    return this.revision;
  }

  bumpRevision(reason?: string): number {
    this.revision += 1;
    if (reason) {
      this.emit('project.loaded', { revision: this.revision, reason });
    }
    return this.revision;
  }

  emit(type: StudioEvent['type'], data: Record<string, unknown>): StudioEvent {
    this.seq += 1;
    const evt: StudioEvent = {
      seq: this.seq,
      type,
      timestamp: new Date().toISOString(),
      data: { ...data, revision: this.revision },
    };
    this.eventLog.push(evt);
    if (this.eventLog.length > 200) {
      this.eventLog.splice(0, this.eventLog.length - 200);
    }
    for (const listener of this.listeners) {
      listener(evt);
    }
    return evt;
  }

  onEvent(listener: BridgeEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getRecentEvents(limit = 40): StudioEvent[] {
    return this.eventLog.slice(-limit);
  }

  async initialize(): Promise<BridgeStatus> {
    if (this.requestedMode === 'simulator') {
      this.active = this.simulator;
      this.fallbackReason = 'Configured via FL_BRIDGE_MODE=simulator.';
      await this.simulator.connect();
      return this.getStatus();
    }

    const ok = await this.live.connect();
    if (ok) {
      this.active = this.live;
      this.fallbackReason = undefined;
      return this.getStatus();
    }

    if (this.requestedMode === 'live') {
      this.active = this.live;
      this.fallbackReason = this.live.getStatus().error ?? 'Live FL Studio controller unreachable.';
      return this.getStatus();
    }

    // auto mode: honest fallback to simulator
    this.active = this.simulator;
    this.fallbackReason =
      this.live.getStatus().error ??
      'Live FL Studio controller handshake timed out; using stateful Simulator.';
    await this.simulator.connect();
    return this.getStatus();
  }

  async reconnect(preferMode?: BridgeMode): Promise<BridgeStatus> {
    const mode = preferMode ?? this.requestedMode;
    if (mode === 'simulator') {
      this.active = this.simulator;
      this.fallbackReason = 'Switched to Simulator mode.';
      await this.simulator.connect();
      return this.getStatus();
    }
    const ok = await this.live.connect();
    if (ok) {
      this.active = this.live;
      this.fallbackReason = undefined;
      this.bumpRevision('live_reconnected');
      return this.getStatus();
    }
    if (mode === 'live') {
      this.active = this.live;
      this.fallbackReason = this.live.getStatus().error ?? 'Live FL Studio controller unreachable.';
      return this.getStatus();
    }
    this.active = this.simulator;
    this.fallbackReason =
      this.live.getStatus().error ?? 'Live FL Studio unavailable; staying on Simulator.';
    return this.getStatus();
  }

  async close(): Promise<void> {
    await this.live.disconnect();
    await this.simulator.disconnect();
  }

  getStatus(): BridgeStatus {
    const base = this.active.getStatus();
    return {
      ...base,
      error: base.error ?? (this.active.mode === 'simulator' ? this.fallbackReason ?? null : null),
    };
  }

  async getCapabilities(): Promise<BridgeCapabilities> {
    const caps = await this.active.getCapabilities();
    if (this.fallbackReason && !caps.reason) {
      return { ...caps, reason: this.fallbackReason };
    }
    return caps;
  }

  async sendCommand(
    action: string,
    params: Record<string, unknown> = {},
    timeoutMs?: number
  ): Promise<BridgeCommandResult> {
    const res = await this.active.sendCommand(action, params, timeoutMs);
    if (
      res.success &&
      !/\.(get|isValid|ping)/.test(action)
    ) {
      this.revision += 1;
    }
    return res;
  }

  async executeBatch(
    commands: Array<{ action: string; params?: Record<string, unknown> }>,
    stopOnError = false
  ): Promise<BridgeCommandResult> {
    const res = await this.active.executeBatch(commands, stopOnError);
    if (res.success) {
      this.revision += 1;
    }
    return res;
  }

  async executePianoRoll(
    operations: PianoRollOperation[],
    options?: { autoTrigger?: boolean; verify?: boolean; timeoutMs?: number }
  ): Promise<PianoRollExecutionResult> {
    const res = await this.active.executePianoRoll(operations, options);
    if (res.success) {
      this.revision += 1;
    }
    return res;
  }

  async getProjectState(): Promise<ProjectState> {
    const caps = await this.getCapabilities();
    let transportRes: BridgeCommandResult;
    let lenRes: BridgeCommandResult;
    let chRes: BridgeCommandResult;
    let mxRes: BridgeCommandResult;
    let metersRes: BridgeCommandResult;
    let rtRes: BridgeCommandResult;
    let plRes: BridgeCommandResult;

    if (this.active !== this.simulator && caps.supports_batch) {
      const batchRes = await this.active.executeBatch([
        { action: 'transport.getStatus' },
        { action: 'transport.getLength' },
        { action: 'channels.getAll' },
        { action: 'mixer.getAllTracks', params: { include_empty: false } },
        { action: 'mixer.getPeakMeters' },
        { action: 'mixer.getRouting' },
        { action: 'playlist.getTracks' },
      ]);
      const results = Array.isArray(batchRes.results) ? (batchRes.results as BridgeCommandResult[]) : null;
      if (batchRes.success && results && results.length === 7) {
        [transportRes, lenRes, chRes, mxRes, metersRes, rtRes, plRes] = results as [
          BridgeCommandResult,
          BridgeCommandResult,
          BridgeCommandResult,
          BridgeCommandResult,
          BridgeCommandResult,
          BridgeCommandResult,
          BridgeCommandResult,
        ];
      } else {
        transportRes = await this.active.sendCommand('transport.getStatus');
        lenRes = await this.active.sendCommand('transport.getLength');
        chRes = await this.active.sendCommand('channels.getAll');
        mxRes = await this.active.sendCommand('mixer.getAllTracks', { include_empty: false });
        metersRes = await this.active.sendCommand('mixer.getPeakMeters');
        rtRes = await this.active.sendCommand('mixer.getRouting');
        plRes = await this.active.sendCommand('playlist.getTracks');
      }
    } else {
      transportRes = await this.active.sendCommand('transport.getStatus');
      lenRes = await this.active.sendCommand('transport.getLength');
      chRes = await this.active.sendCommand('channels.getAll');
      mxRes = await this.active.sendCommand('mixer.getAllTracks', { include_empty: false });
      metersRes = await this.active.sendCommand('mixer.getPeakMeters');
      rtRes = await this.active.sendCommand('mixer.getRouting');
      plRes = await this.active.sendCommand('playlist.getTracks');
    }

    const transport: TransportState = {
      is_playing: Boolean(transportRes.is_playing),
      is_recording: Boolean(transportRes.is_recording),
      position: String(transportRes.position ?? '1:01:00'),
      loop_mode: transportRes.loop_mode === 'song' ? 'song' : 'pattern',
      tempo: Number(transportRes.tempo ?? 128),
      playback_speed: Number(transportRes.playback_speed ?? 1),
      length_ticks: Number(lenRes.ticks ?? 0),
      length_seconds: Number(lenRes.seconds ?? 0),
      length_ms: Number(lenRes.milliseconds ?? 0),
    };

    const channels = (Array.isArray(chRes.channels) ? chRes.channels : []) as ChannelInfo[];

    const mixerTracks = (Array.isArray(mxRes.tracks) ? mxRes.tracks : []) as MixerTrack[];

    if (Array.isArray(metersRes.meters)) {
      const meterMap = new Map<number, { left: number; right: number; peak: number }>();
      for (const m of metersRes.meters as Array<{ track: number; left: number; right: number; peak: number }>) {
        meterMap.set(m.track, m);
      }
      for (const t of mixerTracks) {
        const m = meterMap.get(t.index);
        if (m) {
          t.peak_left = m.left;
          t.peak_right = m.right;
          t.peak = m.peak;
        }
      }
    }

    const mixerRouting = (Array.isArray(rtRes.edges) ? rtRes.edges : []) as MixerRoutingEdge[];

    const playlistTracks = (Array.isArray(plRes.tracks) ? plRes.tracks : []) as PlaylistTrack[];

    const prState = (await this.active.getPianoRollState()) ?? {
      ppq: 96,
      noteCount: 0,
      state_hash: 'empty',
      timestamp: Date.now() / 1000,
      notes: [],
    };

    let patterns: PatternInfo[] = [];
    let currentPattern = 1;
    let plugins: PluginInfo[] = [];

    if (this.active === this.simulator) {
      patterns = this.simulator.getAllPatternsFull();
      currentPattern = patterns.find((p) => p.is_current)?.index ?? 1;
      plugins = this.simulator.getAllPlugins();
    } else {
      const patRes = await this.active.sendCommand('patterns.getAll');
      currentPattern = Number(patRes.current ?? 1);
      const gridRes = await this.active.sendCommand('channels.getFullStepGrid', { steps: 16 });
      const activeGrid = (Array.isArray(gridRes.grid) ? gridRes.grid : []) as Array<{
        channel: number;
        name: string;
        steps: boolean[];
        velocities?: number[];
      }>;
      patterns = ((Array.isArray(patRes.patterns) ? patRes.patterns : []) as Array<{
        index: number;
        name: string;
        color: string;
        length_steps?: number;
        is_current?: boolean;
      }>).map((p) => ({
        index: p.index,
        name: p.name,
        color: p.color,
        length_steps: p.length_steps ?? 16,
        is_current: p.index === currentPattern,
        grid:
          p.index === currentPattern
            ? activeGrid.map((r) => ({
                channel: r.channel,
                name: r.name,
                steps: r.steps,
                velocities: r.velocities ?? r.steps.map((s) => (s ? 100 : 0)),
              }))
            : [],
      }));
      // Inspect channel plugins + mixer slot plugins
      for (const ch of channels.slice(0, 16)) {
        const validRes = await this.active.sendCommand('plugins.isValid', { index: ch.index, slot_index: -1 });
        if (validRes.valid) {
          const nameRes = await this.active.sendCommand('plugins.getName', { index: ch.index, slot_index: -1 });
          const paramsRes = await this.active.sendCommand('plugins.getParams', {
            index: ch.index,
            slot_index: -1,
            max_params: 60,
          });
          plugins.push({
            target_key: `ch:${ch.index}`,
            plugin_index: ch.index,
            slot_index: -1,
            name: String(nameRes.name ?? 'Plugin'),
            color: ch.color,
            param_count: Number(paramsRes.total_count ?? 0),
            preset_count: 0,
            preset_index: 0,
            params: (Array.isArray(paramsRes.params) ? paramsRes.params : []) as PluginInfo['params'],
          });
        }
      }
    }

    return {
      title: caps.project_title,
      revision: this.revision,
      mode: this.active.mode,
      key_root: 'A',
      scale: 'minor',
      transport,
      channels,
      mixer_tracks: mixerTracks,
      mixer_routing: mixerRouting,
      patterns,
      current_pattern: currentPattern,
      piano_roll: prState,
      playlist_tracks: playlistTracks,
      plugins,
      capabilities: caps,
      updated_at: new Date().toISOString(),
    };
  }
}

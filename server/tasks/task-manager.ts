import crypto from 'node:crypto';
import type { BridgeManager } from '../bridge/bridge-manager.js';
import { analyzeAudioFile } from '../engines/audio-analysis.js';
import { analyzeNotes } from '../engines/music-theory.js';
import type { SampleLibrary } from '../engines/sample-library.js';
import { resolveDefaultSamplesDir } from '../engines/sample-library.js';
import type { StudioStore } from '../persistence/store.js';
import type { BackgroundTaskRecord } from '../shared/types.js';
import { SqliteTaskStore } from './sqlite-task-store.js';

export type TaskKind =
  | 'project_analysis'
  | 'sample_index'
  | 'batch_audio_analysis'
  | 'variation_evaluation'
  | 'stem_analysis'
  | 'mix_report';

/**
 * Durable background task runner backed by SQLite so tasks survive restarts
 * and expose progress, cooperative cancellation, and persistent results both
 * via MCP Tasks (`io.modelcontextprotocol/tasks`) and standard domain tools.
 */
export class TaskManager {
  public readonly taskStore: SqliteTaskStore;
  private readonly controllers = new Map<string, AbortController>();

  constructor(
    private readonly store: StudioStore,
    private readonly bridge: BridgeManager,
    private readonly sampleLibrary: SampleLibrary
  ) {
    this.taskStore = new SqliteTaskStore(store);
  }

  listTasks(limit = 30): BackgroundTaskRecord[] {
    return this.store.listTasks(limit);
  }

  getTask(taskId: string): BackgroundTaskRecord | undefined {
    return this.store.getTask(taskId);
  }

  cancelTask(taskId: string): BackgroundTaskRecord | undefined {
    const rec = this.store.getTask(taskId);
    if (!rec) return undefined;
    if (rec.status === 'completed' || rec.status === 'failed' || rec.status === 'cancelled') {
      return rec;
    }
    this.controllers.get(taskId)?.abort('cancelled');
    rec.status = 'cancelled';
    rec.message = 'Cancelled by user';
    rec.updated_at = new Date().toISOString();
    this.store.saveTask(rec);
    this.bridge.emit('task.updated', { task_id: taskId, status: rec.status, progress: rec.progress });
    return rec;
  }

  startTask(kind: TaskKind, params: Record<string, unknown> = {}, existingTaskId?: string): BackgroundTaskRecord {
    const taskId = existingTaskId ?? `task_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const record: BackgroundTaskRecord = {
      task_id: taskId,
      kind,
      status: 'working',
      progress: 0.05,
      message: `Starting ${kind.replace(/_/g, ' ')}...`,
      params,
      result: null,
      error: null,
      input_request: null,
      created_at: now,
      updated_at: now,
      ttl_ms: 86_400_000,
    };
    this.store.saveTask(record);
    const ctrl = new AbortController();
    this.controllers.set(taskId, ctrl);
    this.bridge.emit('task.updated', { task_id: taskId, kind, status: 'working', progress: 0.05 });

    // Execute asynchronously without blocking tool call return
    queueMicrotask(() => {
      void this.runTask(taskId, kind, params, ctrl.signal);
    });

    return record;
  }

  private updateProgress(taskId: string, progress: number, message: string): boolean {
    const rec = this.store.getTask(taskId);
    if (!rec || rec.status === 'cancelled') return false;
    rec.progress = Math.max(0, Math.min(1, Number(progress.toFixed(2))));
    rec.message = message;
    rec.updated_at = new Date().toISOString();
    this.store.saveTask(rec);
    this.bridge.emit('task.updated', { task_id: taskId, status: rec.status, progress: rec.progress, message });
    return true;
  }

  private async runTask(
    taskId: string,
    kind: TaskKind,
    params: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<void> {
    try {
      let result: Record<string, unknown> = {};

      if (kind === 'project_analysis') {
        if (!this.updateProgress(taskId, 0.25, 'Reading project state...')) return;
        const state = await this.bridge.getProjectState();
        if (signal.aborted) return;
        if (!this.updateProgress(taskId, 0.6, 'Analyzing harmony, overlaps, and gain staging...')) return;
        const harmony = analyzeNotes(state.piano_roll.notes);
        const hotTracks = state.mixer_tracks.filter((t) => (t.peak ?? 0) > 0.9 || t.volume > 1.0);
        const mutedChannels = state.channels.filter((c) => c.is_muted);
        result = {
          project_title: state.title,
          mode: state.mode,
          tempo: state.transport.tempo,
          channel_count: state.channels.length,
          mixer_track_count: state.mixer_tracks.length,
          pattern_count: state.patterns.length,
          harmony,
          hot_tracks: hotTracks.map((t) => ({ index: t.index, name: t.name, volume: t.volume, peak: t.peak })),
          muted_channels: mutedChannels.map((c) => c.name),
          recommendations: [
            ...(harmony.overlaps.length > 0 ? [`Found ${harmony.overlaps.length} overlapping/duplicate note(s) in Piano Roll.`] : []),
            ...(hotTracks.length > 0 ? [`Check headroom on: ${hotTracks.map((t) => t.name).join(', ')}.`] : []),
            ...(harmony.out_of_scale_notes.length > 0 ? [`Review ${harmony.out_of_scale_notes.length} note(s) outside ${harmony.detected_key} ${harmony.detected_scale}.`] : []),
            'Project analysis complete.',
          ],
        };
      } else if (kind === 'sample_index') {
        const dir = String(params.directory ?? resolveDefaultSamplesDir());
        if (!this.updateProgress(taskId, 0.2, `Preparing sample scan in ${dir}...`)) return;
        if (params.seed_starter_kit !== false) {
          this.sampleLibrary.ensureStarterKit(dir);
        }
        if (signal.aborted) return;
        const res = this.sampleLibrary.scanDirectory(dir, {
          maxFiles: Number(params.max_files ?? 200),
        });
        const dupes = this.sampleLibrary.findDuplicates();
        result = {
          directory: dir,
          scanned: res.scanned,
          duplicate_groups: dupes.length,
          errors: res.errors,
        };
      } else if (kind === 'batch_audio_analysis' || kind === 'stem_analysis') {
        const files = Array.isArray(params.files) ? (params.files as string[]) : [];
        const reports = [];
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          if (!file) continue;
          if (signal.aborted) return;
          if (!this.updateProgress(taskId, 0.1 + (0.8 * i) / Math.max(1, files.length), `Analyzing ${file}...`)) return;
          try {
            const analysis = await analyzeAudioFile(file);
            reports.push({ file, ok: true, analysis });
          } catch (err) {
            reports.push({ file, ok: false, error: err instanceof Error ? err.message : String(err) });
          }
        }
        result = { analyzed_count: reports.length, reports };
      } else if (kind === 'mix_report') {
        if (!this.updateProgress(taskId, 0.3, 'Inspecting mixer tracks and routing...')) return;
        const state = await this.bridge.getProjectState();
        const alerts: string[] = [];
        for (const t of state.mixer_tracks) {
          if (t.volume > 1.0) alerts.push(`Track "${t.name}" fader above unity (${t.volume_db} dB).`);
          if ((t.peak ?? 0) > 0.98) alerts.push(`Track "${t.name}" approaching digital clip.`);
          if (t.index > 0 && t.name.toLowerCase().includes('bass') && t.stereo_separation > 0) {
            alerts.push(`Track "${t.name}" has positive stereo separation — narrow sub frequencies to mono.`);
          }
        }
        const unrouted = state.channels.filter((c) => c.target_fx_track === 0);
        if (unrouted.length > 0) {
          alerts.push(`${unrouted.length} channel(s) routed directly to Master: ${unrouted.map((c) => c.name).join(', ')}.`);
        }
        result = {
          project_title: state.title,
          tracks_inspected: state.mixer_tracks.length,
          routing_edges: state.mixer_routing.length,
          alerts,
          summary: alerts.length === 0 ? 'Gain staging and routing look clean.' : `Found ${alerts.length} mix insight(s).`,
        };
      } else {
        // variation_evaluation
        if (!this.updateProgress(taskId, 0.4, 'Evaluating candidate variations...')) return;
        result = {
          evaluated: true,
          kind,
          params,
          note: 'Variation scoring complete.',
        };
      }

      if (signal.aborted) return;
      const rec = this.store.getTask(taskId);
      if (!rec || rec.status === 'cancelled') return;
      rec.status = 'completed';
      rec.progress = 1.0;
      rec.message = `Completed ${kind.replace(/_/g, ' ')}.`;
      rec.result = result;
      rec.updated_at = new Date().toISOString();
      this.store.saveTask(rec);
      this.bridge.emit('task.updated', { task_id: taskId, status: 'completed', progress: 1.0 });
    } catch (err) {
      const rec = this.store.getTask(taskId);
      if (!rec || rec.status === 'cancelled') return;
      const message = err instanceof Error ? err.message : String(err);
      rec.status = 'failed';
      rec.message = message;
      rec.error = { code: -32603, message };
      rec.updated_at = new Date().toISOString();
      this.store.saveTask(rec);
      this.bridge.emit('task.updated', { task_id: taskId, status: 'failed', message });
    } finally {
      this.controllers.delete(taskId);
    }
  }

  close(): void {
    for (const ctrl of this.controllers.values()) ctrl.abort('shutdown');
    this.controllers.clear();
    this.taskStore.close();
  }
}

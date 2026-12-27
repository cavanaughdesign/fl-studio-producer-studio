import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../config.js';
import type {
  ArrangementPlan,
  BackgroundTaskRecord,
  ChangeHistoryEntry,
  ChangePlan,
  LockRule,
  PluginSnapshot,
  ProducerMemoryEntry,
  ProjectNoteEntry,
  SampleItem,
  SnapshotRecord,
  SpatialSession,
} from '../shared/types.js';

export function resolveDefaultDbPath(): string {
  const cfg = loadConfig();
  if (cfg.dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(cfg.dbPath), { recursive: true });
  }
  return cfg.dbPath;
}

export class StudioStore {
  private readonly db: DatabaseSync;
  public readonly dbPath: string;
  private closed = false;

  constructor(dbPath: string = resolveDefaultDbPath()) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  getSchemaVersion(): number {
    const row = this.db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
    return Number(row?.user_version ?? 0);
  }

  ping(): boolean {
    try {
      const row = this.db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
      return row?.ok === 1;
    } catch {
      return false;
    }
  }

  private migrate(): void {
    const version = this.getSchemaVersion();

    if (version < 1) {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS snapshots (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          scope TEXT NOT NULL,
          revision INTEGER NOT NULL,
          state_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS change_plans (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT,
          status TEXT NOT NULL,
          operations_json TEXT NOT NULL,
          conflicts_json TEXT NOT NULL DEFAULT '[]',
          before_snapshot_id TEXT,
          after_snapshot_id TEXT,
          verification_json TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS change_history (
          id TEXT PRIMARY KEY,
          plan_id TEXT,
          action TEXT NOT NULL,
          summary TEXT NOT NULL,
          revision_before INTEGER NOT NULL,
          revision_after INTEGER NOT NULL,
          reversible INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS locks (
          id TEXT PRIMARY KEY,
          target_type TEXT NOT NULL,
          target_id TEXT NOT NULL,
          region_json TEXT,
          reason TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS producer_memory (
          scope TEXT NOT NULL,
          key TEXT NOT NULL,
          value_json TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (scope, key)
        );

        CREATE TABLE IF NOT EXISTS project_notes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          project_id TEXT NOT NULL,
          category TEXT NOT NULL,
          content TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tasks (
          task_id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          status TEXT NOT NULL,
          progress REAL NOT NULL DEFAULT 0,
          message TEXT NOT NULL DEFAULT '',
          params_json TEXT NOT NULL DEFAULT '{}',
          result_json TEXT,
          error_json TEXT,
          input_request_json TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          ttl_ms INTEGER
        );

        CREATE TABLE IF NOT EXISTS samples (
          id TEXT PRIMARY KEY,
          path TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          sha256 TEXT NOT NULL,
          duration_sec REAL NOT NULL,
          sample_rate INTEGER NOT NULL,
          channels INTEGER NOT NULL,
          bpm REAL,
          key_sig TEXT,
          peak_db REAL NOT NULL,
          lufs REAL NOT NULL,
          tags_json TEXT NOT NULL DEFAULT '[]',
          kit_group TEXT NOT NULL DEFAULT 'unsorted',
          waveform_json TEXT NOT NULL DEFAULT '[]',
          spectral_centroid REAL NOT NULL DEFAULT 0,
          band_vector_json TEXT NOT NULL DEFAULT '[]',
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS plugin_snapshots (
          id TEXT PRIMARY KEY,
          plugin_name TEXT NOT NULL,
          target_key TEXT NOT NULL,
          name TEXT NOT NULL,
          params_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS arrangement_plans (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          sections_json TEXT NOT NULL,
          energy_curve_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        PRAGMA user_version = 1;
      `);
    }

    if (version < 2) {
      const cols = this.db.prepare('PRAGMA table_info(tasks)').all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'principal')) {
        this.db.exec('ALTER TABLE tasks ADD COLUMN principal TEXT;');
      }
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_samples_kit_name ON samples (kit_group, name);
        CREATE INDEX IF NOT EXISTS idx_samples_sha256 ON samples (sha256);
        CREATE INDEX IF NOT EXISTS idx_project_notes_proj_id ON project_notes (project_id, id DESC);
        CREATE INDEX IF NOT EXISTS idx_plugin_snapshots_target ON plugin_snapshots (target_key, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_change_plans_status_updated ON change_plans (status, updated_at DESC);
        PRAGMA user_version = 2;
      `);
    }

    if (version < 3) {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS spatial_sessions (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          session_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        PRAGMA user_version = 3;
      `);
    }

    if (version < 4) {
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_spatial_sessions_updated ON spatial_sessions (updated_at DESC);
        PRAGMA user_version = 4;
      `);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }

  // ---- Snapshots ----

  saveSnapshot(input: Omit<SnapshotRecord, 'id' | 'created_at'> & { id?: string }): SnapshotRecord {
    const record: SnapshotRecord = {
      id: input.id ?? `snap_${crypto.randomUUID().slice(0, 12)}`,
      name: input.name,
      scope: input.scope,
      revision: input.revision,
      state: input.state,
      created_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO snapshots (id, name, scope, revision, state_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.name,
        record.scope,
        record.revision,
        JSON.stringify(record.state),
        record.created_at
      );
    return record;
  }

  getSnapshot(id: string): SnapshotRecord | undefined {
    const row = this.db.prepare('SELECT * FROM snapshots WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return undefined;
    return {
      id: String(row.id),
      name: String(row.name),
      scope: String(row.scope) as SnapshotRecord['scope'],
      revision: Number(row.revision),
      state: JSON.parse(String(row.state_json)) as Record<string, unknown>,
      created_at: String(row.created_at),
    };
  }

  listSnapshots(limit = 50): SnapshotRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM snapshots ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      scope: String(row.scope) as SnapshotRecord['scope'],
      revision: Number(row.revision),
      state: JSON.parse(String(row.state_json)) as Record<string, unknown>,
      created_at: String(row.created_at),
    }));
  }

  // ---- Change Plans ----

  saveChangePlan(plan: ChangePlan): ChangePlan {
    this.db
      .prepare(
        `INSERT INTO change_plans (
          id, title, description, status, operations_json, conflicts_json,
          before_snapshot_id, after_snapshot_id, verification_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          description = excluded.description,
          status = excluded.status,
          operations_json = excluded.operations_json,
          conflicts_json = excluded.conflicts_json,
          before_snapshot_id = excluded.before_snapshot_id,
          after_snapshot_id = excluded.after_snapshot_id,
          verification_json = excluded.verification_json,
          updated_at = excluded.updated_at`
      )
      .run(
        plan.id,
        plan.title,
        plan.description ?? null,
        plan.status,
        JSON.stringify(plan.operations),
        JSON.stringify(plan.conflicts ?? []),
        plan.before_snapshot_id ?? null,
        plan.after_snapshot_id ?? null,
        plan.verification ? JSON.stringify(plan.verification) : null,
        plan.created_at,
        plan.updated_at
      );
    return plan;
  }

  getChangePlan(id: string): ChangePlan | undefined {
    const row = this.db.prepare('SELECT * FROM change_plans WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return undefined;
    return this.mapChangePlan(row);
  }

  listChangePlans(limit = 50): ChangePlan[] {
    const rows = this.db
      .prepare('SELECT * FROM change_plans ORDER BY updated_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapChangePlan(r));
  }

  private mapChangePlan(row: Record<string, unknown>): ChangePlan {
    return {
      id: String(row.id),
      title: String(row.title),
      description: row.description ? String(row.description) : undefined,
      status: String(row.status) as ChangePlan['status'],
      operations: JSON.parse(String(row.operations_json)),
      conflicts: JSON.parse(String(row.conflicts_json || '[]')),
      before_snapshot_id: row.before_snapshot_id ? String(row.before_snapshot_id) : null,
      after_snapshot_id: row.after_snapshot_id ? String(row.after_snapshot_id) : null,
      verification: row.verification_json ? JSON.parse(String(row.verification_json)) : null,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  // ---- Change History ----

  appendHistory(entry: Omit<ChangeHistoryEntry, 'id' | 'created_at'>): ChangeHistoryEntry {
    const full: ChangeHistoryEntry = {
      id: `hist_${crypto.randomUUID().slice(0, 12)}`,
      ...entry,
      created_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO change_history (
          id, plan_id, action, summary, revision_before, revision_after, reversible, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        full.id,
        full.plan_id ?? null,
        full.action,
        full.summary,
        full.revision_before,
        full.revision_after,
        full.reversible ? 1 : 0,
        full.created_at
      );
    return full;
  }

  listHistory(limit = 50): ChangeHistoryEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM change_history ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      plan_id: r.plan_id ? String(r.plan_id) : null,
      action: String(r.action),
      summary: String(r.summary),
      revision_before: Number(r.revision_before),
      revision_after: Number(r.revision_after),
      reversible: Number(r.reversible) === 1,
      created_at: String(r.created_at),
    }));
  }

  // ---- Locks ----

  setLock(input: Omit<LockRule, 'id' | 'created_at'> & { id?: string }): LockRule {
    const existing = this.db
      .prepare('SELECT id FROM locks WHERE target_type = ? AND target_id = ?')
      .get(input.target_type, input.target_id) as { id: string } | undefined;
    const rule: LockRule = {
      id: input.id ?? existing?.id ?? `lock_${crypto.randomUUID().slice(0, 10)}`,
      target_type: input.target_type,
      target_id: input.target_id,
      region: input.region,
      reason: input.reason,
      created_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO locks (id, target_type, target_id, region_json, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           region_json = excluded.region_json,
           reason = excluded.reason,
           created_at = excluded.created_at`
      )
      .run(
        rule.id,
        rule.target_type,
        rule.target_id,
        rule.region ? JSON.stringify(rule.region) : null,
        rule.reason ?? null,
        rule.created_at
      );
    return rule;
  }

  removeLock(idOrTarget: string, targetType?: LockRule['target_type']): boolean {
    if (targetType) {
      const res = this.db
        .prepare('DELETE FROM locks WHERE target_type = ? AND target_id = ?')
        .run(targetType, idOrTarget);
      return Number(res.changes) > 0;
    }
    const res = this.db.prepare('DELETE FROM locks WHERE id = ?').run(idOrTarget);
    return Number(res.changes) > 0;
  }

  listLocks(): LockRule[] {
    const rows = this.db.prepare('SELECT * FROM locks ORDER BY created_at DESC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => ({
      id: String(r.id),
      target_type: String(r.target_type) as LockRule['target_type'],
      target_id: String(r.target_id),
      region: r.region_json ? JSON.parse(String(r.region_json)) : undefined,
      reason: r.reason ? String(r.reason) : undefined,
      created_at: String(r.created_at),
    }));
  }

  // ---- Producer Memory ----

  setMemory(scope: string, key: string, value: unknown): ProducerMemoryEntry {
    const updated_at = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO producer_memory (scope, key, value_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(scope, key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(scope, key, JSON.stringify(value), updated_at);
    return { scope, key, value, updated_at };
  }

  getMemory(scope?: string, key?: string): ProducerMemoryEntry[] {
    let rows: Array<Record<string, unknown>>;
    if (scope && key) {
      rows = this.db
        .prepare('SELECT * FROM producer_memory WHERE scope = ? AND key = ?')
        .all(scope, key) as Array<Record<string, unknown>>;
    } else if (scope) {
      rows = this.db
        .prepare('SELECT * FROM producer_memory WHERE scope = ? ORDER BY key ASC')
        .all(scope) as Array<Record<string, unknown>>;
    } else {
      rows = this.db
        .prepare('SELECT * FROM producer_memory ORDER BY scope ASC, key ASC')
        .all() as Array<Record<string, unknown>>;
    }
    return rows.map((r) => ({
      scope: String(r.scope),
      key: String(r.key),
      value: JSON.parse(String(r.value_json)),
      updated_at: String(r.updated_at),
    }));
  }

  // ---- Project Notes ----

  addProjectNote(
    projectId: string,
    category: ProjectNoteEntry['category'],
    content: string
  ): ProjectNoteEntry {
    const created_at = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO project_notes (project_id, category, content, created_at)
         VALUES (?, ?, ?, ?)`
      )
      .run(projectId, category, content, created_at);
    return {
      id: Number(res.lastInsertRowid),
      project_id: projectId,
      category,
      content,
      created_at,
    };
  }

  listProjectNotes(projectId?: string, limit = 50): ProjectNoteEntry[] {
    const rows = (
      projectId
        ? this.db
            .prepare('SELECT * FROM project_notes WHERE project_id = ? ORDER BY id DESC LIMIT ?')
            .all(projectId, limit)
        : this.db.prepare('SELECT * FROM project_notes ORDER BY id DESC LIMIT ?').all(limit)
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      project_id: String(r.project_id),
      category: String(r.category) as ProjectNoteEntry['category'],
      content: String(r.content),
      created_at: String(r.created_at),
    }));
  }

  // ---- Durable Tasks ----

  saveTask(task: BackgroundTaskRecord): BackgroundTaskRecord {
    this.db
      .prepare(
        `INSERT INTO tasks (
          task_id, kind, status, progress, message, params_json, result_json,
          error_json, input_request_json, created_at, updated_at, ttl_ms, principal
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(task_id) DO UPDATE SET
          status = excluded.status,
          progress = excluded.progress,
          message = excluded.message,
          result_json = excluded.result_json,
          error_json = excluded.error_json,
          input_request_json = excluded.input_request_json,
          updated_at = excluded.updated_at,
          principal = COALESCE(tasks.principal, excluded.principal)`
      )
      .run(
        task.task_id,
        task.kind,
        task.status,
        task.progress,
        task.message,
        JSON.stringify(task.params),
        task.result ? JSON.stringify(task.result) : null,
        task.error ? JSON.stringify(task.error) : null,
        task.input_request ? JSON.stringify(task.input_request) : null,
        task.created_at,
        task.updated_at,
        task.ttl_ms ?? null,
        task.principal ?? null
      );
    return task;
  }

  getTask(taskId: string): BackgroundTaskRecord | undefined {
    const row = this.db.prepare('SELECT * FROM tasks WHERE task_id = ?').get(taskId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapTask(row) : undefined;
  }

  listTasks(limit = 50): BackgroundTaskRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM tasks ORDER BY updated_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTask(r));
  }

  private mapTask(row: Record<string, unknown>): BackgroundTaskRecord {
    return {
      task_id: String(row.task_id),
      kind: String(row.kind),
      status: String(row.status) as BackgroundTaskRecord['status'],
      progress: Number(row.progress),
      message: String(row.message),
      params: JSON.parse(String(row.params_json || '{}')),
      result: row.result_json ? JSON.parse(String(row.result_json)) : null,
      error: row.error_json ? JSON.parse(String(row.error_json)) : null,
      input_request: row.input_request_json ? JSON.parse(String(row.input_request_json)) : null,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
      ttl_ms: row.ttl_ms === null || row.ttl_ms === undefined ? null : Number(row.ttl_ms),
      principal: row.principal === null || row.principal === undefined ? null : String(row.principal),
    };
  }

  // ---- Samples ----

  upsertSample(sample: SampleItem): SampleItem {
    this.db
      .prepare(
        `INSERT INTO samples (
          id, path, name, sha256, duration_sec, sample_rate, channels, bpm, key_sig,
          peak_db, lufs, tags_json, kit_group, waveform_json, spectral_centroid,
          band_vector_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(path) DO UPDATE SET
          name = excluded.name,
          sha256 = excluded.sha256,
          duration_sec = excluded.duration_sec,
          sample_rate = excluded.sample_rate,
          channels = excluded.channels,
          bpm = excluded.bpm,
          key_sig = excluded.key_sig,
          peak_db = excluded.peak_db,
          lufs = excluded.lufs,
          tags_json = excluded.tags_json,
          kit_group = excluded.kit_group,
          waveform_json = excluded.waveform_json,
          spectral_centroid = excluded.spectral_centroid,
          band_vector_json = excluded.band_vector_json,
          updated_at = excluded.updated_at`
      )
      .run(
        sample.id,
        sample.path,
        sample.name,
        sample.sha256,
        sample.duration_sec,
        sample.sample_rate,
        sample.channels,
        sample.bpm ?? null,
        sample.key_sig ?? null,
        sample.peak_db,
        sample.lufs,
        JSON.stringify(sample.tags),
        sample.kit_group,
        JSON.stringify(sample.waveform_peaks),
        sample.spectral_centroid,
        JSON.stringify(sample.band_vector ?? []),
        sample.updated_at
      );
    return sample;
  }

  getSample(id: string): SampleItem | undefined {
    const row = this.db.prepare('SELECT * FROM samples WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapSample(row) : undefined;
  }

  listSamples(limit = 500): SampleItem[] {
    const rows = this.db
      .prepare('SELECT * FROM samples ORDER BY kit_group ASC, name ASC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapSample(r));
  }

  updateSampleTags(id: string, tags: string[], kitGroup?: string): SampleItem | undefined {
    const existing = this.getSample(id);
    if (!existing) return undefined;
    const nextTags = Array.from(new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean)));
    const nextGroup = kitGroup ?? existing.kit_group;
    const updated_at = new Date().toISOString();
    this.db
      .prepare('UPDATE samples SET tags_json = ?, kit_group = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(nextTags), nextGroup, updated_at, id);
    return { ...existing, tags: nextTags, kit_group: nextGroup, updated_at };
  }

  private mapSample(row: Record<string, unknown>): SampleItem {
    return {
      id: String(row.id),
      path: String(row.path),
      name: String(row.name),
      sha256: String(row.sha256),
      duration_sec: Number(row.duration_sec),
      sample_rate: Number(row.sample_rate),
      channels: Number(row.channels),
      bpm: row.bpm === null || row.bpm === undefined ? null : Number(row.bpm),
      key_sig: row.key_sig ? String(row.key_sig) : null,
      peak_db: Number(row.peak_db),
      lufs: Number(row.lufs),
      tags: JSON.parse(String(row.tags_json || '[]')),
      kit_group: String(row.kit_group),
      waveform_peaks: JSON.parse(String(row.waveform_json || '[]')),
      spectral_centroid: Number(row.spectral_centroid),
      band_vector: JSON.parse(String(row.band_vector_json || '[]')),
      updated_at: String(row.updated_at),
    };
  }

  // ---- Plugin Snapshots ----

  savePluginSnapshot(input: Omit<PluginSnapshot, 'id' | 'created_at'>): PluginSnapshot {
    const snap: PluginSnapshot = {
      id: `psnap_${crypto.randomUUID().slice(0, 10)}`,
      ...input,
      created_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO plugin_snapshots (id, plugin_name, target_key, name, params_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        snap.id,
        snap.plugin_name,
        snap.target_key,
        snap.name,
        JSON.stringify(snap.params),
        snap.created_at
      );
    return snap;
  }

  getPluginSnapshot(id: string): PluginSnapshot | undefined {
    const row = this.db.prepare('SELECT * FROM plugin_snapshots WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return undefined;
    return {
      id: String(row.id),
      plugin_name: String(row.plugin_name),
      target_key: String(row.target_key),
      name: String(row.name),
      params: JSON.parse(String(row.params_json)),
      created_at: String(row.created_at),
    };
  }

  listPluginSnapshots(targetKey?: string): PluginSnapshot[] {
    const rows = (
      targetKey
        ? this.db
            .prepare(
              'SELECT * FROM plugin_snapshots WHERE target_key = ? ORDER BY created_at DESC'
            )
            .all(targetKey)
        : this.db.prepare('SELECT * FROM plugin_snapshots ORDER BY created_at DESC').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      plugin_name: String(row.plugin_name),
      target_key: String(row.target_key),
      name: String(row.name),
      params: JSON.parse(String(row.params_json)),
      created_at: String(row.created_at),
    }));
  }

  // ---- Arrangement Plans ----

  saveArrangementPlan(plan: ArrangementPlan): ArrangementPlan {
    this.db
      .prepare(
        `INSERT INTO arrangement_plans (id, name, sections_json, energy_curve_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           sections_json = excluded.sections_json,
           energy_curve_json = excluded.energy_curve_json,
           updated_at = excluded.updated_at`
      )
      .run(
        plan.id,
        plan.name,
        JSON.stringify(plan.sections),
        JSON.stringify(plan.energy_curve),
        plan.created_at,
        plan.updated_at
      );
    return plan;
  }

  listArrangementPlans(): ArrangementPlan[] {
    const rows = this.db
      .prepare('SELECT * FROM arrangement_plans ORDER BY updated_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      sections: JSON.parse(String(r.sections_json)),
      energy_curve: JSON.parse(String(r.energy_curve_json)),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }));
  }

  // ---- Spatial Renderer Sessions ----

  saveSpatialSession(session: SpatialSession): SpatialSession {
    this.db
      .prepare(
        `INSERT INTO spatial_sessions (id, name, session_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           session_json = excluded.session_json,
           updated_at = excluded.updated_at`
      )
      .run(session.id, session.name, JSON.stringify(session), session.updated_at);
    return session;
  }

  getSpatialSession(id: string): SpatialSession | undefined {
    const row = this.db
      .prepare('SELECT session_json FROM spatial_sessions WHERE id = ?')
      .get(id) as { session_json: string } | undefined;
    if (!row) return undefined;
    return JSON.parse(String(row.session_json)) as SpatialSession;
  }

  listSpatialSessions(): SpatialSession[] {
    const rows = this.db
      .prepare('SELECT session_json FROM spatial_sessions ORDER BY updated_at DESC')
      .all() as Array<{ session_json: string }>;
    return rows.map((r) => JSON.parse(String(r.session_json)) as SpatialSession);
  }
}

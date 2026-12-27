import crypto from 'node:crypto';
import type { BridgeManager } from '../bridge/bridge-manager.js';
import type { StudioStore } from '../persistence/store.js';
import type {
  ChangeOperation,
  ChangePlan,
  ChangePlanVerification,
  LockRule,
  PianoRollNote,
  SnapshotRecord,
} from '../shared/types.js';

/**
 * Non-destructive AI editing engine:
 *   Inspect -> Plan -> Preview -> Approve -> Apply -> Verify (-> Rollback)
 */
export class ChangePlanner {
  constructor(
    private readonly store: StudioStore,
    private readonly bridge: BridgeManager
  ) {}

  findConflicts(operations: ChangeOperation[]): ChangePlan['conflicts'] {
    const locks = this.store.listLocks();
    const conflicts: ChangePlan['conflicts'] = [];
    for (const op of operations) {
      for (const lock of locks) {
        if (this.matchesLock(op, lock)) {
          conflicts.push({
            op_id: op.id,
            lock_id: lock.id,
            reason: `Target ${op.target_label} is locked (${lock.target_type}:${lock.target_id}${lock.reason ? ` — ${lock.reason}` : ''})`,
          });
        }
      }
    }
    return conflicts;
  }

  private matchesLock(op: ChangeOperation, lock: LockRule): boolean {
    if (op.target_ref.type === lock.target_type && op.target_ref.id === lock.target_id) {
      if (!lock.region || op.target_ref.start === undefined) return true;
      const lStart = lock.region.start ?? 0;
      const lEnd = lock.region.end ?? Infinity;
      const oStart = op.target_ref.start ?? 0;
      const oEnd = op.target_ref.end ?? oStart;
      return oStart <= lEnd && oEnd >= lStart;
    }
    // Cross-match channel lock against step_region edits on same channel
    if (lock.target_type === 'channel' && op.target_ref.type === 'step_region' && op.target_ref.id === lock.target_id) {
      return true;
    }
    return false;
  }

  createPlan(
    title: string,
    operations: Array<Omit<ChangeOperation, 'id'> & { id?: string }>,
    description?: string
  ): ChangePlan {
    const now = new Date().toISOString();
    const normalized: ChangeOperation[] = operations.map((op, i) => ({
      ...op,
      id: op.id ?? `op_${i + 1}_${crypto.randomUUID().slice(0, 6)}`,
    }));
    const conflicts = this.findConflicts(normalized);
    const plan: ChangePlan = {
      id: `plan_${crypto.randomUUID().slice(0, 10)}`,
      title,
      description,
      status: conflicts.length > 0 ? 'conflict' : 'draft',
      operations: normalized,
      conflicts,
      before_snapshot_id: null,
      after_snapshot_id: null,
      verification: null,
      created_at: now,
      updated_at: now,
    };
    this.store.saveChangePlan(plan);
    this.bridge.emit('plan.updated', { plan_id: plan.id, status: plan.status, title: plan.title });
    return plan;
  }

  previewPlan(planId: string): { plan: ChangePlan; summary: string[] } | undefined {
    const plan = this.store.getChangePlan(planId);
    if (!plan) return undefined;
    // Re-evaluate conflicts against current locks
    plan.conflicts = this.findConflicts(plan.operations);
    if (plan.status === 'draft' && plan.conflicts.length > 0) {
      plan.status = 'conflict';
      this.store.saveChangePlan(plan);
    }
    const summary = plan.operations.map(
      (op) => `[${op.kind}] ${op.target_label}${op.after_summary ? ` -> ${op.after_summary}` : ''}`
    );
    return { plan, summary };
  }

  approvePlan(planId: string, overrideConflicts = false): ChangePlan {
    const plan = this.store.getChangePlan(planId);
    if (!plan) throw new Error(`Change plan ${planId} not found`);
    plan.conflicts = this.findConflicts(plan.operations);
    if (plan.conflicts.length > 0 && !overrideConflicts) {
      plan.status = 'conflict';
      this.store.saveChangePlan(plan);
      throw new Error(
        `Cannot approve plan with ${plan.conflicts.length} lock conflict(s): ${plan.conflicts.map((c) => c.reason).join('; ')}`
      );
    }
    plan.status = 'approved';
    plan.updated_at = new Date().toISOString();
    this.store.saveChangePlan(plan);
    this.bridge.emit('plan.updated', { plan_id: plan.id, status: plan.status, title: plan.title });
    return plan;
  }

  async createSnapshot(
    name: string,
    scope: SnapshotRecord['scope'] = 'project'
  ): Promise<SnapshotRecord> {
    const fullState = await this.bridge.getProjectState();
    const state: Record<string, unknown> =
      scope === 'mixer'
        ? { mixer_tracks: fullState.mixer_tracks, mixer_routing: fullState.mixer_routing }
        : scope === 'piano_roll'
          ? { piano_roll: fullState.piano_roll }
          : scope === 'pattern'
            ? { current_pattern: fullState.current_pattern, patterns: fullState.patterns }
            : (fullState as unknown as Record<string, unknown>);
    return this.store.saveSnapshot({
      name,
      scope,
      revision: fullState.revision,
      state,
    });
  }

  async applyPlan(
    planId: string,
    options: { autoApprove?: boolean; overrideConflicts?: boolean; rollbackOnFailure?: boolean } = {}
  ): Promise<ChangePlan> {
    const rollbackOnFailure = options.rollbackOnFailure ?? true;
    let plan = this.store.getChangePlan(planId);
    if (!plan) throw new Error(`Change plan ${planId} not found`);

    plan.conflicts = this.findConflicts(plan.operations);
    if (plan.conflicts.length > 0 && !options.overrideConflicts) {
      plan.status = 'conflict';
      plan.updated_at = new Date().toISOString();
      this.store.saveChangePlan(plan);
      throw new Error(`Plan blocked by ${plan.conflicts.length} lock conflict(s).`);
    }

    if (plan.status !== 'approved') {
      if (options.autoApprove) {
        plan = this.approvePlan(planId, options.overrideConflicts);
      } else {
        throw new Error(`Plan ${planId} must be approved before applying (current status: ${plan.status}).`);
      }
    }

    const revBefore = this.bridge.currentRevision;
    const beforeSnap = await this.createSnapshot(`Before: ${plan.title}`, 'project');
    plan.before_snapshot_id = beforeSnap.id;

    const checks: ChangePlanVerification['checks'] = [];
    const mismatches: string[] = [];

    for (const op of plan.operations) {
      const check = await this.executeAndVerifyOp(op);
      checks.push(check);
      if (!check.ok) {
        mismatches.push(`${op.target_label}: expected ${check.expected}, got ${check.actual}`);
      }
    }

    const verification: ChangePlanVerification = {
      verified: mismatches.length === 0,
      checked_at: new Date().toISOString(),
      checks,
      mismatches,
    };

    const afterSnap = await this.createSnapshot(`After: ${plan.title}`, 'project');
    plan.after_snapshot_id = afterSnap.id;
    plan.verification = verification;

    if (!verification.verified && rollbackOnFailure) {
      await this.restoreSnapshot(beforeSnap.id);
      plan.status = 'rolled_back';
    } else {
      plan.status = verification.verified ? 'applied' : 'failed';
    }
    plan.updated_at = new Date().toISOString();
    this.store.saveChangePlan(plan);

    this.store.appendHistory({
      plan_id: plan.id,
      action: !verification.verified && rollbackOnFailure ? 'apply_plan_auto_rollback' : 'apply_plan',
      summary: `${plan.title} (${plan.operations.length} op(s), verified=${verification.verified}, status=${plan.status})`,
      revision_before: revBefore,
      revision_after: this.bridge.currentRevision,
      reversible: true,
    });
    this.bridge.emit('plan.updated', {
      plan_id: plan.id,
      status: plan.status,
      verified: verification.verified,
    });
    return plan;
  }

  private async executeAndVerifyOp(
    op: ChangeOperation
  ): Promise<{ op_id: string; ok: boolean; expected: string; actual: string }> {
    const p = op.params;
    switch (op.kind) {
      case 'set_step_sequence': {
        const channel = Number(p.channel ?? 0);
        const pattern = Array.isArray(p.pattern) ? p.pattern.map(Boolean) : [];
        await this.bridge.sendCommand('channels.setStepSequence', { channel, pattern });
        const verify = await this.bridge.sendCommand('channels.getStepSequence', {
          channel,
          steps: pattern.length,
        });
        const actualSeq = Array.isArray(verify.sequence) ? verify.sequence.map(Boolean) : [];
        const match =
          actualSeq.length === pattern.length && actualSeq.every((v, i) => v === pattern[i]);
        return {
          op_id: op.id,
          ok: match,
          expected: `${pattern.filter(Boolean).length}/${pattern.length} steps`,
          actual: `${actualSeq.filter(Boolean).length}/${actualSeq.length} steps`,
        };
      }
      case 'set_grid_bit': {
        const channel = Number(p.channel ?? 0);
        const position = Number(p.position ?? 0);
        const value = Boolean(p.value);
        await this.bridge.sendCommand('channels.setGridBit', { channel, position, value });
        const verify = await this.bridge.sendCommand('channels.getGridBit', { channel, position });
        return {
          op_id: op.id,
          ok: Boolean(verify.value) === value,
          expected: String(value),
          actual: String(Boolean(verify.value)),
        };
      }
      case 'set_step_param': {
        const channel = Number(p.channel ?? 0);
        const step = Number(p.step ?? 0);
        const param = String(p.param ?? 'velocity');
        const value = Number(p.value ?? 100);
        await this.bridge.sendCommand('channels.setStepParam', { channel, step, param, value });
        const verify = await this.bridge.sendCommand('channels.getStepParam', { channel, step, param });
        return {
          op_id: op.id,
          ok: Number(verify.value) === value,
          expected: String(value),
          actual: String(verify.value),
        };
      }
      case 'replace_piano_roll': {
        const notes = (Array.isArray(p.notes) ? p.notes : []) as PianoRollNote[];
        const res = await this.bridge.executePianoRoll([{ action: 'replace_notes', notes }]);
        return {
          op_id: op.id,
          ok: res.verified,
          expected: `${notes.length} notes`,
          actual: `${res.note_count ?? '?'} notes (verified=${res.verified})`,
        };
      }
      case 'add_piano_roll_notes': {
        const notes = (Array.isArray(p.notes) ? p.notes : []) as PianoRollNote[];
        const res = await this.bridge.executePianoRoll([{ action: 'add_notes', notes }]);
        return {
          op_id: op.id,
          ok: res.verified,
          expected: `+${notes.length} notes`,
          actual: `+${res.notes_added ?? '?'} notes (verified=${res.verified})`,
        };
      }
      case 'set_mixer_volume': {
        const track = Number(p.track ?? 0);
        const volume = Number(p.volume ?? 0.8);
        const res = await this.bridge.sendCommand('mixer.setTrackVolume', { track, volume });
        const actual = Number(res.volume ?? -1);
        return {
          op_id: op.id,
          ok: Math.abs(actual - volume) < 0.02,
          expected: volume.toFixed(3),
          actual: actual.toFixed(3),
        };
      }
      case 'set_mixer_pan': {
        const track = Number(p.track ?? 0);
        const pan = Number(p.pan ?? 0);
        const res = await this.bridge.sendCommand('mixer.setTrackPan', { track, pan });
        const actual = Number(res.pan ?? 99);
        return {
          op_id: op.id,
          ok: Math.abs(actual - pan) < 0.02,
          expected: pan.toFixed(2),
          actual: actual.toFixed(2),
        };
      }
      case 'set_mixer_mute': {
        const track = Number(p.track ?? 0);
        const muted = Boolean(p.muted);
        const res = await this.bridge.sendCommand('mixer.muteTrack', { track, muted });
        return {
          op_id: op.id,
          ok: Boolean(res.is_muted) === muted,
          expected: String(muted),
          actual: String(Boolean(res.is_muted)),
        };
      }
      case 'set_mixer_stereo_sep': {
        const track = Number(p.track ?? 0);
        const separation = Number(p.separation ?? 0);
        const res = await this.bridge.sendCommand('mixer.setStereoSep', { track, separation });
        return {
          op_id: op.id,
          ok: Math.abs(Number(res.separation ?? 99) - separation) < 0.02,
          expected: separation.toFixed(2),
          actual: Number(res.separation ?? 99).toFixed(2),
        };
      }
      case 'set_mixer_routing': {
        const source = Number(p.source ?? 1);
        const dest = Number(p.dest ?? 0);
        const active = Boolean(p.active ?? true);
        const level = p.level !== undefined ? Number(p.level) : 1.0;
        const res = await this.bridge.sendCommand('mixer.setRouting', {
          source,
          dest,
          active,
          level,
        });
        const actualActive = Boolean(res.active);
        const levelOk = res.level === undefined || Math.abs(Number(res.level) - level) < 0.03;
        return {
          op_id: op.id,
          ok: Boolean(res.success) && actualActive === active && levelOk,
          expected: `${source}->${dest} active=${active} level=${level.toFixed(2)}`,
          actual: res.success
            ? `${source}->${dest} active=${actualActive} level=${res.level !== undefined ? Number(res.level).toFixed(2) : '?'}`
            : String(res.error ?? 'routing failed'),
        };
      }
      case 'set_plugin_param': {
        const plugin_index = Number(p.plugin_index ?? 0);
        const slot_index = Number(p.slot_index ?? -1);
        const param_index = Number(p.param_index ?? 0);
        const value = Number(p.value ?? 0.5);
        const res = await this.bridge.sendCommand('plugins.setParamValue', {
          plugin_index,
          slot_index,
          param_index,
          value,
        });
        const actual = Number(res.value ?? -1);
        return {
          op_id: op.id,
          ok: Math.abs(actual - value) < 0.02,
          expected: value.toFixed(3),
          actual: actual.toFixed(3),
        };
      }
      case 'clone_pattern': {
        const index = Number(p.index ?? 1);
        const res = await this.bridge.sendCommand('patterns.clone', { index, name: p.name });
        return {
          op_id: op.id,
          ok: Boolean(res.success && res.new_index),
          expected: `clone pattern ${index}`,
          actual: res.success ? `new pattern ${String(res.new_index)}` : String(res.error),
        };
      }
      case 'select_pattern': {
        const index = Number(p.index ?? 1);
        const res = await this.bridge.sendCommand('patterns.select', { index });
        return {
          op_id: op.id,
          ok: Number(res.index) === index,
          expected: `pattern ${index}`,
          actual: `pattern ${String(res.index)}`,
        };
      }
      case 'set_pattern_meta': {
        const res = await this.bridge.sendCommand('patterns.set', p);
        return {
          op_id: op.id,
          ok: Boolean(res.success),
          expected: String(p.name ?? ''),
          actual: String(res.name ?? res.error ?? ''),
        };
      }
      case 'set_channel_volume': {
        const res = await this.bridge.sendCommand('channels.setVolume', p);
        const expected = Number(p.volume ?? 0.8);
        const actual = Number(res.volume ?? -1);
        return {
          op_id: op.id,
          ok: Math.abs(actual - expected) < 0.02,
          expected: expected.toFixed(3),
          actual: actual.toFixed(3),
        };
      }
      case 'set_channel_pan': {
        const res = await this.bridge.sendCommand('channels.setPan', p);
        const expected = Number(p.pan ?? 0);
        const actual = Number(res.pan ?? 99);
        return {
          op_id: op.id,
          ok: Math.abs(actual - expected) < 0.02,
          expected: expected.toFixed(2),
          actual: actual.toFixed(2),
        };
      }
      case 'set_channel_mute': {
        const res = await this.bridge.sendCommand('channels.mute', p);
        return {
          op_id: op.id,
          ok: Boolean(res.is_muted) === Boolean(p.muted),
          expected: String(Boolean(p.muted)),
          actual: String(Boolean(res.is_muted)),
        };
      }
      case 'route_channel': {
        const res = await this.bridge.sendCommand('channels.routeToMixer', p);
        return {
          op_id: op.id,
          ok: Number(res.mixer_track) === Number(p.mixer_track),
          expected: String(p.mixer_track),
          actual: String(res.mixer_track),
        };
      }
      default:
        return { op_id: op.id, ok: false, expected: 'supported op', actual: op.kind };
    }
  }

  async rollbackPlan(planId: string): Promise<{ plan: ChangePlan; restored: boolean }> {
    const plan = this.store.getChangePlan(planId);
    if (!plan) throw new Error(`Change plan ${planId} not found`);
    if (!plan.before_snapshot_id) {
      throw new Error(`Plan ${planId} has no before-snapshot to roll back to.`);
    }
    const ok = await this.restoreSnapshot(plan.before_snapshot_id);
    plan.status = 'rolled_back';
    plan.updated_at = new Date().toISOString();
    this.store.saveChangePlan(plan);
    this.bridge.emit('plan.updated', { plan_id: plan.id, status: plan.status });
    return { plan, restored: ok };
  }

  async restoreSnapshot(snapshotId: string): Promise<boolean> {
    const snap = this.store.getSnapshot(snapshotId);
    if (!snap) throw new Error(`Snapshot ${snapshotId} not found`);
    const revBefore = this.bridge.currentRevision;
    const state = snap.state as {
      mixer_tracks?: Array<{ index: number; volume: number; pan: number; is_muted: boolean; stereo_separation: number }>;
      mixer_routing?: Array<{ source: number; dest: number; level: number; active: boolean }>;
      patterns?: Array<{ index: number; is_current: boolean; grid: Array<{ channel: number; steps: boolean[] }> }>;
      current_pattern?: number;
      piano_roll?: { notes: PianoRollNote[] };
    };

    if (Array.isArray(state.mixer_tracks)) {
      for (const t of state.mixer_tracks) {
        await this.bridge.sendCommand('mixer.setTrackVolume', { track: t.index, volume: t.volume });
        await this.bridge.sendCommand('mixer.setTrackPan', { track: t.index, pan: t.pan });
        await this.bridge.sendCommand('mixer.muteTrack', { track: t.index, muted: t.is_muted });
        await this.bridge.sendCommand('mixer.setStereoSep', { track: t.index, separation: t.stereo_separation });
      }
    }

    if (Array.isArray(state.mixer_routing)) {
      const snapKeySet = new Set(state.mixer_routing.map((e) => `${e.source}:${e.dest}`));
      const currentRes = await this.bridge.sendCommand('mixer.getRouting');
      const currentEdges = Array.isArray(currentRes.edges)
        ? (currentRes.edges as Array<{ source: number; dest: number; level: number; active: boolean }>)
        : [];
      for (const edge of currentEdges) {
        if (edge.active && !snapKeySet.has(`${edge.source}:${edge.dest}`)) {
          await this.bridge.sendCommand('mixer.setRouting', {
            source: edge.source,
            dest: edge.dest,
            active: false,
            level: 0,
          });
        }
      }
      for (const edge of state.mixer_routing) {
        await this.bridge.sendCommand('mixer.setRouting', {
          source: edge.source,
          dest: edge.dest,
          active: edge.active,
          level: edge.level,
        });
      }
    }

    if (Array.isArray(state.patterns)) {
      const curPat = state.patterns.find((p) => p.index === state.current_pattern) ?? state.patterns[0];
      if (curPat) {
        await this.bridge.sendCommand('patterns.select', { index: curPat.index });
        for (const row of curPat.grid ?? []) {
          await this.bridge.sendCommand('channels.setStepSequence', {
            channel: row.channel,
            pattern: row.steps,
          });
        }
      }
    }

    if (state.piano_roll?.notes) {
      await this.bridge.executePianoRoll([{ action: 'replace_notes', notes: state.piano_roll.notes }]);
    }

    this.store.appendHistory({
      plan_id: null,
      action: 'restore_snapshot',
      summary: `Restored snapshot "${snap.name}" (${snap.id})`,
      revision_before: revBefore,
      revision_after: this.bridge.currentRevision,
      reversible: false,
    });
    return true;
  }
}

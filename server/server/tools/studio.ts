import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { analyzeNotes } from '../../engines/music-theory.js';
import { ChangeOperationSchema, LockTargetTypeSchema, WorkspaceNameSchema } from '../../shared/schemas.js';
import type { ChangeOperation, ProjectInsight } from '../../shared/types.js';
import type { StudioContext } from '../context.js';
import { errResult, okResult } from '../context.js';
import { APP_RESOURCE_URI } from '../resources.js';

const PANE_META = {
  ui: { resourceUri: APP_RESOURCE_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'FL Producer Studio', hideFloatingComposer: true },
      { type: 'global', title: 'FL Producer Studio' },
    ],
  },
};

const INLINE_META = {
  ui: { resourceUri: APP_RESOURCE_URI },
};

async function buildCompactStudioState(ctx: StudioContext, workspace: string) {
  const state = await ctx.bridge.getProjectState();
  return {
    workspace,
    title: state.title,
    mode: state.mode,
    revision: state.revision,
    key_root: state.key_root,
    scale: state.scale,
    transport: state.transport,
    current_pattern: state.current_pattern,
    channel_count: state.channels.length,
    mixer_track_count: state.mixer_tracks.length,
    pattern_count: state.patterns.length,
    note_count: state.piano_roll.noteCount,
    active_locks: ctx.store.listLocks().length,
    pending_plans: ctx.store.listChangePlans(10).filter((p) => p.status !== 'applied' && p.status !== 'rolled_back').length,
    standalone_ui_url: ctx.standaloneUi?.url ?? null,
  };
}

export function registerStudioTools(server: McpServer, ctx: StudioContext): void {
  // Primary MCP App entrypoint (aux_pane + global + inline)
  server.registerTool(
    'open_producer_studio',
    {
      title: 'FL Producer Studio',
      description: 'Open the full interactive FL Studio Producer Studio MCP App (Pattern Lab, Piano Roll, Intelligent Mixer, Sound Design, Arrangement, Spatial Renderer, Sample Browser).',
      inputSchema: z.object({
        workspace: WorkspaceNameSchema.optional().default('dashboard'),
      }),
      outputSchema: z.object({
        workspace: z.string(),
        title: z.string(),
        mode: z.enum(['live', 'simulator']),
        revision: z.number(),
        key_root: z.string(),
        scale: z.string(),
        current_pattern: z.number(),
        channel_count: z.number(),
        mixer_track_count: z.number(),
        pattern_count: z.number(),
        note_count: z.number(),
        active_locks: z.number(),
        pending_plans: z.number(),
        standalone_ui_url: z.string().nullable(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      _meta: PANE_META,
    },
    async ({ workspace }) => {
      const compact = await buildCompactStudioState(ctx, workspace ?? 'dashboard');
      return okResult(
        `Opened FL Producer Studio (${compact.workspace}) — "${compact.title}" [${compact.mode}, ${compact.transport.tempo} BPM, ${compact.channel_count} ch, ${compact.note_count} notes].`,
        compact
      );
    }
  );

  // Focused inline workspace openers
  const openers: Array<{ name: string; title: string; workspace: z.infer<typeof WorkspaceNameSchema>; desc: string }> = [
    { name: 'open_pattern_lab', title: 'Open Pattern Lab', workspace: 'pattern-lab', desc: 'Open interactive Pattern Lab with step sequencer, locking, and A/B variation diffing.' },
    { name: 'open_piano_roll', title: 'Open Interactive Piano Roll', workspace: 'piano-roll', desc: 'Open interactive Canvas Piano Roll with scale shading, AI ghost notes, and harmony tools.' },
    { name: 'open_mixer', title: 'Open Intelligent Mixer', workspace: 'mixer', desc: 'Open interactive Mixer with faders, meters, routing matrix, snapshots, and audio analysis.' },
    { name: 'open_sound_design', title: 'Open Sound Design Studio', workspace: 'sound-design', desc: 'Open Plugin & Sound Design Studio with parameter search, macros, morphing, and 4 variations.' },
    { name: 'open_arrangement', title: 'Open Arrangement Studio', workspace: 'arrangement', desc: 'Open Arrangement Studio timeline, energy curve, density matrix, and section planner.' },
    { name: 'open_spatial_renderer', title: 'Open Spatial Renderer', workspace: 'spatial-renderer', desc: 'Open Dolby Atmos-compatible 3D Spatial Renderer with Room View, HRTF binaural auditioning, VST3 panner binding, loudness compliance, and ADM BWF export.' },
    { name: 'open_sample_browser', title: 'Open Sample Browser', workspace: 'samples', desc: 'Open local Sample Browser with waveforms, auditioning, duplicate/similarity search, and exports.' },
  ];

  for (const op of openers) {
    server.registerTool(
      op.name,
      {
        title: op.title,
        description: op.desc,
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        _meta: INLINE_META,
      },
      async () => {
        const compact = await buildCompactStudioState(ctx, op.workspace);
        return okResult(`Opened ${op.title} for "${compact.title}" (${compact.mode}).`, compact);
      }
    );
  }

  // ---- Non-destructive Change Planning (Inspect -> Plan -> Preview -> Approve -> Apply -> Verify) ----

  server.registerTool(
    'fl_plan_change',
    {
      title: 'Plan Non-Destructive Change',
      description: 'Stage one or more musical or mixer operations as a reviewable Change Plan with automatic lock-conflict detection.',
      inputSchema: z.object({
        title: z.string().min(1).max(120),
        description: z.string().max(400).optional(),
        operations: z.array(ChangeOperationSchema).min(1).max(64),
      }),
      outputSchema: z.object({ plan: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ title, description, operations }) => {
      const plan = ctx.planner.createPlan(title, operations as ChangeOperation[], description);
      return okResult(
        `Created plan "${plan.title}" (${plan.id}, status=${plan.status}, ${plan.operations.length} op(s), ${plan.conflicts.length} conflict(s)).`,
        { plan: plan as unknown as Record<string, unknown> }
      );
    }
  );

  server.registerTool(
    'fl_preview_plan',
    {
      title: 'Preview Change Plan',
      description: 'Inspect planned operations, diff summaries, and lock conflicts before approving.',
      inputSchema: z.object({ plan_id: z.string().min(1) }),
      outputSchema: z.object({
        plan: z.record(z.string(), z.unknown()),
        summary: z.array(z.string()),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ plan_id }) => {
      const res = ctx.planner.previewPlan(plan_id);
      if (!res) return errResult(`Change plan ${plan_id} not found.`);
      return okResult(res.summary.join('\n') || 'Empty plan.', {
        plan: res.plan as unknown as Record<string, unknown>,
        summary: res.summary,
      });
    }
  );

  server.registerTool(
    'fl_approve_plan',
    {
      title: 'Approve Change Plan',
      description: 'Approve a draft Change Plan for application (refuses lock conflicts unless explicitly overridden).',
      inputSchema: z.object({
        plan_id: z.string().min(1),
        override_conflicts: z.boolean().optional().default(false),
      }),
      outputSchema: z.object({ plan: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ plan_id, override_conflicts }) => {
      try {
        const plan = ctx.planner.approvePlan(plan_id, override_conflicts);
        return okResult(`Approved plan "${plan.title}" (${plan.id}).`, {
          plan: plan as unknown as Record<string, unknown>,
        });
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_apply_plan',
    {
      title: 'Apply Change Plan',
      description: 'Create a before-snapshot, apply an approved Change Plan, and verify live state readback.',
      inputSchema: z.object({
        plan_id: z.string().min(1),
        auto_approve: z.boolean().optional().default(false),
        override_conflicts: z.boolean().optional().default(false),
      }),
      outputSchema: z.object({ plan: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ plan_id, auto_approve, override_conflicts }) => {
      try {
        const plan = await ctx.planner.applyPlan(plan_id, {
          autoApprove: auto_approve,
          overrideConflicts: override_conflicts,
        });
        return okResult(
          `Applied plan "${plan.title}" — status=${plan.status}, verified=${plan.verification?.verified ?? false}.`,
          { plan: plan as unknown as Record<string, unknown> }
        );
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_rollback_plan',
    {
      title: 'Rollback Change Plan',
      description: 'Revert an applied Change Plan by restoring its saved before-snapshot.',
      inputSchema: z.object({ plan_id: z.string().min(1) }),
      outputSchema: z.object({
        restored: z.boolean(),
        plan: z.record(z.string(), z.unknown()),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ plan_id }) => {
      try {
        const res = await ctx.planner.rollbackPlan(plan_id);
        return okResult(`Rolled back plan "${res.plan.title}" (restored=${res.restored}).`, {
          restored: res.restored,
          plan: res.plan as unknown as Record<string, unknown>,
        });
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  // ---- Locks ----
  server.registerTool(
    'fl_set_lock',
    {
      title: 'Set or Remove Protection Lock',
      description: 'Protect a channel, mixer track, pattern, or step/note region from AI modifications.',
      inputSchema: z.object({
        target_type: LockTargetTypeSchema,
        target_id: z.string().min(1).max(100),
        locked: z.boolean().default(true),
        start: z.number().optional(),
        end: z.number().optional(),
        reason: z.string().max(200).optional(),
      }),
      outputSchema: z.object({
        locked: z.boolean(),
        locks: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ target_type, target_id, locked, start, end, reason }) => {
      if (locked) {
        ctx.store.setLock({
          target_type,
          target_id,
          region: start !== undefined || end !== undefined ? { start, end } : undefined,
          reason,
        });
      } else {
        ctx.store.removeLock(target_id, target_type);
      }
      const locks = ctx.store.listLocks();
      return okResult(
        `${locked ? 'Locked' : 'Unlocked'} ${target_type}:${target_id} (${locks.length} active lock(s)).`,
        { locked, locks: locks as unknown as Array<Record<string, unknown>> }
      );
    }
  );

  server.registerTool(
    'fl_list_locks',
    {
      title: 'List Protection Locks',
      description: 'List all active channel, track, pattern, and region locks.',
      inputSchema: z.object({}),
      outputSchema: z.object({ locks: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const locks = ctx.store.listLocks();
      return okResult(`${locks.length} active lock(s).`, {
        locks: locks as unknown as Array<Record<string, unknown>>,
      });
    }
  );

  // ---- Snapshots ----
  server.registerTool(
    'fl_create_snapshot',
    {
      title: 'Create Snapshot Checkpoint',
      description: 'Save a named snapshot of exposed FL Studio state (project, mixer, pattern, or piano_roll) to SQLite.',
      inputSchema: z.object({
        name: z.string().min(1).max(100),
        scope: z.enum(['project', 'mixer', 'pattern', 'piano_roll']).optional().default('project'),
      }),
      outputSchema: z.object({
        id: z.string(),
        name: z.string(),
        scope: z.string(),
        revision: z.number(),
        created_at: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ name, scope }) => {
      const snap = await ctx.planner.createSnapshot(name, scope);
      return okResult(`Created ${scope} snapshot "${snap.name}" (${snap.id}).`, {
        id: snap.id,
        name: snap.name,
        scope: snap.scope,
        revision: snap.revision,
        created_at: snap.created_at,
      });
    }
  );

  server.registerTool(
    'fl_list_snapshots',
    {
      title: 'List Snapshots',
      description: 'List saved project, mixer, pattern, and Piano Roll snapshots.',
      inputSchema: z.object({}),
      outputSchema: z.object({ snapshots: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const snapshots = ctx.store.listSnapshots(50).map((s) => ({
        id: s.id,
        name: s.name,
        scope: s.scope,
        revision: s.revision,
        created_at: s.created_at,
      }));
      return okResult(`Found ${snapshots.length} snapshot(s).`, { snapshots });
    }
  );

  server.registerTool(
    'fl_restore_snapshot',
    {
      title: 'Restore Snapshot',
      description: 'Restore exposed FL Studio state from a saved SQLite snapshot.',
      inputSchema: z.object({ snapshot_id: z.string().min(1) }),
      outputSchema: z.object({ restored: z.boolean(), snapshot_id: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ snapshot_id }) => {
      try {
        const restored = await ctx.planner.restoreSnapshot(snapshot_id);
        return okResult(`Restored snapshot ${snapshot_id}.`, { restored, snapshot_id });
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  // ---- Project Intelligence & Producer Memory ----
  server.registerTool(
    'fl_project_intelligence',
    {
      title: 'Project Intelligence Summary',
      description: 'Synthesize active project state, harmony, instrument roles, health warnings, history, locks, and next steps.',
      inputSchema: z.object({}),
      outputSchema: z.object({ insight: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const state = await ctx.bridge.getProjectState();
      const harmony = analyzeNotes(state.piano_roll.notes);
      const warnings: string[] = [];
      if (harmony.overlaps.length > 0) warnings.push(`${harmony.overlaps.length} overlapping/duplicate note(s) detected.`);
      if (harmony.out_of_scale_notes.length > 0) warnings.push(`${harmony.out_of_scale_notes.length} note(s) sit outside ${harmony.detected_key} ${harmony.detected_scale}.`);
      for (const t of state.mixer_tracks) {
        if (t.volume > 1.0) warnings.push(`Mixer "${t.name}" is above unity (${t.volume_db} dB).`);
      }
      const unrouted = state.channels.filter((c) => c.target_fx_track === 0);
      if (unrouted.length > 0) warnings.push(`${unrouted.length} channel(s) route straight to Master.`);
      const insight: ProjectInsight = {
        project_title: state.title,
        mode: state.mode,
        revision: state.revision,
        tempo: state.transport.tempo,
        detected_key: harmony.detected_key,
        detected_scale: harmony.detected_scale,
        summary: `"${state.title}" at ${state.transport.tempo} BPM in ${harmony.detected_key} ${harmony.detected_scale} (${state.channels.length} channels, ${state.patterns.length} patterns, ${state.piano_roll.noteCount} notes).`,
        instrument_roles: state.channels.map((c) => ({
          channel: c.index,
          name: c.name,
          role: c.role ?? 'other',
          mixer_track: c.target_fx_track,
        })),
        health_warnings: warnings,
        next_steps: [
          'Generate A/B drum variations in Pattern Lab with Kick & Snare locked.',
          'Review Piano Roll harmony and audition ghost-note reharmonizations.',
          warnings.length > 0 ? `Address ${warnings.length} health warning(s) above.` : 'Run audio analysis on an exported bounce to verify LUFS & spectrum.',
        ],
        recent_history: ctx.store.listHistory(10),
        active_locks: ctx.store.listLocks(),
        notes: ctx.store.listProjectNotes(state.title, 10),
      };
      return okResult(insight.summary, { insight: insight as unknown as Record<string, unknown> });
    }
  );

  server.registerTool(
    'fl_producer_memory_get',
    {
      title: 'Read Producer Memory',
      description: 'Retrieve locally stored producer preferences (favorite plugins, kits, conventions, templates).',
      inputSchema: z.object({
        scope: z.string().optional(),
        key: z.string().optional(),
      }),
      outputSchema: z.object({ entries: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ scope, key }) => {
      const entries = ctx.store.getMemory(scope, key);
      return okResult(`Found ${entries.length} producer memory entry(ies).`, {
        entries: entries as unknown as Array<Record<string, unknown>>,
      });
    }
  );

  server.registerTool(
    'fl_producer_memory_set',
    {
      title: 'Save Producer Memory',
      description: 'Persist a user- or project-scoped producer preference into SQLite.',
      inputSchema: z.object({
        scope: z.string().min(1).max(120).default('user'),
        key: z.string().min(1).max(120),
        value: z.unknown(),
      }),
      outputSchema: z.object({ entry: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ scope, key, value }) => {
      const entry = ctx.store.setMemory(scope, key, value);
      return okResult(`Saved memory [${scope}] ${key}.`, { entry: entry as unknown as Record<string, unknown> });
    }
  );

  server.registerTool(
    'fl_add_project_note',
    {
      title: 'Add Project Decision Note',
      description: 'Log a session note, production decision, or TODO attached to the active project.',
      inputSchema: z.object({
        category: z.enum(['decision', 'todo', 'mix_note', 'idea', 'session']).default('session'),
        content: z.string().min(1).max(1000),
      }),
      outputSchema: z.object({ note: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ category, content }) => {
      const title = ctx.bridge.getStatus().project_title;
      const note = ctx.store.addProjectNote(title, category, content);
      return okResult(`Added ${category} note to "${title}".`, { note: note as unknown as Record<string, unknown> });
    }
  );
}

import crypto from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import {
  analyzeAudioFile,
  analyzeVocalFile,
  analyzeVocalMetrics,
  analyzeVocalVsInstrumentalMasking,
  analyzeWavData,
  parseWavBuffer,
  synthesizeTestWav,
} from '../../engines/audio-analysis.js';
import { GEMINI_MODEL_RE, analyzeAudioWithGemini } from '../../engines/gemini-audio.js';
import { createVocalArrangementPlan, createVocalChainPlan } from './arrangement.js';
import {
  analyzeNotes,
  detectOverlaps,
  generateCounterMelody,
  generateHarmony,
  reharmonizeKeepingRhythm,
} from '../../engines/music-theory.js';
import { resolveDefaultSamplesDir } from '../../engines/sample-library.js';
import { developMotif, generatePatternVariations, humanizeNotes, quantizeNotes } from '../../engines/variation-engine.js';
import { assertAllowedPath } from '../../shared/path-guard.js';
import type { ArrangementPlan, ChangeOperation, PianoRollNote } from '../../shared/types.js';
import type { StudioContext } from '../context.js';
import { errResult, okResult } from '../context.js';

const APP_ONLY = { ui: { visibility: ['app'] as Array<'app' | 'model'> } };

export class ActionValidationError extends Error {
  readonly code = 'ACTION_VALIDATION_FAILED';
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'ActionValidationError';
  }
}

const RecordParams = z.record(z.string(), z.unknown());

const ACTION_SCHEMAS: Record<string, z.ZodTypeAny> = {
  get_full_state: z.object({}),
  transport: z.object({
    cmd: z.enum(['play', 'stop', 'record', 'loop_mode', 'status']).optional().default('status'),
    mode: z.enum(['pattern', 'song']).optional(),
  }),
  set_grid_bit: z.object({
    channel: z.number().int().min(0),
    position: z.number().int().min(0),
    value: z.boolean().optional(),
    velocity: z.number().optional(),
  }).passthrough(),
  set_step_param: z.object({
    channel: z.number().int().min(0),
    step: z.number().int().min(0),
    param: z.string().min(1),
    value: z.number(),
  }).passthrough(),
  set_step_sequence: z.object({
    channel: z.number().int().min(0),
    pattern: z.array(z.boolean()),
  }).passthrough(),
  select_pattern: z.object({ index: z.number().int().min(1) }).passthrough(),
  clone_pattern: z.object({
    index: z.number().int().min(1),
    name: z.string().optional(),
  }).passthrough(),
  set_pattern: z.object({
    index: z.number().int().min(1).optional(),
    name: z.string().optional(),
    color: z.string().optional(),
    length: z.number().int().min(1).max(64).optional(),
  }).passthrough(),
  generate_pattern_variations: z.object({
    lockedChannels: z.array(z.number().int().min(0)).optional().default([]),
    lockedSteps: z.array(z.number().int().min(0)).optional().default([]),
    energy: z.number().min(0).max(1).optional().default(0.72),
    complexity: z.number().min(0).max(1).optional().default(0.55),
    swing: z.number().min(0).max(1).optional().default(0.15),
    humanize: z.number().min(0).max(1).optional().default(0.2),
    count: z.number().int().min(1).max(8).optional().default(3),
    seed: z.number().int().optional().default(4201),
  }),
  set_mixer: z.object({
    field: z.enum(['volume', 'pan', 'mute', 'solo', 'arm', 'stereo_sep', 'routing']).optional().default('volume'),
    track: z.number().int().min(0).optional().default(0),
    value: z.unknown().optional(),
  }).passthrough(),
  group_adjust_mixer: z.object({
    tracks: z.array(z.number().int().min(0)),
    delta: z.number().min(-1.25).max(1.25),
  }),
  set_plugin_param: z.object({
    plugin_index: z.number().int().min(0).optional(),
    slot_index: z.number().int().min(-1).optional(),
    param_index: z.number().int().min(0).optional(),
    value: z.number().min(0).max(1).optional(),
  }).passthrough(),
  plugin_preset: z.object({
    dir: z.enum(['prev', 'next']).optional().default('next'),
  }).passthrough(),
  save_plugin_snapshot: z.object({
    plugin_index: z.number().int().min(0).optional().default(0),
    slot_index: z.number().int().min(-1).optional().default(-1),
    name: z.string().min(1).max(120).optional(),
  }),
  morph_plugin_snapshots: z.object({
    a_id: z.string().min(1),
    b_id: z.string().min(1),
    amount: z.number().min(0).max(1).optional().default(0.5),
  }),
  randomize_plugin: z.object({
    plugin_index: z.number().int().min(0).optional().default(0),
    slot_index: z.number().int().min(-1).optional().default(-1),
    amount: z.number().min(0).max(1).optional().default(0.12),
  }),
  generate_synth_variations: z.object({
    plugin_index: z.number().int().min(0).optional().default(7),
    slot_index: z.number().int().min(-1).optional().default(-1),
    direction: z.enum(['warmer', 'brighter', 'aggressive', 'ambient']).optional().default('warmer'),
  }),
  apply_piano_roll: z.object({
    notes: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  }),
  piano_roll_transform: z.object({
    notes: z.array(z.record(z.string(), z.unknown())).optional(),
    kind: z.enum(['reharmonize', 'harmony', 'counter', 'quantize', 'humanize', 'inversion', 'retrograde', 'overlaps', 'analyze']).optional().default('reharmonize'),
    root: z.string().min(1).max(4).optional().default('A'),
    scale: z.string().min(1).max(32).optional().default('minor'),
  }),
  set_lock: z.object({
    target_type: z.enum(['channel', 'mixer_track', 'pattern', 'step_region', 'note_region']),
    target_id: z.union([z.string().min(1), z.number()]),
    locked: z.boolean().optional().default(true),
    reason: z.string().max(200).optional(),
  }),
  create_snapshot: z.object({
    name: z.string().min(1).max(120).optional(),
    scope: z.enum(['project', 'mixer', 'pattern', 'piano_roll']).optional().default('project'),
  }),
  restore_snapshot: z.object({ snapshot_id: z.string().min(1) }),
  plan_create: z.object({
    title: z.string().min(1).max(160).optional(),
    description: z.string().max(500).optional(),
    operations: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  }),
  plan_approve: z.object({
    plan_id: z.string().min(1),
    override_conflicts: z.boolean().optional().default(false),
  }),
  plan_apply: z.object({
    plan_id: z.string().min(1),
    auto_approve: z.boolean().optional().default(false),
  }),
  plan_rollback: z.object({ plan_id: z.string().min(1) }),
  save_memory: z.object({
    scope: z.string().min(1).max(80).optional().default('user'),
    key: z.string().min(1).max(80),
    value: z.unknown(),
  }),
  add_note: z.object({
    category: z.enum(['decision', 'todo', 'mix_note', 'idea', 'session']).optional().default('session'),
    content: z.string().min(1).max(2000),
  }),
  save_arrangement: z.object({
    id: z.string().min(1).optional(),
    name: z.string().min(1).max(120).optional(),
    sections: z.array(z.record(z.string(), z.unknown())).optional().default([]),
    energy_curve: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  }),
  scan_samples: z.object({
    directory: z.string().min(1).optional(),
    seed_starter_kit: z.boolean().optional().default(true),
  }),
  get_sample_audio: z.object({ sample_id: z.string().min(1) }),
  find_duplicates: z.object({}),
  find_similar: z.object({ sample_id: z.string().min(1) }),
  process_sample: z.object({
    sample_id: z.string().min(1),
    trim_threshold_db: z.number().min(-80).max(-10).optional(),
    normalize_peak_db: z.number().min(-24).max(0).optional(),
  }),
  tag_sample: z.object({
    sample_id: z.string().min(1),
    tags: z.array(z.string().min(1).max(40)).max(20).optional().default([]),
    kit_group: z.string().max(40).optional(),
  }),
  analyze_mix_demo: z.object({ file_path: z.string().min(1).optional() }),
  start_task: RecordParams,
  cancel_task: z.object({ task_id: z.string().min(1) }),
  create_handoff: z.object({ state: RecordParams.optional().default({}) }),
  spatial_update_node: z.object({
    node_id: z.string().min(1),
    x: z.number().min(-1).max(1).optional(),
    y: z.number().min(-1).max(1).optional(),
    z: z.number().min(0).max(1).optional(),
    size: z.number().min(0).max(1).optional(),
    gain_db: z.number().min(-60).max(6).optional(),
    lfe_send: z.number().min(0).max(1).optional(),
    binaural_mode: z.enum(['off', 'near', 'mid', 'far']).optional(),
    kind: z.enum(['bed_712', 'object']).optional(),
    group: z.enum(['Drums', 'Bass', 'Music', 'Vocals', 'FX', 'Bed']).optional(),
    muted: z.boolean().optional(),
    solo: z.boolean().optional(),
  }),
  spatial_set_monitoring: z.object({
    monitor_layout: z.enum(['9.1.6', '7.1.4', '5.1.4', '5.1', '2.0', 'binaural']).optional(),
    master_gain_db: z.number().min(-48).max(6).optional(),
    dim_enabled: z.boolean().optional(),
    muted_arrays: z.object({
      floor: z.boolean().optional(),
      height: z.boolean().optional(),
      lfe: z.boolean().optional(),
    }).optional(),
    head_yaw_deg: z.number().min(-180).max(180).optional(),
    head_pitch_deg: z.number().min(-90).max(90).optional(),
    trims: z.object({
      surround_trim_db: z.number().min(-12).max(6).optional(),
      height_trim_db: z.number().min(-12).max(6).optional(),
      lfe_trim_db: z.number().min(-12).max(6).optional(),
      downmix_51: z.enum(['standard', 'pro_logic_iix', 'direct']).optional(),
      downmix_20: z.enum(['lo_ro', 'lt_rt']).optional(),
    }).optional(),
  }),
  spatial_apply_preset: z.object({
    preset_id: z.enum(['immersive_club', 'intimate_vocal', 'cinematic_wide', 'overhead_ambient', 'tight_punch_bed']),
  }),
  spatial_bind_vst3: z.object({
    node_id: z.string().min(1),
    target_key: z.string().nullable(),
  }),
  spatial_sync_to_fl: z.object({}),
  spatial_import_stems: z.object({
    directory: z.string().min(1),
  }),
  spatial_render_export: z.object({
    format: z.enum(['adm_bwf', 'binaural', '2.0', '5.1', '7.1.4']),
    duration_sec: z.number().min(0.5).max(30).optional().default(2.0),
    output_path: z.string().min(1).optional(),
  }),
  spatial_get_stem_audio: z.object({
    node_id: z.string().min(1),
  }),
  spatial_reset_from_project: z.object({}),
  analyze_vocal_dsp: z.object({
    vocal_path: z.string().min(1).optional(),
    instrumental_path: z.string().min(1).optional(),
  }),
  analyze_audio_gemini: z.object({
    file_path: z.string().min(1),
    secondary_file_path: z.string().min(1).optional(),
    focus: z.enum(['vocal_take', 'vocal_vs_beat', 'full_mix', 'reference_compare', 'arrangement_map']).optional(),
    model: z.string().regex(GEMINI_MODEL_RE, 'Invalid Gemini model identifier').optional(),
    custom_prompt: z.string().max(1000).optional(),
  }),
  plan_vocal_arrangement: z.object({
    name: z.string().min(1).max(80).optional(),
    style: z.enum(['pop_rnb', 'hiphop_trap', 'edm_vocal']).optional().default('pop_rnb'),
    total_bars: z.number().int().min(32).max(256).optional().default(64),
  }),
  stage_vocal_chain_plan: z.object({
    lead_track: z.number().int().min(1).max(125),
    double_left_track: z.number().int().min(1).max(125).optional(),
    double_right_track: z.number().int().min(1).max(125).optional(),
    harmony_left_track: z.number().int().min(1).max(125).optional(),
    harmony_right_track: z.number().int().min(1).max(125).optional(),
    reverb_send_track: z.number().int().min(1).max(125).optional(),
    delay_send_track: z.number().int().min(1).max(125).optional(),
  }),
};

function validateActionParams(action: string, rawParams: Record<string, unknown>): Record<string, unknown> {
  const schema = ACTION_SCHEMAS[action];
  if (!schema) {
    throw new ActionValidationError(`Unknown studio action: ${action}`);
  }
  const parsed = schema.safeParse(rawParams ?? {});
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'params'}: ${i.message}`)
      .join('; ');
    throw new ActionValidationError(`Invalid parameters for action "${action}": ${details}`);
  }
  return parsed.data as Record<string, unknown>;
}

export async function dispatchStudioAction(
  ctx: StudioContext,
  action: string,
  rawParams: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const params = validateActionParams(action, rawParams);
  switch (action) {
    case 'get_full_state': {
      const state = await ctx.bridge.getProjectState();
      return {
        project: state,
        locks: ctx.store.listLocks(),
        plans: ctx.store.listChangePlans(20),
        snapshots: ctx.store.listSnapshots(25).map((s) => ({
          id: s.id,
          name: s.name,
          scope: s.scope,
          revision: s.revision,
          created_at: s.created_at,
        })),
        history: ctx.store.listHistory(25),
        memory: ctx.store.getMemory(),
        notes: ctx.store.listProjectNotes(state.title, 20),
        tasks: ctx.taskManager.listTasks(20),
        plugin_snapshots: ctx.store.listPluginSnapshots(),
        arrangements: ctx.store.listArrangementPlans(),
        samples: ctx.store.listSamples(200),
        events: ctx.bridge.getRecentEvents(30),
        harmony: analyzeNotes(state.piano_roll.notes),
        spatial: await ctx.spatialEngine.getFullSpatialPayload(state),
        standalone_ui_url: ctx.standaloneUi?.url ?? null,
      };
    }
    case 'transport': {
      const cmd = String(params.cmd ?? 'status');
      if (cmd === 'play') return await ctx.bridge.sendCommand('transport.start');
      if (cmd === 'stop') return await ctx.bridge.sendCommand('transport.stop');
      if (cmd === 'record') return await ctx.bridge.sendCommand('transport.record');
      if (cmd === 'loop_mode') return await ctx.bridge.sendCommand('transport.setLoopMode', { mode: params.mode ?? 'pattern' });
      return await ctx.bridge.sendCommand('transport.getStatus');
    }
    case 'set_grid_bit':
      return await ctx.bridge.sendCommand('channels.setGridBit', params);
    case 'set_step_param':
      return await ctx.bridge.sendCommand('channels.setStepParam', params);
    case 'set_step_sequence':
      return await ctx.bridge.sendCommand('channels.setStepSequence', params);
    case 'select_pattern':
      return await ctx.bridge.sendCommand('patterns.select', params);
    case 'clone_pattern':
      return await ctx.bridge.sendCommand('patterns.clone', params);
    case 'set_pattern':
      return await ctx.bridge.sendCommand('patterns.set', params);
    case 'generate_pattern_variations': {
      const state = await ctx.bridge.getProjectState();
      const pat = state.patterns.find((p) => p.index === state.current_pattern) ?? state.patterns[0];
      const variations = generatePatternVariations({
        grid: pat?.grid ?? [],
        lockedChannels: (params.lockedChannels as number[]) ?? [],
        lockedSteps: (params.lockedSteps as number[]) ?? [],
        energy: Number(params.energy ?? 0.72),
        complexity: Number(params.complexity ?? 0.55),
        swing: Number(params.swing ?? 0.15),
        humanize: Number(params.humanize ?? 0.2),
        count: Number(params.count ?? 3),
        seed: Number(params.seed ?? 4201),
      });
      return { variations };
    }
    case 'set_mixer': {
      const field = String(params.field ?? 'volume');
      const track = Number(params.track ?? 0);
      if (field === 'volume') return await ctx.bridge.sendCommand('mixer.setTrackVolume', { track, volume: params.value });
      if (field === 'pan') return await ctx.bridge.sendCommand('mixer.setTrackPan', { track, pan: params.value });
      if (field === 'mute') return await ctx.bridge.sendCommand('mixer.muteTrack', { track, muted: params.value ?? null });
      if (field === 'solo') return await ctx.bridge.sendCommand('mixer.soloTrack', { track, solo: params.value ?? null });
      if (field === 'arm') return await ctx.bridge.sendCommand('mixer.armTrack', { track });
      if (field === 'stereo_sep') return await ctx.bridge.sendCommand('mixer.setStereoSep', { track, separation: params.value });
      if (field === 'routing') return await ctx.bridge.sendCommand('mixer.setRouting', params);
      return { error: `Unknown mixer field: ${field}` };
    }
    case 'group_adjust_mixer': {
      const tracks = (params.tracks as number[]) ?? [];
      const delta = Number(params.delta ?? 0);
      for (const track of tracks) {
        const info = await ctx.bridge.sendCommand('mixer.getTrackInfo', { track });
        if (!info.success) continue;
        const next = Math.max(0, Math.min(1.25, Number(info.volume ?? 0.8) + delta));
        await ctx.bridge.sendCommand('mixer.setTrackVolume', { track, volume: next });
      }
      return { ok: true };
    }
    case 'set_plugin_param':
      return await ctx.bridge.sendCommand('plugins.setParamValue', params);
    case 'plugin_preset':
      return await ctx.bridge.sendCommand(params.dir === 'prev' ? 'plugins.prevPreset' : 'plugins.nextPreset', params);
    case 'save_plugin_snapshot': {
      const plugin_index = Number(params.plugin_index ?? 0);
      const slot_index = Number(params.slot_index ?? -1);
      const nameRes = await ctx.bridge.sendCommand('plugins.getName', { index: plugin_index, slot_index });
      const paramsRes = await ctx.bridge.sendCommand('plugins.getParams', { index: plugin_index, slot_index, max_params: 128 });
      const snap = ctx.store.savePluginSnapshot({
        plugin_name: String(nameRes.name ?? 'Plugin'),
        target_key: slot_index >= 0 ? `mx:${plugin_index}:${slot_index}` : `ch:${plugin_index}`,
        name: String(params.name ?? `Snap ${Date.now()}`),
        params: (paramsRes.params as Array<{ index: number; name: string; value: number; value_string: string }>) ?? [],
      });
      return { snapshot: snap };
    }
    case 'morph_plugin_snapshots': {
      const a = ctx.store.getPluginSnapshot(String(params.a_id));
      const b = ctx.store.getPluginSnapshot(String(params.b_id));
      if (!a || !b) return { error: 'Snapshots not found' };
      const amount = Math.max(0, Math.min(1, Number(params.amount ?? 0.5)));
      const bMap = new Map(b.params.map((p) => [p.index, p]));
      const [kind, pIdx, sIdx] = a.target_key.split(':');
      const plugin_index = Number(pIdx);
      const slot_index = kind === 'mx' ? Number(sIdx) : -1;
      for (const pa of a.params) {
        const pb = bMap.get(pa.index);
        if (!pb) continue;
        await ctx.bridge.sendCommand('plugins.setParamValue', {
          plugin_index,
          slot_index,
          param_index: pa.index,
          value: Number((pa.value + (pb.value - pa.value) * amount).toFixed(4)),
        });
      }
      return { ok: true, amount };
    }
    case 'randomize_plugin': {
      const index = Number(params.plugin_index ?? 0);
      const slot_index = Number(params.slot_index ?? -1);
      const amount = Number(params.amount ?? 0.12);
      const res = await ctx.bridge.sendCommand('plugins.getParams', { index, slot_index, max_params: 64 });
      const plist = (res.params as Array<{ index: number; name: string; value: number }>) ?? [];
      for (const p of plist) {
        if (/volume|output|ceiling|level/i.test(p.name)) continue;
        const after = Math.max(0, Math.min(1, p.value + (Math.random() * 2 - 1) * amount));
        await ctx.bridge.sendCommand('plugins.setParamValue', {
          plugin_index: index,
          slot_index,
          param_index: p.index,
          value: Number(after.toFixed(4)),
        });
      }
      return { ok: true };
    }
    case 'generate_synth_variations': {
      const index = Number(params.plugin_index ?? 7);
      const slot_index = Number(params.slot_index ?? -1);
      const direction = String(params.direction ?? 'warmer');
      const res = await ctx.bridge.sendCommand('plugins.getParams', { index, slot_index, max_params: 64 });
      const plist = (res.params as Array<{ index: number; name: string; value: number }>) ?? [];
      const tiers = ['Subtle', 'Moderate', 'Bold', 'Aggressive'];
      const variations = tiers.map((tier, i) => {
        const intensity = ((i + 1) / tiers.length) * 0.45;
        return {
          id: `svar_${i + 1}`,
          label: `${tier} ${direction}`,
          intensity: Number(intensity.toFixed(2)),
          params: plist.map((p) => {
            const n = p.name.toLowerCase();
            let v = p.value;
            if (direction === 'warmer') {
              if (n.includes('cutoff') || n.includes('high')) v -= intensity * 0.7;
              if (n.includes('drive') || n.includes('sat') || n.includes('warm')) v += intensity * 0.6;
            } else if (direction === 'brighter') {
              if (n.includes('cutoff') || n.includes('high') || n.includes('air')) v += intensity * 0.7;
            } else if (direction === 'ambient') {
              if (n.includes('reverb') || n.includes('delay') || n.includes('release') || n.includes('attack') || n.includes('mix') || n.includes('width') || n.includes('chorus') || n.includes('space')) {
                v += intensity * 0.75;
              }
              if (n.includes('cutoff') || n.includes('high')) v -= intensity * 0.35;
              if (n.includes('drive') || n.includes('dist')) v -= intensity * 0.4;
            } else {
              if (n.includes('drive') || n.includes('dist') || n.includes('reso')) v += intensity * 0.75;
            }
            return { index: p.index, name: p.name, value: Number(Math.max(0, Math.min(1, v)).toFixed(4)) };
          }),
        };
      });
      return { variations };
    }
    case 'apply_piano_roll': {
      const notes = (params.notes as PianoRollNote[]) ?? [];
      const res = await ctx.bridge.executePianoRoll([{ action: 'replace_notes', notes }]);
      return res as unknown as Record<string, unknown>;
    }
    case 'piano_roll_transform': {
      const state = await ctx.bridge.adapter.getPianoRollState();
      const notes = ((params.notes as PianoRollNote[]) ?? state?.notes ?? []);
      const kind = String(params.kind ?? 'reharmonize');
      const root = String(params.root ?? 'A');
      const scale = String(params.scale ?? 'minor');
      if (kind === 'reharmonize') {
        return { alternatives: reharmonizeKeepingRhythm(notes, root, scale, 3) };
      }
      if (kind === 'harmony') return { ghost_notes: generateHarmony(notes, root, scale, 'thirds') };
      if (kind === 'counter') return { ghost_notes: generateCounterMelody(notes, root, scale) };
      if (kind === 'quantize') return { transformed: quantizeNotes(notes, 0.25, 0.9) };
      if (kind === 'humanize') return { transformed: humanizeNotes(notes, 0.03, 0.1) };
      if (kind === 'inversion') return { transformed: developMotif(notes, 'inversion', root, scale) };
      if (kind === 'retrograde') return { transformed: developMotif(notes, 'retrograde', root, scale) };
      if (kind === 'overlaps') return { overlaps: detectOverlaps(notes) };
      return { analysis: analyzeNotes(notes) };
    }
    case 'set_lock': {
      if (params.locked === false) {
        ctx.store.removeLock(String(params.target_id), params.target_type as 'channel');
      } else {
        ctx.store.setLock({
          target_type: params.target_type as 'channel',
          target_id: String(params.target_id),
          reason: params.reason ? String(params.reason) : undefined,
        });
      }
      return { locks: ctx.store.listLocks() };
    }
    case 'create_snapshot': {
      const snap = await ctx.planner.createSnapshot(
        String(params.name ?? `Snapshot ${new Date().toLocaleTimeString()}`),
        (params.scope as 'project' | 'mixer' | 'pattern' | 'piano_roll') ?? 'project'
      );
      return { snapshot: { id: snap.id, name: snap.name, scope: snap.scope, revision: snap.revision, created_at: snap.created_at } };
    }
    case 'restore_snapshot': {
      const ok = await ctx.planner.restoreSnapshot(String(params.snapshot_id));
      return { restored: ok };
    }
    case 'plan_create': {
      const plan = ctx.planner.createPlan(
        String(params.title ?? 'Staged Studio Edit'),
        (params.operations as ChangeOperation[]) ?? [],
        params.description ? String(params.description) : undefined
      );
      return { plan };
    }
    case 'plan_approve':
      return { plan: ctx.planner.approvePlan(String(params.plan_id), Boolean(params.override_conflicts)) };
    case 'plan_apply':
      return { plan: await ctx.planner.applyPlan(String(params.plan_id), { autoApprove: Boolean(params.auto_approve) }) };
    case 'plan_rollback':
      return await ctx.planner.rollbackPlan(String(params.plan_id));
    case 'save_memory':
      return { entry: ctx.store.setMemory(String(params.scope ?? 'user'), String(params.key), params.value) };
    case 'add_note':
      return { note: ctx.store.addProjectNote(ctx.bridge.getStatus().project_title, (params.category as 'session') ?? 'session', String(params.content ?? '')) };
    case 'save_arrangement': {
      const now = new Date().toISOString();
      const plan: ArrangementPlan = {
        id: String(params.id ?? `arr_${crypto.randomUUID().slice(0, 10)}`),
        name: String(params.name ?? 'Main Arrangement'),
        sections: (params.sections as ArrangementPlan['sections']) ?? [],
        energy_curve: (params.energy_curve as ArrangementPlan['energy_curve']) ?? [],
        created_at: now,
        updated_at: now,
      };
      ctx.store.saveArrangementPlan(plan);
      return { plan };
    }
    case 'scan_samples': {
      const dir = assertAllowedPath(String(params.directory ?? resolveDefaultSamplesDir()));
      if (params.seed_starter_kit !== false) ctx.sampleLibrary.ensureStarterKit(dir);
      return ctx.sampleLibrary.scanDirectory(dir) as unknown as Record<string, unknown>;
    }
    case 'get_sample_audio':
      return { data_url: await ctx.sampleLibrary.getAudioDataUrl(String(params.sample_id)) };
    case 'find_duplicates':
      return { groups: ctx.sampleLibrary.findDuplicates() };
    case 'find_similar':
      return { matches: ctx.sampleLibrary.findSimilar(String(params.sample_id), 5) };
    case 'process_sample':
      return {
        sample: ctx.sampleLibrary.processSample(String(params.sample_id), {
          trimThresholdDb: params.trim_threshold_db !== undefined ? Number(params.trim_threshold_db) : -40,
          normalizePeakDb: params.normalize_peak_db !== undefined ? Number(params.normalize_peak_db) : -1,
        }),
      };
    case 'tag_sample':
      return {
        sample: ctx.store.updateSampleTags(
          String(params.sample_id),
          (params.tags as string[]) ?? [],
          params.kit_group ? String(params.kit_group) : undefined
        ),
      };
    case 'analyze_mix_demo': {
      if (params.file_path) {
        const safePath = assertAllowedPath(String(params.file_path));
        return { analysis: await analyzeAudioFile(safePath) };
      }
      const wavBuf = synthesizeTestWav({ kind: 'chord', durationSec: 2.0, amplitude: 0.72 });
      const analysis = analyzeWavData(parseWavBuffer(wavBuf), { name: 'Master Preview Bounce (Sim)' });
      return { analysis };
    }
    case 'start_task':
      return { task: ctx.taskManager.startTask((params.kind as 'project_analysis') ?? 'project_analysis', params) };
    case 'cancel_task':
      return { task: ctx.taskManager.cancelTask(String(params.task_id)) };
    case 'create_handoff': {
      if (!ctx.standaloneUi) return { url: null, token: null };
      return ctx.standaloneUi.createHandoffToken((params.state as Record<string, unknown>) ?? {}) as unknown as Record<string, unknown>;
    }
    case 'spatial_update_node': {
      const { node_id, ...patch } = params;
      await ctx.spatialEngine.updateNode(String(node_id), patch);
      return (await ctx.spatialEngine.getFullSpatialPayload()) as unknown as Record<string, unknown>;
    }
    case 'spatial_set_monitoring': {
      await ctx.spatialEngine.setMonitoring(params);
      return (await ctx.spatialEngine.getFullSpatialPayload()) as unknown as Record<string, unknown>;
    }
    case 'spatial_apply_preset': {
      await ctx.spatialEngine.applyPreset(String(params.preset_id));
      return (await ctx.spatialEngine.getFullSpatialPayload()) as unknown as Record<string, unknown>;
    }
    case 'spatial_bind_vst3': {
      const targetKey = params.target_key === null ? null : String(params.target_key);
      await ctx.spatialEngine.bindVst3Panner(String(params.node_id), targetKey);
      return (await ctx.spatialEngine.getFullSpatialPayload()) as unknown as Record<string, unknown>;
    }
    case 'spatial_sync_to_fl': {
      const plan = await ctx.spatialEngine.stageSyncPlan(ctx.planner);
      return { plan };
    }
    case 'spatial_import_stems': {
      const res = await ctx.spatialEngine.importStemDirectory(String(params.directory));
      const payload = await ctx.spatialEngine.getFullSpatialPayload();
      return { matched: res.matched, files: res.files, spatial: payload };
    }
    case 'spatial_render_export': {
      const result = await ctx.spatialEngine.renderOrExport(
        params.format as 'adm_bwf' | 'binaural' | '2.0' | '5.1' | '7.1.4',
        {
          durationSec: params.duration_sec !== undefined ? Number(params.duration_sec) : 2.0,
          outputPath: params.output_path ? String(params.output_path) : undefined,
        }
      );
      const payload = await ctx.spatialEngine.getFullSpatialPayload();
      return { result, spatial: payload };
    }
    case 'spatial_get_stem_audio': {
      const dataUrl = await ctx.spatialEngine.getStemAudioDataUrl(String(params.node_id));
      return { data_url: dataUrl };
    }
    case 'spatial_reset_from_project': {
      await ctx.spatialEngine.resetSessionFromProject();
      return (await ctx.spatialEngine.getFullSpatialPayload()) as unknown as Record<string, unknown>;
    }
    case 'analyze_vocal_dsp': {
      if (params.vocal_path) {
        const { analysis, vocal } = await analyzeVocalFile(String(params.vocal_path));
        const masking = params.instrumental_path
          ? analyzeVocalVsInstrumentalMasking(analysis, await analyzeAudioFile(String(params.instrumental_path)))
          : null;
        return { analysis, vocal, masking, demo: false };
      }
      // Preview demo vocal stem + backing beat when no local file path is supplied
      const vocWav = parseWavBuffer(synthesizeTestWav({ kind: 'chord', durationSec: 1.0, sampleRate: 48000, amplitude: 0.45 }));
      const beatWav = parseWavBuffer(synthesizeTestWav({ kind: 'chord', durationSec: 1.0, sampleRate: 48000, amplitude: 0.62 }));
      const analysis = analyzeWavData(vocWav, { name: 'Vocal Preview Stem (Sim)' });
      const vocal = analyzeVocalMetrics(vocWav);
      const instAnalysis = analyzeWavData(beatWav, { name: 'Instrumental Preview (Sim)' });
      const masking = analyzeVocalVsInstrumentalMasking(analysis, instAnalysis);
      return { analysis, vocal, masking, demo: true };
    }
    case 'analyze_audio_gemini': {
      const result = await analyzeAudioWithGemini({
        filePath: String(params.file_path),
        secondaryFilePath: params.secondary_file_path ? String(params.secondary_file_path) : undefined,
        focus: params.focus as 'vocal_take' | 'vocal_vs_beat' | 'full_mix' | 'reference_compare' | 'arrangement_map' | undefined,
        model: params.model ? String(params.model) : undefined,
        customPrompt: params.custom_prompt ? String(params.custom_prompt) : undefined,
      });
      return result as unknown as Record<string, unknown>;
    }
    case 'plan_vocal_arrangement': {
      const { plan, vocal_layers } = createVocalArrangementPlan(ctx, {
        name: params.name ? String(params.name) : undefined,
        style: params.style as 'pop_rnb' | 'hiphop_trap' | 'edm_vocal' | undefined,
        total_bars: params.total_bars !== undefined ? Number(params.total_bars) : undefined,
      });
      return { plan, vocal_layers };
    }
    case 'stage_vocal_chain_plan': {
      const { plan, routing_notes } = createVocalChainPlan(ctx, {
        lead_track: Number(params.lead_track),
        double_left_track: params.double_left_track !== undefined ? Number(params.double_left_track) : undefined,
        double_right_track: params.double_right_track !== undefined ? Number(params.double_right_track) : undefined,
        harmony_left_track: params.harmony_left_track !== undefined ? Number(params.harmony_left_track) : undefined,
        harmony_right_track: params.harmony_right_track !== undefined ? Number(params.harmony_right_track) : undefined,
        reverb_send_track: params.reverb_send_track !== undefined ? Number(params.reverb_send_track) : undefined,
        delay_send_track: params.delay_send_track !== undefined ? Number(params.delay_send_track) : undefined,
      });
      return { plan, routing_notes };
    }
    default:
      return { error: `Unknown studio action: ${action}` };
  }
}

export function registerAppInternalTools(server: McpServer, ctx: StudioContext): void {
  server.registerTool(
    'app_get_state',
    {
      title: 'App Get Full Studio State',
      description: 'App-only tool returning complete synchronized studio state (safe for payloads > 1 MiB).',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      _meta: APP_ONLY,
    },
    async () => {
      const data = await dispatchStudioAction(ctx, 'get_full_state', {});
      return okResult('Studio state loaded.', data);
    }
  );

  server.registerTool(
    'app_action',
    {
      title: 'App Execute Studio Action',
      description: 'App-only RPC dispatcher for interactive UI controls.',
      inputSchema: z.object({
        action: z.string().min(1).max(80),
        params: z.record(z.string(), z.unknown()).optional().default({}),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      _meta: APP_ONLY,
    },
    async ({ action, params }) => {
      try {
        const data = await dispatchStudioAction(ctx, action, params ?? {});
        return okResult(`Action "${action}" executed.`, data);
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'app_create_handoff_token',
    {
      title: 'App Create Standalone Handoff Token',
      description: 'Mint a short-lived, single-use opaque handoff token for popping out the MCP App in a browser.',
      inputSchema: z.object({
        state: z.record(z.string(), z.unknown()).optional().default({}),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      _meta: APP_ONLY,
    },
    async ({ state }) => {
      if (!ctx.standaloneUi) {
        return okResult('Standalone UI server disabled.', { token: null, url: null });
      }
      const res = ctx.standaloneUi.createHandoffToken(state ?? {});
      return okResult('Handoff token created.', res as unknown as Record<string, unknown>);
    }
  );
}

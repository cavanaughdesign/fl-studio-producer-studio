import crypto from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { generatePatternVariations } from '../../engines/variation-engine.js';
import { RgbSchema } from '../../shared/schemas.js';
import type { ArrangementPlan, ArrangementSection, ChangeOperation } from '../../shared/types.js';
import type { StudioContext } from '../context.js';
import { errResult, okResult } from '../context.js';

export type VocalArrangementStyle = 'pop_rnb' | 'hiphop_trap' | 'edm_vocal';

export interface VocalLayerSpec {
  section: string;
  lead: boolean;
  doubles_lr: boolean;
  harmonies_high_low: boolean;
  adlibs: boolean;
  fx_throws: string;
}

export function createVocalArrangementPlan(
  ctx: StudioContext,
  args: { name?: string; style?: VocalArrangementStyle; total_bars?: number }
): { plan: ArrangementPlan; vocal_layers: VocalLayerSpec[] } {
  const name = args.name ?? 'Vocal Arrangement';
  const style: VocalArrangementStyle = args.style ?? 'pop_rnb';
  const total_bars = Math.max(32, Math.min(256, Math.round(args.total_bars ?? 64)));
  const unit = Math.max(4, Math.floor(total_bars / 16));

  const sections: ArrangementSection[] =
    style === 'hiphop_trap'
      ? [
          { id: 'v_intro', name: 'Intro', type: 'intro', start_bar: 1, bars: unit * 2, energy: 0.3, color: '#38bdf8', pattern_indices: [2], active_channels: [3, 6], notes: 'Filtered beat + whispered ad-lib intro.' },
          { id: 'v_hook1', name: 'Hook 1', type: 'chorus', start_bar: 1 + unit * 2, bars: unit * 2, energy: 0.88, color: '#f59e0b', pattern_indices: [3], active_channels: [0, 1, 3, 5, 7], notes: 'Lead + tight L/R doubles + punch ad-libs.' },
          { id: 'v_verse1', name: 'Verse 1', type: 'verse', start_bar: 1 + unit * 4, bars: unit * 4, energy: 0.65, color: '#60a5fa', pattern_indices: [1], active_channels: [0, 1, 3, 5], notes: 'Dry centered lead; sparse ad-libs on bar ends.' },
          { id: 'v_hook2', name: 'Hook 2', type: 'chorus', start_bar: 1 + unit * 8, bars: unit * 2, energy: 0.94, color: '#f59e0b', pattern_indices: [3], active_channels: [0, 1, 2, 3, 4, 5, 7], notes: 'Full vocal stack + octave low layer.' },
          { id: 'v_verse2', name: 'Verse 2', type: 'verse', start_bar: 1 + unit * 10, bars: unit * 2, energy: 0.68, color: '#60a5fa', pattern_indices: [1], active_channels: [0, 1, 3, 5, 6], notes: 'Call-and-response delay throws on bar 4/8.' },
          { id: 'v_bridge', name: 'Bridge', type: 'breakdown', start_bar: 1 + unit * 12, bars: unit, energy: 0.38, color: '#a855f7', pattern_indices: [4], active_channels: [5, 6], notes: 'Pull drums; wide reverb/harmony swell.' },
          { id: 'v_hook3', name: 'Final Hook', type: 'drop', start_bar: 1 + unit * 13, bars: unit * 2, energy: 0.98, color: '#ef4444', pattern_indices: [3], active_channels: [0, 1, 2, 3, 4, 5, 6, 7], notes: 'Peak ad-libs + wide harmonies.' },
          { id: 'v_outro', name: 'Outro', type: 'outro', start_bar: 1 + unit * 15, bars: Math.max(4, total_bars - unit * 15), energy: 0.25, color: '#14b8a6', pattern_indices: [2], active_channels: [3, 6], notes: 'Echoing final hook line fade.' },
        ]
      : style === 'edm_vocal'
        ? [
            { id: 'v_intro', name: 'Intro', type: 'intro', start_bar: 1, bars: unit * 2, energy: 0.28, color: '#38bdf8', pattern_indices: [2], active_channels: [3, 6], notes: 'Atmospheric vocal chop & pad.' },
            { id: 'v_verse1', name: 'Verse 1', type: 'verse', start_bar: 1 + unit * 2, bars: unit * 2, energy: 0.52, color: '#60a5fa', pattern_indices: [1], active_channels: [3, 5, 6], notes: 'Intimate centered lead, light room send.' },
            { id: 'v_build1', name: 'Build 1', type: 'prechorus', start_bar: 1 + unit * 4, bars: unit * 2, energy: 0.78, color: '#fbbf24', pattern_indices: [1], active_channels: [1, 3, 4, 6, 7], notes: 'Rising reverb throw + high harmony swell.' },
            { id: 'v_drop1', name: 'Drop / Chorus 1', type: 'drop', start_bar: 1 + unit * 6, bars: unit * 3, energy: 0.95, color: '#f59e0b', pattern_indices: [3], active_channels: [0, 1, 2, 3, 4, 5, 7], notes: 'Vocal chop hook + wide doubles.' },
            { id: 'v_break', name: 'Breakdown / Verse 2', type: 'breakdown', start_bar: 1 + unit * 9, bars: unit * 2, energy: 0.36, color: '#a855f7', pattern_indices: [4], active_channels: [5, 6], notes: 'Exposed emotional vocal + lush delays.' },
            { id: 'v_build2', name: 'Build 2', type: 'prechorus', start_bar: 1 + unit * 11, bars: unit * 2, energy: 0.84, color: '#fbbf24', pattern_indices: [1], active_channels: [1, 2, 3, 4, 6, 7], notes: 'Filter sweep + tension riser + snare roll.' },
            { id: 'v_drop2', name: 'Final Drop', type: 'drop', start_bar: 1 + unit * 13, bars: unit * 2, energy: 1.0, color: '#ef4444', pattern_indices: [3], active_channels: [0, 1, 2, 3, 4, 5, 6, 7], notes: 'Max vocal stack + chop call-and-response.' },
            { id: 'v_outro', name: 'Outro', type: 'outro', start_bar: 1 + unit * 15, bars: Math.max(4, total_bars - unit * 15), energy: 0.24, color: '#14b8a6', pattern_indices: [2], active_channels: [3, 6], notes: 'DJ tail + reverb decay.' },
          ]
        : [
            { id: 'v_intro', name: 'Intro', type: 'intro', start_bar: 1, bars: unit, energy: 0.25, color: '#38bdf8', pattern_indices: [2], active_channels: [6], notes: 'Keys + airy vocal hum/oohs.' },
            { id: 'v_verse1', name: 'Verse 1', type: 'verse', start_bar: 1 + unit, bars: unit * 3, energy: 0.52, color: '#60a5fa', pattern_indices: [1], active_channels: [0, 1, 3, 5, 6], notes: 'Intimate centered lead; keep pocket spacious.' },
            { id: 'v_pre1', name: 'Pre-Chorus 1', type: 'prechorus', start_bar: 1 + unit * 4, bars: unit * 2, energy: 0.72, color: '#fbbf24', pattern_indices: [1], active_channels: [0, 1, 3, 4, 5, 6], notes: 'Add L/R whisper doubles and subtle harmony.' },
            { id: 'v_chorus1', name: 'Chorus 1', type: 'chorus', start_bar: 1 + unit * 6, bars: unit * 2, energy: 0.92, color: '#f59e0b', pattern_indices: [3], active_channels: [0, 1, 2, 3, 4, 5, 6, 7], notes: 'Full Lead + Doubles L/R + High/Low Harmonies.' },
            { id: 'v_verse2', name: 'Verse 2', type: 'verse', start_bar: 1 + unit * 8, bars: unit * 2, energy: 0.58, color: '#60a5fa', pattern_indices: [1], active_channels: [0, 1, 3, 5, 6], notes: 'Keep lead upfront; add subtle response ad-libs.' },
            { id: 'v_chorus2', name: 'Chorus 2', type: 'chorus', start_bar: 1 + unit * 10, bars: unit * 2, energy: 0.94, color: '#f59e0b', pattern_indices: [3], active_channels: [0, 1, 2, 3, 4, 5, 6, 7], notes: 'Full stack + wider delay throws on turnaround.' },
            { id: 'v_bridge', name: 'Bridge', type: 'bridge', start_bar: 1 + unit * 12, bars: unit * 2, energy: 0.44, color: '#a855f7', pattern_indices: [4], active_channels: [4, 5, 6], notes: 'Stripped beat; lush stacked harmonies lift.' },
            { id: 'v_chorus3', name: 'Final Chorus', type: 'drop', start_bar: 1 + unit * 14, bars: unit, energy: 1.0, color: '#ef4444', pattern_indices: [3], active_channels: [0, 1, 2, 3, 4, 5, 6, 7], notes: 'Peak ad-lib runs soaring over full choir stack.' },
            { id: 'v_outro', name: 'Outro', type: 'outro', start_bar: 1 + unit * 15, bars: Math.max(4, total_bars - unit * 15), energy: 0.22, color: '#14b8a6', pattern_indices: [2], active_channels: [6], notes: 'Intimate dry phrase resolving with reverb tail.' },
          ];

  const vocal_layers: VocalLayerSpec[] = sections.map((s) => ({
    section: s.name,
    lead: s.type !== 'intro' && s.type !== 'outro' ? true : s.name === 'Outro',
    doubles_lr: s.type === 'chorus' || s.type === 'drop' || s.type === 'prechorus',
    harmonies_high_low: s.type === 'chorus' || s.type === 'drop' || s.type === 'bridge',
    adlibs: s.type === 'drop' || (style === 'hiphop_trap' && (s.type === 'chorus' || s.type === 'verse')),
    fx_throws:
      s.type === 'prechorus' || s.type === 'breakdown' || s.type === 'bridge'
        ? '1/4 dotted delay throw + lush plate swell'
        : s.type === 'chorus' || s.type === 'drop'
          ? 'Stereo slap + subtle plate (pre-delay 30ms)'
          : 'Tight dry room (low wet mix)',
  }));

  const energy_curve = sections.flatMap((s) => [
    { bar: s.start_bar, energy: s.energy },
    { bar: s.start_bar + s.bars - 1, energy: s.energy },
  ]);
  const now = new Date().toISOString();
  const plan: ArrangementPlan = {
    id: `arr_${crypto.randomUUID().slice(0, 10)}`,
    name,
    sections,
    energy_curve,
    created_at: now,
    updated_at: now,
  };
  ctx.store.saveArrangementPlan(plan);
  return { plan, vocal_layers };
}

export function createVocalChainPlan(
  ctx: StudioContext,
  args: {
    lead_track: number;
    double_left_track?: number;
    double_right_track?: number;
    harmony_left_track?: number;
    harmony_right_track?: number;
    reverb_send_track?: number;
    delay_send_track?: number;
  }
) {
  const ops: Array<Omit<ChangeOperation, 'id'>> = [
    {
      kind: 'set_mixer_pan',
      target_label: `Vocal Lead (Track ${args.lead_track}) Center Pan`,
      target_ref: { type: 'mixer_track', id: String(args.lead_track) },
      params: { track: args.lead_track, pan: 0 },
      after_summary: 'pan=0.00 (center)',
    },
    {
      kind: 'set_mixer_stereo_sep',
      target_label: `Vocal Lead (Track ${args.lead_track}) Focus`,
      target_ref: { type: 'mixer_track', id: String(args.lead_track) },
      params: { track: args.lead_track, separation: -0.2 },
      after_summary: 'stereo_sep=-0.20 (focused)',
    },
  ];

  if (args.double_left_track !== undefined) {
    ops.push(
      {
        kind: 'set_mixer_pan',
        target_label: `Double L (Track ${args.double_left_track}) Pan`,
        target_ref: { type: 'mixer_track', id: String(args.double_left_track) },
        params: { track: args.double_left_track, pan: -0.5 },
        after_summary: 'pan=-0.50 (50% L)',
      },
      {
        kind: 'set_mixer_volume',
        target_label: `Double L (Track ${args.double_left_track}) Tuck`,
        target_ref: { type: 'mixer_track', id: String(args.double_left_track) },
        params: { track: args.double_left_track, volume: 0.45 },
        after_summary: 'vol=0.45 (~-5 dB below unity)',
      }
    );
  }
  if (args.double_right_track !== undefined) {
    ops.push(
      {
        kind: 'set_mixer_pan',
        target_label: `Double R (Track ${args.double_right_track}) Pan`,
        target_ref: { type: 'mixer_track', id: String(args.double_right_track) },
        params: { track: args.double_right_track, pan: 0.5 },
        after_summary: 'pan=+0.50 (50% R)',
      },
      {
        kind: 'set_mixer_volume',
        target_label: `Double R (Track ${args.double_right_track}) Tuck`,
        target_ref: { type: 'mixer_track', id: String(args.double_right_track) },
        params: { track: args.double_right_track, volume: 0.45 },
        after_summary: 'vol=0.45 (~-5 dB below unity)',
      }
    );
  }
  if (args.harmony_left_track !== undefined) {
    ops.push(
      {
        kind: 'set_mixer_pan',
        target_label: `Harmony L (Track ${args.harmony_left_track}) Pan`,
        target_ref: { type: 'mixer_track', id: String(args.harmony_left_track) },
        params: { track: args.harmony_left_track, pan: -0.72 },
        after_summary: 'pan=-0.72 (72% L)',
      },
      {
        kind: 'set_mixer_volume',
        target_label: `Harmony L (Track ${args.harmony_left_track}) Tuck`,
        target_ref: { type: 'mixer_track', id: String(args.harmony_left_track) },
        params: { track: args.harmony_left_track, volume: 0.36 },
        after_summary: 'vol=0.36 (~-7 dB below unity)',
      }
    );
  }
  if (args.harmony_right_track !== undefined) {
    ops.push(
      {
        kind: 'set_mixer_pan',
        target_label: `Harmony R (Track ${args.harmony_right_track}) Pan`,
        target_ref: { type: 'mixer_track', id: String(args.harmony_right_track) },
        params: { track: args.harmony_right_track, pan: 0.72 },
        after_summary: 'pan=+0.72 (72% R)',
      },
      {
        kind: 'set_mixer_volume',
        target_label: `Harmony R (Track ${args.harmony_right_track}) Tuck`,
        target_ref: { type: 'mixer_track', id: String(args.harmony_right_track) },
        params: { track: args.harmony_right_track, volume: 0.36 },
        after_summary: 'vol=0.36 (~-7 dB below unity)',
      }
    );
  }

  const routing_notes: string[] = [
    'Insert HPF (80–110 Hz, 18–24 dB/oct), de-esser (5–9 kHz), and serial compression on the Lead track.',
    'Keep doubles/harmonies tucked 6–10 dB below lead and high-passed higher (180–250 Hz).',
  ];
  if (args.reverb_send_track !== undefined) {
    ops.push({
      kind: 'set_mixer_routing',
      target_label: `Vocal Lead (${args.lead_track}) -> Reverb Send (${args.reverb_send_track})`,
      target_ref: { type: 'mixer_track', id: String(args.lead_track) },
      params: {
        source: args.lead_track,
        dest: args.reverb_send_track,
        level: 0.32,
        active: true,
      },
      after_summary: 'send=32% (reverb)',
    });
    routing_notes.push(
      `Staged routing Lead (${args.lead_track}) -> Reverb Send (${args.reverb_send_track}) at 32% in Change Plan (approve & apply to commit). Set Wet=100%, Pre-Delay 20–40 ms, Low Cut 220–350 Hz, High Cut 5.5–8 kHz.`
    );
  }
  if (args.delay_send_track !== undefined) {
    ops.push({
      kind: 'set_mixer_routing',
      target_label: `Vocal Lead (${args.lead_track}) -> Delay Send (${args.delay_send_track})`,
      target_ref: { type: 'mixer_track', id: String(args.lead_track) },
      params: {
        source: args.lead_track,
        dest: args.delay_send_track,
        level: 0.24,
        active: true,
      },
      after_summary: 'send=24% (delay)',
    });
    routing_notes.push(
      `Staged routing Lead (${args.lead_track}) -> Delay Send (${args.delay_send_track}) at 24% in Change Plan (approve & apply to commit). Use 1/4 dotted or 1/8 ping-pong ducked under dry lead.`
    );
  }

  const plan = ctx.planner.createPlan(
    `Stage Vocal Stack & Panning (Lead Track ${args.lead_track})`,
    ops,
    'Sets focused center lead, symmetrical tucked L/R doubles & harmonies, and staged Reverb/Delay sends.'
  );
  return { plan, routing_notes };
}

export function registerArrangementTools(server: McpServer, ctx: StudioContext): void {
  // 1/4 legacy
  server.registerTool(
    'fl_get_patterns',
    {
      title: 'Get Patterns',
      description: 'List all patterns with name, color, length, and active indicator.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        current: z.number().optional(),
        patterns: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const res = await ctx.bridge.sendCommand('patterns.getAll');
      if (!res.success) return errResult(String(res.error ?? 'Failed to list patterns'));
      const patterns = (Array.isArray(res.patterns) ? res.patterns : []) as Array<Record<string, unknown>>;
      return okResult(`Found ${patterns.length} pattern(s).`, {
        current: typeof res.current === 'number' ? res.current : undefined,
        patterns,
      });
    }
  );

  // 2/4 legacy
  server.registerTool(
    'fl_set_pattern',
    {
      title: 'Update Pattern Name & Color',
      description: 'Set the name and RGB color of a pattern (1-based).',
      inputSchema: z.object({
        pattern: z.number().int().min(1).max(999),
        name: z.string().min(1).max(80),
        ...RgbSchema,
      }),
      outputSchema: z.object({ index: z.number(), name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ pattern, name, red, green, blue }) => {
      const res = await ctx.bridge.sendCommand('patterns.set', { index: pattern, name, r: red, g: green, b: blue });
      if (!res.success) return errResult(String(res.error ?? 'Failed to update pattern'));
      return okResult(`Pattern ${pattern} updated to '${name}'.`, { index: pattern, name });
    }
  );

  // 3/4 legacy
  server.registerTool(
    'fl_get_playlist_tracks',
    {
      title: 'Get Playlist Tracks',
      description: 'List named playlist tracks with hex colors.',
      inputSchema: z.object({}),
      outputSchema: z.object({ tracks: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const res = await ctx.bridge.sendCommand('playlist.getTracks');
      if (!res.success) return errResult(String(res.error ?? 'Failed to list playlist tracks'));
      const tracks = (Array.isArray(res.tracks) ? res.tracks : []) as Array<Record<string, unknown>>;
      return okResult(`Found ${tracks.length} named playlist track(s).`, { tracks });
    }
  );

  // 4/4 legacy
  server.registerTool(
    'fl_set_playlist_track',
    {
      title: 'Update Playlist Track Name & Color',
      description: 'Set the name and RGB color of a playlist track (1-based).',
      inputSchema: z.object({
        track: z.number().int().min(1).max(500),
        name: z.string().min(1).max(80),
        ...RgbSchema,
      }),
      outputSchema: z.object({ index: z.number(), name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ track, name, red, green, blue }) => {
      const res = await ctx.bridge.sendCommand('playlist.setTrack', { index: track, name, r: red, g: green, b: blue });
      if (!res.success) return errResult(String(res.error ?? 'Failed to update playlist track'));
      return okResult(`Playlist track ${track} updated to '${name}'.`, { index: track, name });
    }
  );

  // --- New Pattern & Arrangement tools ---
  server.registerTool(
    'fl_clone_pattern',
    {
      title: 'Clone Pattern',
      description: 'Duplicate an FL Studio pattern into a new pattern so variations stay non-destructive.',
      inputSchema: z.object({
        pattern: z.number().int().min(1).max(999).optional(),
        name: z.string().max(80).optional(),
      }),
      outputSchema: z.object({ source_index: z.number(), new_index: z.number(), name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ pattern, name }) => {
      const res = await ctx.bridge.sendCommand('patterns.clone', { index: pattern, name });
      if (!res.success) return errResult(String(res.error ?? 'Pattern clone failed'));
      const data = {
        source_index: Number(res.source_index ?? pattern ?? 1),
        new_index: Number(res.new_index ?? 1),
        name: String(res.name ?? name ?? 'Cloned Pattern'),
      };
      return okResult(`Cloned pattern ${data.source_index} -> ${data.new_index} ('${data.name}').`, data);
    }
  );

  server.registerTool(
    'fl_select_pattern',
    {
      title: 'Select Pattern',
      description: 'Switch the active FL Studio pattern.',
      inputSchema: z.object({ pattern: z.number().int().min(1).max(999) }),
      outputSchema: z.object({ index: z.number(), name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ pattern }) => {
      const res = await ctx.bridge.sendCommand('patterns.select', { index: pattern });
      if (!res.success) return errResult(String(res.error ?? 'Failed to select pattern'));
      const data = { index: Number(res.index ?? pattern), name: String(res.name ?? `Pattern ${pattern}`) };
      return okResult(`Selected pattern ${data.index} ('${data.name}').`, data);
    }
  );

  server.registerTool(
    'fl_get_pattern_length',
    {
      title: 'Get Pattern Length',
      description: 'Get pattern length in steps.',
      inputSchema: z.object({ pattern: z.number().int().min(1).max(999).optional() }),
      outputSchema: z.object({ index: z.number(), length_steps: z.number() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ pattern }) => {
      const res = await ctx.bridge.sendCommand('patterns.getLength', { index: pattern });
      if (!res.success) return errResult(String(res.error ?? 'Failed to get pattern length'));
      const data = { index: Number(res.index ?? pattern ?? 1), length_steps: Number(res.length_steps ?? 16) };
      return okResult(`Pattern ${data.index} length: ${data.length_steps} steps.`, data);
    }
  );

  server.registerTool(
    'fl_generate_pattern_variations',
    {
      title: 'Generate Drum / Pattern Variations',
      description: 'Generate multiple deterministic step-sequencer variations while keeping locked channels and step regions strictly untouched.',
      inputSchema: z.object({
        locked_channels: z.array(z.number().int().min(0).max(255)).optional().default([]),
        locked_steps: z.array(z.number().int().min(0).max(63)).optional().default([]),
        energy: z.number().min(0).max(1).optional().default(0.72),
        complexity: z.number().min(0).max(1).optional().default(0.55),
        swing: z.number().min(0).max(1).optional().default(0.15),
        humanize: z.number().min(0).max(1).optional().default(0.25),
        count: z.number().int().min(1).max(6).optional().default(3),
        seed: z.number().int().optional(),
      }),
      outputSchema: z.object({
        pattern_index: z.number(),
        variations: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ locked_channels, locked_steps, energy, complexity, swing, humanize, count, seed }) => {
      const state = await ctx.bridge.getProjectState();
      const pat = state.patterns.find((p) => p.index === state.current_pattern) ?? state.patterns[0];
      if (!pat) return errResult('No active pattern available.');
      const variations = generatePatternVariations({
        grid: pat.grid,
        lockedChannels: locked_channels,
        lockedSteps: locked_steps,
        energy,
        complexity,
        swing,
        humanize,
        count,
        seed,
      });
      return okResult(
        `Generated ${variations.length} variation(s) for pattern "${pat.name}" (${locked_channels.length} locked channel(s) untouched).`,
        {
          pattern_index: pat.index,
          variations: variations as unknown as Array<Record<string, unknown>>,
        }
      );
    }
  );

  server.registerTool(
    'fl_plan_arrangement',
    {
      title: 'Plan Song Arrangement',
      description: 'Create and persist a structured arrangement blueprint (intro, verse, chorus, bridge, outro) with energy curve and transition notes.',
      inputSchema: z.object({
        name: z.string().min(1).max(80).default('Main Arrangement'),
        total_bars: z.number().int().min(16).max(256).default(64),
      }),
      outputSchema: z.object({ plan: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ name, total_bars }) => {
      const unit = Math.max(4, Math.floor(total_bars / 8));
      const sections: ArrangementSection[] = [
        { id: 'sec_intro', name: 'Intro', type: 'intro', start_bar: 1, bars: unit, energy: 0.25, color: '#38bdf8', pattern_indices: [2], active_channels: [0, 3, 6], notes: 'Filter sweep in; establish mood.' },
        { id: 'sec_verse1', name: 'Verse 1', type: 'verse', start_bar: 1 + unit, bars: unit * 2, energy: 0.55, color: '#60a5fa', pattern_indices: [1], active_channels: [0, 1, 3, 5, 6], notes: 'Introduce bass groove on bar 5.' },
        { id: 'sec_chorus1', name: 'Chorus / Drop 1', type: 'chorus', start_bar: 1 + unit * 3, bars: unit * 2, energy: 0.92, color: '#f59e0b', pattern_indices: [3], active_channels: [0, 1, 2, 3, 4, 5, 6, 7], notes: 'Full energy with open hats & lead hook.' },
        { id: 'sec_break', name: 'Breakdown', type: 'breakdown', start_bar: 1 + unit * 5, bars: unit, energy: 0.35, color: '#a855f7', pattern_indices: [4], active_channels: [4, 5, 6], notes: 'Pull kick out; widen reverb send.' },
        { id: 'sec_chorus2', name: 'Chorus / Drop 2', type: 'drop', start_bar: 1 + unit * 6, bars: unit, energy: 0.98, color: '#ef4444', pattern_indices: [3], active_channels: [0, 1, 2, 3, 4, 5, 6, 7], notes: 'Final peak lift with snare pickup fill.' },
        { id: 'sec_outro', name: 'Outro', type: 'outro', start_bar: 1 + unit * 7, bars: Math.max(4, total_bars - unit * 7), energy: 0.22, color: '#14b8a6', pattern_indices: [2], active_channels: [0, 3, 6], notes: 'DJ-friendly rhythmic tail.' },
      ];
      const energy_curve = sections.flatMap((s) => [
        { bar: s.start_bar, energy: s.energy },
        { bar: s.start_bar + s.bars - 1, energy: s.energy },
      ]);
      const now = new Date().toISOString();
      const plan: ArrangementPlan = {
        id: `arr_${crypto.randomUUID().slice(0, 10)}`,
        name,
        sections,
        energy_curve,
        created_at: now,
        updated_at: now,
      };
      ctx.store.saveArrangementPlan(plan);
      return okResult(`Saved arrangement plan "${name}" (${sections.length} sections, ${total_bars} bars).`, {
        plan: plan as unknown as Record<string, unknown>,
      });
    }
  );

  // --- Vocal Arrangement & Chain Staging Tools ---
  server.registerTool(
    'fl_plan_vocal_arrangement',
    {
      title: 'Plan Vocal-Layered Arrangement',
      description: 'Create and persist a vocal-centric song arrangement (pop_rnb, hiphop_trap, or edm_vocal) with explicit per-section vocal stack lanes (Lead, Doubles L/R, Harmonies, Ad-Libs, FX Throws).',
      inputSchema: z.object({
        name: z.string().min(1).max(80).default('Vocal Arrangement'),
        style: z.enum(['pop_rnb', 'hiphop_trap', 'edm_vocal']).default('pop_rnb'),
        total_bars: z.number().int().min(32).max(256).default(64),
      }),
      outputSchema: z.object({
        plan: z.record(z.string(), z.unknown()),
        vocal_layers: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ name, style, total_bars }) => {
      const { plan, vocal_layers } = createVocalArrangementPlan(ctx, { name, style, total_bars });
      return okResult(
        `Saved ${style} vocal arrangement "${plan.name}" (${plan.sections.length} sections, ${total_bars} bars) with Lead/Doubles/Harmony/Ad-lib stack plan.`,
        { plan: plan as unknown as Record<string, unknown>, vocal_layers: vocal_layers as unknown as Array<Record<string, unknown>> }
      );
    }
  );

  server.registerTool(
    'fl_stage_vocal_chain_plan',
    {
      title: 'Stage Vocal Stack & Send Routing Plan',
      description: 'Create a non-destructive Change Plan configuring lead vocal center panning, symmetrical L/R double/harmony pans and tucked levels, and staged Reverb/Delay send routing.',
      inputSchema: z.object({
        lead_track: z.number().int().min(1).max(125),
        double_left_track: z.number().int().min(1).max(125).optional(),
        double_right_track: z.number().int().min(1).max(125).optional(),
        harmony_left_track: z.number().int().min(1).max(125).optional(),
        harmony_right_track: z.number().int().min(1).max(125).optional(),
        reverb_send_track: z.number().int().min(1).max(125).optional(),
        delay_send_track: z.number().int().min(1).max(125).optional(),
      }),
      outputSchema: z.object({
        plan: z.record(z.string(), z.unknown()),
        routing_notes: z.array(z.string()),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (args) => {
      const { plan, routing_notes } = createVocalChainPlan(ctx, args);
      return okResult(
        `Staged vocal stack Change Plan "${plan.title}" (${plan.operations.length} op(s), ${routing_notes.length} note(s)).`,
        { plan: plan as unknown as Record<string, unknown>, routing_notes }
      );
    }
  );
}

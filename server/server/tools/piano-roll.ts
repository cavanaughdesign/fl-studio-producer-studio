import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import {
  analyzeNotes,
  detectOverlaps,
  generateCounterMelody,
  generateHarmony,
  reharmonizeKeepingRhythm,
} from '../../engines/music-theory.js';
import { DeleteNoteInputSchema, PianoRollNoteInputSchema, ScaleNameSchema } from '../../shared/schemas.js';
import type { StudioContext } from '../context.js';
import { errResult, midiToNoteName, okResult } from '../context.js';

export function registerPianoRollTools(server: McpServer, ctx: StudioContext): void {
  // 1/8
  server.registerTool(
    'fl_send_notes',
    {
      title: 'Send Notes to Piano Roll',
      description: 'Add or replace persistent notes in FL Studio Piano Roll with request_id + state_hash verification.',
      inputSchema: z.object({
        notes: z.array(PianoRollNoteInputSchema).min(1).max(1024),
        mode: z.enum(['add', 'replace']).optional().default('add'),
        auto_trigger: z.boolean().optional().default(true),
      }),
      outputSchema: z.object({
        request_id: z.string(),
        verified: z.boolean(),
        notes_added: z.number().optional(),
        note_count: z.number().optional(),
        state_hash: z.string().optional(),
        status_message: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ notes, mode, auto_trigger }) => {
      const ops = [];
      if (mode === 'replace') ops.push({ action: 'replace_notes' as const, notes });
      else ops.push({ action: 'add_notes' as const, notes });
      const res = await ctx.bridge.executePianoRoll(ops, { autoTrigger: auto_trigger, verify: auto_trigger });
      if (!res.success && !res.queued) return errResult(res.status_message);
      return okResult(res.status_message, {
        request_id: res.request_id,
        verified: res.verified,
        notes_added: res.notes_added,
        note_count: res.note_count,
        state_hash: res.state_hash,
        status_message: res.status_message,
      });
    }
  );

  // 2/8
  server.registerTool(
    'fl_send_chord',
    {
      title: 'Send Chord to Piano Roll',
      description: 'Add a chord (simultaneous notes) to the Piano Roll with verification.',
      inputSchema: z.object({
        midi_notes: z.array(z.number().int().min(0).max(127)).min(1).max(16),
        time: z.number().min(0).optional().default(0),
        duration: z.number().positive().optional().default(1.0),
        velocity: z.number().min(0).max(1).optional().default(0.8),
        auto_trigger: z.boolean().optional().default(true),
      }),
      outputSchema: z.object({
        request_id: z.string(),
        verified: z.boolean(),
        chord_names: z.array(z.string()),
        status_message: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ midi_notes, time, duration, velocity, auto_trigger }) => {
      const res = await ctx.bridge.executePianoRoll(
        [{
          action: 'add_chord',
          time,
          duration,
          notes: midi_notes.map((midi) => ({ midi, velocity })),
        }],
        { autoTrigger: auto_trigger, verify: auto_trigger }
      );
      const chord_names = midi_notes.map(midiToNoteName);
      return okResult(`Chord [${chord_names.join(', ')}] @${time}: ${res.status_message}`, {
        request_id: res.request_id,
        verified: res.verified,
        chord_names,
        status_message: res.status_message,
      });
    }
  );

  // 3/8
  server.registerTool(
    'fl_delete_notes',
    {
      title: 'Delete Piano Roll Notes',
      description: 'Delete specific notes matched by MIDI pitch and start time.',
      inputSchema: z.object({
        notes: z.array(DeleteNoteInputSchema).min(1).max(512),
        auto_trigger: z.boolean().optional().default(true),
      }),
      outputSchema: z.object({
        request_id: z.string(),
        verified: z.boolean(),
        notes_deleted: z.number().optional(),
        status_message: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    async ({ notes, auto_trigger }) => {
      const res = await ctx.bridge.executePianoRoll(
        [{ action: 'delete_notes', notes }],
        { autoTrigger: auto_trigger, verify: auto_trigger }
      );
      return okResult(res.status_message, {
        request_id: res.request_id,
        verified: res.verified,
        notes_deleted: res.notes_deleted,
        status_message: res.status_message,
      });
    }
  );

  // 4/8
  server.registerTool(
    'fl_clear_piano_roll',
    {
      title: 'Clear Piano Roll',
      description: 'Clear all notes from the active FL Studio Piano Roll.',
      inputSchema: z.object({ auto_trigger: z.boolean().optional().default(true) }),
      outputSchema: z.object({
        request_id: z.string(),
        verified: z.boolean(),
        notes_deleted: z.number().optional(),
        status_message: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ auto_trigger }) => {
      const res = await ctx.bridge.executePianoRoll([{ action: 'clear' }], {
        autoTrigger: auto_trigger,
        verify: auto_trigger,
      });
      return okResult(res.status_message, {
        request_id: res.request_id,
        verified: res.verified,
        notes_deleted: res.notes_deleted,
        status_message: res.status_message,
      });
    }
  );

  // 5/8
  server.registerTool(
    'fl_get_piano_roll_state',
    {
      title: 'Get Piano Roll State',
      description: 'Read current notes, PPQ, and verification hash from the Piano Roll.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        ppq: z.number(),
        noteCount: z.number(),
        state_hash: z.string(),
        notes: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const state = await ctx.bridge.adapter.getPianoRollState();
      if (!state) return errResult('No Piano Roll state available yet. Run ComposeWithLLM.pyscript in FL Studio once.');
      const notes = state.notes.map((n) => ({
        ...n,
        note_name: n.note_name ?? midiToNoteName(n.midi),
      })) as Array<Record<string, unknown>>;
      return okResult(`Piano Roll has ${state.noteCount} note(s) (PPQ ${state.ppq}, hash ${state.state_hash}).`, {
        ppq: state.ppq,
        noteCount: state.noteCount,
        state_hash: state.state_hash,
        notes,
      });
    }
  );

  // 6/8
  server.registerTool(
    'fl_clear_request_queue',
    {
      title: 'Clear Piano Roll Request Queue',
      description: 'Discard any queued, unexecuted Piano Roll requests.',
      inputSchema: z.object({}),
      outputSchema: z.object({ cleared: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      await ctx.bridge.adapter.clearPianoRollQueue();
      return okResult('Piano Roll request queue cleared.', { cleared: true });
    }
  );

  // 7/8
  server.registerTool(
    'fl_trigger_script',
    {
      title: 'Trigger Piano Roll Script',
      description: 'Trigger FL Studio ComposeWithLLM script to execute queued Piano Roll operations.',
      inputSchema: z.object({}),
      outputSchema: z.object({ triggered: z.boolean(), message: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async () => {
      const res = await ctx.bridge.adapter.triggerPianoRollScript();
      return okResult(res.message, res);
    }
  );

  // 8/8
  server.registerTool(
    'fl_get_piano_roll_info',
    {
      title: 'Get Piano Roll Info',
      description: 'Inspect Piano Roll bridge paths, platform, and auto-trigger support.',
      inputSchema: z.object({}),
      outputSchema: z.object({ info: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const info = ctx.bridge.adapter.getPianoRollInfo();
      return okResult(`Piano Roll bridge info (${String(info.platform ?? 'unknown')}).`, { info });
    }
  );

  // --- New Music Theory & Composition tools ---
  server.registerTool(
    'fl_analyze_piano_roll',
    {
      title: 'Analyze Piano Roll Harmony',
      description: 'Detect key/scale candidates, chords per bar, range, rhythmic density, out-of-scale notes, and overlaps.',
      inputSchema: z.object({}),
      outputSchema: z.object({ analysis: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const state = await ctx.bridge.adapter.getPianoRollState();
      const analysis = analyzeNotes(state?.notes ?? []);
      return okResult(
        `Detected ${analysis.detected_key} ${analysis.detected_scale} (${analysis.note_count} notes, range ${analysis.range_label}, ${analysis.overlaps.length} overlap(s)).`,
        { analysis: analysis as unknown as Record<string, unknown> }
      );
    }
  );

  server.registerTool(
    'fl_generate_harmony',
    {
      title: 'Generate Harmony / Counter-Melody',
      description: 'Generate diatonic harmonies (thirds, fifths, octaves, triads) or a counter-melody from current Piano Roll notes.',
      inputSchema: z.object({
        root: z.string().default('A'),
        scale: ScaleNameSchema.default('minor'),
        style: z.enum(['thirds', 'fifths', 'octaves', 'triads', 'counter_melody']).default('thirds'),
        apply: z.boolean().optional().default(false),
      }),
      outputSchema: z.object({
        generated_notes: z.array(z.record(z.string(), z.unknown())),
        applied: z.boolean(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ root, scale, style, apply }) => {
      const state = await ctx.bridge.adapter.getPianoRollState();
      const source = state?.notes ?? [];
      const generated =
        style === 'counter_melody'
          ? generateCounterMelody(source, root, scale)
          : generateHarmony(source, root, scale, style);
      if (apply && generated.length > 0) {
        await ctx.bridge.executePianoRoll([{ action: 'add_notes', notes: generated }]);
      }
      return okResult(`Generated ${generated.length} ${style} note(s) in ${root} ${scale} (applied=${apply}).`, {
        generated_notes: generated as unknown as Array<Record<string, unknown>>,
        applied: apply,
      });
    }
  );

  server.registerTool(
    'fl_generate_melody_variations',
    {
      title: 'Reharmonize Keeping Rhythm',
      description: 'Generate 3+ alternative harmonizations from the active Piano Roll while preserving exact note timings and durations.',
      inputSchema: z.object({
        root: z.string().default('A'),
        scale: ScaleNameSchema.default('minor'),
        count: z.number().int().min(1).max(4).default(3),
      }),
      outputSchema: z.object({
        alternatives: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ root, scale, count }) => {
      const state = await ctx.bridge.adapter.getPianoRollState();
      const alternatives = reharmonizeKeepingRhythm(state?.notes ?? [], root, scale, count);
      return okResult(`Generated ${alternatives.length} rhythm-locked reharmonization alternative(s).`, {
        alternatives: alternatives as unknown as Array<Record<string, unknown>>,
      });
    }
  );

  server.registerTool(
    'fl_detect_note_overlaps',
    {
      title: 'Detect Overlapping Notes',
      description: 'Find duplicate or overlapping same-pitch notes in the current Piano Roll.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        count: z.number(),
        overlaps: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const state = await ctx.bridge.adapter.getPianoRollState();
      const overlaps = detectOverlaps(state?.notes ?? []);
      return okResult(`Detected ${overlaps.length} overlapping/duplicate note(s).`, {
        count: overlaps.length,
        overlaps: overlaps as unknown as Array<Record<string, unknown>>,
      });
    }
  );
}

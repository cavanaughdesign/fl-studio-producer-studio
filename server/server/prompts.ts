import { McpServer, completable } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { StudioContext } from './context.js';

export function registerPrompts(server: McpServer, ctx: StudioContext): void {
  server.registerPrompt(
    'drum-variation-workshop',
    {
      title: 'Drum Variation Workshop',
      description: 'Generate energetic drum variations while locking specific anchor instruments',
      argsSchema: z.object({
        style: z.string().default('energetic syncopated').describe('Target groove direction'),
        locked_instruments: completable(z.string().default('Kick 909, Snare Tight'), async (val) => {
          const state = await ctx.bridge.getProjectState();
          const q = (val ?? '').toLowerCase();
          return state.channels
            .map((c) => c.name)
            .filter((n) => n.toLowerCase().includes(q));
        }).describe('Comma-separated instruments to keep untouched'),
      }),
    },
    ({ style, locked_instruments }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Inspect the active pattern via fl://patterns and create 3 ${style} drum variations using fl_generate_pattern_variations while keeping [${locked_instruments}] strictly locked. Open Pattern Lab (open_pattern_lab) so I can A/B compare and selectively accept edits.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'reharmonize-selection',
    {
      title: 'Reharmonize Keeping Rhythm',
      description: 'Keep the exact rhythm of the active Piano Roll notes while generating 3 harmonic alternatives',
      argsSchema: z.object({
        key_root: completable(z.string().default('A'), async (val) =>
          ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].filter((k) =>
            k.toLowerCase().startsWith((val ?? '').toLowerCase())
          )
        ),
        scale: completable(z.string().default('minor'), async (val) =>
          ['major', 'minor', 'dorian', 'phrygian', 'harmonic_minor', 'lydian', 'mixolydian'].filter((s) =>
            s.startsWith((val ?? '').toLowerCase())
          )
        ),
      }),
    },
    ({ key_root, scale }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Read fl://piano-roll/current, preserve the exact timing and durations, and create 3 alternative harmonizations centered around ${key_root} ${scale}. Show ghost notes in the Piano Roll workspace (open_piano_roll) before applying.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'mix-checkup',
    {
      title: 'Evidence-Based Mix Checkup',
      description: 'Audit mixer levels, routing, gain staging, and audio measurements',
      argsSchema: z.object({
        audio_path: z.string().optional().describe('Optional path to exported mixdown WAV'),
      }),
    },
    ({ audio_path }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: audio_path
              ? `Analyze ${audio_path} with fl_analyze_audio, inspect fl://mixer and fl://mixer/routing, and recommend gain-staging and EQ moves backed by the measured LUFS, crest factor, stereo correlation, and band energies.`
              : `Inspect fl://mixer, fl://mixer/routing, and fl_analyze_gain_staging. Save a mix snapshot before suggesting any non-destructive change plan.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'sound-design-morph',
    {
      title: 'Sound Design Progressive Variations',
      description: 'Make a plugin warmer/darker/brighter and generate 4 progressively bolder variations',
      argsSchema: z.object({
        plugin: completable(z.string().default('Serum'), async (val) => {
          const state = await ctx.bridge.getProjectState();
          const q = (val ?? '').toLowerCase();
          return state.plugins.map((p) => p.name).filter((n) => n.toLowerCase().includes(q));
        }),
        direction: z.string().default('warmer, reduce brightness, progressively more aggressive'),
      }),
    },
    ({ plugin, direction }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Inspect plugin "${plugin}" parameters, save a baseline snapshot with fl_save_plugin_snapshot, and generate 4 progressive variations matching: "${direction}". Present them in the Sound Design Studio (open_sound_design).`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'arrangement-blueprint',
    {
      title: 'Arrangement Blueprint',
      description: 'Plan song structure, energy curve, and transitions',
      argsSchema: z.object({
        genre: z.string().default('Melodic House'),
        bars: z.string().default('64'),
      }),
    },
    ({ genre, bars }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Design a ${bars}-bar ${genre} arrangement using fl_plan_arrangement with intro, verse/build, chorus/drop, breakdown, and outro sections, mapping existing FL patterns and recommending transitions.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'session-catchup',
    {
      title: 'Session Catch-Up',
      description: 'Resume a project by summarizing where we left off and what still needs work',
      argsSchema: z.object({}),
    },
    () => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Call fl_project_intelligence and read fl://project/history. Tell me where we left off with this track, active locks, recent decisions, and the top 3 concrete next actions.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'vocal-mix-and-arrangement',
    {
      title: 'Vocal Mix & Arrangement Audit',
      description: 'Combine Gemini native audio listening, local vocal DSP/masking metrics, vocal stack arrangement planning, and non-destructive vocal routing',
      argsSchema: z.object({
        vocal_path: z.string().describe('Path to exported vocal WAV/audio stem'),
        instrumental_path: z.string().optional().describe('Optional path to beat/instrumental WAV for masking analysis'),
        style: completable(z.string().default('pop_rnb'), async (val) =>
          ['pop_rnb', 'hiphop_trap', 'edm_vocal'].filter((s) => s.startsWith((val ?? '').toLowerCase()))
        ),
      }),
    },
    ({ vocal_path, instrumental_path, style }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: instrumental_path
              ? `Load the gemini-audio-intelligence and vocal-production skills. Run fl_analyze_audio_gemini (focus="vocal_vs_beat") on vocal "${vocal_path}" and instrumental "${instrumental_path}" (and fl_analyze_vocal_dsp for local measurements). Then propose a ${style} vocal stack blueprint using fl_plan_vocal_arrangement and stage safe panning/routing via fl_stage_vocal_chain_plan.`
              : `Load the gemini-audio-intelligence and vocal-production skills. Run fl_analyze_audio_gemini (focus="vocal_take") and fl_analyze_vocal_dsp on "${vocal_path}". Propose targeted EQ/de-ess/compression moves, a ${style} vocal stack arrangement (fl_plan_vocal_arrangement), and a safe vocal routing plan (fl_stage_vocal_chain_plan).`,
          },
        },
      ],
    })
  );
}

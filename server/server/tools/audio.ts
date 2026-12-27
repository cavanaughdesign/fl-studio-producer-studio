import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { loadConfig } from '../../config.js';
import {
  analyzeAudioFile,
  analyzeVocalFile,
  analyzeVocalVsInstrumentalMasking,
  compareToReference,
  synthesizeTestWav,
} from '../../engines/audio-analysis.js';
import { GEMINI_MODEL_RE, analyzeAudioWithGemini } from '../../engines/gemini-audio.js';
import { exportNotesToMidiBuffer, resolveDefaultSamplesDir } from '../../engines/sample-library.js';
import { assertAllowedPath } from '../../shared/path-guard.js';
import type { StudioContext } from '../context.js';
import { errResult, okResult } from '../context.js';

export function registerAudioTools(server: McpServer, ctx: StudioContext): void {
  server.registerTool(
    'fl_analyze_audio',
    {
      title: 'Analyze Audio File',
      description: 'Measure LUFS, true peak, RMS, crest factor, stereo correlation/width, 8-band FFT spectrum, masking warnings, BPM, and key.',
      inputSchema: z.object({
        file_path: z.string().min(1).describe('Path to WAV/audio file'),
      }),
      outputSchema: z.object({ analysis: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ file_path }) => {
      try {
        const analysis = await analyzeAudioFile(file_path);
        return okResult(
          `${analysis.name ?? file_path}: ${analysis.integratedLufs} LUFS, peak ${analysis.peakDb} dBFS, true peak ${analysis.truePeakDb} dBTP, corr ${analysis.stereoCorrelation}, engine=${analysis.engine}.`,
          { analysis: analysis as unknown as Record<string, unknown> }
        );
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_compare_reference_audio',
    {
      title: 'Compare Against Reference Track',
      description: 'Compare loudness, dynamics, stereo width, and 8-band spectral balance against a reference audio file.',
      inputSchema: z.object({
        target_path: z.string().min(1),
        reference_path: z.string().min(1),
      }),
      outputSchema: z.object({ comparison: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ target_path, reference_path }) => {
      try {
        const [target, reference] = await Promise.all([
          analyzeAudioFile(target_path),
          analyzeAudioFile(reference_path),
        ]);
        const comparison = compareToReference(target, reference);
        return okResult(comparison.summary, { comparison: comparison as unknown as Record<string, unknown> });
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_analyze_vocal_dsp',
    {
      title: 'Analyze Vocal DSP & Masking',
      description: 'Offline vocal-specific DSP analysis: sibilance spike ratio (5–9 kHz), plosive/rumble ratio (<100 Hz), mud-to-presence balance, phrase/silence segmentation, and optional two-stem vocal-vs-beat masking.',
      inputSchema: z.object({
        vocal_path: z.string().min(1).describe('Path to vocal WAV stem'),
        instrumental_path: z.string().min(1).optional().describe('Optional path to beat/instrumental WAV for pocket masking analysis'),
      }),
      outputSchema: z.object({
        analysis: z.record(z.string(), z.unknown()),
        vocal: z.record(z.string(), z.unknown()),
        masking: z.record(z.string(), z.unknown()).nullable(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ vocal_path, instrumental_path }) => {
      try {
        const { analysis, vocal } = await analyzeVocalFile(vocal_path);
        let masking = null;
        if (instrumental_path) {
          const inst = await analyzeAudioFile(instrumental_path);
          masking = analyzeVocalVsInstrumentalMasking(analysis, inst);
        }
        return okResult(
          `Vocal DSP: sibilance=${vocal.sibilance_ratio_db} dB (${vocal.sibilance_risk}), plosives=${vocal.plosive_rumble_db} dB (${vocal.plosive_risk}), phrases=${vocal.phrase_count}${masking ? `, masking collisions=${masking.overall_collision_count}` : ''}.`,
          {
            analysis: analysis as unknown as Record<string, unknown>,
            vocal: vocal as unknown as Record<string, unknown>,
            masking: masking as unknown as Record<string, unknown> | null,
          }
        );
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_analyze_audio_gemini',
    {
      title: 'Analyze Audio with Gemini Multimodal AI',
      description: 'Native multimodal Gemini audio listening paired with local DSP/vocal metrics. Supports WAV, MP3, FLAC, AIFF, AAC, OGG, M4A, Opus, and WebM; inline base64 (<=20 MB) or Files API with auto-cleanup. Gracefully returns local DSP facts if GEMINI_API_KEY is unset.',
      inputSchema: z.object({
        file_path: z.string().min(1).describe('Primary audio file path (vocal stem, mixdown, or full track)'),
        secondary_file_path: z.string().min(1).optional().describe('Optional second audio file (beat/instrumental for vocal_vs_beat, or reference track for reference_compare)'),
        focus: z.enum(['vocal_take', 'vocal_vs_beat', 'full_mix', 'reference_compare', 'arrangement_map']).optional(),
        model: z.string().regex(GEMINI_MODEL_RE, 'Invalid Gemini model identifier').optional().describe('Override Gemini model (defaults to FL_GEMINI_MODEL or gemini-4-hydrogen)'),
        custom_prompt: z.string().max(1000).optional(),
      }),
      outputSchema: z.object({
        gemini_used: z.boolean(),
        model: z.string(),
        focus: z.string(),
        upload_mode: z.string().optional(),
        fallback_reason: z.string().optional(),
        local_dsp: z.record(z.string(), z.unknown()).nullable(),
        secondary_dsp: z.record(z.string(), z.unknown()).nullable(),
        vocal_dsp: z.record(z.string(), z.unknown()).nullable(),
        masking: z.record(z.string(), z.unknown()).nullable(),
        gemini_analysis: z.record(z.string(), z.unknown()).nullable(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false },
    },
    async ({ file_path, secondary_file_path, focus, model, custom_prompt }) => {
      try {
        const result = await analyzeAudioWithGemini({
          filePath: file_path,
          secondaryFilePath: secondary_file_path,
          focus,
          model,
          customPrompt: custom_prompt,
        });
        const summary = result.gemini_used
          ? `Gemini (${result.model}, ${result.upload_mode}) analyzed ${result.focus}: ${result.gemini_analysis?.summary ?? 'Complete'}`
          : `Gemini unavailable (${result.fallback_reason}). Returned local DSP measurements.`;
        return okResult(summary, result as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_scan_samples',
    {
      title: 'Scan Sample Directory',
      description: 'Index local WAV samples with waveform peaks, BPM/key estimation, loudness, tags, and duplicate hashes.',
      inputSchema: z.object({
        directory: z.string().optional(),
        seed_starter_kit: z.boolean().optional().default(true),
        max_files: z.number().int().min(1).max(1000).optional().default(200),
      }),
      outputSchema: z.object({
        directory: z.string(),
        scanned: z.number(),
        errors: z.array(z.string()),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ directory, seed_starter_kit, max_files }) => {
      try {
        const dir = assertAllowedPath(directory ?? resolveDefaultSamplesDir());
        if (seed_starter_kit) ctx.sampleLibrary.ensureStarterKit(dir);
        const res = ctx.sampleLibrary.scanDirectory(dir, { maxFiles: max_files });
        return okResult(`Scanned ${res.scanned} sample(s) in ${dir}.`, {
          directory: dir,
          scanned: res.scanned,
          errors: res.errors,
        });
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_search_samples',
    {
      title: 'Search Sample Library',
      description: 'Search indexed samples by name, tag, or drum-kit group.',
      inputSchema: z.object({
        query: z.string().optional(),
        tag: z.string().optional(),
        kit_group: z.string().optional(),
      }),
      outputSchema: z.object({ samples: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ query, tag, kit_group }) => {
      const samples = ctx.sampleLibrary.search(query, tag, kit_group).map((s) => ({
        id: s.id,
        name: s.name,
        path: s.path,
        duration_sec: s.duration_sec,
        bpm: s.bpm,
        key_sig: s.key_sig,
        peak_db: s.peak_db,
        lufs: s.lufs,
        tags: s.tags,
        kit_group: s.kit_group,
      }));
      return okResult(`Found ${samples.length} sample(s).`, { samples });
    }
  );

  server.registerTool(
    'fl_tag_sample',
    {
      title: 'Tag Sample',
      description: 'Update tags and kit grouping for an indexed sample.',
      inputSchema: z.object({
        sample_id: z.string().min(1),
        tags: z.array(z.string().min(1).max(40)).max(20),
        kit_group: z.string().max(40).optional(),
      }),
      outputSchema: z.object({ sample: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ sample_id, tags, kit_group }) => {
      const updated = ctx.store.updateSampleTags(sample_id, tags, kit_group);
      if (!updated) return errResult(`Sample ${sample_id} not found.`);
      return okResult(`Updated tags for "${updated.name}".`, { sample: updated as unknown as Record<string, unknown> });
    }
  );

  server.registerTool(
    'fl_find_duplicate_samples',
    {
      title: 'Find Duplicate Samples',
      description: 'Detect byte-identical duplicate samples via SHA-256 hash.',
      inputSchema: z.object({}),
      outputSchema: z.object({ groups: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const groups = ctx.sampleLibrary.findDuplicates().map((g) => ({
        sha256: g.sha256,
        files: g.files.map((f) => ({ id: f.id, name: f.name, path: f.path })),
      }));
      return okResult(`Found ${groups.length} duplicate group(s).`, { groups });
    }
  );

  server.registerTool(
    'fl_find_similar_samples',
    {
      title: 'Find Similar Samples',
      description: 'Discover sonically similar samples using spectral band cosine similarity.',
      inputSchema: z.object({
        sample_id: z.string().min(1),
        limit: z.number().int().min(1).max(20).optional().default(5),
      }),
      outputSchema: z.object({ matches: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ sample_id, limit }) => {
      try {
        const matches = ctx.sampleLibrary.findSimilar(sample_id, limit).map((m) => ({
          id: m.sample.id,
          name: m.sample.name,
          kit_group: m.sample.kit_group,
          similarity: m.similarity,
        }));
        return okResult(`Found ${matches.length} similar sample(s).`, { matches });
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_process_sample',
    {
      title: 'Trim & Normalize Sample',
      description: 'Non-destructively trim silence and/or peak-normalize a WAV sample into a new sibling file.',
      inputSchema: z.object({
        sample_id: z.string().min(1),
        trim_threshold_db: z.number().min(-80).max(-10).optional(),
        normalize_peak_db: z.number().min(-24).max(0).optional().default(-1.0),
      }),
      outputSchema: z.object({ sample: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ sample_id, trim_threshold_db, normalize_peak_db }) => {
      try {
        const processed = ctx.sampleLibrary.processSample(sample_id, {
          trimThresholdDb: trim_threshold_db,
          normalizePeakDb: normalize_peak_db,
        });
        return okResult(`Processed sample saved to ${processed.path} (peak ${processed.peak_db} dBFS).`, {
          sample: {
            id: processed.id,
            name: processed.name,
            path: processed.path,
            peak_db: processed.peak_db,
            duration_sec: processed.duration_sec,
          },
        });
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_export_midi',
    {
      title: 'Export Piano Roll to MIDI',
      description: 'Export current Piano Roll notes to a Standard MIDI File (.mid).',
      inputSchema: z.object({
        output_path: z.string().optional(),
      }),
      outputSchema: z.object({ path: z.string(), note_count: z.number(), bytes: z.number() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ output_path }) => {
      try {
        const state = await ctx.bridge.getProjectState();
        const cfg = loadConfig();
        const target = assertAllowedPath(
          output_path ?? path.join(cfg.exportsDir, `piano_roll_rev${state.revision}.mid`)
        );
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        const buf = exportNotesToMidiBuffer(state.piano_roll.notes, state.transport.tempo);
        await fs.promises.writeFile(target, buf);
        return okResult(`Exported ${state.piano_roll.notes.length} note(s) to ${target} (${buf.length} bytes).`, {
          path: target,
          note_count: state.piano_roll.notes.length,
          bytes: buf.length,
        });
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_export_wav',
    {
      title: 'Export Reference WAV Bounce',
      description: 'Export a synthesized chord/tone preview WAV for the active project key/tempo (live full-project stem rendering requires native FL Studio export).',
      inputSchema: z.object({
        output_path: z.string().optional(),
        duration_sec: z.number().min(0.2).max(10).optional().default(2.0),
      }),
      outputSchema: z.object({ path: z.string(), bytes: z.number(), note: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ output_path, duration_sec }) => {
      try {
        const state = await ctx.bridge.getProjectState();
        const cfg = loadConfig();
        const target = assertAllowedPath(
          output_path ?? path.join(cfg.exportsDir, `preview_rev${state.revision}.wav`)
        );
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        const buf = synthesizeTestWav({ kind: 'chord', durationSec: duration_sec, amplitude: 0.78 });
        await fs.promises.writeFile(target, buf);
        return okResult(`Exported preview WAV to ${target} (${buf.length} bytes).`, {
          path: target,
          bytes: buf.length,
          note: 'Synthesized preview WAV (automatic full-project FL Studio stem bounce is not exposed by FL scripting API).',
        });
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );
}

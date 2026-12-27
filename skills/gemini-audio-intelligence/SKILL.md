---
name: gemini-audio-intelligence
description: Hybrid native multimodal Gemini audio analysis paired with local vocal DSP/masking metrics, timestamped arrangement breakdowns, reference listening, and FL Studio vocal stack/chain planning.
---

# Gemini Audio Intelligence & Vocal Audit

Use this skill whenever perceptual listening is needed beyond raw FFT/LUFS numbers — vocal take critique (pitch, breath, emotion, sibilance character), vocal-vs-beat pocket masking, timestamped song section breakdowns, reference-track comparison, or turning audio feedback into concrete FL Studio Change Plans and vocal arrangements.

## Why Hybrid (Gemini + Local DSP)?
- **Local DSP (`fl_analyze_vocal_dsp`, `fl_analyze_audio`)** delivers exact, repeatable numbers: integrated LUFS/LKFS, true peak dBTP, crest factor, stereo correlation, sibilance spike ratio (`5–9 kHz`), plosive/rumble ratio (`20–100 Hz`), phrase/silence ratio, and vocal-vs-beat band margins.
- **Gemini Native Multimodal Audio (`fl_analyze_audio_gemini`)** listens directly to the audio waveform (WAV, MP3, FLAC, AIFF, AAC, OGG, M4A, Opus, WebM) to catch pitch drift, phrasing feel, harsh consonant tone, emotional energy, vocal stack opportunities, and exact section timestamps.

## Core Workflow
1. **Pick the right `focus` mode**:
   - `vocal_take`: Single vocal stem critique (delivery, pitch/timing, sibilance, plosives, chain suggestions).
   - `vocal_vs_beat`: Dual-file upload (`file_path` = vocal, `secondary_file_path` = instrumental) for pocket/masking critique and beat-carving EQ moves.
   - `full_mix`: Overall stereo balance, translation, dynamics, and mixbus recommendations.
   - `reference_compare`: Dual-file comparison (`file_path` = mix, `secondary_file_path` = reference).
   - `arrangement_map`: Timestamped song section breakdown, energy arc, transition ideas, and vocal layering cues.
2. **Run `fl_analyze_audio_gemini`** (defaults to `FL_GEMINI_MODEL` / `gemini-4-hydrogen`, automatically uses inline base64 `<= 20 MB` or Files API upload + automatic delete cleanup for larger files).
   - If `gemini_used` is `false` (no `GEMINI_API_KEY` configured), **report that honestly** and act directly on the returned `local_dsp`, `vocal_dsp`, and `masking` measurements rather than fabricating perceptual notes.
3. **Translate findings into safe FL Studio actions**:
   - **Vocal stack & arrangement**: Call `fl_plan_vocal_arrangement` (`pop_rnb`, `hiphop_trap`, or `edm_vocal`) to build a Lead / Doubles L-R / Harmonies / Ad-libs / FX Throws blueprint.
   - **Non-destructive routing & panning**: Call `fl_stage_vocal_chain_plan` to stage centered lead focus, symmetrical tucked L/R doubles & harmonies, and Reverb/Delay sends as a reviewable `ChangePlan`.
   - **3D Spatial placement**: Coordinate with the `spatial-audio` skill (`fl_spatial_update_node`, `binaural_mode: 'near'` for lead, `'far'` for throws/reverbs).
   - **Existing plugin tweaks**: Map EQ/de-ess/compression moves via `fl_search_plugin_params` and `fl_save_plugin_snapshot` before writing values.

## Security & Privacy Rules
- Audio inputs are strictly restricted to allowed filesystem roots (`~/.fl-studio-producer-studio`, `FL_STUDIO_SAMPLES_DIR`, OS temp dir, and `FL_ALLOWED_DIRS`) and `FL_MAX_AUDIO_BYTES`.
- Never log, echo, or commit `GEMINI_API_KEY` / `GOOGLE_API_KEY`.
- Files uploaded via the Gemini Files API are automatically deleted after analysis inside a `finally` cleanup block.

## Supporting Reference
Read [vocal-and-mix-audit-rubric.md](vocal-and-mix-audit-rubric.md) for DSP risk thresholds, `focus` mode selection tables, genre vocal stack templates, and FL Studio execution mappings.

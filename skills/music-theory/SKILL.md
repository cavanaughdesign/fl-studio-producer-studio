---
name: music-theory
description: Harmony, scales, chord progressions, voice leading, modal interchange, reharmonization, and key/overlap analysis workflows for FL Studio composition.
---

# Music Theory & Harmony

Use this skill when analyzing chords and scales, writing progressions, transposing melodies, fixing harmonic clashes, or reharmonizing a selected Piano Roll region.

## Workflow
1. **Inspect active context**: Read `fl://piano-roll/current` or call `fl_analyze_piano_roll` to detect key candidates, chord progression per bar, pitch range, rhythmic density, out-of-scale notes, and overlapping notes.
2. **Honor rhythm-locked requests**: When asked to *"keep the rhythm, change the harmony"*, call `fl_generate_melody_variations` (reharmonization mode) while preserving exact note `time`, `duration`, and `velocity`.
3. **Apply clean voice leading**:
   - Prioritize guide tones (3rds and 7ths) moving by half-step or whole-step between adjacent chords.
   - Retain common tones in the same octave across chord changes to maintain cohesion.
   - Keep low-interval spacing open below `C3` (avoid minor/major 2nds and dense triads in the bass octave).
4. **Use modal interchange deliberately**: Borrow chords from the parallel mode (e.g., `bVI`, `bVII`, `iv` in Major; `II` / Dorian `IV` or harmonic-minor `V7` in Minor) to lift energy or darken transitions.
5. **Check clashes & stage safely**: Run `fl_detect_note_overlaps` before committing edits. Present at least 3 distinct alternatives (e.g., Dorian lift, harmonic-minor tension, relative parallel shift) as Piano Roll ghost-note previews or via `fl_plan_change` before writing.

## Tool & Resource Map
- Inspect: `fl://piano-roll/current`, `fl_analyze_piano_roll`, `fl_detect_note_overlaps`
- Generate: `fl_generate_harmony` (`thirds`, `fifths`, `octaves`, `triads`), `fl_generate_melody_variations`
- Write (verified): `fl_send_notes`, `fl_send_chord`, `fl_delete_notes`

## Supporting Reference
Read [scales-and-chords.md](scales-and-chords.md) for scale formulas, chord qualities, modal moods, Roman-numeral progressions, and voice-leading intervals.

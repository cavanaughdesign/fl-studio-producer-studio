---
name: melody-composition
description: Top-line hooks, memorable motifs, call-and-response phrasing, counter-melodies, register separation, and verified Piano Roll editing.
---

# Melody Composition

Use this skill when composing lead hooks, piano/synth top-lines, counter-melodies, or evolving existing Piano Roll phrases.

## Composition Workflow
1. **Confirm harmonic frame**: Call `fl_analyze_piano_roll` (or read `fl://piano-roll/current`) to verify key, scale, chord changes per bar, and existing register.
2. **Build a memorable 2–4 note motif**: Focus on a strong rhythmic silhouette first, then shape pitch contour (stepwise motion with 1 expressive leap of a 4th–6th).
3. **Anchor chord tones**: Land strong beats (`1` and `3`) on chord tones (`1, 3, 5, 7`); use scale passing tones and suspensions on weak beats (`2, 4`, off-8ths).
4. **Develop with economy**: Evolve motifs across bars 2–4 using repetition + one change (diatonic sequence, inversion, retrograde, augmentation, diminution, or call-and-response via `fl_generate_melody_variations`).
5. **Respect breathing room**: Leave `20–35%` rests between phrases so hooks feel vocal, singable, and anticipatable.
6. **Separate registers for counter-melodies**: Place counter-melodies at least a 5th–octave away from the main lead and weave notes into the lead's rests (`fl_generate_harmony` or complementary offbeat motion).
7. **Verify before & after**: Run `fl_detect_note_overlaps` and confirm `verified: true` (`request_id` + `state_hash`) whenever writing via `fl_send_notes`. For interactive user decisions (key, bars, complexity), use `fl_guided_compose`.

## Tool & Resource Map
- Inspect: `fl://piano-roll/current`, `fl_analyze_piano_roll`, `fl_detect_note_overlaps`, `fl_get_piano_roll_state`
- Compose & Vary: `fl_generate_harmony`, `fl_generate_melody_variations`, `fl_guided_compose`
- Commit (verified): `fl_send_notes`, `fl_send_chord`, `fl_delete_notes`, `fl_plan_change`

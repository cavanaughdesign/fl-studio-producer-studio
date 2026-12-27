---
name: drum-programming
description: Drum groove design, velocity dynamics, swing and micro-timing, ghost notes, polyrhythms, anchor locking, and non-destructive Pattern Lab variations.
---

# Drum Programming

Use this skill when building beats, humanizing programmed percussion, locking core drums while varying hats/fills, or creating energetic section transitions.

## Non-Destructive Workflow
1. **Inspect pattern state**: Read `fl://patterns` or `fl://patterns/{id}` (plus `fl_get_step_sequence` / `fl_get_step_params`) to see active length, hits, and velocities.
2. **Lock core anchors first**: When asked to *"keep kick and snare untouched"*, call `fl_set_lock` on those channels (or pass `locked_channels`) before generating variations.
3. **Clone before committing**: Use `fl_clone_pattern` so new variations live in separate FL Studio patterns (`fl_select_pattern`) for instant A/B auditioning.
4. **Generate & refine**: Use `fl_generate_pattern_variations` with tuned `energy`, `complexity`, `swing`, and `humanize`, then fine-tune individual hits with `fl_set_step_param` or `fl_batch_step_sequence`.

## Core Groove Principles
- **Velocity contrast prevents "machine-gun" drums**:
  - Kick downbeats: `108–124`; secondary/syncopated kicks: `86–104`.
  - Backbeat snare/clap: `98–118`; ghost-note pickups: `38–68`.
  - Closed hi-hats: downbeat/8th accents `82–102`, off-16ths `48–74`.
- **Swing & micro-timing**: Delay odd 16th steps (`shift: 8–18` ticks) for house/garage/hip-hop pocket; keep sub-heavy kick transients tight on the grid.
- **Frequency & phase hygiene**: Avoid stacking two sub-heavy kicks with overlapping tails; layer a punchy top transient with one tight sub body, or shorten decay/release.
- **Energy staging across sections**: Intro (sparse hats/rim), Verse (locked pocket), Chorus/Drop (open offbeat hats, syncopated kick pickup on step 10 or 14, snare fill on step 15–16), Breakdown (drop kick, widen claps/percs).

## Tool & Resource Map
- Inspect: `fl://patterns`, `fl://patterns/{id}`, `fl_get_grid_bit`, `fl_get_step_sequence`, `fl_get_step_params`, `fl_get_pattern_length`
- Edit: `fl_set_grid_bit`, `fl_set_step_sequence`, `fl_batch_step_sequence`, `fl_set_step_param`, `fl_clone_pattern`, `fl_select_pattern`, `fl_generate_pattern_variations`
- Protect: `fl_set_lock`, `fl_list_locks`, `fl_plan_change`

## Supporting Reference
Read [genre-grooves-and-velocities.md](genre-grooves-and-velocities.md) for 16-step genre patterns, swing settings, velocity curves, and Euclidean polyrhythm ideas.

---
name: mix-engineer
description: Evidence-first gain staging, mixer balance, panning, stereo width, routing buses, EQ masking checks, phase safety, and measurement-driven mixing.
---

# Mix Engineer

Use this skill when balancing tracks, diagnosing masking or clipping, organizing buses/sends, checking headroom, or preparing A/B mix snapshots.

## Evidence-First Mixing Workflow
1. **Measure before touching a fader**: Inspect `fl://mixer`, `fl://mixer/routing`, `fl://analysis/mix`, and call `fl_analyze_gain_staging` + `fl_get_mixer_meters`.
2. **Analyze real audio when available**: Call `fl_analyze_audio` (or `fl_start_mix_report` for a durable full report) on bounced stems/mixdowns to capture LUFS, true peak, crest factor, stereo correlation, 8-band spectrum, and masking warnings.
3. **Snapshot before multi-track changes**: Call `fl_create_snapshot` (`scope: 'mixer'`) before adjustments so A/B comparisons and instant rollbacks remain safe.
4. **Stage multi-track changes non-destructively**: Use `fl_plan_change` (or `fl_group_adjust_mixer` for uniform bus trims) to preserve internal balances and verify readback.
5. **Maintain healthy headroom**:
   - Individual tracks: target `-12` to `-6 dBFS` peaks; never exceed `1.0` (`0 dBFS`).
   - Mixbus / Master (pre-limiter): target `-6` to `-3 dBFS` peaks so mastering/limiting keeps transients intact.
6. **Check stereo & phase translation**: Keep frequencies below `150 Hz` mono (`stereo_separation: -0.6` to `-1.0`). Investigate any `stereoCorrelation < 0.0` warning by checking wideners, Haas delays, and reverbs in mono.

## Tool & Resource Map
- Inspect: `fl://mixer`, `fl://mixer/tracks/{id}`, `fl://mixer/routing`, `fl://analysis/mix`, `fl_analyze_gain_staging`, `fl_get_mixer_meters`, `fl_analyze_audio`, `fl_start_mix_report`
- Edit: `fl_set_track_volume`, `fl_set_track_pan`, `fl_set_stereo_separation`, `fl_mute_track`, `fl_solo_track`, `fl_arm_track`, `fl_set_mixer_routing`, `fl_group_adjust_mixer`
- Safety: `fl_create_snapshot`, `fl_restore_snapshot`, `fl_plan_change`

## Supporting Reference
Read [eq-and-dynamics-reference.md](eq-and-dynamics-reference.md) for the 8-band frequency problem/fix chart, masking pairs, and bus compression starting points.

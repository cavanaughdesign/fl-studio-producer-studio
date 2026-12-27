---
name: bass-design
description: Sub bass, 808 glides, kick-bass frequency and timing alignment, mono low-end discipline, and harmonic translation for FL Studio.
---

# Bass Design

Use this skill when composing basslines, programming 808s, resolving kick-bass mud, or ensuring low-end translates on small speakers and headphones.

## Core Principles
1. **Mono low-end discipline**: Keep fundamental frequencies (`40–100 Hz`) tightly centered — set `stereo_separation` between `-0.6` and `-1.0` on the bass mixer track via `fl_set_stereo_separation`.
2. **Ideal sub register**: Keep pure sub/808 fundamentals inside `D1–A2` (`37–110 Hz`). Notes below `E1` lose energy on consumer speakers; notes above `A2` shift weight from sub into punch/low-mid.
3. **Kick-vs-bass pocket**:
   - **Time alignment**: Offset bass attacks onto offbeats/syncopated steps when the kick occupies downbeats, or reserve short sidechain ducking on the bass track.
   - **Frequency handoff**: Decide who owns `45–65 Hz` (sub weight) vs `80–120 Hz` (chest punch). High-pass non-bass synths/pads at `90–140 Hz`.
4. **Harmonic translation**: Pure sine waves vanish on laptop/phone speakers. Inspect plugin parameters (`fl_search_plugin_params`) and blend `15–35%` upper harmonics (soft saturation, tube drive, or triangle/saw layer) filtered gently around `250–600 Hz`.
5. **808 glides & pitch accuracy**: Verify root movement against `fl_analyze_piano_roll` chords. Program octave slides cleanly using `slide: true` in `fl_send_notes`; avoid sustained minor-2nd clashes in the sub octave.
6. **Spatial & Binaural safety**: In Dolby Atmos / Spatial Renderer sessions, route sub/808 to the `7.1.2 Bed` (`binaural_mode: 'off'`, `lfe_send` supported, main bed keeps full-range fundamental for stereo/laptop fold-downs).

## Verification Workflow
- Check `fl://analysis/mix` and `fl_analyze_gain_staging` for unity/clipping headroom.
- When stems/mixdowns are available, run `fl_analyze_audio` to inspect `sub` (`20–60 Hz`), `bass` (`60–250 Hz`), `low_mid` (`250–500 Hz`), and `stereoCorrelation`.

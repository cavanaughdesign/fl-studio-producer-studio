---
name: arrangement
description: Song structure planning (intro, verse, pre-chorus, chorus, drop, bridge, breakdown, outro), energy arcs, density management, transitions, and pattern organization.
---

# Arrangement Studio

Use this skill when outlining a full track structure, pacing energy curves, reducing clutter between sections, organizing patterns, or designing transitions.

## Workflow
1. **Audit current material**: Read `fl://patterns` and call `fl_get_playlist_tracks` to see existing patterns, lengths, and playlist track labels.
2. **Draft a section blueprint**: Call `fl_plan_arrangement` with clear bar counts, energy targets (`0.0–1.0`), active channels, and assigned pattern indices.
3. **Apply the Rule of 3–4 Foreground Elements**: Avoid stacking more than 3–4 primary competing focal sounds at once (e.g., Kick + Bass + Lead + Vocal). Move supporting elements into background registers, lower velocity, or save them for the next section.
4. **Shape dramatic energy contrast**:
   - Intro: `0.20–0.35` (establish motif, filtered drums/keys, space).
   - Verse: `0.45–0.65` (groove locked, room for vocal/story).
   - Pre-Chorus / Build: `0.60–0.80` (rising tension, filter sweeps, snare pickups).
   - Chorus / Drop: `0.88–1.0` (widest stereo/3D stage, full bass/drums/hook).
   - Breakdown / Bridge: `0.25–0.45` (pull kick/sub out so the final drop hits harder).
   - Outro: `0.20–0.35` (strip layers for clean decay or DJ-friendly tail).
5. **Change something every 4–8 bars**: Introduce or mute a percussion layer, automate filter cutoff, add a pickup fill, or swap chord inversion to keep listener momentum.
6. **Organize via supported FL APIs**: Use `fl_clone_pattern`, `fl_set_pattern` (name/color/length), and `fl_set_playlist_track` (name/color).

## Honest FL Studio API Limit
FL Studio's MIDI scripting API **cannot place, slice, or move Playlist clips directly**. Treat `fl_plan_arrangement` as a persistent blueprint and execute pattern/track naming, coloring, cloning, and switching directly.

---
name: sound-design
description: Synthesis sculpting, filter and envelope shaping, macro design, controlled randomization, parameter snapshot morphing, and 4-tier progressive variation workflows.
---

# Sound Design Studio

Use this skill when designing or refining patches on *already loaded* FL Studio instruments and effects (Serum, Sytrus, FLEX, Vital, Fruity effects, etc.).

## Honest FL Studio API Boundary
FL Studio's MIDI scripting API **cannot load new VST/AU plugins**; it inspects and controls exposed parameters and presets on existing Channel Rack (`slot_index: -1`) or Mixer slot (`slot_index: 0..9`) plugins.

## Safe Sculpting Workflow
1. **Discover real indices**: Call `fl_is_plugin_valid`, `fl_get_plugin_params`, or `fl_search_plugin_params` before writing any value. Never assume parameter indices across different plugins or versions.
2. **Checkpoint first**: Always call `fl_save_plugin_snapshot` so the original patch is preserved for instant A/B comparison or rollback.
3. **Translate intent to normalized deltas (`0.0–1.0`)**:
   - **Warmer / darker**: Lower filter cutoff (`-0.12` to `-0.25`), tame resonance (`-0.05` to `-0.12`), add mild drive/saturation (`+0.08` to `+0.18`), soften attack/release slightly.
   - **Brighter / open**: Raise cutoff (`+0.12` to `+0.25`), open wavetable/FM mod (`+0.06` to `+0.15`), add subtle air/chorus/high shelf.
   - **More aggressive**: Raise drive/distortion (`+0.12` to `+0.28`), increase resonance (`+0.08` to `+0.18`), shorten envelope attack.
   - **Lush / ambient**: Lengthen release (`+0.15` to `+0.30`), raise chorus/unison/reverb mix (`+0.10` to `+0.25`), soften cutoff.
4. **Generate auditionable variations**: Call `fl_generate_synth_variations` (`warmer`, `brighter`, `aggressive`, or `ambient`) to produce 4 progressive snapshots (Subtle → Moderate → Bold → Aggressive).
5. **Explore safely**: Use `fl_randomize_plugin_params` (avoiding output/volume/ceiling parameters) and blend two saved snapshots smoothly with `fl_morph_plugin_snapshots`.

## Tool & Resource Map
- Inspect: `fl://plugins/{id}`, `fl_get_plugin_name`, `fl_get_plugin_param_count`, `fl_get_plugin_params`, `fl_search_plugin_params`, `fl_get_plugin_param_value`
- Edit & Vary: `fl_set_plugin_param_value`, `fl_next_preset`, `fl_prev_preset`, `fl_save_plugin_snapshot`, `fl_morph_plugin_snapshots`, `fl_randomize_plugin_params`, `fl_generate_synth_variations`

## Supporting Reference
Read [synthesis-recipes.md](synthesis-recipes.md) for concrete patch-shaping recipes (Warm Pad, Pluck, Acid Lead, Reese Bass, Punchy Sub, Lush Ambient) and morphing tips.

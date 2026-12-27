---
name: plugin-specialist
description: Wrapper conventions, normalized parameter mapping, and control strategies for FL Studio native and third-party plugins (Serum, Sytrus, FLEX, Fruity EQ 2, Limiter, Reverb 2, and spatial VST3 panners).
---

# Plugin Specialist

Use this skill when translating musical direction into exact parameter edits across Channel Rack instruments (`slot_index: -1`), Mixer effect slots (`slot_index: 0..9`), and spatial VST3 panners.

## Wrapper & Addressing Rules
- **Normalized range**: FL Studio's plugin API exposes parameter values normalized to `0.0–1.0`. Read `value_string` returned by `fl_get_plugin_params` / `fl_search_plugin_params` to verify real units (`Hz`, `dB`, `ms`, `%`).
- **Target addressing**: Channel Rack instruments use `index = channel_index, slot_index = -1`; Mixer inserts use `index = mixer_track_index, slot_index = 0..9` (`target_key`: `ch:7` or `mx:0:1`).
- **Search before write**: Always query `fl_search_plugin_params` or `fl_is_plugin_valid` before setting a parameter — third-party VST wrappers reorder or expose subsets depending on version.

## Common Plugin Playbooks
- **Serum / Vital**: Sculpt `Filter Cutoff`, `Filter Resonance`, `Filter Drive`, `Osc A Unison Detune`, `Osc A Wavetable Pos`, `Env 1 Attack/Decay/Release`, `Distortion Mix`, `Chorus Mix`, `Reverb Mix`.
- **Sytrus**: Balance `FM Mod Amount` for harmonic edge, `Warmth / Saturation` for body, `Stereo Unison` for width, and `Filter Cutoff` to tame FM harshness.
- **FLEX**: Focus on `Filter Cutoff`, `Filter Reso`, `Sub Boost`, `Drive / Grit`, and `Glide Time` for bass/lead macro tweaks.
- **Fruity Parametric EQ 2**: Cut narrow, boost wide. Watch `Band 1 (Sub)`, `Band 2 (Bass)`, `Band 3 (Low-Mid mud)`, `Band 5 (Presence)`, and `Band 7 (Air)`.
- **Fruity Limiter**: Preserve punch by pairing modest `Gain` with `Ceiling` at `-0.3` to `-1.0 dBTP` (`-1.0 dBTP` for streaming/Atmos), `Attack` `1–5 ms`, `Release` `80–160 ms`.
- **Fruity Reverb 2**: Always raise `Low Cut` (`200–350 Hz`) and tame `High Cut` (`5–8 kHz`) on send tracks (`Wet Level: 1.0`) to keep vocals and drums clear.
- **Spatial VST3 Panners** (*Dolby Atmos Beam*, *DearVR Pro*, *IEM MultiEncoder*, etc.): Bind via `fl_spatial_bind_vst3` so `X`, `Y`, `Z`, `Size`, and `Binaural` sync directly from the Spatial Renderer tab into FL Studio's mixer slot via `fl_spatial_sync_to_fl`.

## Tool & Resource Map
- `fl://plugins/{id}`, `fl_is_plugin_valid`, `fl_get_plugin_name`, `fl_get_plugin_param_count`, `fl_get_plugin_params`, `fl_search_plugin_params`, `fl_get_plugin_param_value`, `fl_set_plugin_param_value`, `fl_get_preset_count`, `fl_next_preset`, `fl_prev_preset`, `fl_get_plugin_color`, `fl_spatial_bind_vst3`.

# Synthesis & Sound-Shaping Recipes

Supporting reference for the `sound-design` skill. All parameter values are expressed in normalized `0.0–1.0` FL Studio wrapper space; always confirm actual names/indices with `fl_search_plugin_params` first.

## 1. Core Archetype Recipes

| Target Sound | Filter Cutoff | Resonance | Drive / Sat | Env Attack | Env Decay | Env Sustain | Env Release | FX / Width |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **Warm Analog Pad** | `0.34–0.46` | `0.10–0.20` | `0.20–0.32` | `0.35–0.55` | `0.50–0.65` | `0.70–0.85` | `0.58–0.76` | Chorus `0.28`, Reverb `0.38`, Detune `0.32` |
| **Tight Melodic Pluck** | `0.52–0.68` | `0.16–0.28` | `0.12–0.22` | `0.01–0.04` | `0.18–0.32` | `0.05–0.18` | `0.16–0.28` | Delay `0.22`, Reverb `0.25` |
| **Acid / Bite Lead** | `0.42–0.64` | `0.55–0.78` | `0.35–0.58` | `0.01–0.05` | `0.28–0.44` | `0.35–0.55` | `0.18–0.30` | Distortion `0.25–0.42`, subtle Chorus |
| **Wide Reese Bass** | `0.28–0.45` | `0.14–0.26` | `0.30–0.48` | `0.04–0.10` | `0.45–0.60` | `0.75–0.92` | `0.24–0.36` | Unison Detune `0.45–0.65` (HPF stereo side!) |
| **Punchy Clean Sub** | `0.18–0.32` | `0.08–0.15` | `0.14–0.28` | `0.00–0.03` | `0.28–0.46` | `0.60–0.82` | `0.14–0.24` | Mono (`stereo_separation: -0.9`), minimal FX |
| **Lush Ambient Wash** | `0.48–0.62` | `0.12–0.22` | `0.06–0.14` | `0.48–0.70` | `0.62–0.80` | `0.78–0.94` | `0.72–0.90` | Chorus `0.40`, Reverb `0.55–0.75` |

## 2. Macro Mapping Strategy
When building a single expressive macro control:
- **Warmth**: inversely couple `Filter Cutoff` (`1.0 - macro * 0.65`) with `Drive / Saturation` (`macro * 0.75`).
- **Energy / Lift**: couple `Cutoff` (`+`), `FM / Wavetable Pos` (`+`), `Distortion Mix` (`+`), and `Noise Level` (`+`).
- **Space**: couple `Reverb Mix` (`+`), `Decay` (`+`), and `Stereo Unison` (`+`) while keeping `Low Cut` firm so mud never builds up.

## 3. Snapshot Morphing Tips
- Save Snapshot `A` (dry/intimate verse patch) and Snapshot `B` (bright/wide chorus patch) on the same `target_key`.
- Morph via `fl_morph_plugin_snapshots` at `0.25`, `0.50`, and `0.75` to discover musical in-between voicings for Pre-Chorus and Breakdown transitions.
- Avoid randomizing `Master Volume`, `Output Level`, or `Ceiling` parameters — keep loudness stable so A/B comparisons aren't fooled by volume bias.

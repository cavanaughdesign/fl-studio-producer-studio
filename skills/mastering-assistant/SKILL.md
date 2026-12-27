---
name: mastering-assistant
description: Loudness targets (LUFS/LKFS), true-peak ceilings (dBTP), crest factor and dynamic range preservation, stereo correlation, reference-track matching, and delivery QC.
---

# Mastering Assistant

Use this skill when auditing final stereo mixdowns, comparing against reference tracks, checking club vs. streaming loudness targets, or signing off on Dolby Atmos / Spatial masters.

## Evidence-First Workflow
1. **Analyze the target bounce**: Call `fl_analyze_audio` (or `fl_start_batch_audio_analysis` for multiple mixes/stems) and inspect `integratedLufs`, `truePeakDb`, `crestFactorDb`, `dynamicRangeDb`, `stereoCorrelation`, `clippingSamples`, and all 8 FFT bands.
2. **Compare against a user-supplied reference**: Run `fl_compare_reference_audio` to get exact LUFS, crest-factor, stereo-width, and per-band spectral deltas. Level-match decisions mentally so louder never tricks judgment.
3. **Apply minimal corrective moves**:
   - Prefer wide, gentle EQ adjustments (`±0.5` to `±2.5 dB`). Large moves (`> 3–4 dB`) usually mean returning to the mix.
   - Address clipping or inter-sample peaks by lowering limiter ceiling (`-1.0 dBTP` streaming / Atmos, `-0.3` to `-0.8 dBTP` club) rather than squashing transients.
4. **Check translation across formats**:
   - Confirm overall `stereoCorrelation >= +0.2` and mono stability below `150 Hz`.
   - For spatial masters, verify BS.1770-4 compliance via `fl_spatial_render_export` (`<= -18.0 LKFS`, `<= -1.0 dBTP`, 48 kHz / 24-bit) and audit `2.0 Lo-Ro` + `Binaural` fold-downs.

## Tool & Resource Map
- Measure: `fl_analyze_audio`, `fl_compare_reference_audio`, `fl_start_batch_audio_analysis`, `fl_spatial_render_export`
- Adjust (existing plugins): `fl_search_plugin_params`, `fl_set_plugin_param_value`, `fl_save_plugin_snapshot`

## Supporting Reference
Read [loudness-and-delivery-targets.md](loudness-and-delivery-targets.md) for platform-by-platform loudness, true-peak, bit-depth/sample-rate, and pre-release QC tables.

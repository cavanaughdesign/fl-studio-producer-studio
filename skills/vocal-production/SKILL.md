---
name: vocal-production
description: Vocal chain gain staging, EQ clarity, sibilance control, compression, send-based reverb/delay, stereo doubles, and 3D spatial vocal staging.
---

# Vocal Production

Use this skill when mixing lead vocals, harmonies, ad-libs, or backing doubles in FL Studio.

## Signal-Chain Playbook
1. **Gain staging & cleanup first**: Keep vocal mixer peaks healthy (`-12` to `-6 dBFS`) before hitting compressors. High-pass at `80–120 Hz` to remove rumble and plosives while keeping chest warmth (`180–300 Hz`).
2. **Carve space around the vocal**: Check `fl_analyze_audio` and `fl://mixer/routing`. Dip low-mid buildup (`250–500 Hz`) and narrow vocal-presence clashes (`1.5–3.5 kHz`) on backing keys/guitars *before* aggressively boosting the vocal.
3. **Control dynamics smoothly**: Use serial compression when needed (e.g., fast peak control catching `2–4 dB` transients, followed by smoother leveling `3–5 dB`). Control harsh `"S"`/`"T"` peaks in the `5–9 kHz` region.
4. **Use dedicated Reverb & Delay sends**: Route the vocal track via `fl_set_mixer_routing` to separate `Reverb Send` and `Delay Send` inserts (`Wet Level: 100%`) instead of washing out the dry insert. Set reverb `Pre-Delay` to `20–40 ms`, `Low Cut` `220–350 Hz`, and `High Cut` `5.5–8 kHz`.
5. **Stereo width & doubles**:
   - Lead vocal: Dead center (`pan: 0.0`).
   - Double-tracked / harmony pairs: Symmetrical panning (`±0.45` to `±0.75`), tucked `6–10 dB` below lead and slightly darker/high-passed higher (`180–250 Hz`).
   - Ad-libs: Wider (`±0.6` to `±0.9`), wetter send levels, optional band-pass character.
6. **Spatial Renderer (Atmos-compatible) placement**: Keep lead vocal as a focused `3D Object` near front-center (`x: 0, y: 0.8–0.92, z: 0.1–0.2, size: 0.08–0.15, binaural_mode: 'near'`), while pushing reverb/delay returns to `binaural_mode: 'far'` and elevated rear corners.

## Automated Vocal Audit & Stack Tools
- **Local vocal DSP & masking**: Call `fl_analyze_vocal_dsp` (sibilance spike ratio, plosive/rumble, mud-to-presence, breath/phrase ratio, and optional two-stem vocal-vs-beat masking).
- **Perceptual listening**: Load the `gemini-audio-intelligence` skill and call `fl_analyze_audio_gemini` (`focus: 'vocal_take'` or `'vocal_vs_beat'`) when `GEMINI_API_KEY` is configured.
- **Vocal arrangement & routing**: Build Lead/Doubles/Harmonies/Ad-lib section plans with `fl_plan_vocal_arrangement`, and stage safe center/L-R panning & Reverb/Delay sends via `fl_stage_vocal_chain_plan`.

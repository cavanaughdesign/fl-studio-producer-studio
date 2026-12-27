# Vocal & Mix Audit Rubric (Gemini + Local DSP)

Supporting reference for the `gemini-audio-intelligence` skill.

## 1. Choosing the Right Gemini `focus` Mode

| Task | `focus` | `file_path` | `secondary_file_path` | Primary Outputs |
| :--- | :--- | :--- | :--- | :--- |
| Solo vocal critique | `vocal_take` | Vocal stem | — | Pitch/timing feel, sibilance/plosive character, EQ/comp/de-ess chain |
| Vocal sitting in beat | `vocal_vs_beat` | Vocal stem | Instrumental / beat | Pocket depth, frequency masking collisions, beat-carving EQ moves |
| Overall mixdown review | `full_mix` | Stereo bounce | — | Balance, tonal curve, dynamics, stereo image, translation risks |
| Reference track matching | `reference_compare` | Your mix | Reference track | Perceived loudness, brightness, width, low-end & vocal level deltas |
| Structure & energy audit | `arrangement_map` | Full song bounce | — | Timestamped sections, energy arc, transition ideas, vocal stack cues |

## 2. Local Vocal DSP Risk Thresholds (`fl_analyze_vocal_dsp`)

| Metric | Definition | `low` | `moderate` | `high` | Action |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **`sibilance_ratio_db`** | `5–9 kHz` RMS dB minus `1–4 kHz` core dB | `<= -8 dB` | `-8` to `-2 dB` | `> -2 dB` | De-ess `6–8 kHz` (`3–6 dB` GR on harsh bursts) |
| **`plosive_rumble_db`** | `20–100 Hz` RMS dB minus `120–500 Hz` body dB | `<= -14 dB` | `-14` to `-6 dB` | `> -6 dB` | HPF `80–110 Hz`, `18–24 dB/oct` before compression |
| **`mud_to_presence_db`** | `250–500 Hz` minus `2.5–5 kHz` | `< +4 dB` | `+4` to `+8 dB` | `> +8 dB` | Bell dip `280–360 Hz` (`-2` to `-3 dB`) or light `3.5 kHz` lift |
| **`silence_ratio`** | Fraction of `50 ms` frames `< -40 dBFS` | `< 0.20` | `0.20–0.35` | `> 0.35` | Trim/clip-gain breaths & gaps before heavy compression |
| **Masking `margin_db`** | `vocal_db - instrumental_db` per band | `>= +6 dB` | `+3` to `+6 dB` | `< +3 dB` | Carve competing beat/keys `1.5–3 dB` before boosting vocal |

## 3. Genre Vocal Stack Layering Matrix (`fl_plan_vocal_arrangement`)

| Style | Intro / Outro | Verse | Pre-Chorus / Build | Chorus / Drop | Bridge / Breakdown |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`pop_rnb`** | Hum / airy tail | Centered dry lead | Lead + L/R doubles | Lead + L/R doubles + High/Low harmonies | Stacked wide harmonies |
| **`hiphop_trap`** | Filtered ad-libs | Dry centered lead + sparse bar-end ad-libs | — | Lead + tight doubles + punch ad-libs + opt octave low | Wide harmony/reverb swell |
| **`edm_vocal`** | Vocal chop + pad | Intimate lead + light room | Rising throw + harmony swell | Chop hook + wide L/R doubles | Exposed dry vocal + lush delay |

## 4. Supported Audio MIME Types (Gemini Native Audio)
`audio/wav`, `audio/mp3`, `audio/aiff`, `audio/aac`, `audio/ogg`, `audio/flac`, `audio/mpeg`, `audio/m4a`, `audio/l16`, `audio/opus`, `audio/alaw`, `audio/mulaw`, `audio/webm`.
- Files `<= 20 MB`: transmitted inline as base64.
- Files `> 20 MB`: uploaded via Gemini Files API (`client.files.upload`) and deleted automatically in a `finally` block.
- *Local DSP metrics (`vocal_dsp` / `masking`) run automatically on `.wav` inputs; compressed formats (MP3/M4A/FLAC/OGG) are sent directly to Gemini native audio.*

## 5. FL Studio Execution Mapping
- **Safe mixer/pan/send setup**: `fl_stage_vocal_chain_plan` (Lead `pan: 0`, Doubles `±0.50` / `vol: 0.45`, Harmonies `±0.72` / `vol: 0.36`, Reverb Send `32%`, Delay Send `24%`).
- **Existing plugin tweaks**: `fl_search_plugin_params` → `fl_save_plugin_snapshot` → `fl_set_plugin_param_value`.
- **3D Atmos vocal staging**: `fl_spatial_update_node` (`binaural_mode: 'near'`, `x: 0, y: 0.85, z: 0.12, size: 0.10` for Lead; `'far'` for Reverb/Delay).
- **Hard FL Studio limits**: Cannot load new vocal pitch/de-ess plugins or slice/comp vocal audio clips on the Playlist directly via scripting.

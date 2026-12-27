# 8-Band EQ Masking & Dynamics Reference

Supporting reference for the `mix-engineer` skill. Band boundaries match the built-in FFT analyzer (`server/engines/audio-analysis.ts` and `dsp/analyze.py`).

## 1. Frequency Band Diagnostic Table

| Analyzer Band | Range | Musical Content | Excess Symptoms | Clean-Up Move |
| :--- | :---: | :--- | :--- | :--- |
| **`sub`** | `20–60 Hz` | Sub bass, 808 fundamental, kick low | Rumble, eats limiter headroom | HPF non-bass at `80–120 Hz`; mono below `150 Hz` |
| **`bass`** | `60–250 Hz` | Kick punch, bass body, snare/vocal weight | Boominess, kick-bass cloud | Decide kick vs bass owner; dip competing synth `120–200 Hz` |
| **`low_mid`** | `250–500 Hz` | Chord body, guitars, snare ring | Boxy, muddy, veiled vocals | Gentle `-2` to `-3.5 dB` bell around `300–380 Hz` on dense pads |
| **`mid`** | `500–2000 Hz` | Core vocal/snare/lead intelligibility | Honky (`800–1.2k`) or hollow | Carve backing keys/guitars modestly before boosting lead |
| **`upper_mid`** | `2–4 kHz` | Attack, edge, vocal diction | Ear fatigue, harshness | Dynamic/bell dip `-1.5` to `-3 dB` on harsh synths |
| **`presence`** | `4–6 kHz` | Clarity, crisp snare snap, guitar bite | Piercing, brittle | Check hi-hat/synth peaks competing with vocal consonants |
| **`brilliance`** | `6–12 kHz` | Sibilance (`6–9k`), cymbals, shimmer | Sizzly, harsh `"S"`/`"T"` | De-ess vocals; low-pass aggressive reverb tails `6–8 kHz` |
| **`air`** | `12–20 kHz` | Openness, sheen, breath | Thin/hissy noise floor | Subtle `+0.5` to `+1.5 dB` wide shelf only if balanced below |

## 2. Common Masking Pairs
- **Kick ↔ Bass**: Carve `55–80 Hz` or sidechain duck bass `2–5 dB` (`release: 60–140 ms`).
- **Lead Vocal ↔ Keys / Guitars**: Cut `1.5–3 kHz` (`-2 dB` wide) on chords before pushing vocal fader.
- **Snare ↔ Thick Chords**: Dip `200 Hz` body or `3–4 kHz` snap slightly on sustained pads.
- **Reverb Send ↔ Dry Mix**: Always HPF reverb return at `200–350 Hz` and LPF at `5–8 kHz`.

## 3. Bus Dynamics Starting Points
- **Drum Bus Glue**: Ratio `2:1–4:1`, Attack `10–30 ms` (let transient punch through), Release `60–120 ms` / auto, GR `1.5–3.5 dB`.
- **Mix Bus Glue**: Ratio `1.5:1–2:1`, Attack `30 ms`, Release `100 ms` / auto, GR `1–2 dB` max.
- **Vocal Control**: Ratio `3:1–4:1`, Attack `5–12 ms`, Release `40–80 ms`, GR `3–6 dB` on peaks.

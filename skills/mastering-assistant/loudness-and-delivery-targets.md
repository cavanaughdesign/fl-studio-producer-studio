# Loudness, Dynamic Range & Delivery Targets

Supporting reference for the `mastering-assistant` skill.

## 1. Stereo & Spatial Delivery Targets

| Destination / Format | Integrated Loudness | True Peak Ceiling | Crest Factor / LRA | Sample Rate / Bit Depth |
| :--- | :---: | :---: | :---: | :---: |
| **Spotify / YouTube / Tidal (Stereo)** | `-14` to `-11 LUFS` | `-1.0 dBTP` | Crest `>= 8 dB` | `44.1 / 48 kHz`, `24-bit` |
| **Apple Music (Stereo / Digital Master)** | `-16` to `-13 LUFS` | `-1.0 dBTP` | Crest `>= 8 dB` | `44.1 / 48 kHz`, `24-bit` |
| **Club / DJ / Bass Electronic (WAV)** | `-9` to `-7 LUFS` | `-0.3` to `-0.8 dBTP` | Crest `>= 6 dB` | `44.1 / 48 kHz`, `24-bit` |
| **Dolby Atmos Music (ADM BWF)** | **`<= -18.0 LKFS`** | **`<= -1.0 dBTP`** | Natural dynamics | **`48 kHz`, `24-bit`** |
| **Broadcast / Film / Streaming Video** | `-24 LKFS` (±2) | `-2.0 dBTP` | LRA `4–12 LU` | `48 kHz`, `24-bit` |

## 2. Dynamic & Stereo Health Thresholds
- **Digital clipping (`clippingSamples > 0`)**: Always resolve before release — pull input gain down `2–3 dB` and enforce a true-peak ceiling.
- **Stereo correlation (`-1.0` to `+1.0`)**:
  - `+0.5` to `+1.0`: Tight, mono-safe.
  - `+0.2` to `+0.5`: Wide and healthy for modern stereo pop/electronic.
  - `0.0` to `+0.2`: Check mono fold-down carefully for hollow vocal/synth phase shifts.
  - `< 0.0`: Phase cancellation risk — narrow stereo spread below `150 Hz` and inspect widener plugins.

## 3. Pre-Release QC Checklist
- [ ] Zero clipping samples (`clippingSamples === 0`).
- [ ] True peak obeys destination ceiling (`-1.0 dBTP` for streaming & Atmos).
- [ ] Start/end trimmed cleanly with tiny fade-in/out to prevent DC clicks.
- [ ] Mono check preserves lead vocal, kick, bass, and snare balance.
- [ ] Headphone binaural check (`Off`/`Near`/`Mid`/`Far`) preserves punch for spatial mixes.
- [ ] Real FL split-mixer stems used (`used_real_stems: true`) for final ADM BWF handoff to official Dolby Atmos Renderer.

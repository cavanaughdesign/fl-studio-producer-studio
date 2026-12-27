---
name: spatial-audio
description: Dolby Atmos-compatible 3D spatial mixing, 7.1.2 bed vs. object routing, binaural render modes, VST3 spatial panner binding, split-mixer stem workflows, BS.1770-4 loudness compliance, and ITU-R BS.2076 ADM BWF export.
---

# Spatial Audio & Atmos-Compatible Renderer

Use this skill when staging tracks in 3D space, assigning 7.1.2 beds vs. dynamic objects, tuning headphone binaural translation, binding third-party spatial VST3 panners inside FL Studio, auditing Dolby Atmos streaming loudness compliance, or exporting ADM BWF masters.

## Core Workflow
1. **Inspect first**: Read `fl://spatial/renderer` (or call `fl_spatial_get_session`) to inspect existing nodes, monitor layout, detected FL Studio spatial VST3 panners, and current loudness status. Open the visual workspace with `open_spatial_renderer` when interactive 3D editing helps.
2. **Assign 7.1.2 Beds vs. 3D Objects deliberately**:
   - **7.1.2 Bed (`Ch 1–10`)**: Anchor foundational, phase-sensitive, or diffuse channel-based elements — kick, sub/808 bass, LFE sends, drum bus, and bed-wide reverb returns.
   - **3D Objects (`Ch 11–128`)**: Promote localized, moving, or focal elements — lead vocals, synths, guitars, percussion hits, delays, and ear-candy FX — so the renderer places them precisely across any speaker array (`9.1.6`, `7.1.4`, `5.1.4`, `5.1`, `2.0`, `Binaural`).
3. **Set Binaural Render Modes per node** (for headphone translation):
   - `off`: Kick, sub, 808, and LFE-heavy elements (preserves transient punch and phase stability on headphones).
   - `near`: Lead vocals, snare, main hook (intimate, focused, close-to-head clarity).
   - `mid`: Keys, hats, rhythmic guitars, supporting drums (balanced width and room depth).
   - `far`: Reverbs, delays, ambient pads, risers (spacious rear/overhead envelopment).
4. **Apply or sculpt spatial staging**:
   - For rapid starting points, call `fl_spatial_apply_preset` (`immersive_club`, `intimate_vocal`, `cinematic_wide`, `overhead_ambient`, `tight_punch_bed`).
   - For targeted placement, call `fl_spatial_update_node` with Cartesian coordinates `x` (`-1` L .. `+1` R), `y` (`-1` Rear .. `+1` Front), `z` (`0` Floor .. `1` Ceiling), `size` (`0` point .. `1` diffuse), `gain_db`, and `lfe_send`.
5. **Bridge FL Studio honestly (3-tier architecture)**:
   - **Tier A — Mixer Sync**: Always stage edits back to FL Studio through `fl_spatial_sync_to_fl` (creates a reviewable, reversible `ChangePlan` mapping `x` → pan, `size` → stereo separation, `gain_db` → fader, and `muted` → mute).
   - **Tier B — VST3 Spatial Panners**: If `detected_vsts` lists plugins such as *Dolby Atmos Beam*, *DearVR Pro*, or *IEM MultiEncoder*, bind them via `fl_spatial_bind_vst3` so `X/Y/Z/Size/Binaural` sync directly into the FL mixer slot inside the same Change Plan.
   - **Tier C — Split-Mixer Stems**: FL Studio scripts cannot capture raw multichannel PCM audio buffers. Guide the user to export `File → Export → WAV → Split mixer tracks`, then load them via `fl_spatial_import_stems` (within allowed directories) for true multi-track HRTF auditioning and offline exports.
6. **Check translation, trims, and BS.1770-4 loudness**:
   - Test across `9.1.6`, `7.1.4`, `5.1`, `2.0`, and `binaural` using `fl_spatial_set_monitoring` (use `muted_arrays` to solo/mute Floor, Height, or LFE layers and `dim_enabled` for `-20 dB` checks).
   - Keep music mixes compliant with Dolby Atmos streaming targets: **Integrated `<= -18.0 LKFS`** and **True Peak `<= -1.0 dBTP`** at **48 kHz / 24-bit**.
7. **Export & verify**:
   - Run `fl_spatial_render_export` for `adm_bwf` (24-bit/48 kHz WAV with binary `chna` + XML `axml` chunks and `.adm.xml` sidecar), `binaural`, `2.0`, `5.1`, or `7.1.4`.
   - Report the exact `integrated_lkfs`, `true_peak_dbtp`, `lra_lu`, `compliant` boolean, and whether `used_real_stems` was `true` or `false` (preview synth stems).

## Supporting Reference
Read `atmos-specs-and-workflows.md` in this skill for Cartesian genre staging tables, trim/downmix coefficients, ADM BWF (`chna`/`axml`) handoff details, and FL Studio VST3/stem setup instructions.

# FL Studio Scripting API Capabilities & Honest Limits

Supporting reference for the `fl-studio-expert` skill.

## 1. High Feasibility (Supported Natively Today)
- **Transport**: Play/pause, stop, record, position, song length, loop mode (`pattern`/`song`), playback speed.
- **Channel Rack & Step Sequencer**: Channel inspection, volume, pan, mute, solo, naming, coloring, mixer routing, note trigger, step bits, per-step params (`pitch`, `velocity`, `release`, `fine_pitch`, `pan`, `mod_x`, `mod_y`, `shift`), and batched step writes.
- **Patterns**: Listing, renaming, coloring, length inspection, switching, and cloning.
- **Mixer**: Track count/info, volume, pan, stereo separation, mute, solo, arm, naming, coloring, routing/sends, peak meters, and plugin slot inspection.
- **Existing Plugins**: Validity checks, names, colors, parameter read/write (normalized `0.0–1.0`), preset count, next/prev preset.
- **Piano Roll**: Read/write/clear/delete notes via `ComposeWithLLM.pyscript` with atomic writes, `request_id` envelope, and `state_hash` readback verification.
- **Spatial Metadata (Tier A)**: Syncs `X`-pan, `size` (stereo separation), `gain_db`, and `mute` directly to FL mixer tracks via Change Plans.
- **Spatial VST3 Control (Tier B)**: Drives exposed `X/Y/Z/Size/Binaural` parameters on already-loaded spatial VST3 plugins (e.g., *Dolby Atmos Beam*, *DearVR Pro*, *IEM MultiEncoder*).

## 2. Bridged via Local Engines (Outside FL Scripting)
- **Audio Analysis & DSP**: Pure TypeScript FFT/LUFS/true-peak/stereo analyzer (plus optional Python `numpy`/`soundfile` helper `dsp/analyze.py`) operating on exported WAV/audio files.
- **Spatial Renderer & ADM BWF (Tier C)**: 48 kHz Web Audio HRTF binaural auditioning, offline 24-bit/48 kHz renders (`binaural`, `2.0`, `5.1`, `7.1.4`), BS.1770-4 loudness compliance, and ITU-R BS.2076 ADM BWF `.wav` export (`chna` + `axml`) using imported FL split-mixer WAV stems (or preview synth stems).
- **Sample Library**: Local WAV scanning, starter kit generation, SHA-256 duplicate detection, cosine-similarity matching, non-destructive trim/normalize, and SMF Type 0 `.mid` export.

## 3. Known FL Studio API Limits (Not Exposed by Scripting)
- **Loading arbitrary new VST/AU plugins**: Only already-loaded plugins can be inspected and controlled.
- **Direct Playlist clip editing/slicing**: Arrangement Studio manages blueprints, pattern organization, and track names/colors; clip placement/slicing stays inside FL Studio's UI.
- **Automatic full-project stem rendering**: Requires FL Studio's native `File → Export → WAV → Split mixer tracks` action.
- **Direct live per-track PCM audio buffer access**: MIDI scripts run in a low-priority control thread and cannot read raw audio buffers; live PCM taps require an optional native JUCE VST3 companion plugin.
- **Full opaque VST binary rollback**: Snapshots restore exposed DAW state (mixer, routing, step grids, Piano Roll notes), not arbitrary unexposed third-party plugin binary presets.
- **Official Dolby `.atmos` / `E-AC-3 JOC` encoding**: Proprietary Dolby encoding requires importing the exported ADM BWF `.wav` into the official Dolby Atmos Renderer, Logic Pro, or Nuendo.

## 4. Bridge Transport & Hardening
- **Serialized FIFO queue**: `queue/<request_id>.json` → `responses/<request_id>.json` with atomic `.tmp` + rename and timeout orphan cleanup (async `fs/promises` on Node side).
- **Handshake**: Active `system.ping` + `system.getCapabilities` check (MIDI port existence alone is never treated as connectivity).
- **Events**: Throttled `events.jsonl` emitted from FL Studio callbacks (`OnRefresh`, `OnProjectLoad`, `OnUpdateMeters`) and bridged to MCP Events & SSE.
- **Security**: Loopback-only (`127.0.0.1`) HTTP & `StandaloneUiServer` with official SDK Host/Origin checks, `realpathSync` filesystem allowlists (`FL_ALLOWED_DIRS`), payload/audio size caps (`413`), and stderr-only JSONL logging.

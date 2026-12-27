<p align="center">
  <img src="docs/media/fs-logo.png" alt="FL Studio Producer Studio (FS) Logo" width="112" height="112" />
</p>

<h1 align="center">FL Studio Producer AI Studio</h1>

<p align="center"><strong>Your AI producer, mixing engineer, sound designer &amp; spatial-audio mastering assistant — living right inside FL Studio.</strong></p>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-2.0.0-f59e0b?style=flat-square" />
  <img alt="MCP" src="https://img.shields.io/badge/MCP-v2-38bdf8?style=flat-square" />
  <img alt="Tools" src="https://img.shields.io/badge/tools-142-22c55e?style=flat-square" />
  <img alt="Skills" src="https://img.shields.io/badge/skills-14-a855f7?style=flat-square" />
  <img alt="Tests" src="https://img.shields.io/badge/tests-31%20passing-22c55e?style=flat-square" />
  <img alt="Vulnerabilities" src="https://img.shields.io/badge/prod%20vulns-0-22c55e?style=flat-square" />
</p>

<p align="center">
  <img src="docs/media/studio-preview.gif" alt="FL Studio Producer Studio animated tour" width="860" />
</p>

Tell your AI what you want to *hear* — and watch it happen in a full interactive studio, right inside your chat:

> *"Give me a more energetic drum variation, but leave my kick and snare alone."*
> *"Keep the rhythm of these notes, but reharmonize them — show me three options."*
> *"Is my vocal fighting the beat? Fix the panning and reverb sends, and let me approve it first."*
> *"Put this mix in 3D and export it for Dolby Atmos."*

No blind edits. No "trust me" button. **You see every change, approve it, and it's verified and reversible.**

> [!NOTE]
> **What this is (and isn't):** This is **not** a text-to-audio song or AI vocal generator (it does not synthesize finished MP3/WAV songs or AI singing voices from a prompt like Suno or Udio).
> It is an **AI-assisted DAW copilot for FL Studio**: it writes and edits **MIDI notes, drum patterns, mixer routing, plugin parameters, arrangement plans, and 3D spatial beds/objects**, and **analyzes your own recorded vocals, stems, and mixes** via local DSP and optional Gemini multimodal listening.

## Why You'll Love It

- **A real studio, not a chat log** — Pattern Lab, Piano Roll, Intelligent Mixer, Sound Design, Arrangement, Spatial Renderer, and Sample Browser as one interactive app, in Dark or Light mode, inline or fullscreen.
- **Safe by design** — every AI edit follows *Inspect → Plan → Preview → Approve → Apply → Verify*. Lock your kick, your lead, or a whole section; the AI can't touch it. Something off? **Automatic rollback.**
- **It can actually listen** — built-in loudness, true-peak, spectrum, stereo and vocal analysis, plus optional **Gemini multimodal audio listening** for feedback on pitch, phrasing, sibilance and how your vocal sits against the beat.
- **Immersive audio, built in** — a 3D room view, live binaural headphone preview, loudness compliance checks (-18 LKFS / -1 dBTP), and **ADM BWF export** ready for the official Dolby Atmos Renderer.
- **A producer's brain on tap** — 14 bundled expert skills covering music theory, drum programming, mixing, mastering, vocals, sound design, arrangement and more.
- **Try it in 2 minutes, no DAW required** — a stateful FL Studio simulator runs automatically when FL Studio isn't connected, so you can explore everything instantly.
- **Private & local** — runs on your machine, loopback-only, with filesystem allowlists. Cloud audio analysis only happens if *you* add an API key.

## Quick Start

```powershell
# Windows
.\install.ps1
```

```bash
# macOS / Linux
./install.sh
```

Then add the server to your MCP client (Claude Desktop, Claude Code, Antigravity, ...) — the installer prints the exact config, or run `.\install.ps1 -ConfigureClients` to do it for you — and ask:

> *"Open Producer Studio."*

That's it. Full setup, FL Studio controller install and `.env` options are in [Installation & Setup](#installation--setup).

---

## Under the Hood

Built as a **TypeScript MCP v2 server** (`@modelcontextprotocol/server@2.6.0`, `2026-07-28` with automatic `2025-11-25` fallback) plus a single-file **React MCP App** (`@modelcontextprotocol/ext-apps@2.2.0`), with durable SQLite tasks and Skills over MCP.

- **142 MCP Tools**: 61 legacy-parity tools + 78 new studio, spatial, vocal, Gemini audio, job, elicitation, and workspace tools + 3 app-only UI RPC tools.
- **8 Interactive MCP App Workspaces**: Delivered in one self-contained HTML bundle (`dist/ui/mcp-app.html`, `~585 kB`, zero external CDNs) with **Dark & Light modes** and a **portable 3-step fullscreen ladder**.
- **14 Production Skills over MCP** (`io.modelcontextprotocol/skills`, `strict: true`) with 8 deep sibling reference guides.
- **18 Dynamic Resources & Templates** with argument completions + **7 reusable workflow prompts**.
- **Non-Destructive AI Editing**: `Inspect → Plan → Preview → Approve → Apply → Verify` with lock conflict detection, SQLite before/after snapshots, and **automatic rollback** on verification mismatch.
- **3-Tier Spatial Renderer**: 3D Room View, auto-detected VST3 spatial panner binding, live 48 kHz Web Audio HRTF binaural auditioning, ITU-R BS.1770-4 loudness compliance (`-18.0 LKFS` / `-1.0 dBTP`), and ITU-R BS.2076 ADM BWF `.wav` export (`chna` + `axml`).
- **Hardened Local Security**: Loopback-only (`127.0.0.1`) HTTP & pop-out servers, official SDK Host/Origin validators, `realpathSync` filesystem allowlists, `413` size caps, fail-fast Zod config, stderr-only JSONL logging, and `0` production npm vulnerabilities.

---

## Screenshots & Video Demos

### Video Walkthroughs (H.264 MP4)

- **[Full Studio Walkthrough (`studio-tour-demo.mp4`, ~2.0 MB)](docs/media/studio-tour-demo.mp4)** — Dashboard, Pattern Lab A/B diffing, Piano Roll ghost notes & reharmonizations, Intelligent Mixer Vocal DSP & verified Change Plan routing, EDM Vocal Arrangement blueprint, and Spatial Renderer (Dark & Light modes).
- **[Spatial Renderer 3D Demo (`spatial-renderer-demo.mp4`, ~176 KB)](docs/media/spatial-renderer-demo.mp4)** — 3D Room View (`3D Orbit`, `Top`, `Front`, `Side`), speaker layouts (`9.1.6` / `7.1.4` / `Binaural`), VST3 panner binding, and ADM BWF export.

### Workspace Screenshots (`1440×900`)

| Spatial Renderer (Dark Mode — `COMPLIANT`, `-18.82 LKFS`) | Spatial Renderer (Light Mode) |
| :---: | :---: |
| ![Spatial Renderer Dark Mode](docs/media/spatial-renderer-dark.png) | ![Spatial Renderer Light Mode](docs/media/spatial-renderer-light.png) |

| Intelligent Mixer, Vocal DSP & Gemini Audit | Arrangement Studio & Vocal Stack Blueprint |
| :---: | :---: |
| ![Intelligent Mixer Vocal DSP](docs/media/mixer-vocal-dark.png) | ![Arrangement Studio Vocal Blueprint](docs/media/arrangement-vocal-dark.png) |

| Pattern Lab (Locked Kick & A/B Diffing) | Interactive Piano Roll (Ghost Notes & Reharmonize) |
| :---: | :---: |
| ![Pattern Lab A/B Diff](docs/media/pattern-lab-dark.png) | ![Interactive Piano Roll](docs/media/piano-roll-dark.png) |

| Project Dashboard, Locks, Snapshots & Change History |
| :---: |
| ![Project Dashboard](docs/media/dashboard-dark.png) |

---

## Architecture

```text
┌──────────────────────────────────────────────────────────┐
│ AI Client / MCP Host                                     │
│ Conversation + Interactive MCP App (inline / fullscreen) │
└───────────────────────────┬──────────────────────────────┘
                            │ MCP v2 (2026-07-28, fallback 2025-11-25)
                            │ stdio  OR  Streamable HTTP (127.0.0.1)
┌───────────────────────────▼──────────────────────────────┐
│ TypeScript MCP Server (server/)                          │
│ - config.ts (Zod v4 env validation, fail-fast)           │
│ - shared/logger.ts (JSONL stderr-only)                   │
│ - shared/path-guard.ts (realpath + size caps)            │
│ - 142 Tools · 18 Resources · 7 Prompts · 14 Skills       │
│ - TasksExtension (SQLite, principal-scoped)              │
│ - EventsExtension (process-scoped single listener)       │
│ - StandaloneUiServer (loopback, Host/Origin/CSP checks)  │
├──────────────────────────────────────────────────────────┤
│ Production Engines (server/engines/)                     │
│ - MusicTheory · VariationEngine · ChangePlanner          │
│ - GeminiAudio (@google/genai, timeouts/retries/Zod/rate) │
│ - AudioAnalysis (TS FFT/LUFS/Vocal + dsp/analyze.py)     │
│ - SampleLibrary (index, SHA-256 dupes, trim, SMF export) │
│ - SpatialEngine (3D pan, BS.1770-4, HRTF, ADM BWF)       │
├──────────────────────────────────────────────────────────┤
│ Persistence (node:sqlite, WAL, PRAGMA user_version = 4)  │
├──────────────────────────────────────────────────────────┤
│ Bridge Layer (server/bridge/)                            │
│ - BridgeManager (live vs simulator, monotonic revision)  │
│ - LiveFLBridge (async fs/promises FIFO queue + events)   │
│ - SimulatorFLBridge ("Midnight Drive (Sim)" fallback)   │
└───────────────────────────┬──────────────────────────────┘
                            │ queue/<id>.json -> responses/<id>.json
┌───────────────────────────▼──────────────────────────────┐
│ FL Studio Python Integration                             │
│ - fl_controller/device_FLStudioMCP.py                    │
│ - scripts/ComposeWithLLM.pyscript (hash verification)    │
└──────────────────────────────────────────────────────────┘
```

See [`docs/architecture.md`](docs/architecture.md) for ADRs (ADR-001 through ADR-008) and design rationale.

---

## Interactive MCP App Workspaces

Served via `ui://fl-studio-producer-studio/app.html` (`text/html;profile=mcp-app`) and standalone at `http://127.0.0.1:<port>/mcp-app.html`.

| Workspace | Opener Tool | Capabilities |
| :--- | :--- | :--- |
| **Dashboard** | `open_producer_studio` | Project Intelligence summary, detected key/BPM/chords, active locks, snapshot checkpoints, session notes, producer memory, live event log, quick launch buttons. |
| **Pattern Lab** | `open_pattern_lab` | Editable step sequencer, A/B variation diffing, channel/step locks, energy/complexity/swing/humanize sliders, clone to new FL pattern, stage Change Plan. |
| **Piano Roll** | `open_piano_roll` | HTML5 Canvas editor with scale & chord-tone shading, draw/select/delete, velocity lane, overlap warnings, AI ghost notes, 3 rhythm-locked reharmonizations, **Send Selection to AI Context** (`updateModelContext`). |
| **Intelligent Mixer** | `open_mixer` | Vertical channel strips (dB faders, pan, stereo separation, mute/solo/arm, peak meters), routing matrix, plugin slots, group bus trim, A/B mix snapshots, and local DSP analysis. |
| **Sound Design Studio** | `open_sound_design` | Plugin selector, preset navigation, searchable normalized parameters, warmth macro, controlled randomization, parameter snapshots, A↔B morphing, and 4 progressive variations (`warmer`, `brighter`, `aggressive`, `ambient`). |
| **Arrangement Studio** | `open_arrangement` | Section timeline, interactive SVG energy curve, instrument density matrix, pattern organizer (select/clone), and persistent arrangement blueprints. |
| **Spatial Renderer (3D)** | `open_spatial_renderer` | Interactive 60 fps 3D Room View (`3D Orbit`, `Top`, `Front`, `Side`), 7.1.2 Bed & 3D Object drag-and-drop (`Shift`+drag / wheel for `Z`), VST3 spatial panner binding, live **48 kHz Web Audio HRTF** binaural auditioning, dynamic Speaker Array LED meters (`9.1.6` / `7.1.4` / `5.1.4` / `5.1` / `2.0` / `Binaural`) with Floor/Height/LFE mutes, Head Tracking, Trims/Downmix, BS.1770-4 loudness compliance (`-18.0 LKFS` / `-1.0 dBTP`), split-mixer stem import, and **ADM BWF `.wav` export**. |
| **Sample & Audio Browser** | `open_sample_browser` | Local WAV scanning, synthesized starter kit generator, waveform previews, Web Audio auditioning, tag/kit filters, SHA-256 duplicate finder, spectral cosine-similarity search, non-destructive trim/normalize, and `.mid` / preview `.wav` export. |

**Theme & Fullscreen:** Includes full **Dark and Light modes** (syncs with MCP host theme variables, or user toggle persisted across pop-out handoff) and a **portable 3-step fullscreen ladder**: native host `requestDisplayMode` → `openLink` loopback pop-out with single-use handoff token → copyable URL / browser Fullscreen API.

---

## MCP v2 Surface

### Tool Inventory (142 Registered Tools)

| Domain Module | Count | Legacy | Highlights |
| :--- | :---: | :---: | :--- |
| `connection.ts` | 5 | 2 | `fl_connect`, `fl_connection_status`, `fl_handshake`, `fl_get_capabilities`, `fl_bridge_diagnostics` |
| `transport.ts` | 8 | 8 | `fl_play`, `fl_stop`, `fl_record`, `fl_get_transport_status`, `fl_set_song_position`, `fl_get_song_length`, `fl_set_loop_mode`, `fl_set_playback_speed` |
| `mixer.ts` | 16 | 11 | Track info/faders/pan/mute/solo/arm/stereo sep, `fl_get_mixer_routing`, `fl_set_mixer_routing`, `fl_get_mixer_meters`, `fl_group_adjust_mixer`, `fl_analyze_gain_staging` |
| `channels.ts` | 21 | 18 | Channel CRUD/routing/notes/grid bits/step sequence, `fl_get_step_params`, `fl_set_step_param`, `fl_batch_step_sequence` |
| `plugins.ts` | 15 | 10 | Validity/params/presets, `fl_search_plugin_params`, `fl_save_plugin_snapshot`, `fl_morph_plugin_snapshots`, `fl_randomize_plugin_params`, `fl_generate_synth_variations` |
| `piano-roll.ts` | 12 | 8 | Verified note send/chord/delete/clear/state/queue, `fl_analyze_piano_roll`, `fl_generate_harmony`, `fl_generate_melody_variations`, `fl_detect_note_overlaps` |
| `arrangement.ts` | 11 | 4 | Patterns & playlist tracks, `fl_clone_pattern`, `fl_select_pattern`, `fl_get_pattern_length`, `fl_generate_pattern_variations`, `fl_plan_arrangement`, `fl_plan_vocal_arrangement`, `fl_stage_vocal_chain_plan` |
| `audio.ts` | 12 | — | `fl_analyze_audio`, `fl_analyze_vocal_dsp`, `fl_analyze_audio_gemini`, `fl_compare_reference_audio`, `fl_scan_samples`, `fl_search_samples`, `fl_tag_sample`, `fl_find_duplicate_samples`, `fl_find_similar_samples`, `fl_process_sample`, `fl_export_midi`, `fl_export_wav` |
| `spatial.ts` | 8 | — | `fl_spatial_get_session`, `fl_spatial_update_node`, `fl_spatial_set_monitoring`, `fl_spatial_apply_preset`, `fl_spatial_bind_vst3`, `fl_spatial_sync_to_fl`, `fl_spatial_import_stems`, `fl_spatial_render_export` |
| `jobs.ts` | 9 | — | `fl_start_project_analysis`, `fl_start_sample_index`, `fl_start_mix_report`, `fl_start_batch_audio_analysis`, `fl_job_status`, `fl_job_cancel`, `fl_list_jobs`, `fl_guided_compose`, `fl_confirmed_clear_piano_roll` |
| `studio.ts` | 22 | — | `open_producer_studio` + 7 workspace openers (`open_pattern_lab`..`open_sample_browser`), Change Plan lifecycle (`fl_plan_change`..`fl_rollback_plan`), locks, snapshots, `fl_project_intelligence`, memory & notes |
| `app-internal.ts` | 3 | — | App-only RPC: `app_get_state`, `app_action` (Zod-validated), `app_create_handoff_token` |
| **Total** | **142** | **61** | Full legacy parity + v2 studio/spatial/vocal/Gemini/audio/job capabilities |

### 14 Bundled Production Skills (`skills/` → `dist/skills/`)

Loaded with `loadSkills(..., { strict: true })` and served via `io.modelcontextprotocol/skills` with SHA-256 content verification:

| Skill | Focus | Supporting Reference |
| :--- | :--- | :--- |
| `music-theory` | Harmony, voice leading, modal interchange, reharmonization | `scales-and-chords.md` |
| `drum-programming` | Groove design, velocity contrast, swing, locking, fills | `genre-grooves-and-velocities.md` |
| `melody-composition` | Motifs, phrasing, chord tones, counter-melodies | — |
| `bass-design` | Sub/808 glides, mono discipline, kick-bass pocket | — |
| `sound-design` | Synthesis sculpting, macros, morphing, 4-tier variations | `synthesis-recipes.md` |
| `plugin-specialist` | Normalized parameter maps, native/3rd-party/VST3 panners | — |
| `mix-engineer` | Evidence-first gain staging, masking, buses, phase checks | `eq-and-dynamics-reference.md` |
| `mastering-assistant` | LUFS/LKFS, true peak, dynamics, reference matching | `loudness-and-delivery-targets.md` |
| `vocal-production` | Vocal chain, EQ carving, sends, doubles, 3D placement | — |
| `arrangement` | Song structure arcs, energy curves, pattern organization | — |
| `project-organization` | Naming, color palette, bus routing, memory, checkpoints | — |
| `fl-studio-expert` | Bridge diagnostics, verification, Change Plans, limits | `api-capabilities-and-limits.md` |
| `spatial-audio` | 7.1.2 Beds vs Objects, Binaural modes, VST3, ADM BWF | `atmos-specs-and-workflows.md` |
| `gemini-audio-intelligence` | Hybrid Gemini multimodal audio + local vocal DSP & masking | `vocal-and-mix-audit-rubric.md` |

### Dynamic Resources, Templates, Prompts, Tasks, Events & Elicitation

- **18 Resources & Templates** (with `completable()` argument completions): `ui://fl-studio-producer-studio/app.html`, `fl://status`, `fl://project`, `fl://project/summary`, `fl://project/history`, `fl://transport`, `fl://channels`, `fl://mixer`, `fl://mixer/tracks/{id}`, `fl://mixer/routing`, `fl://patterns`, `fl://patterns/{id}`, `fl://piano-roll/current`, `fl://plugins/{id}`, `fl://samples/library`, `fl://analysis/mix`, `fl://snapshots`, `fl://capabilities`, `fl://spatial/renderer`.
- **7 Reusable Workflow Prompts**: Including `vocal-mix-and-arrangement` plus drum, harmony, mix, sound design, arrangement, and session catch-up prompts with dynamic completions.
- **Durable Background Tasks**: SQLite-persisted (`tasks` table with `principal` isolation) across server restarts, supporting progress and cooperative cancellation.
- **Events & Subscriptions**: Process-scoped `EventsExtension` fed by FL Studio `events.jsonl` (`OnRefresh`, `OnProjectLoad`, `OnUpdateMeters`) and simulator state changes, plus SSE (`/api/studio/events`) for standalone UI.
- **Elicitation**: `2026-07-28` form mode (`inputRequired.elicit`) for `fl_guided_compose` and `fl_confirmed_clear_piano_roll`, with graceful fallback when clients lack elicitation capability.

---

## Non-Destructive AI Editing & Verification

Multi-step or destructive edits follow a strict lifecycle managed by `ChangePlanner`:

**`Inspect → Plan → Preview → Approve → Apply → Verify (→ Auto-Rollback)`**

- **Lock enforcement**: `fl_set_lock` protects channels, mixer tracks, patterns, step regions, or note regions; conflicting plans cannot apply unless explicitly overridden.
- **Before/after checkpoints**: Every applied plan writes SQLite snapshots before and after execution.
- **Auto-rollback**: If post-apply readback verification detects any mismatch (`rollbackOnFailure = true`), the server automatically restores the before-snapshot and records `status: "rolled_back"`.
- **Verified Piano Roll writes**: `ComposeWithLLM.pyscript` echoes `request_id`, `note_count`, and `state_hash` so keyboard triggers are never blindly reported as successful.

---

## Spatial Renderer (3D / Atmos-Compatible) — 3-Tier Bridge

Because FL Studio's mixer is stereo-centric and Python scripts cannot capture raw audio buffers, the Spatial Renderer uses an honest 3-tier architecture:

1. **Tier A — FL Mixer Sync**: Full 3D `(X, Y, Z, size, gain_db, lfe_send, binaural_mode)` persists in SQLite (`spatial_sessions`) and syncs `X`-pan, stereo separation, level, and mute to FL Studio via `ChangePlan`.
2. **Tier B — VST3 Spatial Panner Control**: Auto-detects exposed spatial VST3 plugins (e.g., *Dolby Atmos Beam*, *DearVR Pro*, *IEM MultiEncoder*) and binds `X/Y/Z/Size/Binaural` parameters directly into FL mixer slots via `fl_spatial_bind_vst3`. (Simulator includes `Dolby Atmos Beam (Sim)` on Mixer Track 6 slot 0.)
3. **Tier C — Split-Mixer WAV Stems & Local Engine**: Import stems from FL Studio's `File → Export → WAV → Split mixer tracks` (`fl_spatial_import_stems`) for real multi-track **48 kHz Web Audio HRTF** auditioning, offline **24-bit/48 kHz** re-renders (`binaural`, `2.0`, `5.1`, `7.1.4`), **ITU-R BS.1770-4** loudness checks, and **ITU-R BS.2076 ADM BWF `.wav`** export (binary `chna` 40-byte entries + `axml` XML + `.adm.xml` sidecar).

> Commercial delivery note: Exported ADM BWF `.wav` files (from real FL split-mixer stems) are designed to open directly in the official **Dolby Atmos Renderer**, **Logic Pro**, or **Nuendo** for final Dolby QC and proprietary `.atmos` / `E-AC-3 JOC` encoding.

---

## Installation & Setup

### Requirements

- **Node.js `>= 22`** (tested on `v24.22.0` using built-in `node:sqlite`)
- **Python `3.9+`** (optional for `dsp/analyze.py` with `numpy`/`soundfile`; pure TypeScript DSP works with zero Python packages)
- **FL Studio `20.7+` / `24.x`** (optional — server falls back cleanly to the stateful Simulator in `auto` mode)

### Automated Installer

```powershell
# Windows (checks Node 22+, builds server/UI/14 skills, creates .env from .env.example, copies FL scripts)
.\install.ps1

# Optional flags:
.\install.ps1 -ConfigureClients                 # also register Claude Desktop / Code
.\install.ps1 -BridgeMode simulator -SkipFlScripts
```

```bash
# macOS / Linux
./install.sh
./install.sh --configure-clients
```

> Both `install.ps1` and `install.sh` are idempotent and non-destructive: existing `.env` files are preserved, and `install.ps1` resolves OneDrive-redirected `Documents` folders automatically. You can also run `.\scripts\install_mcp_for_claude.ps1` (or `./scripts/install_mcp_for_claude.sh`) standalone to register the Node.js v2.0 server in Claude Desktop / Code without needing `uv` or Python.

### Manual Build

```bash
npm install
cp .env.example .env # (optional) customize FL_BRIDGE_MODE, FL_ALLOWED_DIRS, GEMINI_API_KEY
npm run build        # builds dist/ui/mcp-app.html, dist/server/, and copies dist/skills/
npm run typecheck:ui
npm test             # runs 31 tests across 10 suites
```

### FL Studio Script Setup

1. Copy `fl_controller/device_FLStudioMCP.py` → `Documents/Image-Line/FL Studio/Settings/Hardware/FLStudioMCP/device_FLStudioMCP.py` (done automatically by `install.ps1`).
2. Copy `scripts/ComposeWithLLM.pyscript` → `Documents/Image-Line/FL Studio/Settings/Piano roll scripts/ComposeWithLLM.pyscript`.
3. In FL Studio: **Options → MIDI Settings** → enable **FLStudioMCP** controller.

### MCP Client Configuration (`stdio`)

```json
{
  "mcpServers": {
    "fl-studio-producer-studio": {
      "command": "node",
      "args": ["/absolute/path/to/dist/server/stdio.js"],
      "env": {
        "FL_BRIDGE_MODE": "auto"
      }
    }
  }
}
```

### Transports & Health Endpoints

- **stdio**: `node dist/server/stdio.js` (strict JSON-RPC on `stdout`; structured JSONL logs on `stderr` only).
- **Streamable HTTP** (`127.0.0.1` loopback only): `node dist/server/http.js`
  - MCP endpoint: `http://127.0.0.1:3480/mcp`
  - Standalone UI: `http://127.0.0.1:3480/mcp-app.html`
  - Liveness: `GET /health` and `GET /healthz`
  - Readiness: `GET /readyz` (verifies SQLite `ping()`, schema version `4`, and built UI bundle; returns `503` if degraded)
  - Standalone SSE events: `GET /api/studio/events`

---

## Environment Variables & Security Hardening

All environment variables are documented in [`.env.example`](.env.example), optionally loaded from `.env` at CLI startup (without overwriting already-set env vars), and parsed/validated once with Zod v4 in [`server/config.ts`](server/config.ts) (fail-fast on invalid values):

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `FL_BRIDGE_MODE` | `auto` | `auto`, `live`, or `simulator` |
| `FL_STUDIO_HTTP_PORT` | `3480` | Port for Streamable HTTP MCP server (`127.0.0.1`, `0–65535`) |
| `FL_STUDIO_UI_PORT` | `0` (ephemeral) | Loopback port for standalone MCP App pop-out server |
| `FL_STUDIO_MCP_DB_PATH` | `~/.fl-studio-producer-studio/studio.db` | SQLite DB path (`:memory:` supported for tests) |
| `FL_STUDIO_SAMPLES_DIR` | `~/.fl-studio-producer-studio/samples` | Default local sample library root |
| `FL_STUDIO_APP_HTML` | `dist/ui/mcp-app.html` | Override path for built MCP App HTML bundle |
| `FL_STUDIO_DATA_DIR` | unset | Optional override for runtime data directory |
| `FL_STUDIO_NO_STANDALONE_UI` | `0` | Set `1` (or pass `--no-standalone-ui`) to disable fallback UI server |
| `FL_ALLOWED_DIRS` | unset | Extra allowed roots for audio/sample/stem/export I/O (`path.delimiter`-separated) |
| `FL_MAX_AUDIO_BYTES` | `104857600` (100 MiB) | Max audio file size accepted for DSP/stem reads (`413` on exceed) |
| `FL_MAX_BODY_BYTES` | `4194304` (4 MiB) | Max HTTP request body size (`413` on exceed) |
| `FL_DISABLE_PYTHON_DSP` | `0` | Set `1` to force built-in TypeScript FFT/LUFS analyzer |
| `FL_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`, or `silent` (stderr JSONL only) |
| `GEMINI_API_KEY` | unset | Optional Gemini API key (`GOOGLE_API_KEY` also supported) for `fl_analyze_audio_gemini` |
| `FL_GEMINI_MODEL` | `gemini-4-hydrogen` | Default Gemini model for native multimodal audio analysis |

**Built-in Hardening:** Official SDK `hostHeaderValidationResponse` & `originValidationResponse` on both HTTP and `StandaloneUiServer`, `realpathSync` filesystem containment (`403` on escape), per-action Zod v4 validation on `/api/studio/action` (`400`), top-level async HTTP error boundary, tracked SSE socket teardown (`<2s` shutdown), `unhandledRejection`/`uncaughtException` stderr logging, and SQLite principal-scoped tasks.

---

## Testing, Audits & CI

```bash
npm run build             # build UI + server + copy 14 skills
npm run typecheck:ui      # strict React/UI typecheck
npm test                  # 31 tests across 10 suites (node:test + tsx)
npm audit --omit=dev      # 0 known vulnerabilities
ruff check dsp/analyze.py # Python DSP lint
python -m py_compile fl_controller/device_FLStudioMCP.py scripts/ComposeWithLLM.pyscript dsp/analyze.py
```

Test suites (`test/`): `server.test.ts`, `stdio.test.ts`, `http.test.ts`, `skills-tasks.test.ts`, `engines.test.ts`, `bridge.test.ts`, `fullscreen-ui.test.ts`, `hardening.test.ts`, `spatial.test.ts`, `gemini-vocal.test.ts`.

GitHub Actions CI (`.github/workflows/ci.yml`) gates `npm ci`, `npm audit --omit=dev`, `npm run build`, `npm run typecheck:ui`, `npm test`, `py_compile`, and `ruff`.

---

## Project Layout

```text
server/                 TypeScript MCP v2 server, engines, SQLite store, bridge
  bridge/               LiveFLBridge (async FIFO), SimulatorFLBridge, BridgeManager
  engines/              Music theory, variations, planner, DSP, samples, spatial/ADM BWF
  persistence/          node:sqlite StudioStore (PRAGMA user_version v4 + indexes)
  server/               create-server, runtime, resources, prompts, standalone-ui, tools/
  shared/               Types, Zod schemas, stderr logger, realpath/size path guard
  tasks/                Principal-scoped SQLite TaskStore & background TaskManager
ui/                     React 19 + Vite single-file MCP App (8 workspaces + HRTF engine)
skills/                 14 MCP Skills + 8 sibling reference guides (copied to dist/skills/)
fl_controller/          Upgraded FL Studio MIDI controller Python script
scripts/                ComposeWithLLM.pyscript & copy-skills.mjs
dsp/                    Optional Python numpy/soundfile analyzer (analyze.py)
test/                   10 automated test suites (31 tests)
docs/architecture.md    System diagram, ADRs (ADR-001 to ADR-008) & runbook
docs/media/             FS logo (PNG), screenshots (PNG) & video demos (MP4 / GIF)
.review/                5-Pass Production Readiness Review & GO verdict roadmap
src/fl_studio_mcp/      Legacy Python server (kept untouched as reference)
```

---

## Honest FL Studio API Capability Matrix

| Feature | Status | Notes |
| :--- | :--- | :--- |
| Transport, Mixer, Channels, Step Params, Patterns | Native | Full read/write + cloning + routing + meters |
| Piano Roll editing | Native (Verified) | `ComposeWithLLM.pyscript` with `request_id` + `state_hash` |
| Existing plugin parameters & presets | Native | Normalized `0.0–1.0` control on loaded plugins |
| Spatial 3D mixing, HRTF preview & ADM BWF export | Bridged | Tier A Mixer sync, Tier B VST3 panners, Tier C split stems |
| Audio analysis (LUFS/TP/FFT/stereo/masking) | File-Based | Works on exported WAV/audio files (TS + optional Python DSP) |
| Loading arbitrary new VST/AU plugins | Unsupported | Not exposed by FL Studio's Python scripting API |
| Direct Playlist clip placement/slicing | Unsupported | Blueprint planner + pattern/track organization provided |
| Live per-track PCM capture & automatic stem bounce | Roadmap | Requires optional native JUCE VST3 companion plugin |
| Proprietary `.atmos` / `E-AC-3 JOC` encoding | External | Import exported ADM BWF `.wav` into official Dolby Atmos Renderer |

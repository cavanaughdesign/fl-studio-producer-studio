# Architecture & Design Records — FL Studio Producer Studio v2.0.0

## System Mental Model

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
│ - 142 Tools, 18 Resources/Templates, 7 Prompts           │
│ - 14 Skills + 8 Reference Guides (Skills over MCP)       │
│ - TasksExtension (SQLite principal-scoped)               │
│ - EventsExtension (process-scoped single subscription)   │
│ - StandaloneUiServer (loopback, Host/Origin/CSP checks)  │
├──────────────────────────────────────────────────────────┤
│ Domain Engines (server/engines/)                         │
│ - MusicTheory, VariationEngine, ChangePlanner            │
│ - SpatialEngine (3-tier Atmos, BS.1770-4, ADM BWF)       │
│ - GeminiAudio (@google/genai, timeouts/retries/Zod/rate) │
│ - AudioAnalysis (TS FFT/LUFS/Vocal + dsp/analyze.py)     │
│ - SampleLibrary (indexing, hashing, trim/normalize, SMF) │
├──────────────────────────────────────────────────────────┤
│ Persistence (server/persistence/store.ts)                │
│ - Node 24 built-in node:sqlite (WAL, user_version v4)    │
├──────────────────────────────────────────────────────────┤
│ Bridge Layer (server/bridge/)                            │
│ - BridgeManager (live vs simulator, monotonic revision)  │
│ - LiveFLBridge (async fs/promises FIFO queue + events)   │
│ - SimulatorFLBridge (stateful in-memory FL DAW model)    │
└───────────────────────────┬──────────────────────────────┘
                            │ queue/<id>.json -> responses/<id>.json
┌───────────────────────────▼──────────────────────────────┐
│ FL Studio Python Integration                             │
│ - fl_controller/device_FLStudioMCP.py                    │
│ - scripts/ComposeWithLLM.pyscript (hash verification)    │
└──────────────────────────────────────────────────────────┘
```

## Architecture Decision Records (ADRs)

### ADR-001: TypeScript MCP v2 Server + Python FL Studio Scripts
- **Decision**: Rewrite server/orchestration/UI in TypeScript targeting `@modelcontextprotocol/server@2.6.0` (`2026-07-28` with `2025-11-25` fallback), keeping only FL Studio controller/Piano Roll scripts and optional DSP helper in Python.
- **Rationale**: FL Studio's scripting host is embedded Python, while MCP v2 SDKs (Skills, Tasks, Events, Elicitation) and React MCP Apps are first-class in TypeScript.

### ADR-002: Node 24 Built-in `node:sqlite` with Versioned Migrations
- **Decision**: Persist snapshots, change plans, locks, memory, samples, and durable tasks in `node:sqlite` (`DatabaseSync`, WAL mode) using `PRAGMA user_version` migrations and secondary indexes.
- **Rationale**: Eliminates native addon build failures on Windows/macOS while providing ACID durability across restarts.

### ADR-003: Non-Destructive Planning with Automatic Verification & Rollback
- **Decision**: `ChangePlanner` enforces `Inspect → Plan → Preview → Approve → Apply → Verify`, capturing before/after snapshots and automatically restoring the before-snapshot (`status = 'rolled_back'`) when verification fails (`rollbackOnFailure = true`).
- **Rationale**: Prevents silent partial edits or unverified Piano Roll keyboard-trigger failures from corrupting user projects.

### ADR-004: Loopback-Only Security Boundaries
- **Decision**: HTTP and `StandaloneUiServer` listeners bind strictly to `127.0.0.1`, enforce official MCP SDK `hostHeaderValidationResponse` and `originValidationResponse`, cap request/audio sizes (`413`), validate all `/api/studio/action` payloads with Zod v4 (`400`), and guard filesystem operations via `realpathSync` root allowlists (`403`).
- **Rationale**: Local MCP servers are exposed to browser DNS-rebinding and prompt-injection risks; defense-in-depth at the HTTP and filesystem boundaries mitigates both.

### ADR-005: Process-Scoped Events & Principal-Scoped Tasks
- **Decision**: `EventsExtension` and `TasksExtension` live at process scope in `runtime.ts` with a single `bridge.onEvent` listener. `SqliteTaskStore` binds `principal` at creation time and fails closed on mismatched callers.
- **Rationale**: Prevents listener leaks across per-request MCP handlers and isolates task state across principals.

### ADR-006: Stderr-Only Structured Logging
- **Decision**: All server logs emit JSON-lines strictly to `process.stderr.write` via `server/shared/logger.ts`.
- **Rationale**: Preserves clean JSON-RPC framing on `stdout` for stdio MCP transport while supporting structured log ingestion.

### ADR-007: Spatial Renderer 3-Tier Boundary & ITU-R BS.2076 ADM BWF
- **Decision**: Separate FL Studio integration into Tier A (`ChangePlanner` mixer sync), Tier B (exposed VST3 spatial panner binding), and Tier C (48 kHz Web Audio HRTF + split-mixer WAV stems + 24-bit/48 kHz ADM BWF export with `chna`/`axml`). Serialize per-session writes and max-1 concurrent render with chunked event-loop yields.
- **Rationale**: Delivers Dolby Atmos-compatible 3D workflows honestly across FL Studio scripting API boundaries without blocking `/healthz` or SSE heartbeats.

### ADR-008: Hybrid Gemini Audio Intelligence with Local DSP Grounding
- **Decision**: Pair offline local vocal DSP (`analyzeVocalMetrics`, `analyzeVocalVsInstrumentalMasking`) with optional native multimodal audio listening via `@google/genai` Interactions API (`FL_GEMINI_MODEL`, default `gemini-4-hydrogen`). Enforce strict extension allowlists, model regex, timeouts (`45s`/`10s`), bounded jittered retries (`429`/`5xx`), Zod response validation, concurrency/rate caps (`2` concurrent / `15/min`), and `finally` Files API cleanup.
- **Rationale**: Grounds creative critique in repeatable DSP measurements, protects spend and event-loop stability, and gracefully degrades offline when no API key is configured.

## Operations & Troubleshooting

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `FL_BRIDGE_MODE` | `auto` | `auto`, `live`, or `simulator` |
| `FL_ALLOWED_DIRS` | OS defaults | Extra filesystem roots permitted for stems/exports/audio analysis |
| `FL_MAX_AUDIO_BYTES` | `104857600` (100 MiB) | Maximum input audio size |
| `GEMINI_API_KEY` / `GOOGLE_API_KEY` | unset | Enables `fl_analyze_audio_gemini` (falls back to local DSP when unset) |
| `FL_GEMINI_MODEL` | `gemini-4-hydrogen` | Default Gemini audio model identifier |

- **Temporary Gemini Files API Uploads**: Audio payloads exceeding `20 MB` combined use the Files API and are deleted automatically in a `finally` block (failures emit redacted `warn` logs to `stderr`).
- **ADM BWF Loudness Checks**: Targets `-18.0 LKFS` integrated / `-1.0 dBTP` true peak with ITU-R BS.1770-4 channel weights (`LFE = 0`, surrounds `1.41`). Non-`.wav` output paths safely append `.adm.xml` for the sidecar.

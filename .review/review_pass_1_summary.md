# Review Pass 1 Summary: Architecture & Structural Integrity (`ARCH`)

- **Target / Scope**: `FL Studio Producer Studio v2.0.0 — Round 2 (Spatial Renderer, Gemini Audio Intelligence, Vocal Production, 14 Skills & UI Integration)`
- **Date**: `2026-12-26`
- **Pass Status**: `PASS WITH WARNINGS`
- **Finding Counts**: `P0: 0 | P1: 1 | P2: 2 | P3: 1`

---

## 1. Executive Overview & Scope Coverage

Round 2 evaluates the newly added **Spatial Renderer** (Dolby Atmos-compatible 3-tier architecture), **Gemini Audio Intelligence & Vocal Production Toolkit** (`@google/genai` Interactions API, local vocal DSP/masking, vocal arrangement & routing tools), **14 built-in skills + 8 sibling reference guides**, and their seamless integration across the MCP server, `app_action` RPC layer, SQLite v3 persistence, and React MCP App UI.

The Spatial Renderer integrates cleanly end-to-end across SQLite v3 (`spatial_sessions`), MCP tools (`tools/spatial.ts`), `fl://spatial/renderer`, `app-internal.ts` (9 Zod-validated `spatial_*` actions), and `SpatialRenderer.tsx`. By contrast, the new **Vocal & Gemini Audio Intelligence** toolkit is server-only today — it has no `app_action` handlers and no UI entrypoints, and `ArrangementStudio.tsx` holds stale initial state when a vocal arrangement is created from chat.

- **Files Inspected in This Pass**:
  - `server/config.ts` (lines `1-113`)
  - `server/persistence/store.ts` (lines `1-250`, `450-812`)
  - `server/engines/spatial-engine.ts` (lines `1-1533`)
  - `server/engines/gemini-audio.ts` (lines `1-307`)
  - `server/engines/audio-analysis.ts` (lines `350-865`)
  - `server/server/create-server.ts` (lines `1-65`)
  - `server/server/runtime.ts` (lines `1-136`)
  - `server/server/resources.ts` (lines `1-310`)
  - `server/server/tools/spatial.ts` (lines `1-239`)
  - `server/server/tools/audio.ts` (lines `1-378`)
  - `server/server/tools/arrangement.ts` (lines `1-489`)
  - `server/server/tools/app-internal.ts` (lines `1-660`)
  - `server/server/tools/studio.ts` (lines `1-468`)
  - `server/server/prompts.ts` (lines `1-187`)
  - `ui/src/App.tsx` (lines `1-399`)
  - `ui/src/components/Dashboard.tsx` (lines `1-253`)
  - `ui/src/components/ArrangementStudio.tsx` (lines `1-219`)
  - `ui/src/components/IntelligentMixer.tsx` (lines `1-267`)
  - `ui/src/components/SpatialRenderer.tsx` (lines `1-1151`)
  - `ui/src/hooks/useStudioHost.ts` (lines `1-279`)
  - `docs/architecture.md` (lines `1-67`)
  - `package.json` (lines `1-48`)
- **Explicitly Out of Scope / Not Inspected**:
  - Legacy Python server under `src/fl_studio_mcp/` (retained for historical reference only)
  - Live FL Studio 20.7+/24.x runtime internals and third-party VST3 binary panner plugins

---

## 2. Carry-Over Context from Prior Passes

> *Initial Pass of Round 2 (supersedes Round 1 `GO` artifacts after Spatial Renderer, Skills/README upgrade, and Gemini Audio Intelligence additions).*

| Prior Finding ID | Summary | Impact on Current Pass |
| :--- | :--- | :--- |
| `N/A — Initial Pass` | Round 2 baseline established from `.review/preflight_report.json` (`86` source files, `25,437` LOC, `10` test files, `28/28` passing) | Establishes scope for Passes 2–5 |

---

## 3. Checklist Evaluation

> Status legend: `[x] PASS` | `[!] FAIL (see Finding ID)` | `[-] N/A` | `[?] NOT VERIFIED`

- [!] **ARCH-C01 Layering & Separation of Concerns**: `FAIL` — New Vocal/Gemini capabilities lack `app-internal.ts` RPC and UI wiring, creating an asymmetric feature boundary (`ARCH-001`); `spatial-engine.ts` and `SpatialRenderer.tsx` bundle multiple responsibilities into oversized modules (`ARCH-003`).
- [x] **ARCH-C02 Dependency Direction & Cycles**: `PASS` — Clean acyclic layering: `server/server/*` -> `server/engines/*` -> `server/persistence/store.ts` & `server/bridge/*` -> `server/shared/*`. `npm run typecheck:ui` and `audit_mcp_v2_server.py` pass cleanly.
- [x] **ARCH-C03 Shared State Isolation**: `PASS` — `SpatialEngine`, `StudioStore`, `BridgeManager`, and `EventsExtension` live cleanly on `StudioContext` (`server/server/runtime.ts:46-114`); no tenant/request globals.
- [!] **ARCH-C04 Explicit API Contracts**: `FAIL` — `fl_analyze_audio_gemini` `outputSchema` omits `secondary_dsp` (`ARCH-002`); `fl-producer-studio-app` resource description omits Spatial Renderer (`ARCH-004`).
- [x] **ARCH-C05 Backward Compatibility & Versioning**: `PASS` — Preserves all 61 legacy tools, negotiates `2026-07-28` with `2025-11-25` fallback (`test/server.test.ts` verified).
- [x] **ARCH-C06 Database Schema & Migration Safety**: `PASS` — `PRAGMA user_version` cleanly upgrades v1 -> v2 -> v3 (`spatial_sessions` table in `server/persistence/store.ts:197-205`).
- [x] **ARCH-C07 Startup Configuration Validation**: `PASS` — Zod v4 `EnvSchema` validates `FL_BRIDGE_MODE`, ports, byte caps, `FL_LOG_LEVEL`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, and `FL_GEMINI_MODEL` at startup (`server/config.ts:23-77`).
- [x] **ARCH-C08 Environment Parity**: `PASS` — Loopback-only bindings (`127.0.0.1`), dynamic `os.homedir()` and `os.tmpdir()` defaults, configurable `FL_ALLOWED_DIRS` and `FL_GEMINI_MODEL`.
- [!] **ARCH-C09 Decision Rationale & Load-Bearing Invariants**: `FAIL` — `docs/architecture.md:14-26` is stale (still lists `17+ Resources`, `12 Skills`, `user_version v2` and omits Spatial Renderer 3-tier boundary and hybrid Gemini Audio) (`ARCH-003`).
- [x] **TS-ARCH-01 Strict TypeScript Configuration**: `PASS` — `noUncheckedIndexedAccess: true` enforced in server tsconfig; `typecheck:ui` exits `0`.
- [x] **TS-ARCH-02 Runtime Boundary Validation**: `PASS` — `ACTION_SCHEMAS` validates all `app_action` entries including 9 `spatial_*` actions (`server/server/tools/app-internal.ts:154-205`).
- [x] **TS-ARCH-03 Server vs. Client Boundary**: `PASS` — `GEMINI_API_KEY` and `node:sqlite` stay strictly in `server/`; UI communicates exclusively over `app_action` / loopback `/api/studio/*`.

---

## 4. Findings Summary Table

| ID | Severity (`P0`-`P3`) | Confidence (`Confirmed`/`Suspected`) | Location (`file:line`) | Title | Fix Effort (`S`/`M`/`L`/`XL`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ARCH-001` | `P1` | `Confirmed` | `server/server/tools/app-internal.ts:154-205` | Vocal and Gemini Audio Intelligence missing from MCP App UI and stale ArrangementStudio state sync | `M` |
| `ARCH-002` | `P2` | `Confirmed` | `server/server/tools/audio.ts:122-134` | fl_analyze_audio_gemini outputSchema omits secondary_dsp returned by engine | `S` |
| `ARCH-003` | `P2` | `Confirmed` | `server/engines/spatial-engine.ts:1-1533` | Oversized multi-responsibility spatial modules and stale docs/architecture.md | `M` |
| `ARCH-004` | `P3` | `Confirmed` | `server/server/resources.ts:27` | fl-producer-studio-app resource description omits Spatial Renderer | `S` |

---

## 5. Detailed Findings & Code-Level Remediations

### `ARCH-001` — Vocal and Gemini Audio Intelligence missing from MCP App UI and stale ArrangementStudio state sync

- **Severity**: `P1` | **Confidence**: `Confirmed` | **Effort**: `M` (2h–1d)
- **Location**: `server/server/tools/app-internal.ts:154-205`, `ui/src/components/ArrangementStudio.tsx:24-27`, `ui/src/components/IntelligentMixer.tsx:16-24`
- **Checklist Ref**: `ARCH-C01`
- **Impact**: Users opening the interactive MCP App cannot access `fl_analyze_vocal_dsp`, `fl_analyze_audio_gemini`, `fl_plan_vocal_arrangement`, or `fl_stage_vocal_chain_plan` from the UI (unlike Spatial Renderer, which exposes 9 `spatial_*` actions and a full workspace). Worse, if a user calls `fl_plan_vocal_arrangement` from chat while the Arrangement tab is mounted, `ArrangementStudio.tsx` does not sync `sections` from updated `state.arrangements`, leaving stale data on screen.
- **Verification Step**: Trigger `fl_plan_vocal_arrangement` while `ArrangementStudio` is mounted and confirm new sections appear without remounting; verify new `app_action` entries pass Zod validation and render in `IntelligentMixer` / `ArrangementStudio`.

**Evidence**:

```tsx
// ui/src/components/ArrangementStudio.tsx:24-27
const saved = state.arrangements[0];
const [sections, setSections] = useState<ArrangementSectionData[]>(
  saved?.sections?.length ? saved.sections : DEFAULT_SECTIONS
);
```

```ts
// server/server/tools/app-internal.ts:154-205 (ends with spatial_*; no vocal/gemini actions)
  spatial_get_stem_audio: z.object({ node_id: z.string().min(1) }),
  spatial_reset_from_project: z.object({}),
};
```

**Recommended Fix**:

Add a `useEffect` in `ArrangementStudio.tsx` that tracks `state.arrangements` (plus a plan selector dropdown & vocal-layer badges). Add `analyze_vocal_dsp`, `analyze_audio_gemini`, `plan_vocal_arrangement`, and `stage_vocal_chain_plan` to `ACTION_SCHEMAS` and `dispatchStudioAction` in `app-internal.ts`, and expose compact triggers inside `IntelligentMixer.tsx` (Vocal DSP / Gemini Audit panel) and `ArrangementStudio.tsx` (`pop_rnb` / `hiphop_trap` / `edm_vocal` preset selector).

---

### `ARCH-002` — `fl_analyze_audio_gemini` `outputSchema` omits `secondary_dsp` returned by engine

- **Severity**: `P2` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `server/server/tools/audio.ts:122-134` vs `server/engines/gemini-audio.ts:36,226-236`
- **Checklist Ref**: `ARCH-C04`
- **Impact**: Strict MCP v2 clients validating `structuredContent` against the declared `outputSchema` will warn or drop `secondary_dsp` on dual-file `vocal_vs_beat` and `reference_compare` calls.
- **Verification Step**: Call `fl_analyze_audio_gemini` with `secondary_file_path` and assert `secondary_dsp` is declared in `tools/list` output schema.

**Evidence**:

```ts
// server/server/tools/audio.ts:122-133
      outputSchema: z.object({
        gemini_used: z.boolean(),
        model: z.string(),
        focus: z.string(),
        upload_mode: z.string().optional(),
        fallback_reason: z.string().optional(),
        local_dsp: z.record(z.string(), z.unknown()).nullable(),
        vocal_dsp: z.record(z.string(), z.unknown()).nullable(),
        masking: z.record(z.string(), z.unknown()).nullable(),
        gemini_analysis: z.record(z.string(), z.unknown()).nullable(),
      }),
```

**Recommended Fix**:

Add `secondary_dsp: z.record(z.string(), z.unknown()).nullable(),` right after `local_dsp` in `server/server/tools/audio.ts:128`.

---

### `ARCH-003` — Oversized multi-responsibility spatial modules and stale `docs/architecture.md`

- **Severity**: `P2` | **Confidence**: `Confirmed` | **Effort**: `M` (2h–1d)
- **Location**: `server/engines/spatial-engine.ts:1-1533`, `ui/src/components/SpatialRenderer.tsx:1-1151`, `docs/architecture.md:14-26`
- **Checklist Ref**: `ARCH-C01`, `ARCH-C09`
- **Impact**: Preflight flags `spatial-engine.ts` (`1,533` LOC) and `SpatialRenderer.tsx` (`1,151` LOC, `2.0%` comment density, indent depth `6`) as comprehension-debt hotspots, and `docs/architecture.md` still cites `17+ Resources`, `12 Skills`, and `user_version v2` without mentioning `SpatialEngine`, `spatial_sessions`, or `@google/genai`.
- **Verification Step**: Confirm `docs/architecture.md` matches actual server surface (`18` resources/templates, `14` skills, `user_version = 3`, ADRs 007–008).

**Evidence**:

```markdown
# docs/architecture.md:14-26
│ - Tools, 17+ Resources, Prompts, 12 Skills               │
...
│ - Node 24 built-in node:sqlite (WAL, user_version v2)    │
```

**Recommended Fix**:

Update `docs/architecture.md` with ADRs 007–008 (Spatial 3-tier boundary and hybrid Gemini Audio Intelligence) and schedule splitting `spatial-engine.ts` (`bs1770.ts`, `adm-bwf.ts`, `spatial-presets.ts`) and `SpatialRenderer.tsx` (`SpatialRoomCanvas.tsx`, `SpatialInspector.tsx`, `SpatialDeck.tsx`) in v2.1.

---

### `ARCH-004` — `fl-producer-studio-app` resource description omits Spatial Renderer

- **Severity**: `P3` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `server/server/resources.ts:27`
- **Checklist Ref**: `ARCH-C04`
- **Impact**: Minor discoverability mismatch for MCP clients inspecting resource metadata.
- **Verification Step**: Inspect `resources/list` for `ui://fl-studio-producer-studio/app.html`.

**Evidence**:

```ts
// server/server/resources.ts:27
description: 'Interactive MCP App workspace for Pattern Lab, Piano Roll, Mixer, Sound Design, Arrangement, and Samples.',
```

**Recommended Fix**:

Update the string to include `Spatial Renderer`.

---

## 6. Implicit Decisions & Load-Bearing Assumptions

| Location (`file:line`) | Implicit Decision / Load-Bearing Behavior | Human Verification Needed |
| :--- | :--- | :--- |
| `server/engines/spatial-engine.ts:819-821` | First spatial VST3 panner found on a mixer track is auto-bound by track index regardless of slot order | Confirm whether multiple spatial plugins on one track should prompt explicit user selection |
| `server/server/tools/arrangement.ts:456-475` | `fl_stage_vocal_chain_plan` assumes `reverb_send_track`/`delay_send_track` routing can be applied directly outside the Change Plan | Verify with Pass 2 (`LOG-001`) — must be staged non-destructively instead |
| `server/config.ts:110` | `FL_GEMINI_MODEL` defaults to `gemini-4-hydrogen` | Confirm target production model ID remains available for the user's API tier |

---

## 7. Watchlist & Guidance for Pass 2

1. `server/server/tools/arrangement.ts:456-475`: Inspect immediate `mixer.setRouting` side effects inside `fl_stage_vocal_chain_plan`.
2. `server/engines/gemini-audio.ts:242-292`: Audit outbound API timeouts, retries, `JSON.parse` validation, and `finally` cleanup behavior.
3. `server/engines/spatial-engine.ts:948-981,1449-1512`: Audit ADM BWF sidecar overwrite risk, BS.1770-4 channel weights, solo handling, true-peak ceiling, and async read-modify-write concurrency.
4. `ui/src/components/SpatialRenderer.tsx:229-424,664-820`: Audit wheel throttling, keyboard/touch slider persistence, and error handling around HRTF `start()`.

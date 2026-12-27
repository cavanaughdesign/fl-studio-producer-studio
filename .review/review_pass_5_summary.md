# Review Pass 5 Summary: Observability, Testing & Operations (`OPS`)

- **Target / Scope**: `FL Studio Producer Studio v2.0.0 — Round 2 (Logging, Test Coverage, CI, Runbooks & Day-2 Operations)`
- **Date**: `2026-12-26`
- **Pass Status**: `PASS WITH WARNINGS`
- **Finding Counts**: `P0: 0 | P1: 0 | P2: 2 | P3: 2`

---

## 1. Executive Overview & Scope Coverage

Baseline verification is green across the board: **`28/28` automated tests pass offline** (`9.4s`), `typecheck:ui` exits `0`, `npm audit --omit=dev` shows **`0` vulnerabilities**, `audit_mcp_v2_server.py` reports **no common MCP v2 issues**, `audit_fullscreen_support.py --strict` passes **`14/14`**, and `ruff check dsp/analyze.py` passes cleanly. Notably, `test/skills-tasks.test.ts` already verifies all `14` production skills and supporting files with SHA-256 integrity.

Remaining operational polish focuses on structured stderr logging in the two new engines (`OPS-001`), negative/invariant regression tests for the `P1` defects uncovered in Pass 2 (`OPS-002`), LFE mute parity in `LiveSpatialAudioEngine` (`OPS-003`), and updated runbook docs (`OPS-004`).

- **Files Inspected in This Pass**:
  - `test/gemini-vocal.test.ts` (lines `1-232`)
  - `test/spatial.test.ts` (lines `1-209`)
  - `server/engines/gemini-audio.ts` (lines `180-307`)
  - `server/engines/spatial-engine.ts` (lines `1320-1533`)
  - `ui/src/audio/spatialAudioEngine.ts` (lines `330-350`)
  - `.github/workflows/ci.yml` (lines `1-44`)
  - `docs/architecture.md` (lines `1-67`)
- **Explicitly Out of Scope / Not Inspected**:
  - Live cloud alert routing / external APM dashboards (local desktop MCP server)
  - Live Gemini API end-to-end audio call (intentionally isolated offline in unit tests)

---

## 2. Carry-Over Context from Prior Passes

| Prior Finding ID | Summary | Impact on Current Pass |
| :--- | :--- | :--- |
| `LOG-001` | `fl_stage_vocal_chain_plan` mutates routing outside `ChangePlanner` | Confirmed no negative test checks zero direct routing writes (`OPS-002`) |
| `LOG-002` | Gemini lacks timeouts/retries/Zod validation | Confirmed no error/malformed-JSON tests or latency/cleanup logs (`OPS-001`, `OPS-002`) |
| `LOG-003` | ADM BWF sidecar overwrite, BS.1770-4 weights, solo omission | Confirmed missing edge-case assertions in `test/spatial.test.ts` (`OPS-002`) |
| `LOG-004` | `SpatialEngine` read-modify-write race | Confirmed missing concurrency regression test (`OPS-002`) |
| `ARCH-003` | Stale `docs/architecture.md` | Extended with operational runbook gaps (`OPS-004`) |

---

## 3. Checklist Evaluation

> Status legend: `[x] PASS` | `[!] FAIL (see Finding ID)` | `[-] N/A` | `[?] NOT VERIFIED`

- [!] **OPS-C01 Structured Logging with Correlation IDs**: `FAIL` — `gemini-audio.ts` and `spatial-engine.ts` emit zero structured JSONL telemetry via `logger` (`OPS-001`).
- [?] **OPS-C02 Golden Signals & Business Metrics**: `NOT VERIFIED` — No Prometheus/OTel exporter (local desktop stdio/loopback server); add Gemini latency & spatial render timing logs (`OPS-001`) before relying on external dashboards.
- [!] **OPS-C03 Actionable Error Reporting**: `FAIL` — `gemini-audio.ts:301-303` silently swallows Files API deletion failures with an empty `catch {}` (`OPS-001`).
- [x] **OPS-C04 Unit & Integration Test Coverage**: `PASS` — `28/28` tests across 10 suites pass deterministically offline, including all 14 skills verified via SHA-256 (`test/skills-tasks.test.ts`).
- [!] **OPS-C05 Negative, Edge-Case & Regression Tests**: `FAIL` — Missing negative tests for `fl_stage_vocal_chain_plan` non-destructive routing, Gemini malformed JSON/timeouts, ADM BWF non-`.wav` sidecars, LFE weighting, and concurrent `updateNode` (`OPS-002`).
- [x] **OPS-C06 Static Analysis & Type Safety**: `PASS` — `tsc -p tsconfig.ui.json --noEmit`, `noUncheckedIndexedAccess: true` on server, `ruff check dsp/analyze.py`, `audit_mcp_v2_server.py`, and `audit_fullscreen_support.py --strict` all pass.
- [x] **OPS-C07 Liveness & Readiness Probes**: `PASS` — `/health`, `/healthz`, and `/readyz` (checking SQLite `ping()`, `getSchemaVersion()`, and UI bundle) verified in `test/hardening.test.ts`.
- [x] **OPS-C08 Graceful Shutdown**: `PASS` — `SIGTERM`/`SIGINT` handlers, SSE socket cleanup, `closeAllConnections?.()`, and idempotent `StudioStore.close()`.
- [x] **OPS-C09 Container, Build & CI/CD Hardening**: `PASS` — `.github/workflows/ci.yml` gates on `npm ci`, `npm audit --omit=dev --audit-level=high`, `npm run build`, `typecheck:ui`, `npm test`, `py_compile`, and `ruff check`. (Note: live GitHub Actions execution not re-verified locally.)
- [!] **OPS-C10 Rollback, Feature Flags & Runbooks**: `FAIL` — `docs/architecture.md` lacks Gemini env vars, Files API cleanup lifecycle, and Spatial 3-tier runbook (`OPS-004`).
- [x] **OPS-C11 Test Integrity & Anti-Drift Verification**: `PASS` — `test/gemini-vocal.test.ts` clears API keys inside `try/finally` strictly to keep CI offline; no weakened domain assertions observed.
- [?] **OPS-C12 Live External Integration Smoke Tests**: `NOT VERIFIED` — Live FL Studio 20.7+/24.x DAW, real third-party VST3 panner, real split-mixer WAV stems, target MCP host UI after `install.ps1`, and live Gemini API call with a real vocal recording remain unverified externally.
- [x] **TS-OPS-01 Process-Level Crash & Signal Handling**: `PASS` — `unhandledRejection` / `uncaughtException` and signal handlers present (`server/http.ts:289-319`).
- [x] **TS-OPS-02 Structured Logger**: `PASS` — `server/shared/logger.ts` emits JSONL strictly to `stderr`; stdio clean JSON-RPC test passes.
- [x] **TS-OPS-03 Lockfile & Engine Pinning**: `PASS` — `package-lock.json` committed, `"engines": { "node": ">=22" }`, `0` prod CVEs.

---

## 4. Findings Summary Table

| ID | Severity (`P0`-`P3`) | Confidence (`Confirmed`/`Suspected`) | Location (`file:line`) | Title | Fix Effort (`S`/`M`/`L`/`XL`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `OPS-001` | `P2` | `Confirmed` | `server/engines/gemini-audio.ts:297-305` | Zero structured logging in gemini-audio.ts and spatial-engine.ts plus silent cleanup catch | `S` |
| `OPS-002` | `P2` | `Confirmed` | `test/gemini-vocal.test.ts:1-232` | Missing negative tests for vocal routing plan safety, Gemini errors, and ADM BWF edge cases | `S` |
| `OPS-003` | `P3` | `Confirmed` | `ui/src/audio/spatialAudioEngine.ts:336-339` | LiveSpatialAudioEngine ignores muted_arrays.lfe during headphone auditioning | `S` |
| `OPS-004` | `P3` | `Confirmed` | `docs/architecture.md:1-67` | Runbook gaps for Gemini cloud uploads, quotas, and Spatial ADM BWF export recovery | `S` |

---

## 5. Detailed Findings & Code-Level Remediations

### `OPS-001` — Zero structured logging in `gemini-audio.ts` and `spatial-engine.ts` plus silent cleanup `catch`

- **Severity**: `P2` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `server/engines/gemini-audio.ts:183-307`, `server/engines/spatial-engine.ts:1322-1525`
- **Checklist Ref**: `OPS-C01`, `OPS-C03`
- **Impact**: Diagnosing slow Gemini calls, leaked temporary Files API uploads, fallback reasons, or slow ADM BWF renders requires guesswork because neither engine emits stderr JSONL logs.
- **Verification Step**: Mock a `files.delete` failure in `test/gemini-vocal.test.ts` and verify a redacted `warn` log is emitted on `stderr` without throwing or leaking any key.

**Evidence**:

```ts
// server/engines/gemini-audio.ts:297-305
  } finally {
    for (const name of uploadedNames) {
      try {
        await client.files.delete({ name });
      } catch {
        // Best-effort cleanup of temporary Gemini Files API uploads
      }
    }
  }
```

**Recommended Fix**:

Emit structured `logger.info` / `logger.warn` events (never logging API keys or raw audio bytes) for: Gemini analysis start/finish (`model`, `focus`, `upload_mode`, `durationMs`, `gemini_used`), Files API cleanup errors, and spatial render/export metrics (`format`, `channels`, `durationSec`, `bytes`, `integrated_lkfs`, `compliant`, `elapsedMs`).

---

### `OPS-002` — Missing negative tests for vocal routing plan safety, Gemini errors, and ADM BWF edge cases

- **Severity**: `P2` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `test/gemini-vocal.test.ts:1-232`, `test/spatial.test.ts:1-209`
- **Checklist Ref**: `OPS-C05`
- **Impact**: None of the `P1` regressions found in Pass 2 (`LOG-001`, `LOG-002`, `LOG-003`, `LOG-004`) are currently caught by the automated suite.
- **Verification Step**: Add regression tests alongside the `P1` fixes and re-run `npm test`.

**Evidence**:

```ts
// test/gemini-vocal.test.ts:207-218 (checks op count & notes, does not assert live routing unchanged)
    const chainRes = await client.callTool({
      name: 'fl_stage_vocal_chain_plan',
      arguments: {
        lead_track: 6,
        double_left_track: 2,
        double_right_track: 3,
        reverb_send_track: 8,
        delay_send_track: 9,
      },
    });
    assert.equal(chainRes.isError, undefined);
    const chainSc = chainRes.structuredContent as { plan: { operations: unknown[] }; routing_notes: string[] };
    assert.equal(chainSc.plan.operations.length, 6);
```

**Recommended Fix**:

Add targeted tests covering: (1) zero live `mixer.setRouting` mutation before `fl_apply_plan`, (2) Gemini malformed JSON, timeout, `429` retry, and cleanup-on-error, (3) ADM BWF non-`.wav` `output_path`, BS.1770-4 LFE weight = `0`, and `solo` filtering, and (4) concurrent `SpatialEngine.updateNode` serialization.

---

### `OPS-003` — `LiveSpatialAudioEngine` ignores `muted_arrays.lfe` during headphone auditioning

- **Severity**: `P3` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `ui/src/audio/spatialAudioEngine.ts:336-339`
- **Checklist Ref**: `OPS-C04`
- **Impact**: Clicking the `LFE` array mute button updates the speaker meters and server state, but does not attenuate LFE-heavy nodes (`lfe_send > 0.3`) in live Web Audio headphone preview.
- **Verification Step**: Toggle `LFE` mute while auditioning Kick/Sub Bass and confirm subtle low-end attenuation reflects `muted_arrays.lfe`.

**Evidence**:

```ts
// ui/src/audio/spatialAudioEngine.ts:336-339
      const isLayerMuted =
        (node.z > 0.55 && session.muted_arrays.height) ||
        (node.z <= 0.55 && session.muted_arrays.floor);
      const active = !node.muted && !isLayerMuted && (!anySolo || node.solo);
```

**Recommended Fix**:

When `session.muted_arrays.lfe && node.lfe_send > 0`, attenuate low-frequency content (or apply `lfe_send`-weighted trim attenuation) inside `LiveSpatialAudioEngine.updateSession`.

---

### `OPS-004` — Runbook gaps for Gemini cloud uploads, quotas, and Spatial ADM BWF export recovery

- **Severity**: `P3` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `docs/architecture.md:1-67`
- **Checklist Ref**: `OPS-C10`
- **Impact**: Operators troubleshooting Gemini quota errors, leftover Files API uploads, or ADM BWF loudness non-compliance have no centralized runbook.
- **Verification Step**: Review `docs/architecture.md` after adding env var table (`GEMINI_API_KEY`, `FL_GEMINI_MODEL`, `FL_MAX_AUDIO_BYTES`, `FL_ALLOWED_DIRS`), Files API cleanup note, and ADM BWF delivery checks.

**Evidence**:

```markdown
# docs/architecture.md:1-67 (zero mentions of GEMINI_API_KEY, FL_GEMINI_MODEL, or ADM BWF)
```

**Recommended Fix**:

Expand `docs/architecture.md` alongside `ARCH-003` with a short Operations & Troubleshooting section.

---

## 6. Implicit Decisions & Load-Bearing Assumptions

| Location (`file:line`) | Implicit Decision / Load-Bearing Behavior | Human Verification Needed |
| :--- | :--- | :--- |
| `test/gemini-vocal.test.ts:78-88,180-191` | Tests intentionally clear `GEMINI_API_KEY` / `GOOGLE_API_KEY` in `try/finally` for deterministic offline CI | Perform one manual live test with a real vocal WAV stem before shipping |

---

## 7. Watchlist & Guidance for Pass 5 (Complete)

1. Proceed to `compile_roadmap.py` and synthesize `.review/production_readiness_roadmap.md` with verdict **`GO WITH CONDITIONS`** (`P0: 0 | P1: 7 | P2: 10 | P3: 4`).

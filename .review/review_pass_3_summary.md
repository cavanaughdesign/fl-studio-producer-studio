# Review Pass 3 Summary: Security, Privacy & Supply Chain (`SEC`)

- **Target / Scope**: `FL Studio Producer Studio v2.0.0 — Round 2 (Spatial Renderer, Gemini Audio Cloud Integration, Standalone UI & Dependencies)`
- **Date**: `2026-12-26`
- **Pass Status**: `PASS WITH WARNINGS`
- **Finding Counts**: `P0: 0 | P1: 1 | P2: 1 | P3: 1`

---

## 1. Executive Overview & Scope Coverage

Pass 3 audits security boundaries for the newly introduced `@google/genai` cloud dependency, spatial stem/export filesystem access, standalone HTTP headers, and secret handling. Supply chain posture is clean (`npm audit --omit=dev`: **`0` vulnerabilities**), path traversal and file-size guards (`assertAllowedPath` / `assertFileSizeWithinLimit`) protect all new audio/stem/export paths, SDK Host/Origin validators block DNS rebinding, and `GEMINI_API_KEY` is never logged or committed.

All `6` `SEC-PAT-EVAL` preflight hits in `server/persistence/store.ts:40,42,64,184,186,197` were inspected and confirmed as **false positives** (`node:sqlite` static DDL `this.db.exec(...)` statements with zero interpolated input). One `P1` abuse-protection gap (`SEC-001`) exists on the paid Gemini audio tool.

- **Files Inspected in This Pass**:
  - `server/engines/gemini-audio.ts` (lines `1-307`)
  - `server/server/tools/audio.ts` (lines `1-378`)
  - `server/server/tools/spatial.ts` (lines `1-239`)
  - `server/shared/path-guard.ts` (lines `1-147`)
  - `server/server/standalone-ui.ts` (lines `1-387`)
  - `server/http.ts` (lines `1-319`)
  - `server/config.ts` (lines `1-113`)
  - `server/persistence/store.ts` (lines `35-45`, `60-206`)
- **Explicitly Out of Scope / Not Inspected**:
  - Google Gemini cloud IAM / billing console quotas (external)
  - OS-level filesystem ACLs outside application root checks

---

## 2. Carry-Over Context from Prior Passes

| Prior Finding ID | Summary | Impact on Current Pass |
| :--- | :--- | :--- |
| `LOG-002` | Gemini outbound calls lack timeouts/retries and strict Zod parsing | Amplifies DoS/spend risk assessed in `SEC-001` |
| `LOG-003` | ADM BWF export path handling for non-`.wav` names | Confirmed still bounded inside `assertAllowedPath` |

---

## 3. Checklist Evaluation

> Status legend: `[x] PASS` | `[!] FAIL (see Finding ID)` | `[-] N/A` | `[?] NOT VERIFIED`

- [-] **SEC-C01 Authentication Enforcement**: `N/A` — Local single-user loopback/stdio MCP server; no remote multi-user login routes.
- [x] **SEC-C02 Object & Tenant Authorization (IDOR/BOLA)**: `PASS` — `SqliteTaskStore` enforces principal binding on `get`/`update`/`cancel` (`test/hardening.test.ts` verified).
- [x] **SEC-C03 Principle of Least Privilege**: `PASS` — Server binds strictly to `127.0.0.1` (`audit_fullscreen_support.py --strict` `14/14 PASS`) and scopes audio access via `FL_ALLOWED_DIRS`.
- [x] **SEC-C04 SQL / NoSQL / ORM Injection**: `PASS` — All 6 preflight `SEC-PAT-EVAL` hits in `store.ts` are static DDL (`PRAGMA`/`CREATE TABLE`/`ALTER TABLE`); all queries use parameterized `.prepare(...).run/get/all`.
- [x] **SEC-C05 Command, Template & Eval Injection**: `PASS` — `audio-analysis.ts` uses `execFileAsync('python', [scriptPath, abs])` with argument array; ADM XML escapes names via `escapeXml()` (`spatial-engine.ts:171-178`).
- [x] **SEC-C06 SSRF & Path Traversal Protection**: `PASS` — `assertAllowedPath` (`realpathSync` + parent walk-up + null-byte rejection) wraps all Gemini audio, vocal DSP, stem import, and ADM BWF export paths.
- [!] **SEC-C07 XSS, CSRF & CORS Hardening**: `FAIL` — SDK Host/Origin checks pass, but standalone `/mcp-app.html` responses omit a `Content-Security-Policy` header (`SEC-002`).
- [!] **SEC-C08 Safe Deserialization & File Uploads**: `FAIL` — `detectAudioMimeType` falls back silently to `'audio/wav'` for arbitrary file extensions with no magic-byte check (`SEC-003`).
- [x] **SEC-C09 Zero Hardcoded Secrets**: `PASS` — Preflight secret scan reports 0 hits; `GEMINI_API_KEY`/`GOOGLE_API_KEY` read solely from environment via `server/config.ts:39-40`.
- [x] **SEC-C10 PII & Secret Redaction in Logs/Errors**: `PASS` — API keys are never passed to `logger` or returned in tool responses; raw Gemini SDK error redaction is tightened under `SEC-001`.
- [x] **SEC-C11 Cryptographic Standards**: `PASS` — Handoff tokens use `crypto.randomBytes(24).toString('base64url')` (`standalone-ui.ts:138`); sample hashes use SHA-256.
- [!] **SEC-C12 Rate Limiting & Abuse Protection**: `FAIL` — `fl_analyze_audio_gemini` has no rate limit, concurrency cap, or model identifier allowlist (`SEC-001`).
- [x] **SEC-C13 Dependency & Supply Chain Audit**: `PASS` — `package-lock.json` committed; `npm audit --omit=dev` reports **`0` vulnerabilities**.
- [x] **TS-SEC-01 Prototype Pollution & Object Merging**: `PASS` — Validated via Zod schemas; lookup tables use `Map` where dynamic keys are indexed.
- [x] **TS-SEC-02 XSS & DOM Injection**: `PASS` — Zero `dangerouslySetInnerHTML`/`innerHTML`/`eval` in React UI.
- [x] **TS-SEC-03 Path Traversal & Child Process**: `PASS` — Strict `path.relative` + `realpathSync` validation (`path-guard.ts:55-106`).

---

## 4. Findings Summary Table

| ID | Severity (`P0`-`P3`) | Confidence (`Confirmed`/`Suspected`) | Location (`file:line`) | Title | Fix Effort (`S`/`M`/`L`/`XL`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `SEC-001` | `P1` | `Confirmed` | `server/server/tools/audio.ts:119-151` | No rate limit, concurrency cap, or model allowlist on fl_analyze_audio_gemini and raw SDK errors returned | `S` |
| `SEC-002` | `P2` | `Confirmed` | `server/server/standalone-ui.ts:242-248` | Missing Content-Security-Policy header on standalone /mcp-app.html responses | `S` |
| `SEC-003` | `P3` | `Confirmed` | `server/engines/gemini-audio.ts:62-84` | Extension-only MIME detection silently falls back to audio/wav for unknown file types | `S` |

---

## 5. Detailed Findings & Code-Level Remediations

### `SEC-001` — No rate limit, concurrency cap, or model allowlist on `fl_analyze_audio_gemini` and raw SDK errors returned

- **Severity**: `P1` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `server/server/tools/audio.ts:119,138-151`, `server/engines/gemini-audio.ts:183-290`
- **Checklist Ref**: `SEC-C12`, `SEC-C10`
- **Impact**: A looping AI client or prompt-injected call can trigger unbounded concurrent paid Gemini API uploads/inferences, pass arbitrary model strings, or surface raw upstream SDK error payloads directly to the conversation.
- **Verification Step**: Send a model string containing `/` or `..` (expect validation rejection), and burst >2 concurrent calls (expect semaphore queueing or `429`/structured rate-limit error).

**Evidence**:

```ts
// server/server/tools/audio.ts:119,147-149
        model: z.string().min(1).optional().describe('Override Gemini model (defaults to FL_GEMINI_MODEL or gemini-4-hydrogen)'),
...
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
```

**Recommended Fix**:

Restrict `model` with `.regex(/^[a-zA-Z0-9._-]{1,80}$/)`. Add a lightweight in-process semaphore (max `2` concurrent Gemini calls) plus sliding-window cap (e.g., `15` calls/min) in `gemini-audio.ts`, and map upstream SDK errors to concise safe messages while logging redacted details to `stderr`.

---

### `SEC-002` — Missing `Content-Security-Policy` header on standalone `/mcp-app.html` responses

- **Severity**: `P2` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `server/server/standalone-ui.ts:242-248`, `server/http.ts:169-175`
- **Checklist Ref**: `SEC-C07`
- **Impact**: While `X-Content-Type-Options: nosniff` and SDK Host/Origin checks are present, adding a strict CSP header prevents accidental framing or unexpected external script/connect origins in standalone browser pop-out mode.
- **Verification Step**: Fetch `/mcp-app.html` and assert `Content-Security-Policy` header includes `frame-ancestors 'none'` while UI loads and plays Web Audio cleanly in Chrome.

**Evidence**:

```ts
// server/server/standalone-ui.ts:242-248
      res
        .writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        })
        .end(html);
```

**Recommended Fix**:

Emit `Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; media-src 'self' data: blob:; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none';` (tightening `script-src` with hashes when desired) on both `standalone-ui.ts` and `http.ts`.

---

### `SEC-003` — Extension-only MIME detection silently falls back to `audio/wav` for unknown file types

- **Severity**: `P3` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `server/engines/gemini-audio.ts:62-84`
- **Checklist Ref**: `SEC-C08`
- **Impact**: Non-audio files (e.g., `.txt` or `.json` inside an allowed directory) would be labeled `audio/wav` and uploaded to Gemini instead of rejected locally.
- **Verification Step**: Pass a `.txt` file inside `tmpdir()` to `analyzeAudioWithGemini` and confirm it throws a validation error before calling `files.upload` or `interactions.create`.

**Evidence**:

```ts
// server/engines/gemini-audio.ts:81-84
export function detectAudioMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_MAP[ext] ?? 'audio/wav';
}
```

**Recommended Fix**:

Throw an unsupported-format error when `MIME_MAP[ext]` is undefined and optionally inspect the first 12 magic bytes (`RIFF`, `ID3`/`0xFF 0xFB`, `fLaC`, `OggS`, `FORM`, `ftyp`, `0x1A45DFA3`).

---

## 6. Implicit Decisions & Load-Bearing Assumptions

| Location (`file:line`) | Implicit Decision / Load-Bearing Behavior | Human Verification Needed |
| :--- | :--- | :--- |
| `server/shared/path-guard.ts:67-76` | `os.tmpdir()` is included in default allowed roots to support tests and quick exports | Confirm acceptable for the user's workstation threat model |
| `server/engines/gemini-audio.ts:251-271` | User audio stems are sent to Google's Gemini API when `GEMINI_API_KEY` is configured | Confirm explicit user awareness for unreleased commercial stems |

---

## 7. Watchlist & Guidance for Pass 4

1. `server/engines/spatial-engine.ts:403-424,1322-1515`: Profile synchronous CPU/memory impact of 30 s 24-bit/48 kHz spatial exports and 4x true-peak interpolation.
2. `server/engines/gemini-audio.ts:242-265`: Check dual-file inline base64 memory spike and per-call client instantiation.
3. `ui/src/components/SpatialRenderer.tsx:246-409` & `ui/src/audio/spatialAudioEngine.ts:397-408`: Inspect continuous `rAF` redraws and Web Audio node cleanup.

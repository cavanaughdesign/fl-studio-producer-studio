# Review Pass 4 Summary: Performance, Scalability & Efficiency (`PERF`)

- **Target / Scope**: `FL Studio Producer Studio v2.0.0 — Round 2 (Spatial DSP/Canvas/Web Audio, Gemini Uploads, SQLite v3 & Sample Library)`
- **Date**: `2026-12-26`
- **Pass Status**: `PASS WITH WARNINGS`
- **Finding Counts**: `P0: 0 | P1: 1 | P2: 3 | P3: 0`

---

## 1. Executive Overview & Scope Coverage

Pass 4 evaluates event-loop responsiveness, memory bounds, Web Audio/Canvas efficiency, and SQLite indexing across all new features. Short (`2 s`) spatial renders complete quickly (`~550 ms` across all tests in `spatial.test.ts`), but maximum-length (`30 s`) ADM BWF/7.1.4 renders execute synchronously on the Node.js event loop and allocate large intermediate buffers (`PERF-001`). Secondary efficiency improvements cover Gemini client reuse / combined inline byte caps, Spatial UI idle `rAF` + Web Audio node teardown, async `sample-library.ts` file I/O, and a missing `spatial_sessions` index.

- **Files Inspected in This Pass**:
  - `server/engines/spatial-engine.ts` (lines `350-460`, `1220-1520`)
  - `server/engines/gemini-audio.ts` (lines `220-307`)
  - `server/engines/sample-library.ts` (lines `60-240`)
  - `server/persistence/store.ts` (lines `180-210`, `775-812`)
  - `ui/src/components/SpatialRenderer.tsx` (lines `245-415`)
  - `ui/src/audio/spatialAudioEngine.ts` (lines `195-424`)
- **Explicitly Out of Scope / Not Inspected**:
  - OS audio driver scheduling jitter and real-time WASAPI/CoreAudio buffer tuning

---

## 2. Carry-Over Context from Prior Passes

| Prior Finding ID | Summary | Impact on Current Pass |
| :--- | :--- | :--- |
| `ARCH-003` | `spatial-engine.ts` (`1,533` LOC) and `SpatialRenderer.tsx` (`1,151` LOC) | Dense render paths reviewed directly for blocking work (`PERF-001`, `PERF-003`) |
| `SEC-001` | No concurrency cap on Gemini calls | Combined with dual-file inline base64 spikes in `PERF-002` |

---

## 3. Checklist Evaluation

> Status legend: `[x] PASS` | `[!] FAIL (see Finding ID)` | `[-] N/A` | `[?] NOT VERIFIED`

- [x] **PERF-C01 No N+1 Query Patterns**: `PASS` — `StudioStore` queries load full rows in single prepared statements; no SQL queries inside loops.
- [!] **PERF-C02 Index Coverage**: `FAIL` — `spatial_sessions` lacks an index on `updated_at DESC` for `listSpatialSessions()` (`PERF-004`).
- [x] **PERF-C03 Mandatory Pagination & Query Bounds**: `PASS` — `listSamples`, `listSnapshots`, `listTasks`, `listHistory`, `listProjectNotes` all apply `LIMIT`.
- [!] **PERF-C04 Connection Pool Sizing**: `FAIL` — `GoogleGenAI` client is freshly instantiated per call instead of reused (`PERF-002`).
- [x] **PERF-C05 Algorithmic Complexity**: `PASS` — `computePanWeights` and `measureAtmosLoudness` run linearly in channel count × samples; no $O(n^2)$ joins.
- [!] **PERF-C06 Non-Blocking Event Loop / Concurrency**: `FAIL` — Synchronous 24-bit/48 kHz spatial rendering and 4x cubic-Hermite true-peak scanning block Node.js event loop (`PERF-001`); `sample-library.ts` retains `fs.*Sync` calls (`PERF-004`).
- [!] **PERF-C07 Streaming & Memory Bounds**: `FAIL` — `30 s` multi-channel ADM BWF renders buffer >150 MB in RAM (`PERF-001`); dual 20 MB inline base64 Gemini uploads can spike heap (`PERF-002`).
- [x] **PERF-C08 Caching & Cache Invalidation**: `PASS` — `standalone-ui.ts` caches `mcp-app.html` asynchronously by `mtimeMs` + `size`.
- [!] **TS-PERF-01 Event Loop Non-Blocking**: `FAIL` — See `PERF-001` and `PERF-004`.
- [x] **TS-PERF-02 ORM Singleton & Connection Pooling**: `PASS` — Single `StudioStore` (`DatabaseSync`) instance created per runtime in `runtime.ts:47`.
- [!] **TS-PERF-03 Memory Leak Prevention**: `FAIL` — `LiveSpatialAudioEngine.stop()` only disconnects `source`, leaving per-node `gain`/`panner`/`bypassPan`/`dryGain`/`bypassGain`/`reverbSend` connected until GC; `SpatialRenderer` runs a continuous idle 60 fps `rAF` loop (`PERF-003`).

---

## 4. Findings Summary Table

| ID | Severity (`P0`-`P3`) | Confidence (`Confirmed`/`Suspected`) | Location (`file:line`) | Title | Fix Effort (`S`/`M`/`L`/`XL`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `PERF-001` | `P1` | `Confirmed` | `server/engines/spatial-engine.ts:403-424` | Synchronous 24-bit/48kHz spatial rendering and BS.1770-4 true-peak analysis blocks event loop | `M` |
| `PERF-002` | `P2` | `Confirmed` | `server/engines/gemini-audio.ts:242-265` | Per-request GoogleGenAI client instantiation and dual-file 20MB inline base64 heap spike | `S` |
| `PERF-003` | `P2` | `Confirmed` | `ui/src/components/SpatialRenderer.tsx:246-409` | Continuous idle 60fps rAF canvas redraw and partial Web Audio node disconnect on stop() | `S` |
| `PERF-004` | `P2` | `Confirmed` | `server/engines/sample-library.ts:69-225` | Synchronous fs.*Sync calls in sample-library.ts and missing idx_spatial_sessions_updated index | `S` |

---

## 5. Detailed Findings & Code-Level Remediations

### `PERF-001` — Synchronous 24-bit/48 kHz spatial rendering and BS.1770-4 true-peak analysis blocks event loop

- **Severity**: `P1` | **Confidence**: `Confirmed` | **Effort**: `M` (2h–1d)
- **Location**: `server/engines/spatial-engine.ts:403-424,1322-1515`
- **Checklist Ref**: `PERF-C06`, `PERF-C07`, `TS-PERF-01`
- **Impact**: A `30 s` ADM BWF render across 10 bed + 5–10 object channels (`1.44M` frames × `20` channels) allocates multiple `Float32Array` copies + 24-bit PCM `Buffer` (>150 MB peak) and runs biquad K-weighting and 4x cubic-Hermite interpolation synchronously on the main event loop, stalling `/healthz`, SSE heartbeats, and concurrent MCP tool calls for seconds.
- **Verification Step**: Trigger a `30 s` `adm_bwf` export while polling `/healthz` every `100 ms`; confirm event-loop lag stays `<100 ms` once offloaded.

**Evidence**:

```ts
// server/engines/spatial-engine.ts:403-419 (runs synchronously per sample * 3 sub-samples)
function measureTruePeakLinear(channels: Float32Array[]): number {
  let maxTp = 0;
  for (const ch of channels) {
    for (let i = 0; i < len; i++) {
      ...
        for (const t of [0.25, 0.5, 0.75]) {
```

**Recommended Fix**:

Guard exports with a max-1 concurrent render lock and offload `renderOrExport` DSP/BS.1770-4/encoding into a `node:worker_threads` worker (or chunked async loop yielding with `setImmediate` + streaming WAV writer).

---

### `PERF-002` — Per-request `GoogleGenAI` client instantiation and dual-file 20 MB inline base64 heap spike

- **Severity**: `P2` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `server/engines/gemini-audio.ts:242-265`
- **Checklist Ref**: `PERF-C04`, `PERF-C07`
- **Impact**: Instantiating `new GoogleGenAI(...)` on every call prevents connection reuse, and checking `size <= inlineLimitBytes` independently per file allows two `19 MB` files (`38 MB` raw → `~51 MB` base64 strings + JSON envelope) to spike heap memory.
- **Verification Step**: Verify cached client reuse across consecutive calls and verify two `12 MB` files switch to `upload_mode: 'files_api'`.

**Evidence**:

```ts
// server/engines/gemini-audio.ts:221-225,243-248
    (cfg.geminiApiKey
      ? (new GoogleGenAI({ apiKey: cfg.geminiApiKey }) as unknown as GeminiClientLike)
      : null);
...
      if (size <= inlineLimitBytes) {
        const buf = await fs.promises.readFile(filePath);
```

**Recommended Fix**:

Cache the `GoogleGenAI` instance keyed by SHA-256 hash of `cfg.geminiApiKey`, and compute `const forceFilesApi = primarySize + secondarySize > inlineLimitBytes;` before reading buffers into memory.

---

### `PERF-003` — Continuous idle 60 fps `rAF` canvas redraw and partial Web Audio node disconnect on `stop()`

- **Severity**: `P2` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `ui/src/components/SpatialRenderer.tsx:246-409`, `ui/src/audio/spatialAudioEngine.ts:397-408`
- **Checklist Ref**: `TS-PERF-03`
- **Impact**: Even when not auditioning or dragging, `SpatialRenderer` redraws the full gradient/wireframe/orb canvas 60 times/sec (draining laptop battery in embedded panes), and `LiveSpatialAudioEngine.stop()` leaves 6 intermediate Web Audio nodes per track connected to `masterGain`/`convolver`.
- **Verification Step**: Open Spatial Renderer idle and confirm zero redundant redraws when unchanged; repeatedly start/stop HRTF auditioning and verify `gain`/`panner`/`bypassPan`/`dryGain`/`bypassGain`/`reverbSend` are disconnected.

**Evidence**:

```ts
// ui/src/audio/spatialAudioEngine.ts:397-405
  stop(): void {
    for (const g of this.nodes.values()) {
      try {
        g.source.stop();
        g.source.disconnect();
      } catch {
```

**Recommended Fix**:

Disconnect all 7 nodes per `NodeAudioGraph` in `stop()`. In `SpatialRenderer.tsx`, switch to dirty-flag redraws when idle (running `rAF` continuously only during auditioning/dragging) and pause rendering when `document.hidden` is true.

---

### `PERF-004` — Synchronous `fs.*Sync` calls in `sample-library.ts` and missing `idx_spatial_sessions_updated` index

- **Severity**: `P2` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `server/engines/sample-library.ts:69-225`, `server/persistence/store.ts:197-205`
- **Checklist Ref**: `PERF-C02`, `PERF-C06`, `TS-PERF-01`
- **Impact**: Preflight flags `sample-library.ts` for sync reads/writes during large folder scans and sample trimming; `listSpatialSessions()` orders by `updated_at DESC` without a supporting index.
- **Verification Step**: Verify `PRAGMA user_version = 4` creates `idx_spatial_sessions_updated` and async `scanDirectory` keeps the event loop responsive.

**Evidence**:

```ts
// server/persistence/store.ts:197-205
    if (version < 3) {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS spatial_sessions (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          session_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        PRAGMA user_version = 3;
      `);
    }
```

**Recommended Fix**:

Convert `sample-library.ts` file I/O to `fs.promises` in v2.1 and add a v4 migration creating `CREATE INDEX IF NOT EXISTS idx_spatial_sessions_updated ON spatial_sessions (updated_at DESC);`.

---

## 6. Implicit Decisions & Load-Bearing Assumptions

| Location (`file:line`) | Implicit Decision / Load-Bearing Behavior | Human Verification Needed |
| :--- | :--- | :--- |
| `ui/src/audio/spatialAudioEngine.ts:183` | `AudioContext` hardcodes `sampleRate: 48000` | Verify graceful behavior on Bluetooth headsets stuck at 44.1/16 kHz |
| `server/engines/spatial-engine.ts:1278-1289` | Preview synth loops wrap at `1.5 s` for longer renders | Acceptable for offline preview; real FL split-mixer stems should be preferred for final ADM BWF |

---

## 7. Watchlist & Guidance for Pass 5

1. `server/engines/gemini-audio.ts` & `server/engines/spatial-engine.ts`: Verify structured logging and cleanup observability (`OPS-001`).
2. `test/gemini-vocal.test.ts` & `test/spatial.test.ts`: Check negative/invariant test gaps corresponding to `LOG-001`–`LOG-004` (`OPS-002`).
3. `ui/src/audio/spatialAudioEngine.ts:336-339` & `.github/workflows/ci.yml`: Verify LFE mute parity and CI test gates (`OPS-003`).

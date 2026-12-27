# Review Pass 2 Summary: Logic, Correctness & Reliability (`LOG`)

- **Target / Scope**: `FL Studio Producer Studio v2.0.0 — Round 2 (New Spatial, Gemini Audio, Vocal, and App-Internal Paths)`
- **Date**: `2026-12-26`
- **Pass Status**: `PASS WITH WARNINGS`
- **Finding Counts**: `P0: 0 | P1: 4 | P2: 2 | P3: 0`

---

## 1. Executive Overview & Scope Coverage

Pass 2 traces runtime correctness, edge cases, async error propagation, and non-destructive editing invariants across the newly added Spatial Renderer, Gemini Audio Intelligence, and Vocal Production code paths. Four `P1` reliability defects were confirmed: a non-destructive bypass in `fl_stage_vocal_chain_plan`, missing timeouts/retries/Zod validation on Gemini API calls, ADM BWF export sidecar overwrite & BS.1770-4 weighting omissions, and async lost-update/UX persistence hazards in Spatial Renderer.

- **Files Inspected in This Pass**:
  - `server/server/tools/arrangement.ts` (lines `350-489`)
  - `server/engines/gemini-audio.ts` (lines `1-307`)
  - `server/engines/spatial-engine.ts` (lines `320-430`, `940-1200`, `1320-1533`)
  - `server/engines/audio-analysis.ts` (lines `680-865`)
  - `server/engines/change-planner.ts` (lines `1-484`)
  - `server/server/tools/app-internal.ts` (lines `95-105`, `335-365`)
  - `ui/src/components/SpatialRenderer.tsx` (lines `220-430`, `655-830`)
- **Explicitly Out of Scope / Not Inspected**:
  - Live FL Studio bridge MIDI transport internals (already verified in Round 1)

---

## 2. Carry-Over Context from Prior Passes

| Prior Finding ID | Summary | Impact on Current Pass |
| :--- | :--- | :--- |
| `ARCH-001` | Vocal & Gemini tools are not exposed in `app-internal.ts` / UI; `ArrangementStudio` state goes stale | Checked UI event & persistence reliability across `SpatialRenderer.tsx` |
| `ARCH-002` | `fl_analyze_audio_gemini` schema omits `secondary_dsp` | Checked Gemini response parsing & runtime validation (`LOG-002`) |

---

## 3. Checklist Evaluation

> Status legend: `[x] PASS` | `[!] FAIL (see Finding ID)` | `[-] N/A` | `[?] NOT VERIFIED`

- [!] **LOG-C01 Null, Empty & Boundary Handling**: `FAIL` — Empty-token / uppercase `.WAV` edge case in `importStemDirectory` and opaque non-WAV parsing error in `analyzeVocalFile` (`LOG-006`).
- [!] **LOG-C02 Numeric, Financial & Timezone Precision**: `FAIL` — `exportAdmBwfInternal` omits BS.1770-4 channel weights (counts LFE at `1.0` instead of `0.0` and surrounds at `1.0` instead of `1.41`) and skips the `-1.0 dBTP` true-peak ceiling (`LOG-003`).
- [!] **LOG-C03 State Machine Completeness**: `FAIL` — `'ambient'` synth variation direction silently falls into the `'aggressive'` distortion branch (`LOG-005`); `exportAdmBwfInternal` ignores `anySolo` (`LOG-003`).
- [!] **LOG-C04 No Silent Failure / Swallowed Exceptions**: `FAIL` — `fl_stage_vocal_chain_plan` ignores `mixer.setRouting` return status (`LOG-001`); `handleToggleAudition` lacks `try/catch` (`LOG-004`).
- [!] **LOG-C05 Atomic Transactions & Rollback**: `FAIL` — `fl_stage_vocal_chain_plan` performs live `mixer.setRouting` writes immediately outside `ChangePlanner` before approval or snapshot (`LOG-001`).
- [x] **LOG-C06 Deterministic Resource Cleanup**: `PASS` — Gemini Files API uploads are deleted in a `finally` block (`server/engines/gemini-audio.ts:297-305`), though silent error swallowing is tracked in `OPS-001`.
- [!] **LOG-C07 Explicit Timeouts on All External I/O**: `FAIL` — `client.files.upload`, `client.interactions.create`, and `client.files.delete` define no timeouts (`LOG-002`).
- [!] **LOG-C08 Bounded Retries with Backoff & Jitter**: `FAIL` — No retry/backoff handling for transient Gemini `429`/`5xx` errors (`LOG-002`).
- [x] **LOG-C09 Idempotency of Mutations & Consumers**: `PASS` — `SpatialEngine.updateNode`/`setMonitoring` and `StudioStore.saveSpatialSession` use deterministic upsert semantics.
- [!] **LOG-C10 Race Condition & Lock Safety**: `FAIL` — `SpatialEngine.updateNode` performs async read-modify-write over `session_json` with no per-session serialization mutex (`LOG-004`).
- [!] **LOG-C11 Implicit Behavioral Shifts & Silent Fallbacks**: `FAIL` — `targetPath.replace(/\.wav$/i, '.adm.xml')` silently overwrites the WAV file with XML when `.wav` is missing (`LOG-003`).
- [!] **LOG-C12 Proactive Dependency & Boundary Failure Modes (FMEA)**: `FAIL` — Gemini API hang/malformed JSON lacks runtime Zod validation and timeout containment (`LOG-002`).
- [x] **TS-LOG-01 No Floating Promises**: `PASS` — Async handlers are awaited or explicitly marked `void` with `.catch`.
- [x] **TS-LOG-02 `Promise.all` vs. `Promise.allSettled`**: `PASS` — `fl_compare_reference_audio` safely uses `Promise.all` for two local files where both are required.
- [x] **TS-LOG-03 Fetch Error & Timeout Semantics**: `PASS` — UI `useStudioHost.ts` checks `if (!res.ok)` on loopback API calls; external Gemini SDK timeout gap is tracked in `LOG-002`.
- [x] **TS-LOG-04 Equality & Number Coercion**: `PASS` — Uses strict `===` and `clamp()` guards across DSP & spatial math.

---

## 4. Findings Summary Table

| ID | Severity (`P0`-`P3`) | Confidence (`Confirmed`/`Suspected`) | Location (`file:line`) | Title | Fix Effort (`S`/`M`/`L`/`XL`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `LOG-001` | `P1` | `Confirmed` | `server/server/tools/arrangement.ts:456-475` | fl_stage_vocal_chain_plan mutates FL Studio mixer routing immediately outside ChangePlanner | `S` |
| `LOG-002` | `P1` | `Confirmed` | `server/engines/gemini-audio.ts:242-292` | Outbound Gemini API calls lack timeouts/retries and cast JSON.parse without Zod validation | `M` |
| `LOG-003` | `P1` | `Confirmed` | `server/engines/spatial-engine.ts:1449-1512` | ADM BWF export overwrites non-.wav output_path with XML and omits BS.1770-4 weights/solo/ceiling | `S` |
| `LOG-004` | `P1` | `Confirmed` | `server/engines/spatial-engine.ts:948-981` | SpatialEngine read-modify-write race plus unthrottled wheel, mouse-only sliders, and unguarded audition start | `S` |
| `LOG-005` | `P2` | `Confirmed` | `server/server/tools/app-internal.ts:346-360` | ambient synth variation direction falls through into aggressive distortion branch | `S` |
| `LOG-006` | `P2` | `Confirmed` | `server/engines/spatial-engine.ts:1163-1167` | importStemDirectory empty-token/uppercase .WAV bug and analyzeVocalFile opaque non-WAV error | `S` |

---

## 5. Detailed Findings & Code-Level Remediations

### `LOG-001` — `fl_stage_vocal_chain_plan` mutates FL Studio mixer routing immediately outside `ChangePlanner`

- **Severity**: `P1` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `server/server/tools/arrangement.ts:369,456-475`
- **Checklist Ref**: `LOG-C04`, `LOG-C05`
- **Impact**: Despite describing itself as creating a "non-destructive Change Plan", calling `fl_stage_vocal_chain_plan` with `reverb_send_track` or `delay_send_track` immediately mutates live FL Studio mixer send routing with no lock check, no user approval, no before-snapshot/rollback, and without checking `res.success`.
- **Verification Step**: Add a unit test asserting `fl_stage_vocal_chain_plan` causes zero calls to `mixer.setRouting` until `fl_apply_plan` runs.

**Evidence**:

```ts
// server/server/tools/arrangement.ts:456-463
      if (args.reverb_send_track !== undefined) {
        await ctx.bridge.sendCommand('mixer.setRouting', {
          source: args.lead_track,
          dest: args.reverb_send_track,
          level: 0.32,
          enabled: true,
        });
```

**Recommended Fix**:

Add `'set_mixer_routing'` to `ChangeOperationKind` (`server/shared/types.ts`, `server/shared/schemas.ts`) and handle + verify it inside `ChangePlanner.executeAndVerifyOp` (`server/engines/change-planner.ts`). Replace both direct `sendCommand('mixer.setRouting', ...)` calls with `ops.push({ kind: 'set_mixer_routing', ... })`.

---

### `LOG-002` — Outbound Gemini API calls lack timeouts/retries and cast `JSON.parse` without Zod validation

- **Severity**: `P1` | **Confidence**: `Confirmed` | **Effort**: `M` (2h–1d)
- **Location**: `server/engines/gemini-audio.ts:242-292`
- **Checklist Ref**: `LOG-C07`, `LOG-C08`, `LOG-C12`
- **Impact**: A stalled Gemini upload or interaction call can hang an MCP tool request indefinitely; transient `429`/`5xx` errors fail immediately without jittered backoff; malformed or markdown-fenced model output throws an unhandled syntax error or leaks invalid object shapes to downstream callers.
- **Verification Step**: Unit-test timeout abort, retry-once-on-429 success, markdown-fenced JSON cleanup, and Zod rejection of missing required fields.

**Evidence**:

```ts
// server/engines/gemini-audio.ts:273-284
    const interaction = await client.interactions.create({
      model,
      input,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: RESPONSE_SCHEMA,
      },
    });

    const rawText = interaction.output_text ?? '{}';
    const parsed = JSON.parse(rawText) as GeminiAudioCritique;
```

**Recommended Fix**:

Wrap `files.upload`, `interactions.create` (`45_000 ms` timeout), and `files.delete` (`10_000 ms` timeout) with an abort/timeout helper and bounded exponential backoff + jitter (max 2 retries on `429`/`5xx`). Strip optional markdown code fences and parse through a strict Zod v4 `GeminiAudioCritiqueSchema`.

---

### `LOG-003` — ADM BWF export overwrites non-`.wav` `output_path` with XML and omits BS.1770-4 weights/solo/ceiling

- **Severity**: `P1` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `server/engines/spatial-engine.ts:1449-1512`
- **Checklist Ref**: `LOG-C02`, `LOG-C03`, `LOG-C11`
- **Impact**: Passing an `output_path` without a `.wav` suffix causes `sidecarXmlPath === targetPath`, overwriting the freshly written binary ADM BWF WAV file with plain XML. In addition, `measureAtmosLoudness(allChannels, ATMOS_SAMPLE_RATE)` omits ITU-R BS.1770-4 `channelWeights` (counting LFE at `1.0` instead of `0.0` and surrounds at `1.0` instead of `1.41`), ignores `node.solo`, and skips the `-1.0 dBTP` ceiling guard used in `renderOrExport`.
- **Verification Step**: Export ADM BWF with `output_path: ".../master_adm"`, verify binary WAV remains intact and `master_adm.adm.xml` is created alongside it; verify LFE-only energy produces `-70 LKFS` weighted loudness; verify soloed node silences others.

**Evidence**:

```ts
// server/engines/spatial-engine.ts:1495,1510-1511
    const loudness = measureAtmosLoudness(allChannels, ATMOS_SAMPLE_RATE);
    ...
    const sidecarXmlPath = assertAllowedPath(targetPath.replace(/\.wav$/i, '.adm.xml'));
    await fs.promises.writeFile(sidecarXmlPath, axmlText, 'utf8');
```

**Recommended Fix**:

Compute `sidecarXmlPath` as `/\.wav$/i.test(targetPath) ? targetPath.replace(/\.wav$/i, '.adm.xml') : \`${targetPath}.adm.xml\``. Pass explicit BS.1770-4 weights (`LFE = 0`, `Ls/Rs/Lrs/Rrs = 1.41`, others `1.0`), honor `anySolo`, and apply/report the `-1.0 dBTP` ceiling consistently.

---

### `LOG-004` — `SpatialEngine` read-modify-write race plus unthrottled wheel, mouse-only sliders, and unguarded audition start

- **Severity**: `P1` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `server/engines/spatial-engine.ts:948-981`, `ui/src/components/SpatialRenderer.tsx:229-243,419-424,664-689,787-796,812-820`
- **Checklist Ref**: `LOG-C04`, `LOG-C10`
- **Impact**: Concurrent `updateNode`/`setMonitoring` calls await `getOrCreateSession()` before overwriting `session_json`, causing lost updates. In the UI, `handleWheel` triggers unthrottled RPCs per scroll tick and calls `preventDefault()` on React's passive wheel listener; sliders only persist on `onMouseUp` (breaking keyboard/touch users); and `handleToggleAudition` fails with an unhandled promise rejection if `AudioContext.resume()` or `start()` throws.
- **Verification Step**: Send two concurrent `updateNode` calls on different fields/nodes and verify both mutations survive; test keyboard arrow changes on sliders and verify persistence.

**Evidence**:

```ts
// ui/src/components/SpatialRenderer.tsx:419-424
  const handleWheel = async (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!selectedNode) return;
    e.preventDefault();
    const nextZ = clamp(selectedNode.z - e.deltaY * 0.0012, 0, 1);
    await persistNodePatch(selectedNode.id, { z: Number(nextZ.toFixed(3)) });
  };
```

**Recommended Fix**:

Add a per-session promise queue/mutex inside `SpatialEngine` serializing read-modify-write methods. Attach a `{ passive: false }` wheel listener with a `120 ms` debounce, persist sliders on `onPointerUp` + `onKeyUp` (or debounced `onChange`), and wrap `handleToggleAudition` in `try/catch` displaying an error toast.

---

### `LOG-005` — `'ambient'` synth variation direction falls through into `'aggressive'` distortion branch

- **Severity**: `P2` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `server/server/tools/app-internal.ts:99,346-360`
- **Checklist Ref**: `LOG-C03`
- **Impact**: Selecting `"Lush / Ambient"` in Sound Design Studio boosts `drive`, `dist`, and `reso` instead of softening the patch and increasing space/decay.
- **Verification Step**: Call `generate_synth_variations` with `direction: 'ambient'` and assert drive does not increase while reverb/release/attack soften.

**Evidence**:

```ts
// server/server/tools/app-internal.ts:350-355
            if (direction === 'warmer') {
              if (n.includes('cutoff') || n.includes('high')) v -= intensity * 0.7;
              if (n.includes('drive') || n.includes('sat') || n.includes('warm')) v += intensity * 0.6;
            } else if (direction === 'brighter') {
              if (n.includes('cutoff') || n.includes('high') || n.includes('air')) v += intensity * 0.7;
            } else {
              if (n.includes('drive') || n.includes('dist') || n.includes('reso')) v += intensity * 0.75;
            }
```

**Recommended Fix**:

Add an explicit `else if (direction === 'ambient')` branch boosting `reverb`/`delay`/`release`/`attack`/`mix`/`width` and gently softening `cutoff`/`high`.

---

### `LOG-006` — `importStemDirectory` empty-token/uppercase `.WAV` bug and `analyzeVocalFile` opaque non-WAV error

- **Severity**: `P2` | **Confidence**: `Confirmed` | **Effort**: `S` (< 2h)
- **Location**: `server/engines/spatial-engine.ts:1163-1167`, `server/engines/audio-analysis.ts:855-865`
- **Checklist Ref**: `LOG-C01`
- **Impact**: A node or stem with punctuation-only name produces `token === ''` (matching every file because `str.includes('') === true`), and `path.basename(f, '.wav')` leaves `.WAV` intact on uppercase extensions. Meanwhile, `analyzeVocalFile` does not fail with a helpful format error on MP3/FLAC inputs.
- **Verification Step**: Test `importStemDirectory` with `KICK.WAV` and a symbol-only node name; pass an `.mp3` path to `fl_analyze_vocal_dsp`.

**Evidence**:

```ts
// server/engines/spatial-engine.ts:1163-1166
      const token = node.name.toLowerCase().replace(/[^a-z0-9]/g, '');
      const hit = wavFiles.find((f) => {
        const base = path.basename(f, '.wav').toLowerCase().replace(/[^a-z0-9]/g, '');
        return base.includes(token) || token.includes(base);
      });
```

**Recommended Fix**:

Use `path.parse(f).name` and guard `if (!token || !base) return false;`. Check RIFF/WAVE magic bytes or `.wav` extension in `analyzeVocalFile` with a clear message recommending `fl_analyze_audio_gemini` for non-WAV formats.

---

## 6. Implicit Decisions & Load-Bearing Assumptions

| Location (`file:line`) | Implicit Decision / Load-Bearing Behavior | Human Verification Needed |
| :--- | :--- | :--- |
| `server/engines/spatial-engine.ts:1388-1391` | Binaural export treats `binaural_mode === 'off'` as flat constant-power stereo pan rather than bypassing into center | Confirm desired Dolby Atmos binaural-off behavior |
| `server/engines/gemini-audio.ts:207-213` | Non-WAV primary files silently skip local DSP (`localDsp = null`) when sent to Gemini | Confirm this is documented clearly in tool response UX |

---

## 7. Watchlist & Guidance for Pass 3

1. `server/engines/gemini-audio.ts`: Inspect paid external API abuse controls (rate limit, concurrency cap, model allowlist, MIME sniffing, error redaction).
2. `server/server/standalone-ui.ts` & `server/http.ts`: Inspect `Content-Security-Policy` headers on standalone `/mcp-app.html`.

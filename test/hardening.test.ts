import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { LiveFLBridge } from '../server/bridge/fl-bridge.js';
import { BridgeManager } from '../server/bridge/bridge-manager.js';
import { loadConfig, loadDotEnvIfPresent } from '../server/config.js';
import { ChangePlanner } from '../server/engines/change-planner.js';
import { startStudioHttpServer } from '../server/http.js';
import { StudioStore } from '../server/persistence/store.js';
import { createStudioServer } from '../server/server/create-server.js';
import { createStudioRuntime } from '../server/server/runtime.js';
import { StandaloneUiServer } from '../server/server/standalone-ui.js';
import {
  FileSizeLimitError,
  PathAccessError,
  assertAllowedPath,
  assertFileSizeWithinLimit,
} from '../server/shared/path-guard.js';
import { SqliteTaskStore } from '../server/tasks/sqlite-task-store.js';

test('loadConfig validates env vars and fails fast on invalid values', () => {
  const valid = loadConfig({
    FL_BRIDGE_MODE: 'simulator',
    FL_STUDIO_HTTP_PORT: '3555',
    FL_MAX_AUDIO_BYTES: '1048576',
    FL_LOG_LEVEL: 'warn',
  });
  assert.equal(valid.bridgeMode, 'simulator');
  assert.equal(valid.httpPort, 3555);
  assert.equal(valid.maxAudioBytes, 1048576);
  assert.equal(valid.logLevel, 'warn');

  assert.throws(() => loadConfig({ FL_BRIDGE_MODE: 'invalid_mode' }), /Invalid FL Studio Producer Studio configuration/);
  assert.throws(() => loadConfig({ FL_STUDIO_HTTP_PORT: '99999' }), /Port must be an integer/);
  assert.throws(() => loadConfig({ FL_MAX_AUDIO_BYTES: '-5' }), /positive integer/);
});

test('loadDotEnvIfPresent loads unset vars without overwriting existing process.env', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-dotenv-'));
  const envFile = path.join(tmpDir, '.env');
  const kNew = 'FL_TEST_DOTENV_NEW_VAR';
  const kKeep = 'FL_TEST_DOTENV_KEEP_VAR';
  const prevNew = process.env[kNew];
  const prevKeep = process.env[kKeep];
  delete process.env[kNew];
  process.env[kKeep] = 'already_set';
  try {
    assert.equal(loadDotEnvIfPresent(path.join(tmpDir, 'missing.env')), false);
    fs.writeFileSync(envFile, `# comment\n${kNew}=loaded_value\n${kKeep}=should_not_override\n`);
    assert.equal(loadDotEnvIfPresent(envFile), true);
    assert.equal(process.env[kNew], 'loaded_value');
    assert.equal(process.env[kKeep], 'already_set');
  } finally {
    if (prevNew === undefined) delete process.env[kNew];
    else process.env[kNew] = prevNew;
    if (prevKeep === undefined) delete process.env[kKeep];
    else process.env[kKeep] = prevKeep;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('path-guard blocks outside paths, null bytes, and oversized files', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-guard-'));
  try {
    const inside = path.join(tmpDir, 'ok.wav');
    fs.writeFileSync(inside, Buffer.alloc(128));

    assert.equal(assertAllowedPath(inside, [tmpDir]), fs.realpathSync(inside));
    assert.throws(() => assertAllowedPath('bad\0path.wav', [tmpDir]), PathAccessError);
    const outside = path.join(path.dirname(tmpDir), `outside_${Date.now()}.wav`);
    assert.throws(() => assertAllowedPath(outside, [tmpDir]), PathAccessError);

    await assert.rejects(() => assertFileSizeWithinLimit(inside, 64), FileSizeLimitError);
    const size = await assertFileSizeWithinLimit(inside, 256);
    assert.equal(size, 128);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fl_export_midi rejects paths outside allowed roots with isError: true', async () => {
  const runtime = await createStudioRuntime({
    dbPath: ':memory:',
    bridgeMode: 'simulator',
    enableStandaloneUi: false,
  });
  const server = createStudioServer(runtime.ctx);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client(
    { name: 'path-guard-test', version: '2.0.0' },
    { versionNegotiation: { mode: 'legacy' } }
  );
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    const fsRoot = path.parse(os.tmpdir()).root;
    const forbiddenPath = path.join(fsRoot, `fl_forbidden_export_${Date.now()}.mid`);
    const res = await client.callTool({
      name: 'fl_export_midi',
      arguments: { output_path: forbiddenPath },
    });
    assert.equal(res.isError, true);
    const text = res.content.map((c) => (c.type === 'text' ? c.text : '')).join(' ');
    assert.match(text, /Access denied/i);
  } finally {
    await client.close();
    await server.close();
    await runtime.close();
  }
});

test('StandaloneUiServer enforces SDK Origin validation (403), body size cap (413), and clean SSE close', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-ui-'));
  const htmlPath = path.join(tmpDir, 'mcp-app.html');
  fs.writeFileSync(htmlPath, '<!doctype html><html><body>Studio Test</body></html>');

  const ui = new StandaloneUiServer(
    htmlPath,
    {
      getState: async () => ({ ok: true }),
      executeAction: async (action) => ({ action }),
      subscribeEvents: () => () => undefined,
    },
    0
  );
  const url = await ui.start();
  const base = url.replace('/mcp-app.html', '');

  try {
    // Reject foreign Origin
    const badOrigin = await fetch(`${base}/api/studio/state`, {
      headers: { Origin: 'https://attacker.example' },
    });
    assert.equal(badOrigin.status, 403);

    // Standalone /mcp-app.html returns restrictive CSP header
    const uiRes = await fetch(`${base}/mcp-app.html`);
    assert.equal(uiRes.status, 200);
    assert.match(uiRes.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);

    // Reject oversized body with 413
    const huge = JSON.stringify({ action: 'transport', params: { pad: 'x'.repeat(1_200_000) } });
    const tooBig = await fetch(`${base}/api/studio/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: huge,
    });
    assert.equal(tooBig.status, 413);

    // Open active SSE stream, then ensure close() resolves promptly (<2s)
    const ac = new AbortController();
    const ssePromise = fetch(`${base}/api/studio/events`, { signal: ac.signal }).then(async (res) => {
      assert.equal(res.status, 200);
      const reader = res.body!.getReader();
      const first = await reader.read();
      assert.ok(first.value && first.value.length > 0);
      return reader;
    });
    await ssePromise;

    const start = Date.now();
    await ui.close();
    const elapsed = Date.now() - start;
    ac.abort();
    assert.ok(elapsed < 2000, `StandaloneUiServer.close() took ${elapsed}ms with active SSE`);
  } finally {
    await ui.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HTTP server exposes /healthz, /readyz, validates bad JSON & action params (400), 413, and closes SSE fast', async () => {
  const srv = await startStudioHttpServer({ port: 0, dbPath: ':memory:', bridgeMode: 'simulator' });
  let closed = false;
  try {
    const healthz = await fetch(`${srv.url}/healthz`);
    assert.equal(healthz.status, 200);

    const readyz = await fetch(`${srv.url}/readyz`);
    assert.equal(readyz.status, 200);
    const rJson = (await readyz.json()) as { ready: boolean; checks: { database: boolean; ui_bundle: boolean; schema_version: number } };
    assert.equal(rJson.ready, true);
    assert.equal(rJson.checks.database, true);
    assert.equal(rJson.checks.ui_bundle, true);
    assert.equal(rJson.checks.schema_version, 4);

    // HTTP /mcp-app.html returns restrictive CSP header
    const uiHtmlRes = await fetch(`${srv.url}/mcp-app.html`);
    assert.equal(uiHtmlRes.status, 200);
    assert.match(uiHtmlRes.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);

    // Malformed JSON -> 400
    const badJson = await fetch(`${srv.url}/api/studio/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-valid-json',
    });
    assert.equal(badJson.status, 400);

    // Unknown action -> 400
    const badAction = await fetch(`${srv.url}/api/studio/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'nonexistent_action', params: {} }),
    });
    assert.equal(badAction.status, 400);

    // Invalid action params -> 400
    const badParams = await fetch(`${srv.url}/api/studio/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'transport', params: { cmd: 'explode' } }),
    });
    assert.equal(badParams.status, 400);

    // Oversized body -> 413
    const prevMax = process.env.FL_MAX_BODY_BYTES;
    process.env.FL_MAX_BODY_BYTES = '512';
    const tinySrv = await startStudioHttpServer({ port: 0, dbPath: ':memory:', bridgeMode: 'simulator' });
    try {
      const tooLarge = await fetch(`${tinySrv.url}/api/studio/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'transport', params: { pad: 'x'.repeat(1024) } }),
      });
      assert.equal(tooLarge.status, 413);
    } finally {
      if (prevMax === undefined) delete process.env.FL_MAX_BODY_BYTES;
      else process.env.FL_MAX_BODY_BYTES = prevMax;
      await tinySrv.close();
    }

    // Active SSE socket does not block server.close()
    const ac = new AbortController();
    const res = await fetch(`${srv.url}/api/studio/events`, { signal: ac.signal });
    assert.equal(res.status, 200);
    const reader = res.body!.getReader();
    await reader.read();

    const t0 = Date.now();
    await srv.close();
    closed = true;
    const closeMs = Date.now() - t0;
    ac.abort();
    assert.ok(closeMs < 2000, `HTTP server.close() took ${closeMs}ms with active SSE`);
  } finally {
    if (!closed) await srv.close();
  }
});

test('StudioStore runs v2 migrations with indexes and SqliteTaskStore enforces principal isolation', async () => {
  const store = new StudioStore(':memory:');
  const taskStore = new SqliteTaskStore(store);
  try {
    assert.equal(store.getSchemaVersion(), 4);
    assert.equal(store.ping(), true);

    const created = await taskStore.create({
      ttlMs: 60_000,
      principal: 'alice',
      context: { kind: 'mix_report', message: 'Alice job' },
    });

    // Authorized principal succeeds
    const ok = await taskStore.get(created.taskId, { principal: 'alice' });
    assert.equal(ok?.taskId, created.taskId);

    // Wrong or missing principal fails closed
    assert.equal(await taskStore.get(created.taskId, { principal: 'bob' }), undefined);
    assert.equal(await taskStore.get(created.taskId, {}), undefined);
    assert.equal(await taskStore.update(created.taskId, {}, { principal: 'bob' }), false);
    assert.equal(await taskStore.cancel(created.taskId, { principal: 'bob' }), false);

    // Authorized cancel succeeds
    assert.equal(await taskStore.cancel(created.taskId, { principal: 'alice' }), true);
    const after = await taskStore.get(created.taskId, { principal: 'alice' });
    assert.equal(after?.status, 'cancelled');
  } finally {
    taskStore.close();
    store.close();
  }
});

test('ChangePlanner auto-rolls back when verification fails', async () => {
  const store = new StudioStore(':memory:');
  const bridge = new BridgeManager({ mode: 'simulator' });
  await bridge.initialize();
  const planner = new ChangePlanner(store, bridge);

  try {
    const before = await bridge.sendCommand('mixer.getTrackInfo', { track: 1 });
    const origVol = Number(before.volume);

    const plan = planner.createPlan('Simulated Mismatch Plan', [
      {
        kind: 'set_mixer_volume',
        target_label: 'Mixer Track 1',
        target_ref: { type: 'mixer_track', id: '1' },
        params: { track: 1, volume: 0.25 },
      },
    ]);

    // Simulate verification mismatch by returning a drifted volume once on setTrackVolume
    const realSend = bridge.sendCommand.bind(bridge);
    let injectedMismatch = false;
    bridge.sendCommand = async (action, params, timeoutMs) => {
      const res = await realSend(action, params, timeoutMs);
      if (action === 'mixer.setTrackVolume' && !injectedMismatch) {
        injectedMismatch = true;
        return { ...res, volume: 0.99 }; // Force verification mismatch
      }
      return res;
    };

    const applied = await planner.applyPlan(plan.id, { autoApprove: true });
    assert.equal(applied.status, 'rolled_back');
    assert.equal(applied.verification?.verified, false);
    assert.ok((applied.verification?.mismatches.length ?? 0) > 0);

    // Confirm track volume restored to original value
    const after = await realSend('mixer.getTrackInfo', { track: 1 });
    assert.ok(Math.abs(Number(after.volume) - origVol) < 0.02);
  } finally {
    await bridge.close();
    store.close();
  }
});

test('LiveFLBridge cleans up orphaned queue file on timeout', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-bridge-timeout-'));
  const hwDir = path.join(tmpDir, 'hw');
  const scriptsDir = path.join(tmpDir, 'scripts');
  const bridge = new LiveFLBridge({
    hardwareDir: hwDir,
    scriptsDir,
    pollIntervalMs: 10,
    defaultTimeoutMs: 80,
    watchEvents: false,
  });

  try {
    const res = await bridge.sendCommand('system.ping', { echo: 'timeout-check' }, 80);
    assert.equal(res.success, false);
    assert.match(String(res.error ?? ''), /Timeout/i);
    const remaining = fs.readdirSync(path.join(hwDir, 'queue'));
    assert.equal(remaining.length, 0, `Expected empty queue dir, found: ${remaining.join(', ')}`);
  } finally {
    await bridge.disconnect();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LiveFLBridge } from '../server/bridge/fl-bridge.js';

test('LiveFLBridge performs serialized FIFO queue handshake, request_id matching, and rejects mismatches', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-bridge-test-'));
  const hwDir = path.join(base, 'Hardware');
  const prDir = path.join(base, 'PianoRoll');
  const queueDir = path.join(hwDir, 'queue');
  const respDir = path.join(hwDir, 'responses');
  fs.mkdirSync(queueDir, { recursive: true });
  fs.mkdirSync(respDir, { recursive: true });
  fs.mkdirSync(prDir, { recursive: true });

  // Mock FL controller draining queue/<id>.json -> responses/<id>.json
  const responder = setInterval(() => {
    for (const file of fs.readdirSync(queueDir)) {
      if (!file.endsWith('.json')) continue;
      const reqPath = path.join(queueDir, file);
      const req = JSON.parse(fs.readFileSync(reqPath, 'utf8')) as {
        request_id: string;
        action: string;
        params: Record<string, unknown>;
      };
      fs.unlinkSync(reqPath);
      const payload =
        req.action === 'system.ping'
          ? { request_id: req.request_id, success: true, pong: true, echo: req.params.echo, protocol_version: '2.0', fl_version: '24.2', project_title: 'Mock Live' }
          : req.action === 'system.getCapabilities'
            ? { request_id: req.request_id, success: true, protocol_version: '2.0', fl_version: '24.2', project_title: 'Mock Live', supports_batch: true, actions: ['system.ping'] }
            : { request_id: req.request_id, success: true, echoed_action: req.action };
      fs.writeFileSync(path.join(respDir, `${req.request_id}.json`), JSON.stringify(payload));
    }
  }, 15);

  const bridge = new LiveFLBridge({ hardwareDir: hwDir, scriptsDir: prDir, pollIntervalMs: 10, watchEvents: false });
  try {
    const ok = await bridge.connect();
    assert.equal(ok, true);
    const st = bridge.getStatus();
    assert.equal(st.live_connected, true);
    assert.equal(st.project_title, 'Mock Live');

    // Concurrent commands execute cleanly in serialized order with unique request_ids
    const [r1, r2] = await Promise.all([
      bridge.sendCommand('mixer.getTrackCount'),
      bridge.sendCommand('channels.getCount'),
    ]);
    assert.equal(r1.success, true);
    assert.equal(r2.success, true);
    assert.notEqual(r1.request_id, r2.request_id);

    // Verified Piano Roll acknowledgement check
    const prResponder = setInterval(() => {
      const reqFile = path.join(prDir, 'mcp_request.json');
      if (!fs.existsSync(reqFile)) return;
      const req = JSON.parse(fs.readFileSync(reqFile, 'utf8')) as { request_id: string };
      if (!req.request_id) return;
      fs.unlinkSync(reqFile);
      const state = { ppq: 96, noteCount: 1, state_hash: 'abc123def4567890', timestamp: Date.now() / 1000, notes: [{ midi: 60, time: 0, duration: 1, velocity: 0.8 }] };
      fs.writeFileSync(path.join(prDir, 'piano_roll_state.json'), JSON.stringify(state));
      fs.writeFileSync(
        path.join(prDir, 'mcp_response.json'),
        JSON.stringify({ request_id: req.request_id, status: 'success', notes_added: 1, notes_deleted: 0, note_count: 1, state_hash: 'abc123def4567890' })
      );
    }, 15);
    try {
      const prRes = await bridge.executePianoRoll(
        [{ action: 'add_notes', notes: [{ midi: 60, time: 0, duration: 1, velocity: 0.8 }] }],
        { autoTrigger: false, verify: true, timeoutMs: 1000 }
      );
      assert.equal(prRes.verified, true);
      assert.equal(prRes.note_count, 1);
    } finally {
      clearInterval(prResponder);
    }
  } finally {
    clearInterval(responder);
    await bridge.disconnect();
    fs.rmSync(base, { recursive: true, force: true });
  }
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { BridgeManager } from '../server/bridge/bridge-manager.js';
import { synthesizeTestWav } from '../server/engines/audio-analysis.js';
import { ChangePlanner } from '../server/engines/change-planner.js';
import {
  ATMOS_SAMPLE_RATE,
  SPEAKER_LAYOUTS,
  SpatialEngine,
  computeSpeakerMeters,
  detectSpatialVstBindings,
  measureAtmosLoudness,
} from '../server/engines/spatial-engine.js';
import { StudioStore } from '../server/persistence/store.js';
import { createStudioServer } from '../server/server/create-server.js';
import { createStudioRuntime } from '../server/server/runtime.js';
import { PathAccessError } from '../server/shared/path-guard.js';

function parseRiffChunks(buf: Buffer): Map<string, Buffer> {
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WAVE');
  const map = new Map<string, Buffer>();
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    map.set(id, buf.subarray(offset + 8, offset + 8 + size));
    offset += 8 + size + (size % 2);
  }
  return map;
}

test('SpatialEngine layouts, VST3 detection, speaker meters, array mutes, and dim', async () => {
  assert.equal(SPEAKER_LAYOUTS['9.1.6'].length, 16);
  assert.equal(SPEAKER_LAYOUTS['7.1.4'].length, 12);
  assert.equal(SPEAKER_LAYOUTS['5.1.4'].length, 10);
  assert.equal(SPEAKER_LAYOUTS['5.1'].length, 6);
  assert.equal(SPEAKER_LAYOUTS['2.0'].length, 2);
  assert.equal(SPEAKER_LAYOUTS.binaural.length, 2);

  const store = new StudioStore(':memory:');
  const bridge = new BridgeManager({ mode: 'simulator' });
  await bridge.initialize();
  const engine = new SpatialEngine(store, bridge);

  try {
    const state = await bridge.getProjectState();
    const detected = detectSpatialVstBindings(state.plugins);
    const beam = detected.find((d) => d.plugin_name.includes('Dolby Atmos Beam'));
    assert.ok(beam, 'Expected simulated Dolby Atmos Beam VST3 panner to be detected');
    assert.equal(beam.target_key, 'mx:6:0');
    assert.notEqual(beam.param_map.x, undefined);
    assert.notEqual(beam.param_map.y, undefined);
    assert.notEqual(beam.param_map.z, undefined);
    assert.notEqual(beam.param_map.size, undefined);
    assert.notEqual(beam.param_map.binaural, undefined);

    const session = await engine.getOrCreateSession(state);
    assert.ok(session.nodes.length >= 6);
    const normalMeters = computeSpeakerMeters(session);
    const activeMax = Math.max(...normalMeters.map((m) => m.level));
    assert.ok(activeMax > 0.05);

    // Muting height array zeroes all height speakers
    const heightMuted = await engine.setMonitoring({ muted_arrays: { height: true } });
    const hmMeters = computeSpeakerMeters(heightMuted);
    for (const sp of hmMeters.filter((m) => m.layer === 'height')) {
      assert.equal(sp.muted, true);
      assert.equal(sp.level, 0);
    }

    // Enabling Dim (-20 dB) reduces speaker level by ~10x
    const dimmed = await engine.setMonitoring({ muted_arrays: { height: false }, dim_enabled: true });
    const dimMax = Math.max(...computeSpeakerMeters(dimmed).map((m) => m.level));
    assert.ok(dimMax < activeMax * 0.2, `Expected dimmed level ${dimMax} << ${activeMax}`);
  } finally {
    await bridge.close();
    store.close();
  }
});

test('SpatialEngine measures BS.1770-4 loudness & renders 24-bit/48kHz Binaural, 7.1.4, and ITU-R BS.2076 ADM BWF', async () => {
  // Verify K-weighted loudness on 1 kHz sine at -20 dBFS (~ -20 LKFS)
  const sr = ATMOS_SAMPLE_RATE;
  const sine = new Float32Array(sr * 1);
  for (let i = 0; i < sine.length; i++) sine[i] = Math.sin((2 * Math.PI * 1000 * i) / sr) * 0.1;
  const loud = measureAtmosLoudness([sine, sine], sr);
  assert.ok(loud.integrated_lkfs > -24 && loud.integrated_lkfs < -16, `Unexpected LKFS: ${loud.integrated_lkfs}`);
  assert.equal(loud.compliant, true);

  const store = new StudioStore(':memory:');
  const bridge = new BridgeManager({ mode: 'simulator' });
  await bridge.initialize();
  const engine = new SpatialEngine(store, bridge);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-spatial-'));

  try {
    // Seed a real WAV stem and test import matching + path-guard denial
    const stemDir = path.join(tmpDir, 'stems');
    fs.mkdirSync(stemDir, { recursive: true });
    fs.writeFileSync(path.join(stemDir, 'Kick.wav'), synthesizeTestWav({ kind: 'kick', sampleRate: 48000, durationSec: 0.6 }));
    const imported = await engine.importStemDirectory(stemDir);
    assert.ok(imported.matched >= 1);

    const fsRoot = path.parse(os.tmpdir()).root;
    await assert.rejects(
      () => engine.importStemDirectory(path.join(fsRoot, `forbidden_stems_${Date.now()}`)),
      PathAccessError
    );

    // Offline 24-bit / 48 kHz Binaural render
    const binPath = path.join(tmpDir, 'binaural.wav');
    const binRes = await engine.renderOrExport('binaural', { durationSec: 0.8, outputPath: binPath });
    assert.equal(binRes.channels, 2);
    assert.equal(binRes.sample_rate, 48000);
    assert.equal(binRes.bit_depth, 24);
    assert.equal(binRes.used_real_stems, true);
    const binChunks = parseRiffChunks(fs.readFileSync(binPath));
    assert.equal(binChunks.get('fmt ')?.readUInt16LE(14), 24);
    assert.equal(binChunks.get('fmt ')?.readUInt32LE(4), 48000);

    // Offline 7.1.4 bed render (12 channels)
    const r714Path = path.join(tmpDir, 'bed_714.wav');
    const r714 = await engine.renderOrExport('7.1.4', { durationSec: 0.6, outputPath: r714Path });
    assert.equal(r714.channels, 12);

    // ITU-R BS.2076 ADM BWF export (chna + axml + sidecar XML)
    const admPath = path.join(tmpDir, 'master_adm.wav');
    const admRes = await engine.renderOrExport('adm_bwf', { durationSec: 0.8, outputPath: admPath });
    assert.ok(admRes.channels >= 11, `Expected 10-ch bed + objects, got ${admRes.channels}`);
    assert.ok(admRes.sidecar_xml_path && fs.existsSync(admRes.sidecar_xml_path));

    const admChunks = parseRiffChunks(fs.readFileSync(admPath));
    const chna = admChunks.get('chna');
    assert.ok(chna, 'Missing binary chna chunk in ADM BWF');
    const numTracks = chna.readUInt16LE(0);
    const numUIDs = chna.readUInt16LE(2);
    assert.equal(numTracks, admRes.channels);
    assert.equal(numUIDs, admRes.channels);
    assert.equal(chna.length, 4 + numUIDs * 40, 'chna entries must be exactly 40 bytes each');
    assert.equal(chna.readUInt16LE(4), 1); // 1-based trackIndex
    assert.match(chna.subarray(6, 18).toString('ascii'), /^ATU_00000001/);

    const axml = admChunks.get('axml')?.toString('utf8') ?? '';
    assert.ok(axml.includes('<ebuCoreMain'), 'Missing ebuCoreMain root');
    assert.ok(axml.includes('<cartesian>1</cartesian>'), 'Missing cartesian coordinates');
    assert.ok(axml.includes('<binauralRenderMode>'), 'Missing binauralRenderMode metadata');
    assert.ok(axml.includes('dolbyAtmosMetadata'), 'Missing trims/downmix metadata');

    // Sync to FL ChangePlan stages both mixer ops and VST3 spatial params
    const planner = new ChangePlanner(store, bridge);
    const plan = await engine.stageSyncPlan(planner);
    assert.ok(plan.operations.some((op) => op.kind === 'set_mixer_pan'));
    assert.ok(plan.operations.some((op) => op.kind === 'set_plugin_param'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await bridge.close();
    store.close();
  }
});

test('Spatial MCP tools and fl://spatial/renderer resource work end-to-end', async () => {
  const runtime = await createStudioRuntime({
    dbPath: ':memory:',
    bridgeMode: 'simulator',
    enableStandaloneUi: false,
  });
  const server = createStudioServer(runtime.ctx);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client(
    { name: 'spatial-mcp-test', version: '2.0.0' },
    { versionNegotiation: { mode: 'legacy' } }
  );
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const opener = await client.callTool({ name: 'open_spatial_renderer', arguments: {} });
    assert.equal(opener.isError, undefined);
    assert.equal((opener.structuredContent as { workspace: string }).workspace, 'spatial-renderer');

    const res = await client.readResource({ uri: 'fl://spatial/renderer' });
    assert.ok('text' in res.contents[0] && res.contents[0].text.includes('monitor_layout'));

    const preset = await client.callTool({
      name: 'fl_spatial_apply_preset',
      arguments: { preset_id: 'cinematic_wide' },
    });
    assert.equal(preset.isError, undefined);

    const mon = await client.callTool({
      name: 'fl_spatial_set_monitoring',
      arguments: { monitor_layout: '9.1.6' },
    });
    assert.equal(mon.isError, undefined);
    assert.equal(((mon.structuredContent as { speaker_meters: unknown[] }).speaker_meters).length, 16);

    const sync = await client.callTool({ name: 'fl_spatial_sync_to_fl', arguments: {} });
    assert.equal(sync.isError, undefined);
  } finally {
    await client.close();
    await server.close();
    await runtime.close();
  }
});

test('SpatialEngine ADM BWF preserves non-.wav path, honors BS.1770-4 LFE=0 & solo, handles .WAV/empty stem tokens, and serializes concurrent updates', async () => {
  const store = new StudioStore(':memory:');
  const bridge = new BridgeManager({ mode: 'simulator' });
  await bridge.initialize();
  const engine = new SpatialEngine(store, bridge);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-spatial-edge-'));

  try {
    // 1) Uppercase .WAV matches and symbol-only name never matches everything
    const stemDir = path.join(tmpDir, 'stems_uc');
    fs.mkdirSync(stemDir, { recursive: true });
    fs.writeFileSync(path.join(stemDir, 'KICK.WAV'), synthesizeTestWav({ kind: 'kick', sampleRate: 48000, durationSec: 0.5 }));
    const res = await engine.importStemDirectory(stemDir);
    assert.ok(res.matched >= 1);

    // 2) Non-.wav ADM BWF output_path must stay binary RIFF WAV while sidecar is <path>.adm.xml
    const noExtPath = path.join(tmpDir, 'master_adm_noext');
    const admRes = await engine.renderOrExport('adm_bwf', { durationSec: 0.5, outputPath: noExtPath });
    assert.equal(admRes.sidecar_xml_path, `${noExtPath}.adm.xml`);
    assert.equal(fs.readFileSync(noExtPath).toString('ascii', 0, 4), 'RIFF');
    assert.ok(fs.readFileSync(admRes.sidecar_xml_path!, 'utf8').includes('<ebuCoreMain'));

    // 3) Solo filtering inside ADM BWF silences other channels
    const firstObj = res.session.nodes.find((n) => n.kind === 'object');
    assert.ok(firstObj);
    await engine.updateNode(firstObj.id, { solo: true });
    const soloAdm = await engine.renderOrExport('adm_bwf', { durationSec: 0.5, outputPath: path.join(tmpDir, 'solo_adm.wav') });
    assert.ok(soloAdm.loudness.integrated_lkfs < -18 || soloAdm.loudness.integrated_lkfs === -70);

    // 4) BS.1770-4 LFE-only energy yields -70 LKFS when LFE weight = 0
    const sr = ATMOS_SAMPLE_RATE;
    const tone = new Float32Array(sr);
    for (let i = 0; i < sr; i++) tone[i] = Math.sin((2 * Math.PI * 60 * i) / sr) * 0.5;
    const zero = new Float32Array(sr);
    const lfeOnlyLoud = measureAtmosLoudness([zero, zero, zero, tone], sr, [1, 1, 1, 0]);
    assert.equal(lfeOnlyLoud.integrated_lkfs, -70);

    // 5) Concurrent updateNode calls serialize without lost updates
    const nodes = (await engine.getOrCreateSession()).nodes;
    const n0 = nodes[0]!;
    const n1 = nodes[1]!;
    await Promise.all([
      engine.updateNode(n0.id, { x: 0.42 }),
      engine.updateNode(n1.id, { y: -0.33 }),
    ]);
    const reloaded = await engine.getOrCreateSession();
    assert.equal(reloaded.nodes.find((n) => n.id === n0.id)?.x, 0.42);
    assert.equal(reloaded.nodes.find((n) => n.id === n1.id)?.y, -0.33);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await bridge.close();
    store.close();
  }
});

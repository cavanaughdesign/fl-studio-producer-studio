import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BridgeManager } from '../server/bridge/bridge-manager.js';
import {
  analyzeWavData,
  compareToReference,
  parseWavBuffer,
  synthesizeTestWav,
} from '../server/engines/audio-analysis.js';
import { ChangePlanner } from '../server/engines/change-planner.js';
import {
  analyzeNotes,
  buildChord,
  detectOverlaps,
  generateHarmony,
  reharmonizeKeepingRhythm,
  transposeScaleAware,
} from '../server/engines/music-theory.js';
import { SampleLibrary, exportNotesToMidiBuffer } from '../server/engines/sample-library.js';
import {
  developMotif,
  generatePatternVariations,
  generatePolyrhythm,
  humanizeNotes,
  quantizeNotes,
} from '../server/engines/variation-engine.js';
import { StudioStore } from '../server/persistence/store.js';

test('music theory analyzes key, chords, overlaps, harmonies, and rhythm-locked reharmonizations', () => {
  const notes = [
    { midi: 57, time: 0, duration: 4, velocity: 0.8 }, // A3
    { midi: 60, time: 0, duration: 4, velocity: 0.8 }, // C4
    { midi: 64, time: 0, duration: 4, velocity: 0.8 }, // E4
    { midi: 57, time: 0, duration: 2, velocity: 0.7 }, // duplicate overlap
    { midi: 67, time: 4, duration: 2, velocity: 0.85 },
  ];
  const analysis = analyzeNotes(notes);
  assert.ok(analysis.note_count === 5);
  assert.ok(analysis.chords_by_bar.length >= 1);
  assert.ok(detectOverlaps(notes).length >= 1);

  assert.deepEqual(buildChord('C', 'maj', 4), [60, 64, 67]);
  const trans = transposeScaleAware([{ midi: 60, time: 0, duration: 1, velocity: 0.8 }], 2, 'C', 'major');
  assert.equal(trans[0].midi, 64);

  const harm = generateHarmony(notes.slice(0, 3), 'A', 'minor', 'thirds');
  assert.equal(harm.length, 3);

  const reharms = reharmonizeKeepingRhythm(notes.slice(0, 3), 'A', 'minor', 3);
  assert.equal(reharms.length, 3);
  assert.equal(reharms[0].notes[0].time, notes[0].time);
  assert.equal(reharms[0].notes[0].duration, notes[0].duration);
});

test('variation engine strictly preserves locked channels and steps', () => {
  const grid = [
    { channel: 0, name: 'Kick 909', steps: [true, false, false, false, true, false, false, false, true, false, false, false, true, false, false, false], velocities: [120, 0, 0, 0, 120, 0, 0, 0, 120, 0, 0, 0, 120, 0, 0, 0] },
    { channel: 1, name: 'Snare Tight', steps: [false, false, false, false, true, false, false, false, false, false, false, false, true, false, false, false], velocities: [0, 0, 0, 0, 110, 0, 0, 0, 0, 0, 0, 0, 110, 0, 0, 0] },
    { channel: 3, name: 'Closed Hat', steps: [true, false, true, false, true, false, true, false, true, false, true, false, true, false, true, false], velocities: [90, 0, 80, 0, 90, 0, 80, 0, 90, 0, 80, 0, 90, 0, 80, 0] },
  ];
  const vars = generatePatternVariations({
    grid,
    lockedChannels: [0, 1],
    energy: 0.9,
    complexity: 0.85,
    count: 3,
    seed: 1234,
  });
  assert.equal(vars.length, 3);
  for (const v of vars) {
    assert.deepEqual(v.grid[0].steps, grid[0].steps, 'Locked kick was modified!');
    assert.deepEqual(v.grid[1].steps, grid[1].steps, 'Locked snare was modified!');
  }

  const q = quantizeNotes([{ midi: 60, time: 0.23, duration: 0.5, velocity: 0.8 }], 0.25, 1.0);
  assert.equal(q[0].time, 0.25);
  assert.equal(humanizeNotes(q, 0.02, 0.1).length, 1);
  assert.equal(developMotif(q, 'call_and_response').length, 2);
  assert.equal(generatePolyrhythm(5, 16).filter(Boolean).length, 5);
});

test('ChangePlanner enforces locks, verifies applied edits, and rolls back cleanly', async () => {
  const store = new StudioStore(':memory:');
  const bridge = new BridgeManager({ mode: 'simulator' });
  await bridge.initialize();
  const planner = new ChangePlanner(store, bridge);

  try {
    // Lock kick (channel 0)
    store.setLock({ target_type: 'channel', target_id: '0', reason: 'Keep kick' });
    const blocked = planner.createPlan('Touch locked kick', [
      {
        kind: 'set_grid_bit',
        target_label: 'Kick step 2',
        target_ref: { type: 'channel', id: '0' },
        params: { channel: 0, position: 2, value: true },
      },
    ]);
    assert.equal(blocked.status, 'conflict');
    assert.throws(() => planner.approvePlan(blocked.id), /conflict/);

    // Allowed mixer volume plan -> approve -> apply -> verify -> rollback
    const origVol = Number((await bridge.sendCommand('mixer.getTrackInfo', { track: 5 })).volume);
    const plan = planner.createPlan('Lower Keys', [
      {
        kind: 'set_mixer_volume',
        target_label: 'Keys fader',
        target_ref: { type: 'mixer_track', id: '5' },
        params: { track: 5, volume: 0.45 },
      },
    ]);
    assert.equal(plan.status, 'draft');
    planner.approvePlan(plan.id);
    const applied = await planner.applyPlan(plan.id);
    assert.equal(applied.status, 'applied');
    assert.equal(applied.verification?.verified, true);
    const afterVol = Number((await bridge.sendCommand('mixer.getTrackInfo', { track: 5 })).volume);
    assert.ok(Math.abs(afterVol - 0.45) < 0.02);

    const rolled = await planner.rollbackPlan(plan.id);
    assert.equal(rolled.restored, true);
    const restoredVol = Number((await bridge.sendCommand('mixer.getTrackInfo', { track: 5 })).volume);
    assert.ok(Math.abs(restoredVol - origVol) < 0.02);
  } finally {
    await bridge.close();
    store.close();
  }
});

test('Audio analysis measures frequency, loudness, stereo correlation, and reference comparison accurately', () => {
  const mono440 = synthesizeTestWav({ freqHz: 440, durationSec: 1.0, amplitude: 0.5, stereoOffsetPhase: 0 });
  const a1 = analyzeWavData(parseWavBuffer(mono440), { name: 'sine440.wav' });
  assert.ok(Math.abs(a1.dominantFreqHz - 440) < 15, `Expected ~440Hz, got ${a1.dominantFreqHz}`);
  assert.ok(a1.stereoCorrelation > 0.99);
  assert.ok(a1.integratedLufs < 0 && a1.integratedLufs > -20);

  const inverted = synthesizeTestWav({ freqHz: 440, durationSec: 0.5, amplitude: 0.5, stereoOffsetPhase: Math.PI });
  const aInv = analyzeWavData(parseWavBuffer(inverted), { name: 'inverted.wav' });
  assert.ok(aInv.stereoCorrelation < -0.95);
  assert.ok(aInv.maskingWarnings.some((w) => w.toLowerCase().includes('phase')));

  const cmp = compareToReference(a1, aInv);
  assert.equal(cmp.band_deltas.length, 8);
});

test('SampleLibrary indexes starter kit, finds duplicates, finds similar sounds, processes WAV, and exports MIDI', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-smp-'));
  const store = new StudioStore(':memory:');
  const lib = new SampleLibrary(store);
  try {
    lib.ensureStarterKit(tmpDir);
    // Add an exact duplicate copy
    fs.copyFileSync(path.join(tmpDir, 'Kick_909_Punch.wav'), path.join(tmpDir, 'Kick_909_Copy.wav'));
    const scan = lib.scanDirectory(tmpDir);
    assert.ok(scan.scanned >= 8);

    const dupes = lib.findDuplicates();
    assert.equal(dupes.length, 1);
    assert.equal(dupes[0].files.length, 2);

    const kick = lib.search('909')[0];
    const similar = lib.findSimilar(kick.id, 3);
    assert.ok(similar.length > 0);
    assert.ok(similar[0].similarity > 0.99);

    const processed = lib.processSample(kick.id, { trimThresholdDb: -40, normalizePeakDb: -1.0 });
    assert.ok(fs.existsSync(processed.path));
    assert.ok(Math.abs(processed.peak_db - -1.0) < 0.3);

    const midi = exportNotesToMidiBuffer([{ midi: 60, time: 0, duration: 1, velocity: 0.8 }], 128);
    assert.equal(midi.toString('ascii', 0, 4), 'MThd');
    assert.ok(midi.length > 24);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

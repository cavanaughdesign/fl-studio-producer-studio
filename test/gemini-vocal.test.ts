import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import {
  analyzeWavData,
  analyzeVocalMetrics,
  analyzeVocalVsInstrumentalMasking,
  parseWavBuffer,
  synthesizeTestWav,
} from '../server/engines/audio-analysis.js';
import {
  type GeminiClientLike,
  analyzeAudioWithGemini,
  detectAudioMimeType,
  resetGeminiLimiterForTests,
} from '../server/engines/gemini-audio.js';
import { createStudioServer } from '../server/server/create-server.js';
import { createStudioRuntime } from '../server/server/runtime.js';
import { PathAccessError } from '../server/shared/path-guard.js';

const MOCK_CRITIQUE = {
  summary: 'Clear vocal take with slight 6.5 kHz sibilance and minor 300 Hz buildup.',
  timbre_and_delivery: 'Warm intimate chest resonance with confident phrasing.',
  pitch_and_timing: 'Tight pocket on downbeats; minor drift on phrase tail.',
  sibilance_and_dynamics: 'Moderate harshness on S/T consonants; healthy crest factor.',
  masking_and_balance: 'Keys overlap slightly around 300–450 Hz and 2.5 kHz.',
  section_timestamps: [
    { start: '00:00', end: '00:15', label: 'Verse 1', notes: 'Intimate dry lead' },
    { start: '00:15', end: '00:30', label: 'Chorus 1', notes: 'Add L/R doubles' },
  ],
  eq_and_chain_actions: ['HPF at 90 Hz', 'De-ess 6.5 kHz by 3 dB', 'Cut keys at 320 Hz by 2 dB'],
  vocal_arrangement_ideas: ['Add wide L/R doubles in Chorus 1', 'Throw 1/4 dotted delay into breakdown'],
};

test('vocal DSP metrics detect sibilance, rumble, phrasing, and two-stem vocal-vs-beat masking', () => {
  // High-frequency sine (7 kHz) triggers elevated sibilance ratio
  const harshWav = parseWavBuffer(synthesizeTestWav({ freqHz: 7000, durationSec: 0.6, sampleRate: 48000 }));
  const harshMetrics = analyzeVocalMetrics(harshWav);
  assert.equal(harshMetrics.sibilance_risk, 'high');
  assert.ok(harshMetrics.sibilance_ratio_db > -2);
  assert.ok(harshMetrics.phrase_count >= 1);

  // Low-frequency sine (55 Hz) triggers elevated plosive/rumble ratio
  const rumbleWav = parseWavBuffer(synthesizeTestWav({ freqHz: 55, durationSec: 0.6, sampleRate: 48000 }));
  const rumbleMetrics = analyzeVocalMetrics(rumbleWav);
  assert.equal(rumbleMetrics.plosive_risk, 'high');

  // Two-stem masking: loud chord beat vs quieter vocal triggers collision
  const vocal = analyzeWavData(parseWavBuffer(synthesizeTestWav({ freqHz: 1200, amplitude: 0.15, durationSec: 0.6 })));
  const beat = analyzeWavData(parseWavBuffer(synthesizeTestWav({ kind: 'chord', amplitude: 0.85, durationSec: 0.6 })));
  const masking = analyzeVocalVsInstrumentalMasking(vocal, beat);
  assert.ok(masking.overall_collision_count >= 1);
});

test('analyzeAudioWithGemini supports inline mode, Files API upload+cleanup, dual-file, path guard, and honest fallback', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-gemini-'));
  try {
    assert.equal(detectAudioMimeType('take.mp3'), 'audio/mp3');
    assert.equal(detectAudioMimeType('stem.flac'), 'audio/flac');
    assert.equal(detectAudioMimeType('memo.m4a'), 'audio/m4a');

    const vocalPath = path.join(tmpDir, 'vocal.wav');
    const beatPath = path.join(tmpDir, 'beat.wav');
    fs.writeFileSync(vocalPath, synthesizeTestWav({ freqHz: 440, durationSec: 0.5, sampleRate: 48000 }));
    fs.writeFileSync(beatPath, synthesizeTestWav({ kind: 'chord', durationSec: 0.5, sampleRate: 48000 }));

    // 1) Path guard blocks outside paths
    const fsRoot = path.parse(os.tmpdir()).root;
    await assert.rejects(
      () => analyzeAudioWithGemini({ filePath: path.join(fsRoot, `outside_${Date.now()}.wav`) }),
      PathAccessError
    );

    // 2) Honest fallback when no GEMINI_API_KEY and no client provided
    const prevGem = process.env.GEMINI_API_KEY;
    const prevGoo = process.env.GOOGLE_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    try {
      const fb = await analyzeAudioWithGemini({ filePath: vocalPath, focus: 'vocal_take' });
      assert.equal(fb.gemini_used, false);
      assert.equal(fb.gemini_analysis, null);
      assert.ok(fb.vocal_dsp !== null);
      assert.match(String(fb.fallback_reason ?? ''), /GEMINI_API_KEY/i);
    } finally {
      if (prevGem !== undefined) process.env.GEMINI_API_KEY = prevGem;
      if (prevGoo !== undefined) process.env.GOOGLE_API_KEY = prevGoo;
    }

    // 3) Inline base64 mode with dual-file vocal_vs_beat
    let capturedInput: Array<Record<string, unknown>> = [];
    const inlineClient: GeminiClientLike = {
      files: {
        upload: async () => { throw new Error('Should not upload in inline mode'); },
        delete: async () => undefined,
      },
      interactions: {
        create: async (params) => {
          capturedInput = params.input;
          return { output_text: JSON.stringify(MOCK_CRITIQUE) };
        },
      },
    };
    const inlineRes = await analyzeAudioWithGemini({
      filePath: vocalPath,
      secondaryFilePath: beatPath,
      focus: 'vocal_vs_beat',
      client: inlineClient,
    });
    assert.equal(inlineRes.gemini_used, true);
    assert.equal(inlineRes.upload_mode, 'inline');
    assert.equal(inlineRes.gemini_analysis?.summary, MOCK_CRITIQUE.summary);
    assert.ok(inlineRes.masking !== null);
    assert.equal(capturedInput.filter((p) => p.type === 'audio' && typeof p.data === 'string').length, 2);

    // 4) Files API upload + automatic delete cleanup when > inlineLimitBytes
    const deleted: string[] = [];
    const filesClient: GeminiClientLike = {
      files: {
        upload: async () => ({ name: 'files/temp123', uri: 'https://example.invalid/files/temp123', mimeType: 'audio/wav' }),
        delete: async ({ name }) => { deleted.push(name); },
      },
      interactions: {
        create: async (params) => {
          assert.equal(params.input.some((p) => p.uri === 'https://example.invalid/files/temp123'), true);
          return { output_text: JSON.stringify(MOCK_CRITIQUE) };
        },
      },
    };
    const bigRes = await analyzeAudioWithGemini({
      filePath: vocalPath,
      focus: 'vocal_take',
      client: filesClient,
      inlineLimitBytes: 100, // force Files API path
    });
    assert.equal(bigRes.upload_mode, 'files_api');
    assert.deepEqual(deleted, ['files/temp123']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('vocal MCP tools and vocal-mix-and-arrangement prompt work end-to-end', async () => {
  const runtime = await createStudioRuntime({
    dbPath: ':memory:',
    bridgeMode: 'simulator',
    enableStandaloneUi: false,
  });
  const server = createStudioServer(runtime.ctx);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client(
    { name: 'vocal-mcp-test', version: '2.0.0' },
    { versionNegotiation: { mode: 'legacy' } }
  );
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-voc-mcp-'));
  try {
    const vocalPath = path.join(tmpDir, 'lead.wav');
    const beatPath = path.join(tmpDir, 'beat.wav');
    fs.writeFileSync(vocalPath, synthesizeTestWav({ freqHz: 600, durationSec: 0.5, sampleRate: 48000 }));
    fs.writeFileSync(beatPath, synthesizeTestWav({ kind: 'chord', durationSec: 0.5, sampleRate: 48000 }));

    // 1) fl_analyze_vocal_dsp
    const dspRes = await client.callTool({
      name: 'fl_analyze_vocal_dsp',
      arguments: { vocal_path: vocalPath, instrumental_path: beatPath },
    });
    assert.equal(dspRes.isError, undefined);
    const dspSc = dspRes.structuredContent as { vocal: Record<string, unknown>; masking: Record<string, unknown> };
    assert.ok('sibilance_ratio_db' in dspSc.vocal);
    assert.ok('overall_collision_count' in dspSc.masking);

    // 2) fl_analyze_audio_gemini (force offline fallback in unit test so CI/local runs never hit live API)
    const prevGem = process.env.GEMINI_API_KEY;
    const prevGoo = process.env.GOOGLE_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    let gemRes;
    try {
      gemRes = await client.callTool({
        name: 'fl_analyze_audio_gemini',
        arguments: { file_path: vocalPath, secondary_file_path: beatPath, focus: 'vocal_vs_beat' },
      });
    } finally {
      if (prevGem !== undefined) process.env.GEMINI_API_KEY = prevGem;
      if (prevGoo !== undefined) process.env.GOOGLE_API_KEY = prevGoo;
    }
    assert.equal(gemRes.isError, undefined);

    // 3) fl_plan_vocal_arrangement
    const arrRes = await client.callTool({
      name: 'fl_plan_vocal_arrangement',
      arguments: { name: 'Pop Vocal Plan', style: 'pop_rnb', total_bars: 64 },
    });
    assert.equal(arrRes.isError, undefined);
    const arrSc = arrRes.structuredContent as { vocal_layers: Array<{ section: string; doubles_lr: boolean }> };
    assert.ok(arrSc.vocal_layers.length >= 8);
    assert.ok(arrSc.vocal_layers.some((l) => l.doubles_lr));

    // 4) fl_stage_vocal_chain_plan MUST NOT mutate live routing prior to fl_apply_plan
    const beforeRouting = await client.callTool({ name: 'fl_get_mixer_routing', arguments: {} });
    const beforeEdges = (beforeRouting.structuredContent as { edges: Array<{ source: number; dest: number; active: boolean }> }).edges;
    const hadSend8Before = beforeEdges.some((e) => e.source === 6 && e.dest === 8 && e.active);
    const hadSend9Before = beforeEdges.some((e) => e.source === 6 && e.dest === 9 && e.active);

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
    const chainSc = chainRes.structuredContent as { plan: { id: string; operations: Array<{ kind: string }> }; routing_notes: string[] };
    assert.equal(chainSc.plan.operations.length, 8); // 2 lead + 4 doubles + 2 staged routing ops
    assert.equal(chainSc.plan.operations.filter((o) => o.kind === 'set_mixer_routing').length, 2);
    assert.ok(chainSc.routing_notes.length >= 4);

    // Confirm zero live routing mutation happened while still in draft
    const midRouting = await client.callTool({ name: 'fl_get_mixer_routing', arguments: {} });
    const midEdges = (midRouting.structuredContent as { edges: Array<{ source: number; dest: number; active: boolean }> }).edges;
    assert.equal(midEdges.some((e) => e.source === 6 && e.dest === 8 && e.active), hadSend8Before);
    assert.equal(midEdges.some((e) => e.source === 6 && e.dest === 9 && e.active), hadSend9Before);

    // Now apply & verify, then rollback cleanly
    const applied = await client.callTool({
      name: 'fl_apply_plan',
      arguments: { plan_id: chainSc.plan.id, auto_approve: true },
    });
    assert.equal(applied.isError, undefined);
    assert.equal((applied.structuredContent as { plan: { status: string; verification: { verified: boolean } } }).plan.verification.verified, true);
    const afterRouting = await client.callTool({ name: 'fl_get_mixer_routing', arguments: {} });
    const afterEdges = (afterRouting.structuredContent as { edges: Array<{ source: number; dest: number; active: boolean }> }).edges;
    assert.equal(afterEdges.some((e) => e.source === 6 && e.dest === 8 && e.active), true);
    assert.equal(afterEdges.some((e) => e.source === 6 && e.dest === 9 && e.active), true);

    const rolled = await client.callTool({ name: 'fl_rollback_plan', arguments: { plan_id: chainSc.plan.id } });
    assert.equal(rolled.isError, undefined);
    const rbRouting = await client.callTool({ name: 'fl_get_mixer_routing', arguments: {} });
    const rbEdges = (rbRouting.structuredContent as { edges: Array<{ source: number; dest: number; active: boolean }> }).edges;
    assert.equal(rbEdges.some((e) => e.source === 6 && e.dest === 8 && e.active), hadSend8Before);
    assert.equal(rbEdges.some((e) => e.source === 6 && e.dest === 9 && e.active), hadSend9Before);

    // 5) vocal-mix-and-arrangement prompt
    const prompt = await client.getPrompt({
      name: 'vocal-mix-and-arrangement',
      arguments: { vocal_path: vocalPath, instrumental_path: beatPath, style: 'pop_rnb' },
    });
    assert.ok(prompt.messages.length > 0);

    // 6) fl_analyze_vocal_dsp returns clear format error on non-WAV file
    const mp3Path = path.join(tmpDir, 'bad.mp3');
    fs.writeFileSync(mp3Path, 'not a wav');
    const badDsp = await client.callTool({ name: 'fl_analyze_vocal_dsp', arguments: { vocal_path: mp3Path } });
    assert.equal(badDsp.isError, true);

    // 7) app_action exposes vocal/gemini handlers + fixed ambient synth variation branch
    const dspDemo = await client.callTool({ name: 'app_action', arguments: { action: 'analyze_vocal_dsp', params: {} } });
    assert.equal(dspDemo.isError, undefined);
    assert.equal((dspDemo.structuredContent as { demo: boolean }).demo, true);

    const vocPlanAct = await client.callTool({
      name: 'app_action',
      arguments: { action: 'plan_vocal_arrangement', params: { style: 'edm_vocal', total_bars: 64 } },
    });
    assert.equal(vocPlanAct.isError, undefined);

    const ambRes = await client.callTool({
      name: 'app_action',
      arguments: { action: 'generate_synth_variations', params: { plugin_index: 7, direction: 'ambient' } },
    });
    assert.equal(ambRes.isError, undefined);
    const ambVars = (ambRes.structuredContent as { variations: Array<{ params: Array<{ name: string; value: number }> }> }).variations;
    const driveParam = ambVars[3]?.params.find((p) => /drive|dist/i.test(p.name));
    const baseDrive = ambVars[0]?.params.find((p) => /drive|dist/i.test(p.name));
    if (driveParam && baseDrive) {
      assert.ok(driveParam.value <= baseDrive.value, 'Ambient direction must not boost distortion/drive');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await client.close();
    await server.close();
    await runtime.close();
  }
});

test('Gemini audio hardening: model regex, MIME allowlist, fenced JSON, Zod, retries, timeout, cleanup-on-error, combined size, and rate limit', async () => {
  resetGeminiLimiterForTests();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-gem-hard-'));
  try {
    const wavPath = path.join(tmpDir, 'v.wav');
    const wav2Path = path.join(tmpDir, 'b.wav');
    const txtPath = path.join(tmpDir, 'notes.txt');
    const wavBuf = synthesizeTestWav({ freqHz: 440, durationSec: 0.3, sampleRate: 48000 });
    fs.writeFileSync(wavPath, wavBuf);
    fs.writeFileSync(wav2Path, wavBuf);
    fs.writeFileSync(txtPath, 'hello');

    // Invalid model identifier rejected
    await assert.rejects(
      () => analyzeAudioWithGemini({ filePath: wavPath, model: '../bad model', client: undefined }),
      /Invalid Gemini model/i
    );

    // Unknown extension rejected before upload
    assert.throws(() => detectAudioMimeType(txtPath), /Unsupported audio format/i);

    // Markdown-fenced JSON succeeds
    const fencedClient: GeminiClientLike = {
      files: { upload: async () => ({}), delete: async () => undefined },
      interactions: {
        create: async () => ({ output_text: `\`\`\`json\n${JSON.stringify(MOCK_CRITIQUE)}\n\`\`\`` }),
      },
    };
    const fenced = await analyzeAudioWithGemini({ filePath: wavPath, client: fencedClient });
    assert.equal(fenced.gemini_analysis?.summary, MOCK_CRITIQUE.summary);

    // Invalid schema rejected
    const badSchemaClient: GeminiClientLike = {
      files: { upload: async () => ({}), delete: async () => undefined },
      interactions: { create: async () => ({ output_text: JSON.stringify({ summary: 'incomplete' }) }) },
    };
    await assert.rejects(
      () => analyzeAudioWithGemini({ filePath: wavPath, client: badSchemaClient }),
      /schema validation/i
    );

    // Transient 429 retries and succeeds
    let attempts = 0;
    const retryClient: GeminiClientLike = {
      files: { upload: async () => ({}), delete: async () => undefined },
      interactions: {
        create: async () => {
          attempts += 1;
          if (attempts === 1) throw Object.assign(new Error('429 rate limited'), { status: 429 });
          return { output_text: JSON.stringify(MOCK_CRITIQUE) };
        },
      },
    };
    const retried = await analyzeAudioWithGemini({ filePath: wavPath, client: retryClient, retryBaseMs: 5 });
    assert.equal(attempts, 2);
    assert.equal(retried.gemini_used, true);

    // Timeout aborts cleanly
    const hangClient: GeminiClientLike = {
      files: { upload: async () => ({}), delete: async () => undefined },
      interactions: { create: async () => new Promise(() => undefined) },
    };
    await assert.rejects(
      () => analyzeAudioWithGemini({ filePath: wavPath, client: hangClient, timeoutMs: 40, maxRetries: 0 }),
      /timed out/i
    );

    // Combined dual-file size switches to Files API & cleans up even on error
    const deleted: string[] = [];
    const dualFilesClient: GeminiClientLike = {
      files: {
        upload: async () => ({ name: 'files/err_cleanup', uri: 'https://example.invalid/files/err_cleanup', mimeType: 'audio/wav' }),
        delete: async ({ name }) => { deleted.push(name); },
      },
      interactions: {
        create: async () => { throw new Error('boom key=SUPERSECRETKEY'); },
      },
    };
    await assert.rejects(
      () =>
        analyzeAudioWithGemini({
          filePath: wavPath,
          secondaryFilePath: wav2Path,
          client: dualFilesClient,
          inlineLimitBytes: wavBuf.length + 10, // each fits alone, combined exceeds limit!
          maxRetries: 0,
        }),
      (err: Error) => {
        assert.ok(!err.message.includes('SUPERSECRETKEY'), 'Error must redact key= secrets');
        return true;
      }
    );
    assert.ok(deleted.includes('files/err_cleanup'));

    // Rate limit cap blocks excessive calls
    resetGeminiLimiterForTests();
    await analyzeAudioWithGemini({ filePath: wavPath, client: fencedClient, rateLimit: { maxPerMinute: 1, maxConcurrent: 2 } });
    await assert.rejects(
      () => analyzeAudioWithGemini({ filePath: wavPath, client: fencedClient, rateLimit: { maxPerMinute: 1, maxConcurrent: 2 } }),
      /rate limit/i
    );
  } finally {
    resetGeminiLimiterForTests();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

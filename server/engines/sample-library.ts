import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.js';
import type { StudioStore } from '../persistence/store.js';
import { assertAllowedPath, assertFileSizeWithinLimit, assertFileSizeWithinLimitSync } from '../shared/path-guard.js';
import type { PianoRollNote, SampleItem } from '../shared/types.js';
import { analyzeWavData, encodeWav16, parseWavBuffer, synthesizeTestWav } from './audio-analysis.js';

export function resolveDefaultSamplesDir(): string {
  return loadConfig().samplesDir;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    magA += av * av;
    magB += bv * bv;
  }
  const denom = Math.sqrt(magA * magB);
  return denom > 1e-12 ? dot / denom : 0;
}

function inferKitGroup(name: string): string {
  const n = name.toLowerCase();
  if (n.includes('kick')) return 'kicks';
  if (n.includes('snare')) return 'snares';
  if (n.includes('clap')) return 'claps';
  if (n.includes('hat') || n.includes('hh')) return 'hats';
  if (n.includes('808') || n.includes('sub') || n.includes('bass')) return 'bass';
  if (n.includes('chord') || n.includes('pad') || n.includes('keys')) return 'melodic';
  return 'oneshots';
}

function inferTags(name: string): string[] {
  const n = name.toLowerCase();
  const tags: string[] = [];
  for (const kw of ['kick', 'snare', 'clap', 'hat', 'open', 'closed', '808', 'sub', 'bass', 'chord', 'pad', 'keys', '909', '808', 'punch', 'warm']) {
    if (n.includes(kw)) tags.push(kw);
  }
  if (tags.length === 0) tags.push('sample');
  return Array.from(new Set(tags));
}

export class SampleLibrary {
  constructor(private readonly store: StudioStore) {}

  /** Generates a royalty-free synthesized starter kit so users can audition immediately. */
  ensureStarterKit(dir = resolveDefaultSamplesDir()): string {
    fs.mkdirSync(dir, { recursive: true });
    const specs: Array<{ filename: string; kind: Parameters<typeof synthesizeTestWav>[0]['kind']; dur: number; freq?: number }> = [
      { filename: 'Kick_909_Punch.wav', kind: 'kick', dur: 0.42 },
      { filename: 'Kick_Sub_Warm.wav', kind: 'kick', dur: 0.55 },
      { filename: 'Snare_Tight_Crisp.wav', kind: 'snare', dur: 0.28 },
      { filename: 'Clap_Layered_Room.wav', kind: 'clap', dur: 0.34 },
      { filename: 'Hat_Closed_Short.wav', kind: 'hat', dur: 0.12 },
      { filename: 'Bass_808_A1.wav', kind: 'bass', dur: 1.1, freq: 55 },
      { filename: 'Chord_Am7_Rhodes.wav', kind: 'chord', dur: 1.6 },
    ];
    for (const s of specs) {
      const target = path.join(dir, s.filename);
      if (!fs.existsSync(target)) {
        const wav = synthesizeTestWav({ kind: s.kind, durationSec: s.dur, freqHz: s.freq, amplitude: 0.82 });
        fs.writeFileSync(target, wav);
      }
    }
    return dir;
  }

  scanDirectory(dir: string, options: { maxFiles?: number } = {}): { scanned: number; items: SampleItem[]; errors: string[] } {
    const absDir = assertAllowedPath(dir);
    if (!fs.existsSync(absDir)) {
      return { scanned: 0, items: [], errors: [`Directory does not exist: ${absDir}`] };
    }
    const maxFiles = options.maxFiles ?? 250;
    const files: string[] = [];
    const walk = (d: string) => {
      if (files.length >= maxFiles) return;
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        if (files.length >= maxFiles) return;
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile() && /\.wav$/i.test(entry.name)) files.push(full);
      }
    };
    walk(absDir);

    const items: SampleItem[] = [];
    const errors: string[] = [];
    for (const file of files) {
      try {
        const item = this.indexWavFile(file);
        items.push(item);
      } catch (err) {
        errors.push(`${path.basename(file)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { scanned: items.length, items, errors };
  }

  indexWavFile(filePath: string): SampleItem {
    const abs = assertAllowedPath(filePath);
    assertFileSizeWithinLimitSync(abs, loadConfig().maxAudioBytes);
    const buf = fs.readFileSync(abs);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const wav = parseWavBuffer(buf);
    const analysis = analyzeWavData(wav, { path: abs, name: path.basename(abs) });
    const bandVector = analysis.bands.map((b) => Number(Math.max(0, b.db + 70).toFixed(2)));
    const id = `smp_${crypto.createHash('sha256').update(abs).digest('hex').slice(0, 12)}`;
    const item: SampleItem = {
      id,
      path: abs,
      name: path.basename(abs),
      sha256,
      duration_sec: analysis.durationSec,
      sample_rate: analysis.sampleRate,
      channels: analysis.channels,
      bpm: analysis.estimatedBpm ?? null,
      key_sig: analysis.estimatedKey ?? null,
      peak_db: analysis.peakDb,
      lufs: analysis.integratedLufs,
      tags: inferTags(path.basename(abs)),
      kit_group: inferKitGroup(path.basename(abs)),
      waveform_peaks: analysis.waveformPeaks,
      spectral_centroid: analysis.spectralCentroidHz,
      band_vector: bandVector,
      updated_at: new Date().toISOString(),
    };
    this.store.upsertSample(item);
    return item;
  }

  search(query?: string, tag?: string, kitGroup?: string): SampleItem[] {
    const q = query?.trim().toLowerCase();
    const t = tag?.trim().toLowerCase();
    const g = kitGroup?.trim().toLowerCase();
    return this.store.listSamples(500).filter((s) => {
      if (q && !s.name.toLowerCase().includes(q) && !s.tags.some((x) => x.includes(q))) return false;
      if (t && !s.tags.some((x) => x === t)) return false;
      if (g && g !== 'all' && s.kit_group.toLowerCase() !== g) return false;
      return true;
    });
  }

  findDuplicates(): Array<{ sha256: string; files: SampleItem[] }> {
    const groups = new Map<string, SampleItem[]>();
    for (const s of this.store.listSamples(500)) {
      const list = groups.get(s.sha256) ?? [];
      list.push(s);
      groups.set(s.sha256, list);
    }
    return Array.from(groups.entries())
      .filter(([, files]) => files.length > 1)
      .map(([sha256, files]) => ({ sha256, files }));
  }

  findSimilar(sampleId: string, limit = 5): Array<{ sample: SampleItem; similarity: number }> {
    const target = this.store.getSample(sampleId);
    if (!target) throw new Error(`Sample ${sampleId} not found`);
    const targetVec = [...(target.band_vector ?? []), target.spectral_centroid / 5000];
    return this.store
      .listSamples(500)
      .filter((s) => s.id !== sampleId)
      .map((s) => ({
        sample: s,
        similarity: Number(
          cosineSimilarity(targetVec, [...(s.band_vector ?? []), s.spectral_centroid / 5000]).toFixed(4)
        ),
      }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, limit);
  }

  /** Non-destructive trim + peak normalization writing a new sibling WAV. */
  processSample(
    sampleId: string,
    options: { trimThresholdDb?: number; normalizePeakDb?: number; outputPath?: string }
  ): SampleItem {
    const src = this.store.getSample(sampleId);
    if (!src) throw new Error(`Sample ${sampleId} not found`);
    const safeSrcPath = assertAllowedPath(src.path);
    assertFileSizeWithinLimitSync(safeSrcPath, loadConfig().maxAudioBytes);
    const wav = parseWavBuffer(fs.readFileSync(safeSrcPath));
    const threshold = options.trimThresholdDb !== undefined ? Math.pow(10, options.trimThresholdDb / 20) : 0;

    let startIdx = 0;
    let endIdx = wav.length - 1;
    if (threshold > 0) {
      while (startIdx < endIdx && Math.max(...wav.samples.map((c) => Math.abs(c[startIdx] ?? 0))) < threshold) {
        startIdx += 1;
      }
      while (endIdx > startIdx && Math.max(...wav.samples.map((c) => Math.abs(c[endIdx] ?? 0))) < threshold) {
        endIdx -= 1;
      }
    }

    const trimmed = wav.samples.map((ch) => Float32Array.from(ch.subarray(startIdx, endIdx + 1)));
    let peak = 0;
    for (const ch of trimmed) {
      for (let i = 0; i < ch.length; i++) {
        const a = Math.abs(ch[i] ?? 0);
        if (a > peak) peak = a;
      }
    }

    if (options.normalizePeakDb !== undefined && peak > 1e-9) {
      const targetPeak = Math.pow(10, options.normalizePeakDb / 20);
      const gain = targetPeak / peak;
      for (const ch of trimmed) {
        for (let i = 0; i < ch.length; i++) ch[i] = Math.max(-1, Math.min(1, (ch[i] ?? 0) * gain));
      }
    }

    const outPath = assertAllowedPath(
      options.outputPath ??
        path.join(path.dirname(safeSrcPath), `${path.basename(safeSrcPath, '.wav')}_processed.wav`)
    );
    fs.writeFileSync(outPath, encodeWav16(trimmed, wav.sampleRate));
    return this.indexWavFile(outPath);
  }

  async getAudioDataUrl(sampleId: string): Promise<string> {
    const sample = this.store.getSample(sampleId);
    if (!sample) throw new Error(`Sample ${sampleId} not found`);
    const safePath = assertAllowedPath(sample.path);
    await assertFileSizeWithinLimit(safePath, loadConfig().maxSampleDataUrlBytes);
    const buf = await fs.promises.readFile(safePath);
    return `data:audio/wav;base64,${buf.toString('base64')}`;
  }
}

/** Standard MIDI File (SMF Type 0) encoder for exporting Piano Roll notes. */
export function exportNotesToMidiBuffer(notes: PianoRollNote[], bpm = 128, ppq = 480): Buffer {
  const writeVlq = (val: number): number[] => {
    const bytes = [val & 0x7f];
    let v = val >>> 7;
    while (v > 0) {
      bytes.unshift((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    return bytes;
  };

  interface MidiEvt { tick: number; bytes: number[] }
  const events: MidiEvt[] = [];

  // Tempo meta event
  const mpqn = Math.round(60_000_000 / Math.max(20, Math.min(300, bpm)));
  events.push({
    tick: 0,
    bytes: [0xff, 0x51, 0x03, (mpqn >> 16) & 0xff, (mpqn >> 8) & 0xff, mpqn & 0xff],
  });

  for (const n of notes) {
    if (n.muted) continue;
    const startTick = Math.max(0, Math.round(n.time * ppq));
    const endTick = startTick + Math.max(1, Math.round(n.duration * ppq));
    const vel = Math.max(1, Math.min(127, Math.round((n.velocity ?? 0.8) * 127)));
    const pitch = Math.max(0, Math.min(127, Math.round(n.midi)));
    events.push({ tick: startTick, bytes: [0x90, pitch, vel] });
    events.push({ tick: endTick, bytes: [0x80, pitch, 0] });
  }

  events.sort((a, b) => a.tick - b.tick || (a.bytes[0] ?? 0) - (b.bytes[0] ?? 0));

  const trackData: number[] = [];
  let lastTick = 0;
  for (const e of events) {
    trackData.push(...writeVlq(Math.max(0, e.tick - lastTick)), ...e.bytes);
    lastTick = e.tick;
  }
  // End of track
  trackData.push(0x00, 0xff, 0x2f, 0x00);

  const header = Buffer.from([
    0x4d, 0x54, 0x68, 0x64, // MThd
    0x00, 0x00, 0x00, 0x06,
    0x00, 0x00, // Format 0
    0x00, 0x01, // 1 track
    (ppq >> 8) & 0xff, ppq & 0xff,
  ]);
  const trkHeader = Buffer.alloc(8);
  trkHeader.write('MTrk', 0);
  trkHeader.writeUInt32BE(trackData.length, 4);
  return Buffer.concat([header, trkHeader, Buffer.from(trackData)]);
}

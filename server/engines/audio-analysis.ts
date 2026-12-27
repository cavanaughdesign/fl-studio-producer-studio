import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadConfig } from '../config.js';
import { assertAllowedPath, assertFileSizeWithinLimit } from '../shared/path-guard.js';
import type { AudioAnalysisResult, FrequencyBand } from '../shared/types.js';
import { NOTE_NAMES } from './music-theory.js';

const execFileAsync = promisify(execFile);

const BAND_DEFS: Array<[string, number, number]> = [
  ['sub', 20, 60],
  ['bass', 60, 250],
  ['low_mid', 250, 500],
  ['mid', 500, 2000],
  ['upper_mid', 2000, 4000],
  ['presence', 4000, 6000],
  ['brilliance', 6000, 12000],
  ['air', 12000, 20000],
];

export interface DecodedWav {
  sampleRate: number;
  channels: number;
  samples: Float32Array[]; // per channel, normalized -1..+1
  length: number;
}

function toDb(value: number): number {
  return Number((20 * Math.log10(Math.max(value, 1e-12))).toFixed(2));
}

/** Parse RIFF/WAVE PCM (8/16/24/32-bit) and IEEE float (32-bit). */
export function parseWavBuffer(buf: Buffer): DecodedWav {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Unsupported audio format: expected RIFF/WAVE buffer.');
  }

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === 'fmt ') {
      audioFormat = buf.readUInt16LE(offset + 8);
      numChannels = buf.readUInt16LE(offset + 10);
      sampleRate = buf.readUInt32LE(offset + 12);
      bitsPerSample = buf.readUInt16LE(offset + 22);
    } else if (chunkId === 'data') {
      dataStart = offset + 8;
      dataSize = Math.min(chunkSize, buf.length - dataStart);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (dataStart < 0 || numChannels < 1) {
    throw new Error('WAV file missing valid data chunk.');
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameCount = Math.floor(dataSize / (bytesPerSample * numChannels));
  const samples = Array.from({ length: numChannels }, () => new Float32Array(frameCount));

  let pos = dataStart;
  for (let i = 0; i < frameCount; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      let val = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        val = buf.readFloatLE(pos);
      } else if (bitsPerSample === 16) {
        val = buf.readInt16LE(pos) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = buf[pos] ?? 0;
        const b1 = buf[pos + 1] ?? 0;
        const b2 = buf[pos + 2] ?? 0;
        let v = (b2 << 16) | (b1 << 8) | b0;
        if (v & 0x800000) v |= ~0xffffff;
        val = v / 8388608;
      } else if (bitsPerSample === 32) {
        val = buf.readInt32LE(pos) / 2147483648;
      } else if (bitsPerSample === 8) {
        val = ((buf[pos] ?? 128) - 128) / 128;
      }
      const chBuf = samples[ch];
      if (chBuf) chBuf[i] = Math.max(-1.5, Math.min(1.5, val));
      pos += bytesPerSample;
    }
  }

  return { sampleRate, channels: numChannels, samples, length: frameCount };
}

/** Encode stereo/mono Float32 samples into 16-bit PCM RIFF/WAVE Buffer. */
export function encodeWav16(samples: Float32Array[], sampleRate = 44100): Buffer {
  const numChannels = samples.length;
  const length = samples[0]?.length ?? 0;
  const blockAlign = numChannels * 2;
  const dataSize = length * blockAlign;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * blockAlign, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let pos = 44;
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const clamped = Math.max(-1, Math.min(1, samples[ch]?.[i] ?? 0));
      buf.writeInt16LE(Math.round(clamped * 32767), pos);
      pos += 2;
    }
  }
  return buf;
}

/** Iterative radix-2 Cooley-Tukey FFT (returns magnitude spectrum). */
export function fftMagnitude(input: Float32Array): Float32Array {
  let n = 1;
  while (n * 2 <= input.length) n *= 2;
  const real = new Float64Array(n);
  const imag = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // Hann window
    const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    real[i] = (input[i] ?? 0) * win;
  }

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const rI = real[i] ?? 0;
      const rJ = real[j] ?? 0;
      const imI = imag[i] ?? 0;
      const imJ = imag[j] ?? 0;
      real[i] = rJ;
      real[j] = rI;
      imag[i] = imJ;
      imag[j] = imI;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wlenR = Math.cos(angle);
    const wlenI = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      for (let j = 0; j < len / 2; j++) {
        const uR = real[i + j] ?? 0;
        const uI = imag[i + j] ?? 0;
        const re2 = real[i + j + len / 2] ?? 0;
        const im2 = imag[i + j + len / 2] ?? 0;
        const vR = re2 * wr - im2 * wi;
        const vI = re2 * wi + im2 * wr;
        real[i + j] = uR + vR;
        imag[i + j] = uI + vI;
        real[i + j + len / 2] = uR - vR;
        imag[i + j + len / 2] = uI - vI;
        const nextWr = wr * wlenR - wi * wlenI;
        wi = wr * wlenI + wi * wlenR;
        wr = nextWr;
      }
    }
  }

  const out = new Float32Array(n / 2);
  const scale = 2 / n;
  for (let i = 0; i < n / 2; i++) {
    out[i] = Math.hypot(real[i] ?? 0, imag[i] ?? 0) * scale;
  }
  return out;
}

export function analyzeWavData(wav: DecodedWav, meta: { path?: string; name?: string } = {}): AudioAnalysisResult {
  const { sampleRate, channels, samples, length } = wav;
  const durationSec = sampleRate > 0 ? length / sampleRate : 0;
  const mono = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) sum += samples[ch]?.[i] ?? 0;
    mono[i] = sum / channels;
  }

  let peak = 0;
  let truePeak = 0;
  let sumSq = 0;
  let clipping = 0;
  for (let i = 0; i < length; i++) {
    const m = mono[i] ?? 0;
    sumSq += m * m;
    for (let ch = 0; ch < channels; ch++) {
      const chBuf = samples[ch];
      const cur = chBuf?.[i] ?? 0;
      const a = Math.abs(cur);
      if (a > peak) peak = a;
      if (a >= 0.999) clipping += 1;
      if (i > 0) {
        // 4x linear oversampling approximation
        const prev = chBuf?.[i - 1] ?? 0;
        for (let k = 1; k <= 3; k++) {
          const interp = Math.abs(prev + ((cur - prev) * k) / 4);
          if (interp > truePeak) truePeak = interp;
        }
      }
      if (a > truePeak) truePeak = a;
    }
  }
  const rms = length > 0 ? Math.sqrt(sumSq / length) : 0;

  // Stereo correlation & width
  let stereoCorrelation = 1;
  let stereoWidth = 0;
  if (channels >= 2 && length > 0) {
    let ll = 0;
    let rr = 0;
    let lr = 0;
    let midSq = 0;
    let sideSq = 0;
    const leftBuf = samples[0];
    const rightBuf = samples[1];
    for (let i = 0; i < length; i++) {
      const L = leftBuf?.[i] ?? 0;
      const R = rightBuf?.[i] ?? 0;
      ll += L * L;
      rr += R * R;
      lr += L * R;
      const m = 0.5 * (L + R);
      const s = 0.5 * (L - R);
      midSq += m * m;
      sideSq += s * s;
    }
    const denom = Math.sqrt(ll * rr);
    stereoCorrelation = denom > 1e-12 ? lr / denom : 1;
    const midRms = Math.sqrt(midSq / length);
    const sideRms = Math.sqrt(sideSq / length);
    stereoWidth = Math.max(0, Math.min(1, (sideRms / Math.max(midRms + sideRms, 1e-12)) * 2));
  }

  // Spectrum averaged across windows
  const fftSize = length >= 4096 ? 4096 : length >= 2048 ? 2048 : length >= 1024 ? 1024 : 256;
  const bins = fftSize / 2;
  const magAcc = new Float32Array(bins);
  if (length >= fftSize) {
    const maxFrames = 6;
    const stride = Math.max(1, Math.floor((length - fftSize) / Math.max(1, maxFrames - 1)));
    let frames = 0;
    for (let start = 0; start + fftSize <= length && frames < maxFrames; start += stride) {
      const mag = fftMagnitude(mono.subarray(start, start + fftSize));
      for (let b = 0; b < mag.length && b < bins; b++) magAcc[b] = (magAcc[b] ?? 0) + (mag[b] ?? 0);
      frames += 1;
    }
    for (let b = 0; b < bins; b++) magAcc[b] = (magAcc[b] ?? 0) / Math.max(1, frames);
  } else if (length >= 16) {
    const padded = new Float32Array(fftSize);
    padded.set(mono);
    const mag = fftMagnitude(padded);
    magAcc.set(mag.subarray(0, bins));
  }

  const freqRes = sampleRate / fftSize;
  const bands: FrequencyBand[] = BAND_DEFS.map(([name, lowHz, highHz]) => {
    let eSq = 0;
    let count = 0;
    for (let b = 1; b < bins; b++) {
      const f = b * freqRes;
      if (f >= lowHz && f < highHz) {
        const mv = magAcc[b] ?? 0;
        eSq += mv * mv;
        count += 1;
      }
    }
    return {
      name,
      lowHz,
      highHz,
      db: toDb(count > 0 ? Math.sqrt(eSq / count) : 0),
    };
  });

  // Dominant frequency, spectral centroid & key estimation via chroma
  let domBin = 1;
  let domMag = 0;
  let magSum = 0;
  let weightedFreqSum = 0;
  const chroma = new Float64Array(12);
  for (let b = 1; b < bins; b++) {
    const f = b * freqRes;
    const m = magAcc[b] ?? 0;
    if (m > domMag) {
      domMag = m;
      domBin = b;
    }
    magSum += m;
    weightedFreqSum += f * m;
    if (f >= 55 && f <= 2000) {
      const midi = Math.round(69 + 12 * Math.log2(f / 440));
      const pcIdx = ((midi % 12) + 12) % 12;
      chroma[pcIdx] = (chroma[pcIdx] ?? 0) + m;
    }
  }
  const spectralCentroidHz = magSum > 1e-12 ? weightedFreqSum / magSum : 0;
  const dominantFreqHz = domBin * freqRes;

  let topPc = 0;
  let topChroma = 0;
  for (let pc = 0; pc < 12; pc++) {
    const val = chroma[pc] ?? 0;
    if (val > topChroma) {
      topChroma = val;
      topPc = pc;
    }
  }
  const minorThird = chroma[(topPc + 3) % 12] ?? 0;
  const majorThird = chroma[(topPc + 4) % 12] ?? 0;
  const estimatedKey = `${NOTE_NAMES[topPc] ?? 'C'} ${minorThird > majorThird ? 'minor' : 'major'}`;

  // Transient / onset detection + rough BPM
  const hop = Math.max(256, Math.floor(sampleRate * 0.02));
  const frameEnergies: number[] = [];
  for (let i = 0; i + hop <= length; i += hop) {
    let e = 0;
    for (let j = i; j < i + hop; j++) {
      const s = mono[j] ?? 0;
      e += s * s;
    }
    frameEnergies.push(Math.sqrt(e / hop));
  }
  const onsetTimes: number[] = [];
  for (let i = 1; i < frameEnergies.length; i++) {
    const flux = (frameEnergies[i] ?? 0) - (frameEnergies[i - 1] ?? 0);
    const lastOnset = onsetTimes[onsetTimes.length - 1];
    if (flux > 0.06 && (lastOnset === undefined || (i * hop) / sampleRate - lastOnset > 0.14)) {
      onsetTimes.push((i * hop) / sampleRate);
    }
  }
  let estimatedBpm: number | undefined;
  if (onsetTimes.length >= 4 && durationSec >= 1.5) {
    const raw = (onsetTimes.length / durationSec) * 60;
    let bpm = raw;
    while (bpm < 70) bpm *= 2;
    while (bpm > 180) bpm /= 2;
    estimatedBpm = Math.round(bpm);
  }

  // Waveform peaks (128 bins)
  const waveBins = 128;
  const chunk = Math.max(1, Math.floor(length / waveBins));
  const waveformPeaks: number[] = [];
  for (let i = 0; i < waveBins; i++) {
    let maxP = 0;
    const start = i * chunk;
    const end = Math.min(length, start + chunk);
    for (let j = start; j < end; j++) {
      const a = Math.abs(mono[j] ?? 0);
      if (a > maxP) maxP = a;
    }
    waveformPeaks.push(Number(maxP.toFixed(4)));
  }

  const peakDb = toDb(peak);
  const truePeakDb = toDb(truePeak);
  const rmsDb = toDb(rms);
  const integratedLufs = rms > 1e-12 ? Number((rmsDb - 0.691).toFixed(2)) : -70;
  const crestFactorDb = Number((peakDb - rmsDb).toFixed(2));
  const dynamicRangeDb = Number(Math.max(0, crestFactorDb - 1.5).toFixed(2));

  // Masking warnings & actionable mix recommendations
  const maskingWarnings: string[] = [];
  const recommendations: string[] = [];
  const bandMap = new Map(bands.map((b) => [b.name, b.db]));
  const subDb = bandMap.get('sub') ?? -60;
  const bassDb = bandMap.get('bass') ?? -60;
  const lowMidDb = bandMap.get('low_mid') ?? -60;
  const presenceDb = bandMap.get('presence') ?? -60;

  if (clipping > 0) {
    maskingWarnings.push(`Digital clipping detected: ${clipping} sample(s) hit >= 0 dBFS.`);
    recommendations.push('Reduce master/bus gain by 2–3 dB or enable true-peak limiting with ceiling at -1.0 dBTP.');
  }
  if (lowMidDb > bassDb + 3 && lowMidDb > -30) {
    maskingWarnings.push('Low-mid buildup (250–500 Hz) may mask vocal and snare clarity.');
    recommendations.push('Apply a gentle -2 to -3 dB bell cut around 320 Hz on dense pads/keys.');
  }
  if (subDb > presenceDb + 12 && subDb > -25) {
    maskingWarnings.push('Heavy sub energy relative to presence (4–6 kHz).');
    recommendations.push('High-pass non-bass elements at 80–120 Hz and check sub/kick sidechain timing.');
  }
  if (stereoCorrelation < 0.0) {
    maskingWarnings.push(`Phase cancellation risk: stereo correlation is ${stereoCorrelation.toFixed(2)}.`);
    recommendations.push('Narrow stereo separation below 150 Hz and inspect Haas/widener plugins in mono.');
  }
  if (integratedLufs > -7) {
    recommendations.push(`Mix is very loud (${integratedLufs} LUFS); check streaming headroom (-14 to -9 LUFS target).`);
  } else if (integratedLufs < -20 && durationSec > 2) {
    recommendations.push(`Mix is quiet (${integratedLufs} LUFS); consider gentle bus compression and makeup gain.`);
  }
  if (recommendations.length === 0) {
    recommendations.push('Overall tonal balance and headroom look healthy. Verify translation in mono.');
  }

  return {
    engine: 'typescript-dsp',
    path: meta.path,
    name: meta.name,
    sampleRate,
    channels,
    durationSec: Number(durationSec.toFixed(4)),
    integratedLufs,
    peakDb,
    truePeakDb,
    rmsDb,
    crestFactorDb,
    dynamicRangeDb,
    stereoCorrelation: Number(stereoCorrelation.toFixed(4)),
    stereoWidth: Number(stereoWidth.toFixed(4)),
    clippingSamples: clipping,
    spectralCentroidHz: Number(spectralCentroidHz.toFixed(1)),
    dominantFreqHz: Number(dominantFreqHz.toFixed(1)),
    estimatedBpm,
    estimatedKey,
    transientCount: onsetTimes.length,
    bands,
    maskingWarnings,
    recommendations,
    waveformPeaks,
  };
}

export async function analyzeAudioFile(filePath: string, preferPython = true): Promise<AudioAnalysisResult> {
  const cfg = loadConfig();
  const abs = assertAllowedPath(filePath);
  try {
    await fs.promises.access(abs, fs.constants.R_OK);
  } catch {
    throw new Error(`Audio file not found: ${abs}`);
  }
  await assertFileSizeWithinLimit(abs, cfg.maxAudioBytes);
  const name = path.basename(abs);

  // Optional Python DSP backend for FLAC/OGG/high-precision analysis
  if (preferPython && !cfg.disablePythonDsp) {
    const scriptPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dsp/analyze.py');
    if (fs.existsSync(scriptPath)) {
      try {
        const { stdout } = await execFileAsync('python', [scriptPath, abs], { timeout: 8000 });
        const parsed = JSON.parse(stdout) as Partial<AudioAnalysisResult> & { error?: string };
        if (!parsed.error && parsed.bands) {
          return {
            engine: 'python-dsp',
            path: abs,
            name,
            sampleRate: Number(parsed.sampleRate ?? 44100),
            channels: Number(parsed.channels ?? 1),
            durationSec: Number(parsed.durationSec ?? 0),
            integratedLufs: Number(parsed.integratedLufs ?? -70),
            peakDb: Number(parsed.peakDb ?? -70),
            truePeakDb: Number(parsed.truePeakDb ?? -70),
            rmsDb: Number(parsed.rmsDb ?? -70),
            crestFactorDb: Number(parsed.crestFactorDb ?? 0),
            dynamicRangeDb: Number(parsed.dynamicRangeDb ?? 0),
            stereoCorrelation: Number(parsed.stereoCorrelation ?? 1),
            stereoWidth: Number(parsed.stereoWidth ?? 0),
            clippingSamples: Number(parsed.clippingSamples ?? 0),
            spectralCentroidHz: Number(parsed.spectralCentroidHz ?? 0),
            dominantFreqHz: Number(parsed.dominantFreqHz ?? 0),
            bands: parsed.bands,
            maskingWarnings: [],
            recommendations: ['Analyzed with Python numpy/soundfile DSP engine.'],
            waveformPeaks: parsed.waveformPeaks ?? [],
          };
        }
      } catch {
        // Fallback seamlessly to built-in TypeScript DSP engine
      }
    }
  }

  const buf = await fs.promises.readFile(abs);
  const wav = parseWavBuffer(buf);
  return analyzeWavData(wav, { path: abs, name });
}

export interface ReferenceComparison {
  target: AudioAnalysisResult;
  reference: AudioAnalysisResult;
  lufs_delta_db: number;
  crest_delta_db: number;
  width_delta: number;
  band_deltas: Array<{ name: string; lowHz: number; highHz: number; delta_db: number; suggestion: string }>;
  summary: string;
}

export function compareToReference(target: AudioAnalysisResult, reference: AudioAnalysisResult): ReferenceComparison {
  const lufsDelta = Number((target.integratedLufs - reference.integratedLufs).toFixed(2));
  const crestDelta = Number((target.crestFactorDb - reference.crestFactorDb).toFixed(2));
  const widthDelta = Number((target.stereoWidth - reference.stereoWidth).toFixed(3));
  const refMap = new Map(reference.bands.map((b) => [b.name, b.db]));
  const bandDeltas = target.bands.map((b) => {
    const r = refMap.get(b.name) ?? b.db;
    const d = Number((b.db - r).toFixed(2));
    const suggestion =
      Math.abs(d) < 2
        ? 'Matched closely'
        : d > 0
          ? `Reduce ${b.name} by ~${Math.min(6, Math.abs(d)).toFixed(1)} dB`
          : `Boost ${b.name} by ~${Math.min(6, Math.abs(d)).toFixed(1)} dB`;
    return { name: b.name, lowHz: b.lowHz, highHz: b.highHz, delta_db: d, suggestion };
  });

  const summary = `LUFS delta: ${lufsDelta >= 0 ? '+' : ''}${lufsDelta} dB, Dynamics delta: ${crestDelta >= 0 ? '+' : ''}${crestDelta} dB, Stereo width delta: ${widthDelta >= 0 ? '+' : ''}${widthDelta}.`;
  return {
    target,
    reference,
    lufs_delta_db: lufsDelta,
    crest_delta_db: crestDelta,
    width_delta: widthDelta,
    band_deltas: bandDeltas,
    summary,
  };
}

/** Synthesize a clean stereo or mono WAV for starter kits and automated DSP tests. */
export function synthesizeTestWav(options: {
  freqHz?: number;
  freqHz2?: number;
  durationSec?: number;
  sampleRate?: number;
  amplitude?: number;
  kind?: 'sine' | 'kick' | 'snare' | 'hat' | 'clap' | 'bass' | 'chord';
  stereoOffsetPhase?: number;
}): Buffer {
  const sr = options.sampleRate ?? 44100;
  const dur = options.durationSec ?? 0.5;
  const amp = options.amplitude ?? 0.7;
  const len = Math.max(1, Math.floor(sr * dur));
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  const kind = options.kind ?? 'sine';
  let seed = 918273;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let sL = 0;
    let sR = 0;
    if (kind === 'kick') {
      const f = 48 + 140 * Math.exp(-t * 28);
      const env = Math.exp(-t * 8.5);
      const v = Math.sin(2 * Math.PI * f * t) * env * amp;
      sL = v;
      sR = v;
    } else if (kind === 'snare') {
      const env = Math.exp(-t * 16);
      const body = Math.sin(2 * Math.PI * 195 * t) * Math.exp(-t * 24) * 0.5;
      const noise = rand() * env * 0.7;
      sL = (body + noise) * amp;
      sR = (body + rand() * env * 0.7) * amp;
    } else if (kind === 'hat') {
      const env = Math.exp(-t * 42);
      sL = rand() * env * amp * 0.65;
      sR = rand() * env * amp * 0.65;
    } else if (kind === 'clap') {
      const burst = (t < 0.012 || (t > 0.018 && t < 0.03) || (t > 0.036 && t < 0.05)) ? 1 : Math.exp(-(t - 0.04) * 22);
      sL = rand() * Math.max(0, burst) * amp * 0.7;
      sR = rand() * Math.max(0, burst) * amp * 0.7;
    } else if (kind === 'bass') {
      const f = options.freqHz ?? 55;
      const env = Math.min(1, t / 0.01) * Math.exp(-t * 2.2);
      const v = (Math.sin(2 * Math.PI * f * t) * 0.75 + Math.sin(4 * Math.PI * f * t) * 0.25) * env * amp;
      sL = v;
      sR = v;
    } else if (kind === 'chord') {
      const env = Math.min(1, t / 0.02) * Math.exp(-t * 1.4);
      const freqs = [220, 261.63, 329.63, 392.0];
      let sum = 0;
      for (const f of freqs) sum += Math.sin(2 * Math.PI * f * t) / freqs.length;
      sL = sum * env * amp;
      sR = (sum * 0.9 + Math.sin(2 * Math.PI * 329.63 * t + 0.4) * 0.1) * env * amp;
    } else {
      const f1 = options.freqHz ?? 440;
      const f2 = options.freqHz2 ?? 0;
      const phase = options.stereoOffsetPhase ?? 0;
      sL = (Math.sin(2 * Math.PI * f1 * t) + (f2 ? 0.5 * Math.sin(2 * Math.PI * f2 * t) : 0)) * amp * (f2 ? 0.66 : 1);
      sR = (Math.sin(2 * Math.PI * f1 * t + phase) + (f2 ? 0.5 * Math.sin(2 * Math.PI * f2 * t + phase) : 0)) * amp * (f2 ? 0.66 : 1);
    }
    L[i] = sL;
    R[i] = sR;
  }
  return encodeWav16([L, R], sr);
}

// ---- Vocal-Specific DSP & Two-Stem Masking Diagnostics ----

export interface VocalDspMetrics {
  sibilance_ratio_db: number; // 5-9 kHz minus 1-4 kHz
  sibilance_risk: 'low' | 'moderate' | 'high';
  plosive_rumble_db: number; // 20-100 Hz minus 120-500 Hz
  plosive_risk: 'low' | 'moderate' | 'high';
  mud_to_presence_db: number; // 250-500 Hz minus 2.5-5 kHz
  active_ratio: number; // fraction of 50 ms frames above vocal gate
  silence_ratio: number;
  phrase_count: number;
  sibilance_band_db: number;
  core_band_db: number;
  rumble_band_db: number;
  body_band_db: number;
  recommendations: string[];
}

export interface VocalMaskingBandDelta {
  name: string;
  lowHz: number;
  highHz: number;
  vocal_db: number;
  instrumental_db: number;
  margin_db: number; // vocal_db - instrumental_db (negative = beat louder than vocal)
  collision: boolean;
  recommendation: string;
}

export interface VocalMaskingReport {
  overall_collision_count: number;
  summary: string;
  bands: VocalMaskingBandDelta[];
  recommendations: string[];
}

function bandRmsDb(magAcc: Float32Array, freqRes: number, bins: number, lowHz: number, highHz: number): number {
  let eSq = 0;
  let count = 0;
  for (let b = 1; b < bins; b++) {
    const f = b * freqRes;
    if (f >= lowHz && f < highHz) {
      const m = magAcc[b] ?? 0;
      eSq += m * m;
      count += 1;
    }
  }
  return toDb(count > 0 ? Math.sqrt(eSq / count) : 0);
}

/**
 * Compute vocal-specific DSP metrics (sibilance spike ratio, plosive/rumble ratio,
 * mud-to-presence balance, and phrase/silence segmentation).
 */
export function analyzeVocalMetrics(wav: DecodedWav): VocalDspMetrics {
  const { sampleRate, channels, samples, length } = wav;
  const mono = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) sum += samples[ch]?.[i] ?? 0;
    mono[i] = sum / Math.max(1, channels);
  }

  // Average magnitude spectrum across windows
  const fftSize = length >= 4096 ? 4096 : length >= 2048 ? 2048 : length >= 1024 ? 1024 : 256;
  const bins = fftSize / 2;
  const magAcc = new Float32Array(bins);
  if (length >= fftSize) {
    const maxFrames = 12;
    const stride = Math.max(1, Math.floor((length - fftSize) / Math.max(1, maxFrames - 1)));
    let frames = 0;
    for (let start = 0; start + fftSize <= length && frames < maxFrames; start += stride) {
      const mag = fftMagnitude(mono.subarray(start, start + fftSize));
      for (let b = 0; b < mag.length && b < bins; b++) {
        magAcc[b] = (magAcc[b] ?? 0) + (mag[b] ?? 0);
      }
      frames += 1;
    }
    for (let b = 0; b < bins; b++) magAcc[b] = (magAcc[b] ?? 0) / Math.max(1, frames);
  } else if (length >= 16) {
    const padded = new Float32Array(fftSize);
    padded.set(mono);
    magAcc.set(fftMagnitude(padded).subarray(0, bins));
  }

  const freqRes = sampleRate / fftSize;
  const rumbleBandDb = bandRmsDb(magAcc, freqRes, bins, 20, 100);
  const bodyBandDb = bandRmsDb(magAcc, freqRes, bins, 120, 500);
  const mudBandDb = bandRmsDb(magAcc, freqRes, bins, 250, 500);
  const coreBandDb = bandRmsDb(magAcc, freqRes, bins, 1000, 4000);
  const presenceBandDb = bandRmsDb(magAcc, freqRes, bins, 2500, 5000);
  const sibilanceBandDb = bandRmsDb(magAcc, freqRes, bins, 5000, 9000);

  const sibilanceRatioDb = Number((sibilanceBandDb - coreBandDb).toFixed(2));
  const plosiveRumbleDb = Number((rumbleBandDb - bodyBandDb).toFixed(2));
  const mudToPresenceDb = Number((mudBandDb - presenceBandDb).toFixed(2));

  const sibilanceRisk: VocalDspMetrics['sibilance_risk'] =
    sibilanceRatioDb > -2 ? 'high' : sibilanceRatioDb > -8 ? 'moderate' : 'low';
  const plosiveRisk: VocalDspMetrics['plosive_risk'] =
    plosiveRumbleDb > -6 ? 'high' : plosiveRumbleDb > -14 ? 'moderate' : 'low';

  // 50 ms frame energy segmentation for active vs breath/silence ratio and phrase count
  const frameLen = Math.max(64, Math.floor(sampleRate * 0.05));
  const gateLin = Math.pow(10, -40 / 20); // -40 dBFS activity threshold
  let totalFrames = 0;
  let activeFrames = 0;
  let phraseCount = 0;
  let inPhrase = false;

  for (let start = 0; start + frameLen <= length; start += frameLen) {
    let eSq = 0;
    for (let i = start; i < start + frameLen; i++) {
      const s = mono[i] ?? 0;
      eSq += s * s;
    }
    const rms = Math.sqrt(eSq / frameLen);
    totalFrames += 1;
    if (rms >= gateLin) {
      activeFrames += 1;
      if (!inPhrase) {
        inPhrase = true;
        phraseCount += 1;
      }
    } else {
      inPhrase = false;
    }
  }

  const activeRatio = totalFrames > 0 ? Number((activeFrames / totalFrames).toFixed(3)) : 0;
  const silenceRatio = Number((1 - activeRatio).toFixed(3));

  const recommendations: string[] = [];
  if (sibilanceRisk === 'high') {
    recommendations.push(
      `High sibilance energy (${sibilanceRatioDb} dB at 5–9 kHz vs 1–4 kHz core). Apply a de-esser around 6–8 kHz reducing harsh "S"/"T" bursts by 3–6 dB.`
    );
  } else if (sibilanceRisk === 'moderate') {
    recommendations.push(
      `Moderate sibilance (${sibilanceRatioDb} dB). Consider light de-essing (2–3 dB) before brightening with air EQ.`
    );
  }
  if (plosiveRisk === 'high') {
    recommendations.push(
      `Strong sub/plosive rumble (${plosiveRumbleDb} dB below 100 Hz). Insert an 80–110 Hz high-pass filter (18–24 dB/oct) before compression.`
    );
  } else if (plosiveRisk === 'moderate') {
    recommendations.push(
      `Mild low-end rumble (${plosiveRumbleDb} dB). High-pass gently at 75–90 Hz.`
    );
  }
  if (mudToPresenceDb > 8) {
    recommendations.push(
      `Vocal reads muddy/dark (250–500 Hz is +${mudToPresenceDb} dB over 2.5–5 kHz). Dip 280–360 Hz by 2–3 dB or add a subtle 3–4 kHz presence lift.`
    );
  }
  if (silenceRatio > 0.35 && phraseCount >= 2) {
    recommendations.push(
      `Detected ${Math.round(silenceRatio * 100)}% quiet/breath gaps across ${phraseCount} phrase(s). Consider clip-gaining breaths or gentle gating before heavy compression.`
    );
  }
  if (recommendations.length === 0) {
    recommendations.push('Vocal spectral balance, sibilance, and rumble appear well-controlled.');
  }

  return {
    sibilance_ratio_db: sibilanceRatioDb,
    sibilance_risk: sibilanceRisk,
    plosive_rumble_db: plosiveRumbleDb,
    plosive_risk: plosiveRisk,
    mud_to_presence_db: mudToPresenceDb,
    active_ratio: activeRatio,
    silence_ratio: silenceRatio,
    phrase_count: phraseCount,
    sibilance_band_db: sibilanceBandDb,
    core_band_db: coreBandDb,
    rumble_band_db: rumbleBandDb,
    body_band_db: bodyBandDb,
    recommendations,
  };
}

/**
 * Compare a vocal stem against an instrumental/beat mix across vocal-critical bands
 * to pinpoint exact pocket-carving EQ opportunities.
 */
export function analyzeVocalVsInstrumentalMasking(
  vocal: AudioAnalysisResult,
  instrumental: AudioAnalysisResult
): VocalMaskingReport {
  const focusBands = ['low_mid', 'mid', 'upper_mid', 'presence', 'brilliance'];
  const vocMap = new Map(vocal.bands.map((b) => [b.name, b]));
  const instMap = new Map(instrumental.bands.map((b) => [b.name, b]));
  const bands: VocalMaskingBandDelta[] = [];
  const recommendations: string[] = [];

  for (const name of focusBands) {
    const vb = vocMap.get(name);
    const ib = instMap.get(name);
    if (!vb || !ib) continue;
    const margin = Number((vb.db - ib.db).toFixed(2));
    const collision = margin < 3.0;
    const rec = collision
      ? `Masking risk in ${name} (${vb.lowHz}–${vb.highHz} Hz): cut beat/keys by 1.5–3 dB (or mid-side dip center) before pushing vocal.`
      : `Clear vocal headroom in ${name} (+${margin.toFixed(1)} dB over beat).`;
    if (collision) recommendations.push(rec);
    bands.push({
      name,
      lowHz: vb.lowHz,
      highHz: vb.highHz,
      vocal_db: vb.db,
      instrumental_db: ib.db,
      margin_db: margin,
      collision,
      recommendation: rec,
    });
  }

  if (recommendations.length === 0) {
    recommendations.push('Vocal sits cleanly ahead of the instrumental across all key clarity bands.');
  }

  const count = bands.filter((b) => b.collision).length;
  return {
    overall_collision_count: count,
    summary:
      count === 0
        ? 'Vocal-vs-beat separation is clear across all 5 vocal clarity bands.'
        : `Detected ${count} vocal masking collision band(s) (${bands.filter((b) => b.collision).map((b) => b.name).join(', ')}).`,
    bands,
    recommendations,
  };
}

export async function analyzeVocalFile(filePath: string): Promise<{
  analysis: AudioAnalysisResult;
  vocal: VocalDspMetrics;
}> {
  const cfg = loadConfig();
  const abs = assertAllowedPath(filePath);
  try {
    await fs.promises.access(abs, fs.constants.R_OK);
  } catch {
    throw new Error(`Audio file not found: ${abs}`);
  }
  await assertFileSizeWithinLimit(abs, cfg.maxAudioBytes);
  const buf = await fs.promises.readFile(abs);
  if (
    buf.length < 12 ||
    buf.toString('ascii', 0, 4) !== 'RIFF' ||
    buf.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    throw new Error(
      `Vocal DSP requires a PCM WAV file (.wav): "${path.basename(abs)}". For MP3/FLAC/OGG/M4A/AAC, use fl_analyze_audio_gemini.`
    );
  }
  const wav = parseWavBuffer(buf);
  return {
    analysis: analyzeWavData(wav, { path: abs, name: path.basename(abs) }),
    vocal: analyzeVocalMetrics(wav),
  };
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BridgeManager } from '../bridge/bridge-manager.js';
import { loadConfig } from '../config.js';
import type { ChangePlanner } from './change-planner.js';
import type { StudioStore } from '../persistence/store.js';
import { logger } from '../shared/logger.js';
import { assertAllowedPath, assertFileSizeWithinLimit } from '../shared/path-guard.js';
import type {
  BinauralRenderMode,
  ChangeOperation,
  PluginInfo,
  ProjectState,
  SpatialExportResult,
  SpatialLoudnessReport,
  SpatialMonitorLayout,
  SpatialNode,
  SpatialSession,
  SpatialSpeakerMeter,
  SpatialStemGroup,
  SpatialVstBinding,
} from '../shared/types.js';
import { parseWavBuffer, synthesizeTestWav } from './audio-analysis.js';

export const ATMOS_SAMPLE_RATE = 48000;
export const ATMOS_TARGET_LKFS = -18.0;
export const ATMOS_TARGET_TRUE_PEAK_DBTP = -1.0;

export interface SpeakerDef {
  id: string;
  label: string;
  layer: 'floor' | 'height' | 'lfe' | 'ear';
  x: number;
  y: number;
  z: number;
  isSurround?: boolean;
}

export const SPEAKER_LAYOUTS: Record<SpatialMonitorLayout, SpeakerDef[]> = {
  '9.1.6': [
    { id: 'L', label: 'L', layer: 'floor', x: -1, y: 1, z: 0 },
    { id: 'R', label: 'R', layer: 'floor', x: 1, y: 1, z: 0 },
    { id: 'C', label: 'C', layer: 'floor', x: 0, y: 1, z: 0 },
    { id: 'LFE', label: 'LFE', layer: 'lfe', x: 0, y: 0.9, z: 0 },
    { id: 'Ls', label: 'Ls', layer: 'floor', x: -1, y: 0.0, z: 0, isSurround: true },
    { id: 'Rs', label: 'Rs', layer: 'floor', x: 1, y: 0.0, z: 0, isSurround: true },
    { id: 'Lrs', label: 'Lrs', layer: 'floor', x: -0.9, y: -1, z: 0, isSurround: true },
    { id: 'Rrs', label: 'Rrs', layer: 'floor', x: 0.9, y: -1, z: 0, isSurround: true },
    { id: 'Lw', label: 'Lw', layer: 'floor', x: -1, y: 0.52, z: 0, isSurround: true },
    { id: 'Rw', label: 'Rw', layer: 'floor', x: 1, y: 0.52, z: 0, isSurround: true },
    { id: 'Ltf', label: 'Ltf', layer: 'height', x: -0.9, y: 0.82, z: 1 },
    { id: 'Rtf', label: 'Rtf', layer: 'height', x: 0.9, y: 0.82, z: 1 },
    { id: 'Ltm', label: 'Ltm', layer: 'height', x: -0.9, y: 0.0, z: 1 },
    { id: 'Rtm', label: 'Rtm', layer: 'height', x: 0.9, y: 0.0, z: 1 },
    { id: 'Ltr', label: 'Ltr', layer: 'height', x: -0.9, y: -0.82, z: 1 },
    { id: 'Rtr', label: 'Rtr', layer: 'height', x: 0.9, y: -0.82, z: 1 },
  ],
  '7.1.4': [
    { id: 'L', label: 'L', layer: 'floor', x: -1, y: 1, z: 0 },
    { id: 'R', label: 'R', layer: 'floor', x: 1, y: 1, z: 0 },
    { id: 'C', label: 'C', layer: 'floor', x: 0, y: 1, z: 0 },
    { id: 'LFE', label: 'LFE', layer: 'lfe', x: 0, y: 0.9, z: 0 },
    { id: 'Ls', label: 'Ls', layer: 'floor', x: -1, y: 0.0, z: 0, isSurround: true },
    { id: 'Rs', label: 'Rs', layer: 'floor', x: 1, y: 0.0, z: 0, isSurround: true },
    { id: 'Lrs', label: 'Lrs', layer: 'floor', x: -0.9, y: -1, z: 0, isSurround: true },
    { id: 'Rrs', label: 'Rrs', layer: 'floor', x: 0.9, y: -1, z: 0, isSurround: true },
    { id: 'Ltf', label: 'Ltf', layer: 'height', x: -0.9, y: 0.78, z: 1 },
    { id: 'Rtf', label: 'Rtf', layer: 'height', x: 0.9, y: 0.78, z: 1 },
    { id: 'Ltr', label: 'Ltr', layer: 'height', x: -0.9, y: -0.78, z: 1 },
    { id: 'Rtr', label: 'Rtr', layer: 'height', x: 0.9, y: -0.78, z: 1 },
  ],
  '5.1.4': [
    { id: 'L', label: 'L', layer: 'floor', x: -1, y: 1, z: 0 },
    { id: 'R', label: 'R', layer: 'floor', x: 1, y: 1, z: 0 },
    { id: 'C', label: 'C', layer: 'floor', x: 0, y: 1, z: 0 },
    { id: 'LFE', label: 'LFE', layer: 'lfe', x: 0, y: 0.9, z: 0 },
    { id: 'Ls', label: 'Ls', layer: 'floor', x: -1, y: -0.55, z: 0, isSurround: true },
    { id: 'Rs', label: 'Rs', layer: 'floor', x: 1, y: -0.55, z: 0, isSurround: true },
    { id: 'Ltf', label: 'Ltf', layer: 'height', x: -0.9, y: 0.78, z: 1 },
    { id: 'Rtf', label: 'Rtf', layer: 'height', x: 0.9, y: 0.78, z: 1 },
    { id: 'Ltr', label: 'Ltr', layer: 'height', x: -0.9, y: -0.78, z: 1 },
    { id: 'Rtr', label: 'Rtr', layer: 'height', x: 0.9, y: -0.78, z: 1 },
  ],
  '5.1': [
    { id: 'L', label: 'L', layer: 'floor', x: -1, y: 1, z: 0 },
    { id: 'R', label: 'R', layer: 'floor', x: 1, y: 1, z: 0 },
    { id: 'C', label: 'C', layer: 'floor', x: 0, y: 1, z: 0 },
    { id: 'LFE', label: 'LFE', layer: 'lfe', x: 0, y: 0.9, z: 0 },
    { id: 'Ls', label: 'Ls', layer: 'floor', x: -1, y: -0.6, z: 0, isSurround: true },
    { id: 'Rs', label: 'Rs', layer: 'floor', x: 1, y: -0.6, z: 0, isSurround: true },
  ],
  '2.0': [
    { id: 'L', label: 'L', layer: 'floor', x: -1, y: 1, z: 0 },
    { id: 'R', label: 'R', layer: 'floor', x: 1, y: 1, z: 0 },
  ],
  binaural: [
    { id: 'BL', label: 'Ear L', layer: 'ear', x: -0.35, y: 0, z: 0.2 },
    { id: 'BR', label: 'Ear R', layer: 'ear', x: 0.35, y: 0, z: 0.2 },
  ],
};

// 7.1.2 Bed speaker labels in ITU-R BS.2076 / Dolby Atmos channel order
const BED_712_LABELS = ['L', 'R', 'C', 'LFE', 'Ls', 'Rs', 'Lrs', 'Rrs', 'Ltm', 'Rtm'] as const;
const BED_712_SPEAKERS: SpeakerDef[] = [
  { id: 'L', label: 'L', layer: 'floor', x: -1, y: 1, z: 0 },
  { id: 'R', label: 'R', layer: 'floor', x: 1, y: 1, z: 0 },
  { id: 'C', label: 'C', layer: 'floor', x: 0, y: 1, z: 0 },
  { id: 'LFE', label: 'LFE', layer: 'lfe', x: 0, y: 0.9, z: 0 },
  { id: 'Ls', label: 'Ls', layer: 'floor', x: -1, y: 0, z: 0, isSurround: true },
  { id: 'Rs', label: 'Rs', layer: 'floor', x: 1, y: 0, z: 0, isSurround: true },
  { id: 'Lrs', label: 'Lrs', layer: 'floor', x: -0.9, y: -1, z: 0, isSurround: true },
  { id: 'Rrs', label: 'Rrs', layer: 'floor', x: 0.9, y: -1, z: 0, isSurround: true },
  { id: 'Ltm', label: 'Ltm', layer: 'height', x: -0.9, y: 0, z: 1 },
  { id: 'Rtm', label: 'Rtm', layer: 'height', x: 0.9, y: 0, z: 1 },
];

export interface SpatialPresetDescriptor {
  id: string;
  name: string;
  description: string;
}

export const SPATIAL_PRESETS: SpatialPresetDescriptor[] = [
  {
    id: 'immersive_club',
    name: 'Immersive Club',
    description: 'Punchy front-anchored kick/bass, wide rhythmic hats wrapping around sides, elevated synth hook, deep atmospheric sends.',
  },
  {
    id: 'intimate_vocal',
    name: 'Intimate Vocal',
    description: 'Near-field center anchor for lead/keys with tight drum bed and subtle mid/far ambience enveloping the rear.',
  },
  {
    id: 'cinematic_wide',
    name: 'Cinematic Wide',
    description: 'Expansive 3D stage pulling harmonic beds toward sides/ceiling while keeping low end anchored forward.',
  },
  {
    id: 'overhead_ambient',
    name: 'Overhead Ambient',
    description: 'Elevated Z-height pads, reverbs, and delays drifting across the height layer with gentle binaural Far distance.',
  },
  {
    id: 'tight_punch_bed',
    name: 'Tight Punch Bed',
    description: 'Stereo-first club translation with tight front 7.1.2 bed, minimal rear bleed, and controlled height trim.',
  },
];

const SPATIAL_VST_NAME_RE = /atmos|beam|spatial|dearvr|panner|3d|iem|ambisonic|surround|orbit/i;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function dbToLin(db: number): number {
  if (db <= -60) return 0;
  return Math.pow(10, db / 20);
}

function linToDb(lin: number): number {
  return Number((20 * Math.log10(Math.max(lin, 1e-6))).toFixed(2));
}

function binauralToNorm(mode: BinauralRenderMode): number {
  if (mode === 'off') return 0;
  if (mode === 'near') return 0.33;
  if (mode === 'mid') return 0.67;
  return 1.0;
}

function inferGroup(name: string): SpatialStemGroup {
  const n = name.toLowerCase();
  if (/kick|snare|clap|hat|drum|perc|tom|ride|crash/.test(n)) return 'Drums';
  if (/bass|808|sub/.test(n)) return 'Bass';
  if (/vox|vocal|voice|choir/.test(n)) return 'Vocals';
  if (/reverb|delay|send|fx|riser|sweep|noise/.test(n)) return 'FX';
  if (/bus|master|bed/.test(n)) return 'Bed';
  return 'Music';
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Scan exposed FL Studio plugins (channel rack & mixer slots) for spatial VST3 panners.
 */
export function detectSpatialVstBindings(plugins: PluginInfo[]): SpatialVstBinding[] {
  const found: SpatialVstBinding[] = [];
  for (const p of plugins) {
    if (!SPATIAL_VST_NAME_RE.test(p.name)) continue;
    const paramMap: SpatialVstBinding['param_map'] = {};
    for (const prm of p.params) {
      const lower = prm.name.toLowerCase();
      if (paramMap.x === undefined && /\b(x|azimuth|pan|left.?right)\b/.test(lower)) paramMap.x = prm.index;
      else if (paramMap.y === undefined && /\b(y|depth|front|back|fb)\b/.test(lower)) paramMap.y = prm.index;
      else if (paramMap.z === undefined && /\b(z|height|elev|elevation|up.?down)\b/.test(lower)) paramMap.z = prm.index;
      else if (paramMap.size === undefined && /\b(size|spread|width|divergence)\b/.test(lower)) paramMap.size = prm.index;
      else if (paramMap.binaural === undefined && /binaural/.test(lower)) paramMap.binaural = prm.index;
    }
    found.push({
      target_key: p.target_key,
      plugin_name: p.name,
      plugin_index: p.plugin_index,
      slot_index: p.slot_index,
      param_map: paramMap,
    });
  }
  return found;
}

/**
 * Constant-power 3D inverse-distance panning weights across a speaker array.
 */
export function computePanWeights(
  node: Pick<SpatialNode, 'x' | 'y' | 'z' | 'size' | 'lfe_send'>,
  speakers: SpeakerDef[]
): number[] {
  const weights = new Array<number>(speakers.length).fill(0);
  const spread = 0.25 + clamp(node.size, 0, 1) * 1.45;
  let sumSq = 0;

  for (let i = 0; i < speakers.length; i++) {
    const sp = speakers[i];
    if (!sp) continue;
    if (sp.layer === 'lfe') {
      weights[i] = clamp(node.lfe_send, 0, 1);
      continue;
    }
    const dx = node.x - sp.x;
    const dy = node.y - sp.y;
    const dz = node.z - sp.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const w = 1 / Math.pow(Math.max(0.18, dist) / spread + 0.15, 2.2);
    weights[i] = w;
    sumSq += w * w;
  }

  const norm = sumSq > 1e-12 ? Math.sqrt(sumSq) : 1;
  for (let i = 0; i < speakers.length; i++) {
    const sp = speakers[i];
    if (!sp || sp.layer === 'lfe') continue;
    weights[i] = (weights[i] ?? 0) / norm;
  }
  return weights;
}

/**
 * Compute real-time speaker array meters for the active monitor layout.
 */
export function computeSpeakerMeters(session: SpatialSession): SpatialSpeakerMeter[] {
  const speakers = SPEAKER_LAYOUTS[session.monitor_layout] ?? SPEAKER_LAYOUTS['7.1.4'];
  const masterLin = dbToLin(session.master_gain_db) * (session.dim_enabled ? dbToLin(-20) : 1);
  const anySolo = session.nodes.some((n) => n.solo);
  const accSq = new Array<number>(speakers.length).fill(0);

  for (const node of session.nodes) {
    if (node.muted) continue;
    if (anySolo && !node.solo) continue;
    const nodeLin = clamp(node.peak, 0, 1.25) * dbToLin(node.gain_db);
    if (nodeLin <= 1e-6) continue;

    const weights = computePanWeights(node, speakers);
    for (let i = 0; i < speakers.length; i++) {
      const sp = speakers[i];
      if (!sp) continue;
      if (sp.layer === 'floor' && session.muted_arrays.floor) continue;
      if (sp.layer === 'height' && session.muted_arrays.height) continue;
      if (sp.layer === 'lfe' && session.muted_arrays.lfe) continue;

      let trimLin = 1;
      if (sp.layer === 'height') trimLin = dbToLin(session.trims.height_trim_db);
      else if (sp.layer === 'lfe') trimLin = dbToLin(session.trims.lfe_trim_db);
      else if (sp.isSurround) trimLin = dbToLin(session.trims.surround_trim_db);

      const contrib = nodeLin * (weights[i] ?? 0) * trimLin * masterLin;
      accSq[i] = (accSq[i] ?? 0) + contrib * contrib;
    }
  }

  return speakers.map((sp, i) => {
    const level = clamp(Math.sqrt(accSq[i] ?? 0), 0, 1.2);
    const muted =
      (sp.layer === 'floor' && session.muted_arrays.floor) ||
      (sp.layer === 'height' && session.muted_arrays.height) ||
      (sp.layer === 'lfe' && session.muted_arrays.lfe);
    return {
      id: sp.id,
      label: sp.label,
      layer: sp.layer,
      x: sp.x,
      y: sp.y,
      z: sp.z,
      level: muted ? 0 : Number(level.toFixed(4)),
      db: muted || level <= 1e-5 ? -60 : clamp(linToDb(level), -60, 6),
      muted,
    };
  });
}

// ---- ITU-R BS.1770-4 K-Weighting (48 kHz exact coefficients) ----

function applyBiquad(
  input: Float32Array,
  b0: number,
  b1: number,
  b2: number,
  a1: number,
  a2: number
): Float32Array {
  const out = new Float32Array(input.length);
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i] ?? 0;
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    out[i] = y;
  }
  return out;
}

function kWeight48k(input: Float32Array): Float32Array {
  // Stage 1: pre-filter high shelf (ITU-R BS.1770-4 Table 1)
  const s1 = applyBiquad(
    input,
    1.53512485958697,
    -2.69169618940638,
    1.19839281085285,
    -1.69065929318241,
    0.73248077421585
  );
  // Stage 2: RLB high-pass filter (ITU-R BS.1770-4 Table 2)
  return applyBiquad(
    s1,
    1.0,
    -2.0,
    1.0,
    -1.99004745483398,
    0.99007225036621
  );
}

const YIELD_FRAME_CHUNK = 65_536;

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** 4x cubic-Hermite oversampled true-peak estimate across all channels (chunked async). */
async function measureTruePeakLinearAsync(channels: Float32Array[]): Promise<number> {
  let maxTp = 0;
  for (const ch of channels) {
    const len = ch.length;
    for (let i = 0; i < len; i++) {
      if (i > 0 && i % YIELD_FRAME_CHUNK === 0) await yieldEventLoop();
      const y1 = ch[i] ?? 0;
      const a1 = Math.abs(y1);
      if (a1 > maxTp) maxTp = a1;
      if (i >= 1 && i + 2 < len) {
        const y0 = ch[i - 1] ?? 0;
        const y2 = ch[i + 1] ?? 0;
        const y3 = ch[i + 2] ?? 0;
        for (const t of [0.25, 0.5, 0.75]) {
          const c0 = y1;
          const c1 = 0.5 * (y2 - y0);
          const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
          const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
          const interp = Math.abs(((c3 * t + c2) * t + c1) * t + c0);
          if (interp > maxTp) maxTp = interp;
        }
      }
    }
  }
  return maxTp;
}

/** 4x cubic-Hermite oversampled true-peak estimate across all channels. */
function measureTruePeakLinear(channels: Float32Array[]): number {
  let maxTp = 0;
  for (const ch of channels) {
    const len = ch.length;
    for (let i = 0; i < len; i++) {
      const y1 = ch[i] ?? 0;
      const a1 = Math.abs(y1);
      if (a1 > maxTp) maxTp = a1;
      if (i >= 1 && i + 2 < len) {
        const y0 = ch[i - 1] ?? 0;
        const y2 = ch[i + 1] ?? 0;
        const y3 = ch[i + 2] ?? 0;
        for (const t of [0.25, 0.5, 0.75]) {
          const c0 = y1;
          const c1 = 0.5 * (y2 - y0);
          const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
          const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
          const interp = Math.abs(((c3 * t + c2) * t + c1) * t + c0);
          if (interp > maxTp) maxTp = interp;
        }
      }
    }
  }
  return maxTp;
}

/**
 * Full ITU-R BS.1770-4 Integrated / Short-Term / Momentary / LRA / True-Peak analysis
 * for Dolby Atmos music compliance (-18.0 LKFS integrated, -1.0 dBTP true peak).
 */
export function measureAtmosLoudness(
  channels: Float32Array[],
  sampleRate = ATMOS_SAMPLE_RATE,
  channelWeights?: number[]
): SpatialLoudnessReport {
  const nCh = channels.length;
  const len = channels[0]?.length ?? 0;
  if (nCh === 0 || len === 0) {
    return {
      integrated_lkfs: -70,
      short_term_lkfs: -70,
      momentary_lkfs: -70,
      true_peak_dbtp: -70,
      lra_lu: 0,
      target_lkfs: ATMOS_TARGET_LKFS,
      target_true_peak_dbtp: ATMOS_TARGET_TRUE_PEAK_DBTP,
      compliant: true,
      measured_at: new Date().toISOString(),
      source: 'offline_render',
    };
  }

  const weighted = channels.map((ch) => (sampleRate === 48000 ? kWeight48k(ch) : ch));
  const weights = channelWeights ?? channels.map(() => 1.0);

  const blockSamples = Math.max(1, Math.floor(sampleRate * 0.4));
  const hopSamples = Math.max(1, Math.floor(sampleRate * 0.1));
  const blockPowers: number[] = [];

  for (let start = 0; start + blockSamples <= len; start += hopSamples) {
    let sum = 0;
    for (let ch = 0; ch < nCh; ch++) {
      const buf = weighted[ch];
      const w = weights[ch] ?? 1.0;
      if (!buf || w <= 0) continue;
      let ms = 0;
      for (let i = start; i < start + blockSamples; i++) {
        const s = buf[i] ?? 0;
        ms += s * s;
      }
      sum += w * (ms / blockSamples);
    }
    blockPowers.push(sum);
  }

  if (blockPowers.length === 0) {
    let sum = 0;
    for (let ch = 0; ch < nCh; ch++) {
      const buf = weighted[ch];
      const w = weights[ch] ?? 1.0;
      if (!buf || w <= 0) continue;
      let ms = 0;
      for (let i = 0; i < len; i++) {
        const s = buf[i] ?? 0;
        ms += s * s;
      }
      sum += w * (ms / len);
    }
    blockPowers.push(sum);
  }

  const toLkfs = (p: number) => (p > 1e-12 ? -0.691 + 10 * Math.log10(p) : -70);

  // Absolute gating at -70 LKFS
  const absGated = blockPowers.filter((p) => toLkfs(p) > -70);
  const absMean = absGated.length > 0 ? absGated.reduce((a, b) => a + b, 0) / absGated.length : 0;
  const relThreshold = toLkfs(absMean) - 10;

  // Relative gating at -10 LU below ungated average
  const relGated = absGated.filter((p) => toLkfs(p) > relThreshold);
  const relMean = relGated.length > 0 ? relGated.reduce((a, b) => a + b, 0) / relGated.length : absMean;
  const integrated = Number(Math.max(-70, toLkfs(relMean)).toFixed(2));

  // Momentary max (400 ms)
  const maxBlock = Math.max(...blockPowers, 0);
  const momentary = Number(Math.max(-70, toLkfs(maxBlock)).toFixed(2));

  // Short-term max (3s = ~30 hops of 100 ms)
  const stWin = Math.min(blockPowers.length, 30);
  let maxSt = 0;
  for (let i = 0; i + stWin <= blockPowers.length; i++) {
    let sum = 0;
    for (let j = i; j < i + stWin; j++) sum += blockPowers[j] ?? 0;
    const mean = sum / Math.max(1, stWin);
    if (mean > maxSt) maxSt = mean;
  }
  const shortTerm = Number(Math.max(-70, toLkfs(maxSt)).toFixed(2));

  // Loudness Range (10th to 95th percentile of gated blocks)
  const gatedLkfs = relGated.map((p) => toLkfs(p)).sort((a, b) => a - b);
  let lra = 0;
  if (gatedLkfs.length >= 2) {
    const p10 = gatedLkfs[Math.floor(gatedLkfs.length * 0.1)] ?? gatedLkfs[0] ?? -70;
    const p95 = gatedLkfs[Math.floor(gatedLkfs.length * 0.95)] ?? gatedLkfs[gatedLkfs.length - 1] ?? -70;
    lra = Number(Math.max(0, p95 - p10).toFixed(2));
  }

  const tpLin = measureTruePeakLinear(channels);
  const truePeakDb = tpLin > 1e-12 ? Number((20 * Math.log10(tpLin)).toFixed(2)) : -70;

  return {
    integrated_lkfs: integrated,
    short_term_lkfs: shortTerm,
    momentary_lkfs: momentary,
    true_peak_dbtp: truePeakDb,
    lra_lu: lra,
    target_lkfs: ATMOS_TARGET_LKFS,
    target_true_peak_dbtp: ATMOS_TARGET_TRUE_PEAK_DBTP,
    compliant: integrated <= ATMOS_TARGET_LKFS && truePeakDb <= ATMOS_TARGET_TRUE_PEAK_DBTP,
    measured_at: new Date().toISOString(),
    source: 'offline_render',
  };
}

/** Chunked async BS.1770-4 loudness + true-peak wrapper that yields to the event loop. */
async function measureAtmosLoudnessAsync(
  channels: Float32Array[],
  sampleRate = ATMOS_SAMPLE_RATE,
  channelWeights?: number[]
): Promise<SpatialLoudnessReport> {
  const nCh = channels.length;
  const len = channels[0]?.length ?? 0;
  if (nCh === 0 || len === 0) {
    return measureAtmosLoudness(channels, sampleRate, channelWeights);
  }
  const weighted: Float32Array[] = [];
  for (let ch = 0; ch < nCh; ch++) {
    const buf = channels[ch];
    weighted.push(buf ? (sampleRate === 48000 ? kWeight48k(buf) : buf) : new Float32Array(0));
    await yieldEventLoop();
  }
  const weights = channelWeights ?? channels.map(() => 1.0);
  const blockSamples = Math.max(1, Math.floor(sampleRate * 0.4));
  const hopSamples = Math.max(1, Math.floor(sampleRate * 0.1));
  const blockPowers: number[] = [];

  for (let start = 0; start + blockSamples <= len; start += hopSamples) {
    if (blockPowers.length > 0 && blockPowers.length % 16 === 0) await yieldEventLoop();
    let sum = 0;
    for (let ch = 0; ch < nCh; ch++) {
      const buf = weighted[ch];
      const w = weights[ch] ?? 1.0;
      if (!buf || w <= 0) continue;
      let ms = 0;
      for (let i = start; i < start + blockSamples; i++) {
        const s = buf[i] ?? 0;
        ms += s * s;
      }
      sum += w * (ms / blockSamples);
    }
    blockPowers.push(sum);
  }

  if (blockPowers.length === 0) {
    return measureAtmosLoudness(channels, sampleRate, channelWeights);
  }

  const toLkfs = (p: number) => (p > 1e-12 ? -0.691 + 10 * Math.log10(p) : -70);
  const absGated = blockPowers.filter((p) => toLkfs(p) > -70);
  const absMean = absGated.length > 0 ? absGated.reduce((a, b) => a + b, 0) / absGated.length : 0;
  const relThreshold = toLkfs(absMean) - 10;
  const relGated = absGated.filter((p) => toLkfs(p) > relThreshold);
  const relMean = relGated.length > 0 ? relGated.reduce((a, b) => a + b, 0) / relGated.length : absMean;
  const integrated = Number(Math.max(-70, toLkfs(relMean)).toFixed(2));
  const maxBlock = Math.max(...blockPowers, 0);
  const momentary = Number(Math.max(-70, toLkfs(maxBlock)).toFixed(2));

  const stWin = Math.min(blockPowers.length, 30);
  let maxSt = 0;
  for (let i = 0; i + stWin <= blockPowers.length; i++) {
    let sum = 0;
    for (let j = i; j < i + stWin; j++) sum += blockPowers[j] ?? 0;
    const mean = sum / Math.max(1, stWin);
    if (mean > maxSt) maxSt = mean;
  }
  const shortTerm = Number(Math.max(-70, toLkfs(maxSt)).toFixed(2));

  const gatedLkfs = relGated.map((p) => toLkfs(p)).sort((a, b) => a - b);
  let lra = 0;
  if (gatedLkfs.length >= 2) {
    const p10 = gatedLkfs[Math.floor(gatedLkfs.length * 0.1)] ?? gatedLkfs[0] ?? -70;
    const p95 = gatedLkfs[Math.floor(gatedLkfs.length * 0.95)] ?? gatedLkfs[gatedLkfs.length - 1] ?? -70;
    lra = Number(Math.max(0, p95 - p10).toFixed(2));
  }

  const tpLin = await measureTruePeakLinearAsync(channels);
  const truePeakDb = tpLin > 1e-12 ? Number((20 * Math.log10(tpLin)).toFixed(2)) : -70;

  return {
    integrated_lkfs: integrated,
    short_term_lkfs: shortTerm,
    momentary_lkfs: momentary,
    true_peak_dbtp: truePeakDb,
    lra_lu: lra,
    target_lkfs: ATMOS_TARGET_LKFS,
    target_true_peak_dbtp: ATMOS_TARGET_TRUE_PEAK_DBTP,
    compliant: integrated <= ATMOS_TARGET_LKFS && truePeakDb <= ATMOS_TARGET_TRUE_PEAK_DBTP,
    measured_at: new Date().toISOString(),
    source: 'offline_render',
  };
}

// ---- Resampling & 24-bit PCM / ADM BWF Encoding ----

function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = toRate / fromRate;
  const outLen = Math.max(1, Math.round(input.length * ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i / ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(input.length - 1, idx + 1)] ?? s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

function makeChunk(id4: string, payload: Buffer): Buffer {
  const pad = payload.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0);
  const header = Buffer.alloc(8);
  header.write(id4.slice(0, 4), 0, 'ascii');
  header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload, pad]);
}

async function encodeWav24WithChunksAsync(
  channels: Float32Array[],
  sampleRate = ATMOS_SAMPLE_RATE,
  extraChunks: Array<{ id: string; payload: Buffer }> = []
): Promise<Buffer> {
  const numChannels = channels.length;
  const frameCount = channels[0]?.length ?? 0;
  const bytesPerSample = 3; // 24-bit PCM
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = frameCount * blockAlign;

  const fmtPayload = Buffer.alloc(16);
  fmtPayload.writeUInt16LE(1, 0); // PCM
  fmtPayload.writeUInt16LE(numChannels, 2);
  fmtPayload.writeUInt32LE(sampleRate, 4);
  fmtPayload.writeUInt32LE(sampleRate * blockAlign, 8);
  fmtPayload.writeUInt16LE(blockAlign, 12);
  fmtPayload.writeUInt16LE(24, 14);

  const dataPayload = Buffer.alloc(dataSize);
  let pos = 0;
  for (let i = 0; i < frameCount; i++) {
    if (i > 0 && i % YIELD_FRAME_CHUNK === 0) await yieldEventLoop();
    for (let ch = 0; ch < numChannels; ch++) {
      const s = clamp(channels[ch]?.[i] ?? 0, -1, 0.999999);
      let v = Math.round(s * 8388607);
      if (v < 0) v += 0x1000000;
      dataPayload[pos] = v & 0xff;
      dataPayload[pos + 1] = (v >> 8) & 0xff;
      dataPayload[pos + 2] = (v >> 16) & 0xff;
      pos += 3;
    }
  }

  const chunks: Buffer[] = [
    Buffer.from('WAVE', 'ascii'),
    makeChunk('fmt ', fmtPayload),
    makeChunk('data', dataPayload),
  ];
  for (const extra of extraChunks) {
    chunks.push(makeChunk(extra.id, extra.payload));
  }

  const body = Buffer.concat(chunks);
  const riffHeader = Buffer.alloc(8);
  riffHeader.write('RIFF', 0, 'ascii');
  riffHeader.writeUInt32LE(body.length, 4);
  return Buffer.concat([riffHeader, body]);
}

function writeFixedAscii(buf: Buffer, offset: number, length: number, text: string): void {
  const bytes = Buffer.from(text.slice(0, length), 'ascii');
  bytes.copy(buf, offset);
}

/**
 * Build binary ITU-R BS.2076 `chna` chunk (4-byte header + N * 40-byte audioID entries).
 */
export function buildChnaChunk(
  entries: Array<{ trackIndex: number; uid: string; trackRef: string; packRef: string }>
): Buffer {
  const buf = Buffer.alloc(4 + entries.length * 40);
  buf.writeUInt16LE(entries.length, 0); // numTracks
  buf.writeUInt16LE(entries.length, 2); // numUIDs

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e) continue;
    const base = 4 + i * 40;
    buf.writeUInt16LE(e.trackIndex, base);
    writeFixedAscii(buf, base + 2, 12, e.uid);
    writeFixedAscii(buf, base + 14, 14, e.trackRef);
    writeFixedAscii(buf, base + 28, 11, e.packRef);
    buf[base + 39] = 0x00;
  }
  return buf;
}

/**
 * Build ITU-R BS.2076 ADM XML (`axml` chunk) carrying bed/object routing,
 * Cartesian X/Y/Z coordinates, object size, Binaural Render Mode, trims, and downmix rules.
 */
export function buildAdmXml(session: SpatialSession, objects: SpatialNode[], durationSec: number): string {
  const durStr = formatAdmTime(durationSec);
  const bedPackId = 'AP_00010005'; // 7.1.2 DirectSpeakers pack
  const bedContentId = 'ACO_1001';
  const bedObjectId = 'AO_1001';

  const chFormatXml: string[] = [];
  const trackUidXml: string[] = [];
  const trackFormatXml: string[] = [];
  const streamFormatXml: string[] = [];
  const packFormatXml: string[] = [];
  const objectXml: string[] = [];
  const contentXml: string[] = [];

  // 1) 7.1.2 Bed (Channels 1..10)
  const bedChRefs: string[] = [];
  const bedUidRefs: string[] = [];
  for (let i = 0; i < BED_712_LABELS.length; i++) {
    const chNum = i + 1;
    const hex4 = chNum.toString(16).toUpperCase().padStart(4, '0');
    const hex8 = chNum.toString(16).toUpperCase().padStart(8, '0');
    const sp = BED_712_SPEAKERS[i];
    const label = BED_712_LABELS[i] ?? 'L';
    const acId = `AC_0001${hex4}`;
    const atId = `AT_0001${hex4}_01`;
    const asId = `AS_0001${hex4}`;
    const atuId = `ATU_${hex8}`;

    bedChRefs.push(`      <audioChannelFormatIDRef>${acId}</audioChannelFormatIDRef>`);
    bedUidRefs.push(`      <audioTrackUIDRef>${atuId}</audioTrackUIDRef>`);

    chFormatXml.push(
      `    <audioChannelFormat audioChannelFormatID="${acId}" audioChannelFormatName="Bed_${label}" typeLabel="0001" typeDefinition="DirectSpeakers">`,
      `      <audioBlockFormat audioBlockFormatID="AB_0001${hex4}_00000001" rtime="00:00:00.00000" duration="${durStr}">`,
      `        <speakerLabel>RC_${label}</speakerLabel>`,
      `        <cartesian>1</cartesian>`,
      `        <position coordinate="X">${(sp?.x ?? 0).toFixed(4)}</position>`,
      `        <position coordinate="Y">${(sp?.y ?? 0).toFixed(4)}</position>`,
      `        <position coordinate="Z">${(sp?.z ?? 0).toFixed(4)}</position>`,
      `      </audioBlockFormat>`,
      `    </audioChannelFormat>`
    );
    streamFormatXml.push(
      `    <audioStreamFormat audioStreamFormatID="${asId}" audioStreamFormatName="Bed_${label}" formatLabel="0001" formatDefinition="PCM">`,
      `      <audioChannelFormatIDRef>${acId}</audioChannelFormatIDRef>`,
      `      <audioTrackFormatIDRef>${atId}</audioTrackFormatIDRef>`,
      `    </audioStreamFormat>`
    );
    trackFormatXml.push(
      `    <audioTrackFormat audioTrackFormatID="${atId}" audioTrackFormatName="Bed_${label}" formatLabel="0001" formatDefinition="PCM">`,
      `      <audioStreamFormatIDRef>${asId}</audioStreamFormatIDRef>`,
      `    </audioTrackFormat>`
    );
    trackUidXml.push(
      `    <audioTrackUID UID="${atuId}" sampleRate="${session.sample_rate}" bitDepth="24">`,
      `      <audioTrackFormatIDRef>${atId}</audioTrackFormatIDRef>`,
      `      <audioPackFormatIDRef>${bedPackId}</audioPackFormatIDRef>`,
      `    </audioTrackUID>`
    );
  }

  packFormatXml.push(
    `    <audioPackFormat audioPackFormatID="${bedPackId}" audioPackFormatName="Bed_7.1.2" typeLabel="0001" typeDefinition="DirectSpeakers">`,
    ...bedChRefs,
    `    </audioPackFormat>`
  );
  objectXml.push(
    `    <audioObject audioObjectID="${bedObjectId}" audioObjectName="Main Bed 7.1.2" start="00:00:00.00000" duration="${durStr}" dialogue="0" importance="10">`,
    `      <audioPackFormatIDRef>${bedPackId}</audioPackFormatIDRef>`,
    ...bedUidRefs,
    `    </audioObject>`
  );
  contentXml.push(
    `    <audioContent audioContentID="${bedContentId}" audioContentName="Bed_7.1.2">`,
    `      <audioObjectIDRef>${bedObjectId}</audioObjectIDRef>`,
    `      <loudnessMetadata><integratedLoudness>${(session.last_loudness?.integrated_lkfs ?? ATMOS_TARGET_LKFS).toFixed(2)}</integratedLoudness></loudnessMetadata>`,
    `    </audioContent>`
  );

  // 2) Dynamic 3D Objects (Channels 11+)
  const progContentRefs = [`      <audioContentIDRef>${bedContentId}</audioContentIDRef>`];
  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj) continue;
    const chNum = BED_712_LABELS.length + i + 1;
    const objNum = i + 1;
    const hex4 = objNum.toString(16).toUpperCase().padStart(4, '0');
    const hex8 = chNum.toString(16).toUpperCase().padStart(8, '0');
    const acId = `AC_0003${hex4}`;
    const apId = `AP_0003${hex4}`;
    const atId = `AT_0003${hex4}_01`;
    const asId = `AS_0003${hex4}`;
    const atuId = `ATU_${hex8}`;
    const aoId = `AO_${(1002 + i).toString().padStart(4, '0')}`;
    const acoId = `ACO_${(1002 + i).toString().padStart(4, '0')}`;
    const gainLin = dbToLin(obj.gain_db).toFixed(4);
    const binauralLabel = obj.binaural_mode.toUpperCase();
    const safeName = escapeXml(obj.name);

    progContentRefs.push(`      <audioContentIDRef>${acoId}</audioContentIDRef>`);

    chFormatXml.push(
      `    <audioChannelFormat audioChannelFormatID="${acId}" audioChannelFormatName="${safeName}" typeLabel="0003" typeDefinition="Objects">`,
      `      <audioBlockFormat audioBlockFormatID="AB_0003${hex4}_00000001" rtime="00:00:00.00000" duration="${durStr}">`,
      `        <cartesian>1</cartesian>`,
      `        <position coordinate="X">${obj.x.toFixed(4)}</position>`,
      `        <position coordinate="Y">${obj.y.toFixed(4)}</position>`,
      `        <position coordinate="Z">${obj.z.toFixed(4)}</position>`,
      `        <width>${obj.size.toFixed(4)}</width>`,
      `        <depth>${obj.size.toFixed(4)}</depth>`,
      `        <height>${(obj.size * 0.5).toFixed(4)}</height>`,
      `        <gain>${gainLin}</gain>`,
      `        <objectDivergence azimuthRange="${(obj.size * 90).toFixed(2)}">${obj.size.toFixed(4)}</objectDivergence>`,
      `      </audioBlockFormat>`,
      `    </audioChannelFormat>`
    );
    packFormatXml.push(
      `    <audioPackFormat audioPackFormatID="${apId}" audioPackFormatName="${safeName}" typeLabel="0003" typeDefinition="Objects">`,
      `      <audioChannelFormatIDRef>${acId}</audioChannelFormatIDRef>`,
      `    </audioPackFormat>`
    );
    streamFormatXml.push(
      `    <audioStreamFormat audioStreamFormatID="${asId}" audioStreamFormatName="${safeName}" formatLabel="0003" formatDefinition="PCM">`,
      `      <audioChannelFormatIDRef>${acId}</audioChannelFormatIDRef>`,
      `      <audioTrackFormatIDRef>${atId}</audioTrackFormatIDRef>`,
      `    </audioStreamFormat>`
    );
    trackFormatXml.push(
      `    <audioTrackFormat audioTrackFormatID="${atId}" audioTrackFormatName="${safeName}" formatLabel="0003" formatDefinition="PCM">`,
      `      <audioStreamFormatIDRef>${asId}</audioStreamFormatIDRef>`,
      `    </audioTrackFormat>`
    );
    trackUidXml.push(
      `    <audioTrackUID UID="${atuId}" sampleRate="${session.sample_rate}" bitDepth="24">`,
      `      <audioTrackFormatIDRef>${atId}</audioTrackFormatIDRef>`,
      `      <audioPackFormatIDRef>${apId}</audioPackFormatIDRef>`,
      `    </audioTrackUID>`
    );
    objectXml.push(
      `    <audioObject audioObjectID="${aoId}" audioObjectName="${safeName}" start="00:00:00.00000" duration="${durStr}" dialogue="0" importance="10">`,
      `      <audioPackFormatIDRef>${apId}</audioPackFormatIDRef>`,
      `      <audioTrackUIDRef>${atuId}</audioTrackUIDRef>`,
      `      <headLocked>0</headLocked>`,
      `      <mute>${obj.muted ? 1 : 0}</mute>`,
      `    </audioObject>`
    );
    contentXml.push(
      `    <audioContent audioContentID="${acoId}" audioContentName="${safeName}">`,
      `      <audioObjectIDRef>${aoId}</audioObjectIDRef>`,
      `      <binauralRenderMode>${binauralLabel}</binauralRenderMode>`,
      `    </audioContent>`
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ebuCoreMain xmlns="urn:ebu:metadata-schema:ebuCore_2016">',
    '  <coreMetadata>',
    '    <format>',
    '      <audioFormatExtended>',
    `        <audioProgramme audioProgrammeID="APR_1001" audioProgrammeName="${escapeXml(session.name)}" start="00:00:00.00000" end="${durStr}">`,
    ...progContentRefs,
    `          <loudnessMetadata>`,
    `            <integratedLoudness>${(session.last_loudness?.integrated_lkfs ?? ATMOS_TARGET_LKFS).toFixed(2)}</integratedLoudness>`,
    `            <maxTruePeak>${(session.last_loudness?.true_peak_dbtp ?? ATMOS_TARGET_TRUE_PEAK_DBTP).toFixed(2)}</maxTruePeak>`,
    `          </loudnessMetadata>`,
    `          <alternativeValueSet id="AVS_1001">`,
    `            <positionOffset coordinate="X">0.0</positionOffset>`,
    `          </alternativeValueSet>`,
    '        </audioProgramme>',
    `        <!-- Spatial Renderer Custom Extensions: trims & downmix metadata -->`,
    `        <dolbyAtmosMetadata surroundTrimDb="${session.trims.surround_trim_db}" heightTrimDb="${session.trims.height_trim_db}" lfeTrimDb="${session.trims.lfe_trim_db}" downmix51="${session.trims.downmix_51}" downmix20="${session.trims.downmix_20}" frameRate="${session.frame_rate}" />`,
    ...contentXml,
    ...objectXml,
    ...packFormatXml,
    ...chFormatXml,
    ...streamFormatXml,
    ...trackFormatXml,
    ...trackUidXml,
    '      </audioFormatExtended>',
    '    </format>',
    '  </coreMetadata>',
    '</ebuCoreMain>',
    '',
  ].join('\n');
}

function formatAdmTime(sec: number): string {
  const s = Math.max(0, sec);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const frac = Math.floor((s - Math.floor(s)) * 100000);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(frac).padStart(5, '0')}`;
}

export class SpatialEngine {
  private readonly sessionLocks = new Map<string, Promise<void>>();
  private renderLock: Promise<void> = Promise.resolve();

  constructor(
    private readonly store: StudioStore,
    private readonly bridge: BridgeManager
  ) {}

  private async withSessionLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.sessionLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.sessionLocks.set(key, prev.then(() => next));
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.sessionLocks.get(key) === next) {
        this.sessionLocks.delete(key);
      }
    }
  }

  private async withRenderLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.renderLock;
    let release!: () => void;
    this.renderLock = prev.then(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private sessionIdForProject(title: string): string {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'default';
    return `spatial_${slug}`;
  }

  /**
   * Build a sensible initial Dolby Atmos-compatible session from live FL Studio mixer tracks & plugins.
   */
  createDefaultSession(state: ProjectState): SpatialSession {
    const detectedVsts = detectSpatialVstBindings(state.plugins);
    const vstByTrack = new Map<number, SpatialVstBinding>();
    for (const v of detectedVsts) {
      if (v.slot_index >= 0) vstByTrack.set(v.plugin_index, v);
    }

    const nodes: SpatialNode[] = [];
    let objectCh = 11;

    const nonMaster = state.mixer_tracks.filter((t) => t.index > 0);
    for (const track of nonMaster) {
      const group = inferGroup(track.name);
      const lower = track.name.toLowerCase();
      const vst = vstByTrack.get(track.index) ?? null;

      // Default Beds for Kick/Sub/Drum Bus/Reverb; Objects for Snare/Hats/Keys/Lead/Delay
      const isBed = /kick|sub|bass|drum bus|reverb/.test(lower);
      let x = clamp(track.pan, -1, 1);
      let y = 0.72;
      let z = 0.0;
      let size = 0.15;
      let binaural: BinauralRenderMode = 'near';
      let lfe = 0;

      if (/kick/.test(lower)) {
        x = 0.08; y = 0.88; z = 0; size = 0.1; binaural = 'off'; lfe = 0.55;
      } else if (/sub|bass/.test(lower)) {
        x = -0.22; y = 0.78; z = 0; size = 0.15; binaural = 'off'; lfe = 0.85;
      } else if (/snare|clap/.test(lower)) {
        x = -0.18; y = 0.56; z = 0.14; size = 0.16; binaural = 'near';
      } else if (/hat/.test(lower)) {
        x = 0.62; y = 0.15; z = 0.32; size = 0.22; binaural = 'mid';
      } else if (/key|rhodes|piano|pad/.test(lower)) {
        x = -0.62; y = 0.34; z = 0.3; size = 0.38; binaural = 'mid';
      } else if (/lead|vox|vocal/.test(lower)) {
        x = 0.26; y = 0.56; z = 0.46; size = 0.18; binaural = 'near';
      } else if (/reverb/.test(lower)) {
        x = -0.35; y = -0.62; z = 0.76; size = 0.72; binaural = 'far';
      } else if (/delay/.test(lower)) {
        x = 0.72; y = -0.45; z = 0.62; size = 0.48; binaural = 'far';
      } else if (/drum bus/.test(lower)) {
        x = 0.05; y = 0.24; z = 0.08; size = 0.28; binaural = 'near';
      }

      nodes.push({
        id: `sp_mx_${track.index}`,
        channel_number: isBed ? Math.min(10, Math.max(1, track.index)) : objectCh++,
        name: track.name,
        kind: isBed ? 'bed_712' : 'object',
        group,
        color: track.color || '#f59e0b',
        mixer_track_index: track.index,
        x,
        y,
        z,
        size,
        gain_db: clamp(track.volume_db, -60, 6),
        lfe_send: lfe,
        binaural_mode: binaural,
        muted: track.is_muted,
        solo: track.is_solo,
        sync_mode: vst ? 'vst3_panner' : 'mixer_sync',
        vst_binding: vst,
        stem_path: null,
        peak: clamp(track.peak ?? 0.35, 0, 1.2),
      });
    }

    return {
      id: this.sessionIdForProject(state.title),
      name: `${state.title} — Atmos Session`,
      project_title: state.title,
      sample_rate: ATMOS_SAMPLE_RATE,
      frame_rate: 24,
      monitor_layout: '7.1.4',
      master_gain_db: 0,
      dim_enabled: false,
      muted_arrays: { floor: false, height: false, lfe: false },
      head_yaw_deg: 0,
      head_pitch_deg: 0,
      trims: {
        surround_trim_db: -3.0,
        height_trim_db: -3.0,
        lfe_trim_db: 0.0,
        downmix_51: 'standard',
        downmix_20: 'lo_ro',
      },
      nodes,
      last_loudness: null,
      stem_dir: null,
      updated_at: new Date().toISOString(),
    };
  }

  async getOrCreateSession(state?: ProjectState): Promise<SpatialSession> {
    const project = state ?? (await this.bridge.getProjectState());
    const id = this.sessionIdForProject(project.title);
    const existing = this.store.getSpatialSession(id);
    if (existing) {
      // Refresh live FL Studio peak telemetry without overwriting user spatial metadata
      const trackMap = new Map(project.mixer_tracks.map((t) => [t.index, t]));
      for (const node of existing.nodes) {
        if (node.mixer_track_index !== null) {
          const mt = trackMap.get(node.mixer_track_index);
          if (mt) {
            node.peak = clamp(mt.peak ?? node.peak, 0, 1.2);
          }
        }
      }
      return existing;
    }
    const created = this.createDefaultSession(project);
    return this.store.saveSpatialSession(created);
  }

  async resetSessionFromProject(): Promise<SpatialSession> {
    return this.withSessionLock('active', async () => {
      const state = await this.bridge.getProjectState();
      const fresh = this.createDefaultSession(state);
      this.store.saveSpatialSession(fresh);
      this.bridge.emit('mixer.changed', { spatial_reset: true });
      return fresh;
    });
  }

  async getFullSpatialPayload(state?: ProjectState): Promise<{
    session: SpatialSession;
    speaker_meters: SpatialSpeakerMeter[];
    detected_vsts: SpatialVstBinding[];
    presets: SpatialPresetDescriptor[];
    layouts: SpatialMonitorLayout[];
  }> {
    const project = state ?? (await this.bridge.getProjectState());
    const session = await this.getOrCreateSession(project);
    return {
      session,
      speaker_meters: computeSpeakerMeters(session),
      detected_vsts: detectSpatialVstBindings(project.plugins),
      presets: SPATIAL_PRESETS,
      layouts: ['9.1.6', '7.1.4', '5.1.4', '5.1', '2.0', 'binaural'],
    };
  }

  async updateNode(
    nodeId: string,
    patch: Partial<
      Pick<
        SpatialNode,
        'x' | 'y' | 'z' | 'size' | 'gain_db' | 'lfe_send' | 'binaural_mode' | 'kind' | 'muted' | 'solo' | 'name' | 'group'
      >
    >
  ): Promise<SpatialSession> {
    return this.withSessionLock('active', async () => {
      const session = await this.getOrCreateSession();
      const node = session.nodes.find((n) => n.id === nodeId);
      if (!node) throw new Error(`Spatial node "${nodeId}" not found.`);

      if (patch.x !== undefined) node.x = Number(clamp(patch.x, -1, 1).toFixed(4));
      if (patch.y !== undefined) node.y = Number(clamp(patch.y, -1, 1).toFixed(4));
      if (patch.z !== undefined) node.z = Number(clamp(patch.z, 0, 1).toFixed(4));
      if (patch.size !== undefined) node.size = Number(clamp(patch.size, 0, 1).toFixed(4));
      if (patch.gain_db !== undefined) node.gain_db = Number(clamp(patch.gain_db, -60, 6).toFixed(2));
      if (patch.lfe_send !== undefined) node.lfe_send = Number(clamp(patch.lfe_send, 0, 1).toFixed(3));
      if (patch.binaural_mode !== undefined) node.binaural_mode = patch.binaural_mode;
      if (patch.kind !== undefined) {
        node.kind = patch.kind;
        if (patch.kind === 'bed_712' && node.channel_number > 10) node.channel_number = 1;
        if (patch.kind === 'object' && node.channel_number <= 10) {
          const usedMax = Math.max(10, ...session.nodes.map((n) => n.channel_number));
          node.channel_number = Math.min(128, usedMax + 1);
        }
      }
      if (patch.muted !== undefined) node.muted = patch.muted;
      if (patch.solo !== undefined) node.solo = patch.solo;
      if (patch.name !== undefined) node.name = patch.name;
      if (patch.group !== undefined) node.group = patch.group;

      session.updated_at = new Date().toISOString();
      this.store.saveSpatialSession(session);
      this.bridge.emit('mixer.changed', { spatial_node_id: node.id });
      return session;
    });
  }

  async setMonitoring(patch: {
    monitor_layout?: SpatialMonitorLayout;
    master_gain_db?: number;
    dim_enabled?: boolean;
    muted_arrays?: Partial<{ floor: boolean; height: boolean; lfe: boolean }>;
    head_yaw_deg?: number;
    head_pitch_deg?: number;
    trims?: Partial<SpatialSession['trims']>;
  }): Promise<SpatialSession> {
    return this.withSessionLock('active', async () => {
      const session = await this.getOrCreateSession();
      if (patch.monitor_layout) session.monitor_layout = patch.monitor_layout;
      if (patch.master_gain_db !== undefined) session.master_gain_db = Number(clamp(patch.master_gain_db, -48, 6).toFixed(2));
      if (patch.dim_enabled !== undefined) session.dim_enabled = patch.dim_enabled;
      if (patch.muted_arrays) {
        session.muted_arrays = { ...session.muted_arrays, ...patch.muted_arrays };
      }
      if (patch.head_yaw_deg !== undefined) session.head_yaw_deg = Number(clamp(patch.head_yaw_deg, -180, 180).toFixed(1));
      if (patch.head_pitch_deg !== undefined) session.head_pitch_deg = Number(clamp(patch.head_pitch_deg, -90, 90).toFixed(1));
      if (patch.trims) {
        session.trims = {
          ...session.trims,
          ...patch.trims,
          surround_trim_db: clamp(patch.trims.surround_trim_db ?? session.trims.surround_trim_db, -12, 6),
          height_trim_db: clamp(patch.trims.height_trim_db ?? session.trims.height_trim_db, -12, 6),
          lfe_trim_db: clamp(patch.trims.lfe_trim_db ?? session.trims.lfe_trim_db, -12, 6),
        };
      }
      session.updated_at = new Date().toISOString();
      this.store.saveSpatialSession(session);
      return session;
    });
  }

  async applyPreset(presetId: string): Promise<SpatialSession> {
    return this.withSessionLock('active', async () => {
      const session = await this.getOrCreateSession();
      for (let i = 0; i < session.nodes.length; i++) {
        const node = session.nodes[i];
        if (!node) continue;
        const lower = node.name.toLowerCase();
        const spreadX = i % 2 === 0 ? -1 : 1;

        if (presetId === 'immersive_club') {
          if (/kick|sub|bass/.test(lower)) { node.x = 0; node.y = 0.88; node.z = 0; node.size = 0.1; node.binaural_mode = 'off'; }
          else if (/snare|clap/.test(lower)) { node.x = 0; node.y = 0.58; node.z = 0.1; node.size = 0.18; node.binaural_mode = 'near'; }
          else if (/hat/.test(lower)) { node.x = 0.8 * spreadX; node.y = 0.05; node.z = 0.35; node.size = 0.28; node.binaural_mode = 'mid'; }
          else if (/lead|vox/.test(lower)) { node.x = 0.28; node.y = 0.45; node.z = 0.55; node.size = 0.2; node.binaural_mode = 'near'; }
          else if (/reverb|delay/.test(lower)) { node.x = 0.72 * spreadX; node.y = -0.68; node.z = 0.82; node.size = 0.75; node.binaural_mode = 'far'; }
          else { node.x = 0.65 * spreadX; node.y = 0.25; node.z = 0.32; node.size = 0.42; node.binaural_mode = 'mid'; }
        } else if (presetId === 'intimate_vocal') {
          if (/lead|vox/.test(lower)) { node.x = 0; node.y = 0.92; node.z = 0.12; node.size = 0.08; node.binaural_mode = 'near'; }
          else if (/kick|sub|bass/.test(lower)) { node.x = 0; node.y = 0.82; node.z = 0; node.size = 0.12; node.binaural_mode = 'off'; }
          else if (/reverb|delay/.test(lower)) { node.x = 0.5 * spreadX; node.y = -0.6; node.z = 0.6; node.size = 0.65; node.binaural_mode = 'far'; }
          else { node.x = 0.42 * spreadX; node.y = 0.5; node.z = 0.18; node.size = 0.28; node.binaural_mode = 'mid'; }
        } else if (presetId === 'cinematic_wide') {
          if (/kick|sub|bass/.test(lower)) { node.x = 0; node.y = 0.85; node.z = 0; node.size = 0.22; node.binaural_mode = 'off'; }
          else if (/key|pad/.test(lower)) { node.x = 0.88 * spreadX; node.y = 0.15; node.z = 0.72; node.size = 0.72; node.binaural_mode = 'far'; }
          else if (/reverb|delay/.test(lower)) { node.x = 0.85 * spreadX; node.y = -0.82; node.z = 0.92; node.size = 0.88; node.binaural_mode = 'far'; }
          else { node.x = 0.78 * spreadX; node.y = -0.25; node.z = 0.48; node.size = 0.45; node.binaural_mode = 'mid'; }
        } else if (presetId === 'overhead_ambient') {
          if (/kick|sub|bass/.test(lower)) { node.x = 0; node.y = 0.75; node.z = 0.05; node.size = 0.25; node.binaural_mode = 'near'; }
          else { node.x = 0.68 * spreadX; node.y = (i % 3 - 1) * 0.55; node.z = 0.86; node.size = 0.68; node.binaural_mode = 'far'; }
        } else {
          // tight_punch_bed
          node.z = /reverb|delay/.test(lower) ? 0.3 : 0.0;
          node.y = /reverb|delay/.test(lower) ? 0.1 : 0.84;
          node.x = /kick|snare|sub|bass/.test(lower) ? 0 : 0.45 * spreadX;
          node.size = 0.15;
          node.binaural_mode = /kick|sub|bass/.test(lower) ? 'off' : 'near';
        }
      }
      session.updated_at = new Date().toISOString();
      this.store.saveSpatialSession(session);
      this.bridge.emit('mixer.changed', { spatial_preset: presetId });
      return session;
    });
  }

  async bindVst3Panner(nodeId: string, targetKey: string | null): Promise<SpatialSession> {
    return this.withSessionLock('active', async () => {
      const state = await this.bridge.getProjectState();
      const session = await this.getOrCreateSession(state);
      const node = session.nodes.find((n) => n.id === nodeId);
      if (!node) throw new Error(`Spatial node "${nodeId}" not found.`);

      if (!targetKey) {
        node.vst_binding = null;
        node.sync_mode = node.stem_path ? 'stem_only' : 'mixer_sync';
      } else {
        const detected = detectSpatialVstBindings(state.plugins);
        const match = detected.find((d) => d.target_key === targetKey);
        if (!match) {
          throw new Error(`Spatial VST3 plugin "${targetKey}" not found or has no spatial parameters.`);
        }
        node.vst_binding = match;
        node.sync_mode = 'vst3_panner';
      }
      session.updated_at = new Date().toISOString();
      this.store.saveSpatialSession(session);
      return session;
    });
  }

  /**
   * Stage a non-destructive ChangePlan syncing spatial X-pan/width/volume/mute to FL Mixer
   * AND X/Y/Z/Size/Binaural to any bound VST3 spatial panner plugins.
   */
  async stageSyncPlan(planner: ChangePlanner) {
    const session = await this.getOrCreateSession();
    const ops: Array<Omit<ChangeOperation, 'id'>> = [];

    for (const node of session.nodes) {
      if (node.mixer_track_index !== null) {
        const track = node.mixer_track_index;
        // Map X -> pan, size -> stereo separation, gain_db -> approximate FL fader (0.8 = 0 dB)
        const flVol = clamp(0.8 * dbToLin(node.gain_db), 0, 1.25);
        ops.push({
          kind: 'set_mixer_pan',
          target_label: `Mixer ${track} (${node.name}) Pan`,
          target_ref: { type: 'mixer_track', id: String(track) },
          params: { track, pan: Number(clamp(node.x, -1, 1).toFixed(3)) },
          after_summary: `pan=${node.x.toFixed(2)}`,
        });
        ops.push({
          kind: 'set_mixer_stereo_sep',
          target_label: `Mixer ${track} (${node.name}) Width`,
          target_ref: { type: 'mixer_track', id: String(track) },
          params: { track, separation: Number(clamp(node.size * 2 - 0.6, -1, 1).toFixed(3)) },
          after_summary: `size=${Math.round(node.size * 100)}%`,
        });
        ops.push({
          kind: 'set_mixer_volume',
          target_label: `Mixer ${track} (${node.name}) Level`,
          target_ref: { type: 'mixer_track', id: String(track) },
          params: { track, volume: Number(flVol.toFixed(3)) },
          after_summary: `${node.gain_db.toFixed(1)} dB`,
        });
        ops.push({
          kind: 'set_mixer_mute',
          target_label: `Mixer ${track} (${node.name}) Mute`,
          target_ref: { type: 'mixer_track', id: String(track) },
          params: { track, muted: node.muted },
          after_summary: node.muted ? 'muted' : 'active',
        });
      }

      if (node.vst_binding) {
        const { plugin_index, slot_index, plugin_name, param_map } = node.vst_binding;
        const pairs: Array<[number | undefined, number, string]> = [
          [param_map.x, (node.x + 1) / 2, 'X'],
          [param_map.y, (node.y + 1) / 2, 'Y'],
          [param_map.z, node.z, 'Z'],
          [param_map.size, node.size, 'Size'],
          [param_map.binaural, binauralToNorm(node.binaural_mode), 'Binaural'],
        ];
        for (const [paramIndex, val, label] of pairs) {
          if (paramIndex === undefined) continue;
          ops.push({
            kind: 'set_plugin_param',
            target_label: `${plugin_name} ${label} (${node.name})`,
            target_ref: { type: 'mixer_track', id: String(plugin_index) },
            params: {
              plugin_index,
              slot_index,
              param_index: paramIndex,
              value: Number(clamp(val, 0, 1).toFixed(4)),
            },
            after_summary: `${label}=${val.toFixed(2)}`,
          });
        }
      }
    }

    return planner.createPlan(
      `Sync Spatial Renderer (${session.monitor_layout}) to FL Studio`,
      ops,
      `Applies mixer pan/width/level/mute and bound VST3 X/Y/Z/Size/Binaural parameters for ${session.nodes.length} spatial node(s).`
    );
  }

  /**
   * Import a folder of FL Studio "Split mixer tracks" WAV stems, matching filenames to nodes.
   */
  async importStemDirectory(dir: string): Promise<{ matched: number; files: string[]; session: SpatialSession }> {
    return this.withSessionLock('active', async () => {
      const safeDir = assertAllowedPath(dir);
      const entries = await fs.promises.readdir(safeDir, { withFileTypes: true });
      const wavFiles = entries.filter((e) => e.isFile() && /\.wav$/i.test(e.name)).map((e) => path.join(safeDir, e.name));
      const session = await this.getOrCreateSession();
      let matched = 0;

      for (const node of session.nodes) {
        const token = node.name.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!token) continue;
        const hit = wavFiles.find((f) => {
          const base = path.parse(f).name.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (!base) return false;
          return base.includes(token) || token.includes(base);
        });
        if (hit) {
          node.stem_path = hit;
          matched += 1;
        }
      }
      session.stem_dir = safeDir;
      session.updated_at = new Date().toISOString();
      this.store.saveSpatialSession(session);
      return { matched, files: wavFiles, session };
    });
  }

  async getStemAudioDataUrl(nodeId: string): Promise<string | null> {
    const session = await this.getOrCreateSession();
    const node = session.nodes.find((n) => n.id === nodeId);
    if (!node?.stem_path) return null;
    const cfg = loadConfig();
    const safePath = assertAllowedPath(node.stem_path);
    await assertFileSizeWithinLimit(safePath, cfg.maxSampleDataUrlBytes);
    const buf = await fs.promises.readFile(safePath);
    return `data:audio/wav;base64,${buf.toString('base64')}`;
  }

  /** Build or load synchronized 48 kHz mono stems for offline rendering & ADM BWF export. */
  private async loadNodeSignals(
    session: SpatialSession,
    durationSec: number
  ): Promise<{ signals: Map<string, Float32Array>; usedRealStems: boolean }> {
    const cfg = loadConfig();
    const totalSamples = Math.max(1, Math.floor(ATMOS_SAMPLE_RATE * durationSec));
    const signals = new Map<string, Float32Array>();
    let usedRealStems = false;

    for (let i = 0; i < session.nodes.length; i++) {
      const node = session.nodes[i];
      if (!node) continue;

      let mono: Float32Array | null = null;
      if (node.stem_path) {
        try {
          const safe = assertAllowedPath(node.stem_path);
          await assertFileSizeWithinLimit(safe, cfg.maxAudioBytes);
          const wav = parseWavBuffer(await fs.promises.readFile(safe));
          const sum = new Float32Array(wav.length);
          for (let s = 0; s < wav.length; s++) {
            let v = 0;
            for (let ch = 0; ch < wav.channels; ch++) v += wav.samples[ch]?.[s] ?? 0;
            sum[s] = v / Math.max(1, wav.channels);
          }
          const resampled = resampleLinear(sum, wav.sampleRate, ATMOS_SAMPLE_RATE);
          mono = new Float32Array(totalSamples);
          mono.set(resampled.subarray(0, totalSamples));
          usedRealStems = true;
        } catch {
          mono = null;
        }
      }

      if (!mono) {
        // Synthesize musical 48 kHz preview stem tuned to node role so offline renders are always real audio
        const lower = node.name.toLowerCase();
        const kind: Parameters<typeof synthesizeTestWav>[0]['kind'] =
          /kick/.test(lower)
            ? 'kick'
            : /snare/.test(lower)
              ? 'snare'
              : /clap/.test(lower)
                ? 'clap'
                : /hat/.test(lower)
                  ? 'hat'
                  : /sub|bass/.test(lower)
                    ? 'bass'
                    : /key|pad|rhodes/.test(lower)
                      ? 'chord'
                      : 'sine';
        const freqHz = /lead/.test(lower) ? 440 : /reverb/.test(lower) ? 329.63 : /delay/.test(lower) ? 261.63 : 220;
        const wavBuf = synthesizeTestWav({
          kind,
          durationSec: Math.min(durationSec, 1.5),
          sampleRate: ATMOS_SAMPLE_RATE,
          amplitude: 0.086,
          freqHz,
        });
        const decoded = parseWavBuffer(wavBuf);
        const loopSrc = decoded.samples[0] ?? new Float32Array(1);
        mono = new Float32Array(totalSamples);
        for (let s = 0; s < totalSamples; s++) {
          mono[s] = loopSrc[s % loopSrc.length] ?? 0;
        }
      }

      signals.set(node.id, mono);
    }

    return { signals, usedRealStems };
  }

  /**
   * Render 24-bit / 48 kHz spatial mix (`binaural`, `2.0`, `5.1`, `7.1.4`)
   * OR standards-compliant ITU-R BS.2076 ADM BWF `.wav` (with binary `chna` + XML `axml` chunks).
   */
  async renderOrExport(
    format: 'adm_bwf' | 'binaural' | '2.0' | '5.1' | '7.1.4',
    options: { durationSec?: number; outputPath?: string } = {}
  ): Promise<SpatialExportResult> {
    return this.withRenderLock(async () => {
      const startedAt = Date.now();
      const cfg = loadConfig();
      const session = await this.getOrCreateSession();
      const durationSec = clamp(options.durationSec ?? 2.0, 0.5, 30.0);
      const totalSamples = Math.floor(ATMOS_SAMPLE_RATE * durationSec);
      const { signals, usedRealStems } = await this.loadNodeSignals(session, durationSec);
      const anySolo = session.nodes.some((n) => n.solo);

      await fs.promises.mkdir(cfg.exportsDir, { recursive: true });
      const stamp = `${session.id}_${format}_${Date.now()}`;
      const targetPath = assertAllowedPath(options.outputPath ?? path.join(cfg.exportsDir, `${stamp}.wav`));
      await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });

      if (format === 'adm_bwf') {
        const res = await this.exportAdmBwfInternal(session, signals, totalSamples, durationSec, targetPath, usedRealStems, anySolo);
        logger.info('Spatial render/export completed', {
          format: res.format,
          channels: res.channels,
          duration_sec: res.duration_sec,
          bytes: res.bytes,
          integrated_lkfs: res.loudness.integrated_lkfs,
          true_peak_dbtp: res.loudness.true_peak_dbtp,
          compliant: res.loudness.compliant,
          used_real_stems: res.used_real_stems,
          elapsed_ms: Date.now() - startedAt,
        });
        return res;
      }

      // Re-render to speakers or binaural headphones
      let outChannels: Float32Array[];
      let chWeights: number[] | undefined;

      if (format === 'binaural') {
        const L = new Float32Array(totalSamples);
        const R = new Float32Array(totalSamples);

        for (const node of session.nodes) {
          if (node.muted || (anySolo && !node.solo)) continue;
          const src = signals.get(node.id);
          if (!src) continue;
          const gain = dbToLin(node.gain_db) * dbToLin(session.master_gain_db);
          if (node.binaural_mode === 'off') {
            const pan = clamp(node.x, -1, 1);
            const gL = Math.cos(((pan + 1) * Math.PI) / 4) * gain;
            const gR = Math.sin(((pan + 1) * Math.PI) / 4) * gain;
            for (let i = 0; i < totalSamples; i++) {
              if (i > 0 && i % YIELD_FRAME_CHUNK === 0) await yieldEventLoop();
              const s = src[i] ?? 0;
              L[i] = (L[i] ?? 0) + s * gL;
              R[i] = (R[i] ?? 0) + s * gR;
            }
            continue;
          }

          // Physical binaural ITD (±0.65 ms) + head-shadow ILD + height shelf + mode reflections
          const azimuth = Math.atan2(node.x, Math.max(0.15, node.y + 1.0));
          const sinAz = Math.sin(azimuth);
          const itdSamples = sinAz * 0.00065 * ATMOS_SAMPLE_RATE;
          const delayL = Math.max(0, itdSamples);
          const delayR = Math.max(0, -itdSamples);
          const ildL = clamp(1 - sinAz * 0.42, 0.45, 1.15);
          const ildR = clamp(1 + sinAz * 0.42, 0.45, 1.15);
          const roomMix = node.binaural_mode === 'near' ? 0.08 : node.binaural_mode === 'mid' ? 0.18 : 0.3;
          const reflDelayL = Math.floor(ATMOS_SAMPLE_RATE * (node.binaural_mode === 'far' ? 0.028 : 0.015));
          const reflDelayR = Math.floor(ATMOS_SAMPLE_RATE * (node.binaural_mode === 'far' ? 0.033 : 0.019));
          // Simple 1-pole head-shadow low-pass coefficient on contralateral ear
          const lpCoeffL = sinAz > 0 ? clamp(0.15 + sinAz * 0.5, 0.1, 0.65) : 0;
          const lpCoeffR = sinAz < 0 ? clamp(0.15 + Math.abs(sinAz) * 0.5, 0.1, 0.65) : 0;
          const elevGain = 1 + node.z * 0.12;
          let stateL = 0;
          let stateR = 0;

          for (let i = 0; i < totalSamples; i++) {
            if (i > 0 && i % YIELD_FRAME_CHUNK === 0) await yieldEventLoop();
            const iL = Math.max(0, Math.min(totalSamples - 1, Math.floor(i - delayL)));
            const iR = Math.max(0, Math.min(totalSamples - 1, Math.floor(i - delayR)));
            let sL = (src[iL] ?? 0) * ildL * elevGain * gain;
            let sR = (src[iR] ?? 0) * ildR * elevGain * gain;
            if (lpCoeffL > 0) {
              stateL += (1 - lpCoeffL) * (sL - stateL);
              sL = stateL;
            }
            if (lpCoeffR > 0) {
              stateR += (1 - lpCoeffR) * (sR - stateR);
              sR = stateR;
            }
            const eL = i >= reflDelayL ? (src[i - reflDelayL] ?? 0) * roomMix * gain : 0;
            const eR = i >= reflDelayR ? (src[i - reflDelayR] ?? 0) * roomMix * gain : 0;
            L[i] = (L[i] ?? 0) + sL + eL;
            R[i] = (R[i] ?? 0) + sR + eR;
          }
        }
        outChannels = [L, R];
      } else {
        const speakers = SPEAKER_LAYOUTS[format];
        outChannels = speakers.map(() => new Float32Array(totalSamples));
        chWeights = speakers.map((sp) => (sp.layer === 'lfe' ? 0 : sp.isSurround ? 1.41 : 1.0));
        const masterLin = dbToLin(session.master_gain_db);

        for (const node of session.nodes) {
          if (node.muted || (anySolo && !node.solo)) continue;
          const src = signals.get(node.id);
          if (!src) continue;
          const gNode = dbToLin(node.gain_db) * masterLin;
          const weights = computePanWeights(node, speakers);
          for (let ch = 0; ch < speakers.length; ch++) {
            const sp = speakers[ch];
            const dest = outChannels[ch];
            if (!sp || !dest) continue;
            let trim = 1;
            if (sp.layer === 'height') trim = dbToLin(session.trims.height_trim_db);
            else if (sp.layer === 'lfe') trim = dbToLin(session.trims.lfe_trim_db);
            else if (sp.isSurround) trim = dbToLin(session.trims.surround_trim_db);
            const w = (weights[ch] ?? 0) * gNode * trim;
            if (w <= 1e-6) continue;
            for (let i = 0; i < totalSamples; i++) {
              dest[i] = (dest[i] ?? 0) + (src[i] ?? 0) * w;
            }
          }
          await yieldEventLoop();
        }
      }

      // Gentle safety limiter ceiling at -1.0 dBTP if needed
      const tpCeiling = dbToLin(ATMOS_TARGET_TRUE_PEAK_DBTP);
      const preTp = await measureTruePeakLinearAsync(outChannels);
      if (preTp > tpCeiling) {
        const scale = tpCeiling / preTp;
        for (const ch of outChannels) {
          for (let i = 0; i < ch.length; i++) ch[i] = (ch[i] ?? 0) * scale;
        }
        await yieldEventLoop();
      }

      const loudness = await measureAtmosLoudnessAsync(outChannels, ATMOS_SAMPLE_RATE, chWeights);
      const wavBuf = await encodeWav24WithChunksAsync(outChannels, ATMOS_SAMPLE_RATE);
      await fs.promises.writeFile(targetPath, wavBuf);

      session.last_loudness = loudness;
      session.updated_at = new Date().toISOString();
      this.store.saveSpatialSession(session);

      logger.info('Spatial render/export completed', {
        format,
        channels: outChannels.length,
        duration_sec: durationSec,
        bytes: wavBuf.length,
        integrated_lkfs: loudness.integrated_lkfs,
        true_peak_dbtp: loudness.true_peak_dbtp,
        compliant: loudness.compliant,
        used_real_stems: usedRealStems,
        elapsed_ms: Date.now() - startedAt,
      });

      return {
        format,
        path: targetPath,
        bytes: wavBuf.length,
        sample_rate: ATMOS_SAMPLE_RATE,
        bit_depth: 24,
        channels: outChannels.length,
        duration_sec: durationSec,
        loudness,
        used_real_stems: usedRealStems,
      };
    });
  }

  private async exportAdmBwfInternal(
    session: SpatialSession,
    signals: Map<string, Float32Array>,
    totalSamples: number,
    durationSec: number,
    targetPath: string,
    usedRealStems: boolean,
    anySolo: boolean
  ): Promise<SpatialExportResult> {
    const bedChannels = BED_712_LABELS.map(() => new Float32Array(totalSamples));
    const objectNodes = session.nodes.filter((n) => n.kind === 'object');
    const bedNodes = session.nodes.filter((n) => n.kind === 'bed_712');
    const masterLin = dbToLin(session.master_gain_db);

    // Mix bed-assigned nodes into 10-channel 7.1.2 bed (honoring solo/mute)
    for (const node of bedNodes) {
      if (node.muted || (anySolo && !node.solo)) continue;
      const src = signals.get(node.id);
      if (!src) continue;
      const weights = computePanWeights(node, BED_712_SPEAKERS);
      const gain = dbToLin(node.gain_db) * masterLin;
      for (let ch = 0; ch < BED_712_SPEAKERS.length; ch++) {
        const dest = bedChannels[ch];
        if (!dest) continue;
        const w = (weights[ch] ?? 0) * gain;
        if (w <= 1e-6) continue;
        for (let i = 0; i < totalSamples; i++) {
          dest[i] = (dest[i] ?? 0) + (src[i] ?? 0) * w;
        }
      }
      await yieldEventLoop();
    }

    // Discrete mono tracks for 3D Objects (honoring solo/mute)
    const objectTracks: Float32Array[] = [];
    for (const node of objectNodes) {
      const dest = new Float32Array(totalSamples);
      const src = signals.get(node.id);
      if (src && !node.muted && (!anySolo || node.solo)) {
        for (let i = 0; i < totalSamples; i++) dest[i] = src[i] ?? 0;
      }
      objectTracks.push(dest);
      await yieldEventLoop();
    }

    const allChannels = [...bedChannels, ...objectTracks];
    const channelWeights = [
      ...BED_712_SPEAKERS.map((sp) => (sp.layer === 'lfe' ? 0 : sp.isSurround ? 1.41 : 1.0)),
      ...objectTracks.map(() => 1.0),
    ];

    // Enforce -1.0 dBTP ceiling consistently with renderOrExport
    const tpCeiling = dbToLin(ATMOS_TARGET_TRUE_PEAK_DBTP);
    const preTp = await measureTruePeakLinearAsync(allChannels);
    if (preTp > tpCeiling) {
      const scale = tpCeiling / preTp;
      for (const ch of allChannels) {
        for (let i = 0; i < ch.length; i++) ch[i] = (ch[i] ?? 0) * scale;
      }
      await yieldEventLoop();
    }

    const chnaEntries: Array<{ trackIndex: number; uid: string; trackRef: string; packRef: string }> = [];

    for (let i = 0; i < BED_712_LABELS.length; i++) {
      const chNum = i + 1;
      const hex4 = chNum.toString(16).toUpperCase().padStart(4, '0');
      const hex8 = chNum.toString(16).toUpperCase().padStart(8, '0');
      chnaEntries.push({
        trackIndex: chNum,
        uid: `ATU_${hex8}`,
        trackRef: `AT_0001${hex4}_01`,
        packRef: 'AP_00010005',
      });
    }
    for (let i = 0; i < objectNodes.length; i++) {
      const chNum = BED_712_LABELS.length + i + 1;
      const objNum = i + 1;
      const hex4 = objNum.toString(16).toUpperCase().padStart(4, '0');
      const hex8 = chNum.toString(16).toUpperCase().padStart(8, '0');
      chnaEntries.push({
        trackIndex: chNum,
        uid: `ATU_${hex8}`,
        trackRef: `AT_0003${hex4}_01`,
        packRef: `AP_0003${hex4}`,
      });
    }

    const loudness = await measureAtmosLoudnessAsync(allChannels, ATMOS_SAMPLE_RATE, channelWeights);
    session.last_loudness = loudness;
    session.updated_at = new Date().toISOString();
    this.store.saveSpatialSession(session);

    const chnaPayload = buildChnaChunk(chnaEntries);
    const axmlText = buildAdmXml(session, objectNodes, durationSec);
    const axmlPayload = Buffer.from(axmlText, 'utf8');

    const wavBuf = await encodeWav24WithChunksAsync(allChannels, ATMOS_SAMPLE_RATE, [
      { id: 'chna', payload: chnaPayload },
      { id: 'axml', payload: axmlPayload },
    ]);
    await fs.promises.writeFile(targetPath, wavBuf);

    const sidecarXmlPath = assertAllowedPath(
      /\.wav$/i.test(targetPath) ? targetPath.replace(/\.wav$/i, '.adm.xml') : `${targetPath}.adm.xml`
    );
    await fs.promises.writeFile(sidecarXmlPath, axmlText, 'utf8');

    return {
      format: 'adm_bwf',
      path: targetPath,
      sidecar_xml_path: sidecarXmlPath,
      bytes: wavBuf.length,
      sample_rate: ATMOS_SAMPLE_RATE,
      bit_depth: 24,
      channels: allChannels.length,
      duration_sec: durationSec,
      loudness,
      used_real_stems: usedRealStems,
    };
  }
}

// Keep crypto import useful for future unique ADM identifiers if needed
export function createSpatialId(prefix = 'sp'): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
}

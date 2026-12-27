import type { BinauralRenderMode, SpatialNodeData, SpatialSessionData } from '../types';

interface NodeAudioGraph {
  source: AudioBufferSourceNode;
  gain: GainNode;
  panner: PannerNode;
  bypassPan: StereoPannerNode;
  dryGain: GainNode;
  bypassGain: GainNode;
  reverbSend: GainNode;
  buffer: AudioBuffer;
  binauralMode: BinauralRenderMode;
}

function dbToLin(db: number): number {
  if (db <= -60) return 0;
  return Math.pow(10, db / 20);
}

function linToDb(lin: number): number {
  return Math.max(-60, Math.min(6, 20 * Math.log10(Math.max(lin, 1e-6))));
}

/**
 * Generates a realistic stereo studio early-reflection impulse response
 * for Near / Mid / Far Dolby Atmos-style binaural distance modeling.
 */
function createRoomImpulseBuffer(ctx: AudioContext, durationSec = 0.65, decay = 3.2): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * durationSec));
  const buf = ctx.createBuffer(2, len, sr);
  let seed = 48271;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };
  const taps = [0.008, 0.013, 0.019, 0.027, 0.036, 0.049];
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (const tapSec of taps) {
      const idx = Math.min(len - 1, Math.floor((tapSec + ch * 0.0021) * sr));
      data[idx] = (ch === 0 ? 0.55 : -0.5) * Math.exp(-tapSec * 14);
    }
    for (let i = Math.floor(sr * 0.02); i < len; i++) {
      const t = i / len;
      const env = Math.pow(1 - t, decay) * 0.28;
      data[i] += rand() * env;
    }
  }
  return buf;
}

/**
 * Synthesizes a synchronized musical loop buffer per track role matching the project tempo,
 * so live 3D headphone auditioning sounds rich and musical immediately before importing WAV stems.
 */
function synthesizeLoopBuffer(
  ctx: AudioContext,
  node: SpatialNodeData,
  bpm: number
): AudioBuffer {
  const sr = ctx.sampleRate;
  const safeBpm = Math.max(70, Math.min(180, bpm || 128));
  const beats = 8; // 2 bars
  const dur = (beats * 60) / safeBpm;
  const len = Math.max(1, Math.floor(sr * dur));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  const beatLen = (60 / safeBpm) * sr;
  const lower = node.name.toLowerCase();

  let seed = 1337 + node.channel_number * 97;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };

  if (/kick/.test(lower)) {
    for (let b = 0; b < beats; b++) {
      const start = Math.floor(b * beatLen);
      const hitLen = Math.min(len - start, Math.floor(sr * 0.34));
      for (let i = 0; i < hitLen; i++) {
        const t = i / sr;
        const f = 50 + 130 * Math.exp(-t * 32);
        data[start + i] += Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 9.5) * 0.6;
      }
    }
  } else if (/snare|clap/.test(lower)) {
    for (const b of [1, 3, 5, 7]) {
      const start = Math.floor(b * beatLen);
      const hitLen = Math.min(len - start, Math.floor(sr * 0.24));
      for (let i = 0; i < hitLen; i++) {
        const t = i / sr;
        const body = Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 24) * 0.35;
        const noise = rand() * Math.exp(-t * 15) * 0.38;
        data[start + i] += body + noise;
      }
    }
  } else if (/hat/.test(lower)) {
    const stepLen = beatLen / 2;
    for (let s = 0; s < beats * 2; s++) {
      const start = Math.floor(s * stepLen);
      const hitLen = Math.min(len - start, Math.floor(sr * 0.08));
      const amp = s % 2 === 1 ? 0.26 : 0.14;
      for (let i = 0; i < hitLen; i++) {
        const t = i / sr;
        const n = rand();
        const prev = i > 0 ? rand() : 0;
        data[start + i] += (n - prev * 0.85) * Math.exp(-t * 48) * amp;
      }
    }
  } else if (/bass|sub|808/.test(lower)) {
    const notes = [55, 55, 43.65, 49];
    for (let b = 0; b < 4; b++) {
      const freq = notes[b % notes.length];
      const start = Math.floor(b * 2 * beatLen);
      const segLen = Math.min(len - start, Math.floor(2 * beatLen * 0.92));
      for (let i = 0; i < segLen; i++) {
        const t = i / sr;
        const env = Math.min(1, t / 0.015) * Math.exp(-t * 1.4);
        data[start + i] += (Math.sin(2 * Math.PI * freq * t) * 0.72 + Math.sin(4 * Math.PI * freq * t) * 0.22) * env * 0.42;
      }
    }
  } else if (/key|rhodes|pad|chord/.test(lower)) {
    const chords = [
      [220, 261.63, 329.63, 392.0], // Am7
      [174.61, 220, 261.63, 329.63], // Fmaj7
    ];
    for (let c = 0; c < 2; c++) {
      const freqs = chords[c];
      const start = Math.floor(c * 4 * beatLen);
      const segLen = Math.min(len - start, Math.floor(4 * beatLen));
      for (let i = 0; i < segLen; i++) {
        const t = i / sr;
        const env = Math.min(1, t / 0.06) * Math.min(1, (segLen - i) / (sr * 0.08)) * 0.22;
        let sum = 0;
        for (const f of freqs) sum += Math.sin(2 * Math.PI * f * t) / freqs.length;
        data[start + i] += sum * env;
      }
    }
  } else if (/lead|vox|vocal/.test(lower)) {
    const motif = [440, 523.25, 493.88, 392, 440, 587.33, 523.25, 493.88];
    for (let i = 0; i < motif.length; i++) {
      const freq = motif[i];
      const start = Math.floor((i + 0.5) * beatLen);
      if (start >= len) break;
      const segLen = Math.min(len - start, Math.floor(beatLen * 0.58));
      for (let j = 0; j < segLen; j++) {
        const t = j / sr;
        const env = Math.min(1, t / 0.015) * Math.exp(-t * 3.8);
        data[start + j] += (Math.sin(2 * Math.PI * freq * t) * 0.6 + Math.sin(4 * Math.PI * freq * t) * 0.22) * env * 0.28;
      }
    }
  } else {
    // Reverb / Delay / FX ambient shimmer
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const lfo = 0.5 + 0.5 * Math.sin((2 * Math.PI * t) / dur);
      data[i] =
        (Math.sin(2 * Math.PI * 329.63 * t) * 0.07 + Math.sin(2 * Math.PI * 493.88 * t) * 0.05) *
        lfo;
    }
  }

  return buf;
}

/**
 * Live 48 kHz Web Audio HRTF Binaural Renderer for the Spatial Renderer workspace.
 * Supports ADM (X, Y, Z) -> Web Audio coordinate mapping, Binaural Render Modes
 * (Off/Near/Mid/Far), head-tracking yaw/pitch, Dim, real FL WAV stems, and L/R meters.
 */
export class LiveSpatialAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private convolver: ConvolverNode | null = null;
  private reverbReturn: GainNode | null = null;
  private splitter: ChannelSplitterNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private meterBufL = new Float32Array(512);
  private meterBufR = new Float32Array(512);
  private nodes = new Map<string, NodeAudioGraph>();
  private decodedStems = new Map<string, AudioBuffer>();
  private playing = false;

  get isPlaying(): boolean {
    return this.playing;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ sampleRate: 48000 });
      const masterGain = ctx.createGain();
      masterGain.gain.value = 0.72;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.knee.value = 3;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.08;

      const convolver = ctx.createConvolver();
      convolver.buffer = createRoomImpulseBuffer(ctx, 0.72, 3.1);
      const reverbReturn = ctx.createGain();
      reverbReturn.gain.value = 0.65;

      const splitter = ctx.createChannelSplitter(2);
      const analyserL = ctx.createAnalyser();
      const analyserR = ctx.createAnalyser();
      analyserL.fftSize = 512;
      analyserR.fftSize = 512;

      convolver.connect(reverbReturn);
      reverbReturn.connect(masterGain);
      masterGain.connect(limiter);
      limiter.connect(ctx.destination);
      limiter.connect(splitter);
      splitter.connect(analyserL, 0);
      splitter.connect(analyserR, 1);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.limiter = limiter;
      this.convolver = convolver;
      this.reverbReturn = reverbReturn;
      this.splitter = splitter;
      this.analyserL = analyserL;
      this.analyserR = analyserR;
    }
    return this.ctx;
  }

  async loadStemDataUrl(nodeId: string, dataUrl: string): Promise<boolean> {
    try {
      const ctx = this.ensureContext();
      const res = await fetch(dataUrl);
      const arr = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr);
      this.decodedStems.set(nodeId, decoded);
      return true;
    } catch {
      return false;
    }
  }

  async start(session: SpatialSessionData, bpm: number): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.stop();

    const startTime = ctx.currentTime + 0.04;
    for (const node of session.nodes) {
      const buffer = this.decodedStems.get(node.id) ?? synthesizeLoopBuffer(ctx, node, bpm);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      const gain = ctx.createGain();
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 1.0;
      panner.maxDistance = 12.0;
      panner.rolloffFactor = 0.85;
      panner.coneInnerAngle = 360;

      const bypassPan = ctx.createStereoPanner();
      const dryGain = ctx.createGain();
      const bypassGain = ctx.createGain();
      const reverbSend = ctx.createGain();

      source.connect(gain);
      gain.connect(panner);
      panner.connect(dryGain);
      dryGain.connect(this.masterGain!);
      panner.connect(reverbSend);
      reverbSend.connect(this.convolver!);

      gain.connect(bypassPan);
      bypassPan.connect(bypassGain);
      bypassGain.connect(this.masterGain!);

      this.nodes.set(node.id, {
        source,
        gain,
        panner,
        bypassPan,
        dryGain,
        bypassGain,
        reverbSend,
        buffer,
        binauralMode: node.binaural_mode,
      });
      source.start(startTime);
    }

    this.playing = true;
    this.updateSession(session);
  }

  updateSession(session: SpatialSessionData): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const masterLin = dbToLin(session.master_gain_db) * (session.dim_enabled ? dbToLin(-20) : 1) * 0.78;
    this.masterGain.gain.setTargetAtTime(masterLin, now, 0.02);

    // Update listener orientation from Head Yaw / Pitch
    const yawRad = (session.head_yaw_deg * Math.PI) / 180;
    const pitchRad = (session.head_pitch_deg * Math.PI) / 180;
    const fx = Math.sin(yawRad) * Math.cos(pitchRad);
    const fy = Math.sin(pitchRad);
    const fz = -Math.cos(yawRad) * Math.cos(pitchRad);
    const listener = ctx.listener;
    if (listener.forwardX) {
      listener.forwardX.setTargetAtTime(fx, now, 0.02);
      listener.forwardY.setTargetAtTime(fy, now, 0.02);
      listener.forwardZ.setTargetAtTime(fz, now, 0.02);
      listener.upX.setTargetAtTime(0, now, 0.02);
      listener.upY.setTargetAtTime(1, now, 0.02);
      listener.upZ.setTargetAtTime(0, now, 0.02);
    }

    const anySolo = session.nodes.some((n) => n.solo);
    for (const node of session.nodes) {
      const g = this.nodes.get(node.id);
      if (!g) continue;

      const isLayerMuted =
        (node.z > 0.55 && session.muted_arrays.height) ||
        (node.z <= 0.55 && session.muted_arrays.floor);
      const active = !node.muted && !isLayerMuted && (!anySolo || node.solo);
      const trimDb = node.z > 0.55 ? session.trims.height_trim_db : node.y < 0 ? session.trims.surround_trim_db : 0;
      const lfeMuteAtten = session.muted_arrays.lfe && node.lfe_send > 0.25 ? 1 - node.lfe_send * 0.65 : 1;
      const targetGain = active ? dbToLin(node.gain_db + trimDb) * lfeMuteAtten : 0;
      g.gain.gain.setTargetAtTime(targetGain, now, 0.02);

      // Map ADM (X left/right, Y rear/front, Z floor/ceiling) -> Web Audio (x right, y up, z back)
      const distScale = node.binaural_mode === 'near' ? 1.1 : node.binaural_mode === 'mid' ? 1.9 : 2.9;
      const wx = node.x * distScale;
      const wy = node.z * distScale * 0.85;
      const wz = -node.y * distScale;
      if (g.panner.positionX) {
        g.panner.positionX.setTargetAtTime(wx, now, 0.02);
        g.panner.positionY.setTargetAtTime(wy, now, 0.02);
        g.panner.positionZ.setTargetAtTime(wz, now, 0.02);
      } else {
        g.panner.setPosition(wx, wy, wz);
      }

      g.bypassPan.pan.setTargetAtTime(Math.max(-1, Math.min(1, node.x)), now, 0.02);
      const useBypass = node.binaural_mode === 'off';
      g.dryGain.gain.setTargetAtTime(useBypass ? 0 : 1, now, 0.02);
      g.bypassGain.gain.setTargetAtTime(useBypass ? 1 : 0, now, 0.02);

      const sendAmt =
        node.binaural_mode === 'off'
          ? 0
          : node.binaural_mode === 'near'
            ? 0.08 + node.size * 0.08
            : node.binaural_mode === 'mid'
              ? 0.2 + node.size * 0.14
              : 0.36 + node.size * 0.2;
      g.reverbSend.gain.setTargetAtTime(sendAmt, now, 0.02);
    }
  }

  getMasterMeterDb(): { leftDb: number; rightDb: number; leftLin: number; rightLin: number } {
    if (!this.playing || !this.analyserL || !this.analyserR) {
      return { leftDb: -60, rightDb: -60, leftLin: 0, rightLin: 0 };
    }
    this.analyserL.getFloatTimeDomainData(this.meterBufL);
    this.analyserR.getFloatTimeDomainData(this.meterBufR);
    let maxL = 0;
    let maxR = 0;
    for (let i = 0; i < this.meterBufL.length; i++) {
      const aL = Math.abs(this.meterBufL[i]);
      const aR = Math.abs(this.meterBufR[i]);
      if (aL > maxL) maxL = aL;
      if (aR > maxR) maxR = aR;
    }
    return {
      leftLin: Math.min(1.1, maxL),
      rightLin: Math.min(1.1, maxR),
      leftDb: linToDb(maxL),
      rightDb: linToDb(maxR),
    };
  }

  stop(): void {
    for (const g of this.nodes.values()) {
      try {
        g.source.stop();
      } catch {
        // ignore already stopped
      }
      for (const n of [g.source, g.gain, g.panner, g.bypassPan, g.dryGain, g.bypassGain, g.reverbSend]) {
        try {
          n.disconnect();
        } catch {
          // ignore already disconnected
        }
      }
    }
    this.nodes.clear();
    this.playing = false;
  }

  dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.masterGain = null;
    this.limiter = null;
    this.convolver = null;
    this.reverbReturn = null;
    this.splitter = null;
    this.analyserL = null;
    this.analyserR = null;
    this.decodedStems.clear();
  }
}

import crypto from 'node:crypto';
import type {
  BridgeCapabilities,
  ChannelInfo,
  MixerRoutingEdge,
  MixerTrack,
  PatternInfo,
  PianoRollNote,
  PianoRollState,
  PlaylistTrack,
  PluginInfo,
  StepParams,
  StudioEvent,
} from '../shared/types.js';
import type {
  BridgeCommandResult,
  BridgeEventListener,
  BridgeStatus,
  FLBridgeAdapter,
  PianoRollExecutionResult,
  PianoRollOperation,
} from './types.js';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function midiToName(midi: number): string {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

function hashNotes(notes: PianoRollNote[]): string {
  const canonical = [...notes]
    .sort((a, b) => a.time - b.time || a.midi - b.midi || a.duration - b.duration)
    .map((n) => [n.midi, Number(n.time.toFixed(4)), Number(n.duration.toFixed(4)), Number((n.velocity ?? 0.8).toFixed(3))]);
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 16);
}

function volumeToDb(vol: number): number {
  if (vol <= 0.0001) return -60;
  // FL Studio maps 0.8 -> ~0 dB relative (actually ~-5.2 dB in mixer API, display friendly)
  return Number((20 * Math.log10(vol / 0.8)).toFixed(2));
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

/**
 * Full stateful in-memory FL Studio Simulator.
 * Used automatically when live FL Studio isn't running, and in tests.
 * Always reports `mode: 'simulator'` and `live_connected: false` honestly.
 */
export class SimulatorFLBridge implements FLBridgeAdapter {
  readonly mode = 'simulator' as const;
  private readonly listeners = new Set<BridgeEventListener>();
  private eventSeq = 0;

  private projectTitle = 'Midnight Drive (Sim)';
  private isPlaying = false;
  private isRecording = false;
  private loopMode: 'pattern' | 'song' = 'pattern';
  private tempo = 128.0;
  private playbackSpeed = 1.0;
  private positionSeconds = 0;
  private currentPattern = 1;
  private ppq = 96;

  private channels: ChannelInfo[] = [];
  private mixerTracks: MixerTrack[] = [];
  private routing: MixerRoutingEdge[] = [];
  private patterns: PatternInfo[] = [];
  private playlistTracks: PlaylistTrack[] = [];
  private plugins = new Map<string, PluginInfo>();
  private stepParams = new Map<string, StepParams>();
  private pianoRollNotes: PianoRollNote[] = [];
  private meterTick = 0;

  constructor() {
    this.seedDemoProject();
  }

  private seedDemoProject(): void {
    this.channels = [
      { index: 0, name: 'Kick 909', color: '#ef4444', volume: 0.84, pan: 0, pitch: 0, is_muted: false, is_solo: false, is_selected: true, target_fx_track: 1, role: 'kick', plugin_name: 'Fruity Sampler' },
      { index: 1, name: 'Snare Tight', color: '#f97316', volume: 0.78, pan: 0, pitch: 0, is_muted: false, is_solo: false, is_selected: false, target_fx_track: 2, role: 'snare', plugin_name: 'Fruity Sampler' },
      { index: 2, name: 'Clap Layered', color: '#f59e0b', volume: 0.66, pan: 0.05, pitch: 0, is_muted: false, is_solo: false, is_selected: false, target_fx_track: 2, role: 'clap', plugin_name: 'Fruity Sampler' },
      { index: 3, name: 'Closed Hat', color: '#eab308', volume: 0.62, pan: -0.18, pitch: 0, is_muted: false, is_solo: false, is_selected: false, target_fx_track: 3, role: 'hat', plugin_name: 'Fruity Sampler' },
      { index: 4, name: 'Open Hat', color: '#84cc16', volume: 0.56, pan: 0.22, pitch: 0, is_muted: false, is_solo: false, is_selected: false, target_fx_track: 3, role: 'hat', plugin_name: 'Fruity Sampler' },
      { index: 5, name: '808 Sub Bass', color: '#06b6d4', volume: 0.82, pan: 0, pitch: 0, is_muted: false, is_solo: false, is_selected: false, target_fx_track: 4, role: 'bass', plugin_name: 'FLEX' },
      { index: 6, name: 'Rhodes Keys', color: '#3b82f6', volume: 0.72, pan: -0.08, pitch: 0, is_muted: false, is_solo: false, is_selected: false, target_fx_track: 5, role: 'keys', plugin_name: 'Sytrus' },
      { index: 7, name: 'Acid Lead', color: '#a855f7', volume: 0.64, pan: 0.12, pitch: 0, is_muted: false, is_solo: false, is_selected: false, target_fx_track: 6, role: 'lead', plugin_name: 'Serum' },
    ];

    this.mixerTracks = [
      { index: 0, name: 'Master', volume: 0.8, volume_db: 0, pan: 0, stereo_separation: 0, is_muted: false, is_solo: false, is_armed: false, color: '#94a3b8' },
      { index: 1, name: 'Kick', volume: 0.86, volume_db: 0.63, pan: 0, stereo_separation: -0.4, is_muted: false, is_solo: false, is_armed: false, color: '#ef4444' },
      { index: 2, name: 'Snare & Clap', volume: 0.78, volume_db: -0.22, pan: 0, stereo_separation: 0.1, is_muted: false, is_solo: false, is_armed: false, color: '#f97316' },
      { index: 3, name: 'Hats', volume: 0.65, volume_db: -1.8, pan: 0.08, stereo_separation: 0.35, is_muted: false, is_solo: false, is_armed: false, color: '#eab308' },
      { index: 4, name: 'Sub Bass', volume: 0.83, volume_db: 0.32, pan: 0, stereo_separation: -0.8, is_muted: false, is_solo: false, is_armed: false, color: '#06b6d4' },
      { index: 5, name: 'Keys', volume: 0.72, volume_db: -0.92, pan: -0.08, stereo_separation: 0.4, is_muted: false, is_solo: false, is_armed: false, color: '#3b82f6' },
      { index: 6, name: 'Lead', volume: 0.69, volume_db: -1.28, pan: 0.1, stereo_separation: 0.25, is_muted: false, is_solo: false, is_armed: false, color: '#a855f7' },
      { index: 7, name: 'Drum Bus', volume: 0.8, volume_db: 0, pan: 0, stereo_separation: 0, is_muted: false, is_solo: false, is_armed: false, color: '#f59e0b' },
      { index: 8, name: 'Reverb Send', volume: 0.52, volume_db: -3.74, pan: 0, stereo_separation: 0.6, is_muted: false, is_solo: false, is_armed: false, color: '#14b8a6' },
      { index: 9, name: 'Delay Send', volume: 0.46, volume_db: -4.81, pan: 0, stereo_separation: 0.5, is_muted: false, is_solo: false, is_armed: false, color: '#6366f1' },
    ];

    this.routing = [
      { source: 1, dest: 7, level: 1.0, active: true },
      { source: 2, dest: 7, level: 1.0, active: true },
      { source: 3, dest: 7, level: 0.9, active: true },
      { source: 7, dest: 0, level: 1.0, active: true },
      { source: 4, dest: 0, level: 1.0, active: true },
      { source: 5, dest: 0, level: 1.0, active: true },
      { source: 6, dest: 0, level: 1.0, active: true },
      { source: 2, dest: 8, level: 0.32, active: true },
      { source: 5, dest: 8, level: 0.45, active: true },
      { source: 6, dest: 8, level: 0.38, active: true },
      { source: 6, dest: 9, level: 0.42, active: true },
      { source: 8, dest: 0, level: 0.65, active: true },
      { source: 9, dest: 0, level: 0.58, active: true },
    ];

    const makePatternGrid = (
      kick: number[],
      snare: number[],
      clap: number[],
      chat: number[],
      ohat: number[],
      bass: number[],
      keys: number[],
      lead: number[],
      len = 16
    ) => {
      const toBool = (idxs: number[]) => Array.from({ length: len }, (_, i) => idxs.includes(i));
      const toVel = (idxs: number[], base: number) =>
        Array.from({ length: len }, (_, i) => (idxs.includes(i) ? Math.round(base + ((i % 4 === 0) ? 12 : -8)) : 0));
      return [
        { channel: 0, name: 'Kick 909', steps: toBool(kick), velocities: toVel(kick, 112) },
        { channel: 1, name: 'Snare Tight', steps: toBool(snare), velocities: toVel(snare, 104) },
        { channel: 2, name: 'Clap Layered', steps: toBool(clap), velocities: toVel(clap, 96) },
        { channel: 3, name: 'Closed Hat', steps: toBool(chat), velocities: toVel(chat, 84) },
        { channel: 4, name: 'Open Hat', steps: toBool(ohat), velocities: toVel(ohat, 92) },
        { channel: 5, name: '808 Sub Bass', steps: toBool(bass), velocities: toVel(bass, 108) },
        { channel: 6, name: 'Rhodes Keys', steps: toBool(keys), velocities: toVel(keys, 88) },
        { channel: 7, name: 'Acid Lead', steps: toBool(lead), velocities: toVel(lead, 96) },
      ];
    };

    this.patterns = [
      {
        index: 1,
        name: 'Main Groove A',
        color: '#f59e0b',
        length_steps: 16,
        is_current: true,
        grid: makePatternGrid(
          [0, 4, 8, 12],
          [4, 12],
          [4, 12],
          [0, 2, 4, 6, 8, 10, 12, 14],
          [2, 10],
          [0, 6, 10, 14],
          [0, 8],
          [3, 7, 11, 14]
        ),
      },
      {
        index: 2,
        name: 'Intro Sparse',
        color: '#38bdf8',
        length_steps: 16,
        is_current: false,
        grid: makePatternGrid([0, 8], [], [12], [2, 6, 10, 14], [], [0], [0, 8], []),
      },
      {
        index: 3,
        name: 'Chorus Peak',
        color: '#ef4444',
        length_steps: 16,
        is_current: false,
        grid: makePatternGrid(
          [0, 4, 8, 10, 12],
          [4, 12, 15],
          [4, 12],
          [0, 1, 2, 4, 6, 8, 9, 10, 12, 14, 15],
          [2, 6, 10, 14],
          [0, 3, 6, 8, 10, 14],
          [0, 4, 8, 12],
          [0, 3, 5, 7, 10, 12, 14]
        ),
      },
      {
        index: 4,
        name: 'Breakdown Pad',
        color: '#8b5cf6',
        length_steps: 16,
        is_current: false,
        grid: makePatternGrid([], [], [], [4, 12], [14], [0, 8], [0, 6, 12], [4, 11]),
      },
    ];

    this.playlistTracks = [
      { index: 1, name: 'Drums', color: '#ef4444' },
      { index: 2, name: 'Bassline', color: '#06b6d4' },
      { index: 3, name: 'Keys & Chords', color: '#3b82f6' },
      { index: 4, name: 'Lead Hook', color: '#a855f7' },
      { index: 5, name: 'FX & Risers', color: '#14b8a6' },
    ];

    // Seed plugins with realistic sound-design & mixing parameters
    const addPlugin = (info: Omit<PluginInfo, 'param_count' | 'target_key'>) => {
      const target_key = info.slot_index >= 0 ? `mx:${info.plugin_index}:${info.slot_index}` : `ch:${info.plugin_index}`;
      this.plugins.set(target_key, { ...info, target_key, param_count: info.params.length });
    };

    addPlugin({
      plugin_index: 7,
      slot_index: -1,
      name: 'Serum',
      color: '#7c3aed',
      preset_count: 128,
      preset_index: 14,
      params: [
        { index: 0, name: 'Master Volume', value: 0.72, value_string: '-2.8 dB', category: 'Output' },
        { index: 1, name: 'Filter Cutoff', value: 0.48, value_string: '1.24 kHz', category: 'Filter' },
        { index: 2, name: 'Filter Resonance', value: 0.34, value_string: '34%', category: 'Filter' },
        { index: 3, name: 'Filter Drive', value: 0.22, value_string: '22%', category: 'Filter' },
        { index: 4, name: 'Osc A Unison Detune', value: 0.38, value_string: '0.18', category: 'Oscillator' },
        { index: 5, name: 'Osc A Wavetable Pos', value: 0.54, value_string: '54%', category: 'Oscillator' },
        { index: 6, name: 'Osc B Level', value: 0.41, value_string: '41%', category: 'Oscillator' },
        { index: 7, name: 'Env 1 Attack', value: 0.08, value_string: '14 ms', category: 'Envelope' },
        { index: 8, name: 'Env 1 Decay', value: 0.44, value_string: '420 ms', category: 'Envelope' },
        { index: 9, name: 'Env 1 Sustain', value: 0.62, value_string: '62%', category: 'Envelope' },
        { index: 10, name: 'Env 1 Release', value: 0.36, value_string: '310 ms', category: 'Envelope' },
        { index: 11, name: 'Sub Level', value: 0.28, value_string: '28%', category: 'Oscillator' },
        { index: 12, name: 'Noise Level', value: 0.14, value_string: '14%', category: 'Oscillator' },
        { index: 13, name: 'Distortion Mix', value: 0.18, value_string: '18%', category: 'FX' },
        { index: 14, name: 'Chorus Mix', value: 0.25, value_string: '25%', category: 'FX' },
        { index: 15, name: 'Reverb Mix', value: 0.3, value_string: '30%', category: 'FX' },
      ],
    });

    addPlugin({
      plugin_index: 6,
      slot_index: -1,
      name: 'Sytrus',
      color: '#2563eb',
      preset_count: 240,
      preset_index: 32,
      params: [
        { index: 0, name: 'Volume', value: 0.78, value_string: '-1.9 dB', category: 'Output' },
        { index: 1, name: 'Filter Cutoff', value: 0.61, value_string: '2.8 kHz', category: 'Filter' },
        { index: 2, name: 'Filter Resonance', value: 0.18, value_string: '18%', category: 'Filter' },
        { index: 3, name: 'FM Mod Amount', value: 0.32, value_string: '32%', category: 'Oscillator' },
        { index: 4, name: 'Warmth / Saturation', value: 0.44, value_string: '44%', category: 'Tone' },
        { index: 5, name: 'Attack', value: 0.05, value_string: '8 ms', category: 'Envelope' },
        { index: 6, name: 'Release', value: 0.52, value_string: '640 ms', category: 'Envelope' },
        { index: 7, name: 'Stereo Unison', value: 0.4, value_string: '40%', category: 'Stereo' },
      ],
    });

    addPlugin({
      plugin_index: 5,
      slot_index: -1,
      name: 'FLEX',
      color: '#0891b2',
      preset_count: 96,
      preset_index: 7,
      params: [
        { index: 0, name: 'Output Level', value: 0.82, value_string: '-1.2 dB', category: 'Output' },
        { index: 1, name: 'Filter Cutoff', value: 0.32, value_string: '420 Hz', category: 'Filter' },
        { index: 2, name: 'Filter Reso', value: 0.24, value_string: '24%', category: 'Filter' },
        { index: 3, name: 'Sub Boost', value: 0.68, value_string: '68%', category: 'Tone' },
        { index: 4, name: 'Drive / Grit', value: 0.26, value_string: '26%', category: 'FX' },
        { index: 5, name: 'Glide Time', value: 0.19, value_string: '45 ms', category: 'Pitch' },
      ],
    });

    addPlugin({
      plugin_index: 0,
      slot_index: 0,
      name: 'Fruity Parametric EQ 2',
      color: '#334155',
      preset_count: 18,
      preset_index: 2,
      params: [
        { index: 0, name: 'Band 1 Level (Sub)', value: 0.52, value_string: '+0.4 dB', category: 'EQ' },
        { index: 1, name: 'Band 2 Level (Bass)', value: 0.49, value_string: '-0.2 dB', category: 'EQ' },
        { index: 2, name: 'Band 3 Level (Low-Mid)', value: 0.44, value_string: '-1.2 dB', category: 'EQ' },
        { index: 3, name: 'Band 5 Level (Presence)', value: 0.54, value_string: '+0.8 dB', category: 'EQ' },
        { index: 4, name: 'Band 7 Level (Air)', value: 0.56, value_string: '+1.2 dB', category: 'EQ' },
      ],
    });

    addPlugin({
      plugin_index: 0,
      slot_index: 1,
      name: 'Fruity Limiter',
      color: '#dc2626',
      preset_count: 12,
      preset_index: 0,
      params: [
        { index: 0, name: 'Gain', value: 0.58, value_string: '+2.4 dB', category: 'Dynamics' },
        { index: 1, name: 'Ceiling', value: 0.96, value_string: '-0.3 dB', category: 'Dynamics' },
        { index: 2, name: 'Saturation', value: 0.12, value_string: '12%', category: 'Tone' },
        { index: 3, name: 'Attack', value: 0.15, value_string: '2.0 ms', category: 'Envelope' },
        { index: 4, name: 'Release', value: 0.35, value_string: '120 ms', category: 'Envelope' },
      ],
    });

    addPlugin({
      plugin_index: 8,
      slot_index: 0,
      name: 'Fruity Reverb 2',
      color: '#0d9488',
      preset_count: 24,
      preset_index: 5,
      params: [
        { index: 0, name: 'Decay', value: 0.62, value_string: '2.8 s', category: 'Space' },
        { index: 1, name: 'Pre-Delay', value: 0.2, value_string: '22 ms', category: 'Space' },
        { index: 2, name: 'High Cut', value: 0.68, value_string: '6.4 kHz', category: 'Filter' },
        { index: 3, name: 'Low Cut', value: 0.28, value_string: '220 Hz', category: 'Filter' },
        { index: 4, name: 'Wet Level', value: 1.0, value_string: '100%', category: 'Output' },
      ],
    });

    addPlugin({
      plugin_index: 6,
      slot_index: 0,
      name: 'Dolby Atmos Beam (Sim)',
      color: '#0ea5e9',
      preset_count: 16,
      preset_index: 1,
      params: [
        { index: 0, name: 'Object X', value: 0.55, value_string: '+0.10', category: 'Spatial' },
        { index: 1, name: 'Object Y', value: 0.65, value_string: '+0.30', category: 'Spatial' },
        { index: 2, name: 'Object Z', value: 0.35, value_string: '+0.35', category: 'Spatial' },
        { index: 3, name: 'Object Size', value: 0.2, value_string: '20%', category: 'Spatial' },
        { index: 4, name: 'Binaural Mode', value: 0.33, value_string: 'Near', category: 'Binaural' },
      ],
    });

    // Seed A minor chord progression + lead motif in Piano Roll (4 bars = 16 beats)
    const chords: Array<{ time: number; dur: number; notes: number[]; vel: number }> = [
      { time: 0, dur: 4, notes: [57, 60, 64, 67], vel: 0.78 }, // Am7
      { time: 4, dur: 4, notes: [53, 57, 60, 64], vel: 0.74 }, // Fmaj7
      { time: 8, dur: 4, notes: [55, 59, 62, 67], vel: 0.76 }, // G
      { time: 12, dur: 4, notes: [52, 55, 59, 62], vel: 0.72 }, // Em7
    ];
    this.pianoRollNotes = [];
    for (const c of chords) {
      for (const midi of c.notes) {
        this.pianoRollNotes.push({
          midi,
          number: midi,
          note_name: midiToName(midi),
          time: c.time,
          duration: c.dur,
          velocity: c.vel,
          pan: 0,
          color: 0,
        });
      }
    }
    const melody: Array<[number, number, number, number]> = [
      [72, 0.5, 0.5, 0.88],
      [71, 1.5, 0.5, 0.76],
      [69, 2.0, 1.0, 0.9],
      [67, 3.5, 0.5, 0.7],
      [69, 4.5, 1.0, 0.86],
      [72, 6.0, 0.75, 0.92],
      [74, 7.0, 1.0, 0.85],
      [76, 8.5, 1.0, 0.94],
      [74, 10.0, 0.5, 0.78],
      [72, 11.0, 1.0, 0.84],
      [71, 12.5, 1.5, 0.82],
      [69, 14.5, 1.5, 0.88],
    ];
    for (const [midi, time, duration, velocity] of melody) {
      this.pianoRollNotes.push({
        midi,
        number: midi,
        note_name: midiToName(midi),
        time,
        duration,
        velocity,
        pan: 0,
        color: 1,
      });
    }
  }

  private emit(type: StudioEvent['type'], data: Record<string, unknown>): void {
    this.eventSeq += 1;
    const evt: StudioEvent = {
      seq: this.eventSeq,
      type,
      timestamp: new Date().toISOString(),
      data,
    };
    for (const listener of this.listeners) {
      listener(evt);
    }
  }

  async connect(): Promise<boolean> {
    this.emit('bridge.initialized', { mode: 'simulator', project_title: this.projectTitle });
    return true;
  }

  async disconnect(): Promise<void> {
    // no-op
  }

  async handshake(): Promise<{ ok: boolean; capabilities?: BridgeCapabilities }> {
    return { ok: true, capabilities: await this.getCapabilities() };
  }

  async getCapabilities(): Promise<BridgeCapabilities> {
    return {
      protocol_version: '2.0-sim',
      fl_version: 'FL Studio Simulator 2026',
      project_title: this.projectTitle,
      mode: 'simulator',
      live_connected: false,
      reason: 'Running in stateful Simulator mode (no live FL Studio controller handshake detected).',
      supports_queue: true,
      supports_batch: true,
      supports_events: true,
      supports_step_params: true,
      supports_pattern_clone: true,
      supports_pattern_select: true,
      supports_pattern_length: true,
      supports_mixer_routing: true,
      supports_peak_meters: true,
      supports_plugin_loading: false,
      supports_playlist_clip_editing: false,
      supports_stem_rendering: false,
      supports_live_audio_buffers: false,
      actions: [
        'system.ping', 'system.getCapabilities', 'batch.execute',
        'transport.start', 'transport.stop', 'transport.record', 'transport.getStatus',
        'transport.setPosition', 'transport.getLength', 'transport.setLoopMode', 'transport.setPlaybackSpeed',
        'mixer.getTrackCount', 'mixer.getTrackInfo', 'mixer.getAllTracks',
        'mixer.setTrackVolume', 'mixer.setTrackPan', 'mixer.muteTrack', 'mixer.soloTrack',
        'mixer.armTrack', 'mixer.setTrackName', 'mixer.setTrackColor', 'mixer.setStereoSep',
        'mixer.getRouting', 'mixer.setRouting', 'mixer.getPeakMeters', 'mixer.getPluginSlots',
        'channels.getCount', 'channels.getInfo', 'channels.getAll', 'channels.getSelected',
        'channels.select', 'channels.selectOne', 'channels.triggerNote', 'channels.setVolume',
        'channels.setPan', 'channels.mute', 'channels.solo', 'channels.setName', 'channels.setColor',
        'channels.routeToMixer', 'channels.getGridBit', 'channels.setGridBit',
        'channels.getStepSequence', 'channels.setStepSequence', 'channels.getStepParam',
        'channels.setStepParam', 'channels.getFullStepGrid',
        'plugins.isValid', 'plugins.getName', 'plugins.getParamCount', 'plugins.getParams',
        'plugins.getParamValue', 'plugins.setParamValue', 'plugins.getPresetCount',
        'plugins.nextPreset', 'plugins.prevPreset', 'plugins.getColor',
        'patterns.getAll', 'patterns.set', 'patterns.clone', 'patterns.select',
        'patterns.getCurrent', 'patterns.getLength', 'playlist.getTracks', 'playlist.setTrack',
      ],
    };
  }

  getStatus(): BridgeStatus {
    return {
      connected: true,
      mode: 'simulator',
      live_connected: false,
      port_name: 'Internal Stateful Simulator',
      available_ports: ['Internal Stateful Simulator'],
      hardware_dir: 'simulator://hardware',
      scripts_dir: 'simulator://piano-roll',
      queue_dir: 'simulator://queue',
      protocol_version: '2.0-sim',
      fl_version: 'FL Studio Simulator 2026',
      project_title: this.projectTitle,
      last_handshake_at: new Date().toISOString(),
      error: null,
    };
  }

  async sendCommand(action: string, params: Record<string, unknown> = {}): Promise<BridgeCommandResult> {
    const request_id = `sim_${crypto.randomUUID().slice(0, 8)}`;
    try {
      const result = this.dispatch(action, params);
      if ('error' in result && Object.keys(result).length === 1) {
        return { success: false, request_id, error: String(result.error) };
      }
      return { success: true, request_id, ...result };
    } catch (err) {
      return {
        success: false,
        request_id,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async executeBatch(
    commands: Array<{ action: string; params?: Record<string, unknown> }>,
    stopOnError = false
  ): Promise<BridgeCommandResult> {
    return this.sendCommand('batch.execute', { commands, stop_on_error: stopOnError });
  }

  private currentPat(): PatternInfo {
    const found = this.patterns.find((p) => p.index === this.currentPattern) ?? this.patterns[0];
    if (!found) throw new Error('No patterns available in simulator');
    return found;
  }

  private pluginKey(index: number, slotIndex = -1): string {
    return slotIndex >= 0 ? `mx:${index}:${slotIndex}` : `ch:${index}`;
  }

  private formatPos(): string {
    const beatsPerSec = this.tempo / 60;
    const totalBeats = this.positionSeconds * beatsPerSec;
    const bar = Math.floor(totalBeats / 4) + 1;
    const step = Math.floor((totalBeats % 4) * 4) + 1;
    return `${bar}:${String(step).padStart(2, '0')}:00`;
  }

  private dispatch(action: string, params: Record<string, unknown>): Record<string, unknown> {
    switch (action) {
      case 'system.ping':
        return {
          pong: true,
          protocol_version: '2.0-sim',
          fl_version: 'FL Studio Simulator 2026',
          project_title: this.projectTitle,
          tempo: this.tempo,
          echo: params.echo ?? null,
        };
      case 'system.getCapabilities':
        return {
          protocol_version: '2.0-sim',
          fl_version: 'FL Studio Simulator 2026',
          project_title: this.projectTitle,
          mode: 'simulator',
          supports_queue: true,
          supports_batch: true,
          supports_events: true,
          supports_step_params: true,
          supports_pattern_clone: true,
          supports_pattern_select: true,
          supports_pattern_length: true,
          supports_mixer_routing: true,
          supports_peak_meters: true,
        };
      case 'batch.execute': {
        const commands = (params.commands as Array<{ action: string; params?: Record<string, unknown> }>) ?? [];
        const stopOnError = Boolean(params.stop_on_error);
        const results: Array<Record<string, unknown>> = [];
        let errors = 0;
        for (let i = 0; i < commands.length; i++) {
          const item = commands[i];
          if (!item) continue;
          const res = this.dispatch(item.action, item.params ?? {});
          const ok = !('error' in res && Object.keys(res).length === 1);
          if (!ok) errors += 1;
          results.push({ index: i, action: item.action, success: ok, result: res });
          if (!ok && stopOnError) break;
        }
        return { executed: results.length, errors, results };
      }

      // ---- Transport ----
      case 'transport.start':
        this.isPlaying = !this.isPlaying;
        this.emit('transport.changed', { is_playing: this.isPlaying });
        return { is_playing: this.isPlaying };
      case 'transport.stop':
        this.isPlaying = false;
        this.positionSeconds = 0;
        this.emit('transport.changed', { is_playing: false, stopped: true });
        return { stopped: true };
      case 'transport.record':
        this.isRecording = !this.isRecording;
        this.emit('transport.changed', { is_recording: this.isRecording });
        return { is_recording: this.isRecording };
      case 'transport.getStatus':
        return {
          is_playing: this.isPlaying,
          is_recording: this.isRecording,
          position: this.formatPos(),
          loop_mode: this.loopMode,
          tempo: this.tempo,
          playback_speed: this.playbackSpeed,
        };
      case 'transport.setPosition': {
        const pos = Number(params.position ?? 0);
        const mode = Number(params.mode ?? 2);
        if (mode === 0) this.positionSeconds = pos * 180;
        else if (mode === 1) this.positionSeconds = pos / 1000;
        else if (mode === 2) this.positionSeconds = pos;
        else this.positionSeconds = pos / (this.ppq * (this.tempo / 60));
        return { position: this.formatPos() };
      }
      case 'transport.getLength':
        return { ticks: 16 * 4 * this.ppq, seconds: 120, milliseconds: 120000 };
      case 'transport.setLoopMode':
        this.loopMode = String(params.mode ?? 'pattern').toLowerCase() === 'song' ? 'song' : 'pattern';
        this.emit('transport.changed', { loop_mode: this.loopMode });
        return { mode: this.loopMode };
      case 'transport.setPlaybackSpeed':
        this.playbackSpeed = Math.max(0.25, Math.min(4.0, Number(params.speed ?? 1)));
        return { speed: this.playbackSpeed };

      // ---- Mixer ----
      case 'mixer.getTrackCount':
        return { count: this.mixerTracks.length };
      case 'mixer.getTrackInfo': {
        const idx = Number(params.track ?? 0);
        const tr = this.mixerTracks.find((t) => t.index === idx);
        if (!tr) return { error: `Mixer track ${idx} not found` };
        return { ...tr, slots: this.getSlotsForTrack(idx) };
      }
      case 'mixer.getAllTracks':
        return {
          tracks: this.mixerTracks.map((t) => ({
            ...t,
            slots: this.getSlotsForTrack(t.index),
          })),
        };
      case 'mixer.setTrackVolume': {
        const idx = Number(params.track ?? 0);
        const tr = this.mixerTracks.find((t) => t.index === idx);
        if (!tr) return { error: `Mixer track ${idx} not found` };
        tr.volume = Math.max(0, Math.min(1.25, Number(params.volume ?? 0.8)));
        tr.volume_db = volumeToDb(tr.volume);
        this.emit('mixer.changed', { track: idx, field: 'volume', value: tr.volume });
        return { volume: tr.volume, volume_db: tr.volume_db };
      }
      case 'mixer.setTrackPan': {
        const idx = Number(params.track ?? 0);
        const tr = this.mixerTracks.find((t) => t.index === idx);
        if (!tr) return { error: `Mixer track ${idx} not found` };
        tr.pan = Math.max(-1, Math.min(1, Number(params.pan ?? 0)));
        this.emit('mixer.changed', { track: idx, field: 'pan', value: tr.pan });
        return { pan: tr.pan };
      }
      case 'mixer.muteTrack': {
        const idx = Number(params.track ?? 0);
        const tr = this.mixerTracks.find((t) => t.index === idx);
        if (!tr) return { error: `Mixer track ${idx} not found` };
        tr.is_muted = params.muted === null || params.muted === undefined ? !tr.is_muted : Boolean(params.muted);
        this.emit('mixer.changed', { track: idx, field: 'muted', value: tr.is_muted });
        return { is_muted: tr.is_muted, track_name: tr.name };
      }
      case 'mixer.soloTrack': {
        const idx = Number(params.track ?? 0);
        const tr = this.mixerTracks.find((t) => t.index === idx);
        if (!tr) return { error: `Mixer track ${idx} not found` };
        tr.is_solo = params.solo === null || params.solo === undefined ? !tr.is_solo : Boolean(params.solo);
        this.emit('mixer.changed', { track: idx, field: 'solo', value: tr.is_solo });
        return { is_solo: tr.is_solo, track_name: tr.name };
      }
      case 'mixer.armTrack': {
        const idx = Number(params.track ?? 0);
        const tr = this.mixerTracks.find((t) => t.index === idx);
        if (!tr) return { error: `Mixer track ${idx} not found` };
        tr.is_armed = !tr.is_armed;
        return { is_armed: tr.is_armed, track_name: tr.name };
      }
      case 'mixer.setTrackName': {
        const idx = Number(params.track ?? 0);
        const tr = this.mixerTracks.find((t) => t.index === idx);
        if (!tr) return { error: `Mixer track ${idx} not found` };
        tr.name = String(params.name ?? '');
        return { name: tr.name };
      }
      case 'mixer.setTrackColor': {
        const idx = Number(params.track ?? 0);
        const tr = this.mixerTracks.find((t) => t.index === idx);
        if (!tr) return { error: `Mixer track ${idx} not found` };
        const r = Number(params.r ?? 0);
        const g = Number(params.g ?? 0);
        const b = Number(params.b ?? 0);
        tr.color = rgbToHex(r, g, b);
        return { color: `RGB(${r}, ${g}, ${b})` };
      }
      case 'mixer.setStereoSep': {
        const idx = Number(params.track ?? 0);
        const tr = this.mixerTracks.find((t) => t.index === idx);
        if (!tr) return { error: `Mixer track ${idx} not found` };
        tr.stereo_separation = Math.max(-1, Math.min(1, Number(params.separation ?? 0)));
        return { separation: tr.stereo_separation };
      }
      case 'mixer.getRouting':
        return { edges: this.routing.map((e) => ({ ...e })) };
      case 'mixer.setRouting': {
        const source = Number(params.source ?? 1);
        const dest = Number(params.dest ?? 0);
        const active = Boolean(params.active ?? true);
        const level = Number(params.level ?? 1.0);
        const existing = this.routing.find((e) => e.source === source && e.dest === dest);
        if (existing) {
          existing.active = active;
          existing.level = level;
        } else if (active) {
          this.routing.push({ source, dest, active, level });
        }
        this.emit('mixer.changed', { track: source, field: 'routing', dest, active, level });
        return { source, dest, active, level };
      }
      case 'mixer.getPeakMeters': {
        this.meterTick += 1;
        const meters = this.mixerTracks.map((t) => {
          const factor = this.isPlaying && !t.is_muted ? 0.55 + 0.35 * Math.abs(Math.sin(this.meterTick * 0.7 + t.index * 1.3)) : 0.02 + 0.015 * Math.abs(Math.sin(this.meterTick + t.index));
          const base = Math.min(1.05, t.volume * factor);
          return {
            track: t.index,
            left: Number(Math.max(0, base * (1 - Math.max(0, t.pan) * 0.5)).toFixed(4)),
            right: Number(Math.max(0, base * (1 - Math.max(0, -t.pan) * 0.5)).toFixed(4)),
            peak: Number(base.toFixed(4)),
          };
        });
        return { meters };
      }
      case 'mixer.getPluginSlots': {
        const track = Number(params.track ?? 0);
        return { track, slots: this.getSlotsForTrack(track) };
      }

      // ---- Channels ----
      case 'channels.getCount':
        return { count: this.channels.length };
      case 'channels.getInfo': {
        const idx = Number(params.index ?? 0);
        const ch = this.channels.find((c) => c.index === idx);
        if (!ch) return { error: `Channel ${idx} not found` };
        return { ...ch };
      }
      case 'channels.getAll':
        return { channels: this.channels.map((c) => ({ ...c })) };
      case 'channels.getSelected': {
        const ch = this.channels.find((c) => c.is_selected) ?? null;
        return { channel: ch ? { ...ch } : null };
      }
      case 'channels.select': {
        const idx = Number(params.index ?? 0);
        const ch = this.channels.find((c) => c.index === idx);
        if (!ch) return { error: `Channel ${idx} not found` };
        ch.is_selected = Boolean(params.select ?? true);
        this.emit('channel.selected', { index: idx, selected: ch.is_selected });
        return { selected: ch.is_selected, channel_name: ch.name };
      }
      case 'channels.selectOne': {
        const idx = Number(params.index ?? 0);
        let found: ChannelInfo | undefined;
        for (const ch of this.channels) {
          ch.is_selected = ch.index === idx;
          if (ch.is_selected) found = ch;
        }
        if (!found) return { error: `Channel ${idx} not found` };
        this.emit('channel.selected', { index: idx, exclusive: true });
        return { channel_name: found.name };
      }
      case 'channels.triggerNote':
        return {
          triggered: true,
          note: Number(params.note ?? 60),
          velocity: Number(params.velocity ?? 100),
          simulated: true,
        };
      case 'channels.setVolume': {
        const idx = Number(params.index ?? 0);
        const ch = this.channels.find((c) => c.index === idx);
        if (!ch) return { error: `Channel ${idx} not found` };
        ch.volume = Math.max(0, Math.min(1, Number(params.volume ?? 0.8)));
        return { volume: ch.volume, channel_name: ch.name };
      }
      case 'channels.setPan': {
        const idx = Number(params.index ?? 0);
        const ch = this.channels.find((c) => c.index === idx);
        if (!ch) return { error: `Channel ${idx} not found` };
        ch.pan = Math.max(-1, Math.min(1, Number(params.pan ?? 0)));
        return { pan: ch.pan, channel_name: ch.name };
      }
      case 'channels.mute': {
        const idx = Number(params.index ?? 0);
        const ch = this.channels.find((c) => c.index === idx);
        if (!ch) return { error: `Channel ${idx} not found` };
        ch.is_muted = params.muted === null || params.muted === undefined ? !ch.is_muted : Boolean(params.muted);
        return { is_muted: ch.is_muted, channel_name: ch.name };
      }
      case 'channels.solo': {
        const idx = Number(params.index ?? 0);
        const ch = this.channels.find((c) => c.index === idx);
        if (!ch) return { error: `Channel ${idx} not found` };
        ch.is_solo = params.solo === null || params.solo === undefined ? !ch.is_solo : Boolean(params.solo);
        return { is_solo: ch.is_solo, channel_name: ch.name };
      }
      case 'channels.setName': {
        const idx = Number(params.index ?? 0);
        const ch = this.channels.find((c) => c.index === idx);
        if (!ch) return { error: `Channel ${idx} not found` };
        ch.name = String(params.name ?? '');
        return { name: ch.name };
      }
      case 'channels.setColor': {
        const idx = Number(params.index ?? 0);
        const ch = this.channels.find((c) => c.index === idx);
        if (!ch) return { error: `Channel ${idx} not found` };
        const r = Number(params.r ?? 0);
        const g = Number(params.g ?? 0);
        const b = Number(params.b ?? 0);
        ch.color = rgbToHex(r, g, b);
        return { color: `RGB(${r}, ${g}, ${b})` };
      }
      case 'channels.routeToMixer': {
        const channel_index = Number(params.channel_index ?? 0);
        const mixer_track = Number(params.mixer_track ?? 0);
        const ch = this.channels.find((c) => c.index === channel_index);
        if (!ch) return { error: `Channel ${channel_index} not found` };
        ch.target_fx_track = mixer_track;
        return { channel_name: ch.name, mixer_track };
      }

      // ---- Step Sequencer ----
      case 'channels.getGridBit': {
        const ch = Number(params.channel ?? 0);
        const pos = Number(params.position ?? 0);
        const row = this.currentPat().grid.find((r) => r.channel === ch);
        return { value: Boolean(row?.steps[pos]) };
      }
      case 'channels.setGridBit': {
        const ch = Number(params.channel ?? 0);
        const pos = Number(params.position ?? 0);
        const val = Boolean(params.value ?? false);
        const pat = this.currentPat();
        const row = pat.grid.find((r) => r.channel === ch);
        if (!row) return { error: `Channel ${ch} not found` };
        row.steps[pos] = val;
        if (val && !row.velocities[pos]) row.velocities[pos] = 100;
        if (!val) row.velocities[pos] = 0;
        this.emit('pattern.changed', { index: pat.index, channel: ch, step: pos, value: val });
        return { value: val, channel_name: row.name };
      }
      case 'channels.getStepSequence': {
        const ch = Number(params.channel ?? 0);
        const steps = Number(params.steps ?? 16);
        const row = this.currentPat().grid.find((r) => r.channel === ch);
        const seq = Array.from({ length: steps }, (_, i) => Boolean(row?.steps[i]));
        return { sequence: seq };
      }
      case 'channels.setStepSequence': {
        const ch = Number(params.channel ?? 0);
        const pattern = Array.isArray(params.pattern) ? params.pattern.map(Boolean) : [];
        const pat = this.currentPat();
        const row = pat.grid.find((r) => r.channel === ch);
        if (!row) return { error: `Channel ${ch} not found` };
        row.steps = pattern;
        row.velocities = pattern.map((active, i) => (active ? row.velocities[i] || 100 : 0));
        this.emit('pattern.changed', { index: pat.index, channel: ch });
        return {
          active_steps: pattern.filter(Boolean).length,
          total_steps: pattern.length,
          channel_name: row.name,
        };
      }
      case 'channels.getStepParam': {
        const ch = Number(params.channel ?? 0);
        const step = Number(params.step ?? 0);
        const paramName = String(params.param ?? 'velocity') as keyof StepParams;
        const key = `${this.currentPattern}:${ch}:${step}`;
        const existing = this.stepParams.get(key) ?? {
          pitch: 60,
          velocity: this.currentPat().grid.find((r) => r.channel === ch)?.velocities[step] ?? 100,
          release: 64,
          fine_pitch: 120,
          pan: 64,
          mod_x: 128,
          mod_y: 128,
          shift: 0,
        };
        return { channel: ch, step, param: paramName, value: existing[paramName] ?? 0 };
      }
      case 'channels.setStepParam': {
        const ch = Number(params.channel ?? 0);
        const step = Number(params.step ?? 0);
        const paramName = String(params.param ?? 'velocity') as keyof StepParams;
        const value = Number(params.value ?? 100);
        const key = `${this.currentPattern}:${ch}:${step}`;
        const existing: StepParams = this.stepParams.get(key) ?? {
          pitch: 60,
          velocity: 100,
          release: 64,
          fine_pitch: 120,
          pan: 64,
          mod_x: 128,
          mod_y: 128,
          shift: 0,
        };
        existing[paramName] = value;
        this.stepParams.set(key, existing);
        if (paramName === 'velocity') {
          const row = this.currentPat().grid.find((r) => r.channel === ch);
          if (row) row.velocities[step] = value;
        }
        return { channel: ch, step, param: paramName, value };
      }
      case 'channels.getFullStepGrid': {
        const steps = Number(params.steps ?? 16);
        const pat = this.currentPat();
        return {
          steps,
          pattern: pat.index,
          grid: pat.grid.map((r) => ({
            channel: r.channel,
            name: r.name,
            steps: Array.from({ length: steps }, (_, i) => Boolean(r.steps[i])),
            velocities: Array.from({ length: steps }, (_, i) => r.velocities[i] ?? 0),
          })),
        };
      }

      // ---- Plugins ----
      case 'plugins.isValid': {
        const key = this.pluginKey(Number(params.index ?? 0), Number(params.slot_index ?? -1));
        return { valid: this.plugins.has(key) };
      }
      case 'plugins.getName': {
        const key = this.pluginKey(Number(params.index ?? 0), Number(params.slot_index ?? -1));
        return { name: this.plugins.get(key)?.name ?? '' };
      }
      case 'plugins.getParamCount': {
        const key = this.pluginKey(Number(params.index ?? 0), Number(params.slot_index ?? -1));
        return { count: this.plugins.get(key)?.params.length ?? 0 };
      }
      case 'plugins.getParams': {
        const key = this.pluginKey(Number(params.index ?? 0), Number(params.slot_index ?? -1));
        const max = Number(params.max_params ?? 50);
        const plugin = this.plugins.get(key);
        if (!plugin) return { params: [], total_count: 0 };
        return { params: plugin.params.slice(0, max), total_count: plugin.params.length };
      }
      case 'plugins.getParamValue': {
        const key = this.pluginKey(Number(params.plugin_index ?? 0), Number(params.slot_index ?? -1));
        const plugin = this.plugins.get(key);
        const p = plugin?.params.find((x) => x.index === Number(params.param_index ?? 0));
        if (!p) return { error: `Parameter not found for ${key}` };
        return { ...p };
      }
      case 'plugins.setParamValue': {
        const key = this.pluginKey(Number(params.plugin_index ?? 0), Number(params.slot_index ?? -1));
        const plugin = this.plugins.get(key);
        const p = plugin?.params.find((x) => x.index === Number(params.param_index ?? 0));
        if (!p) return { error: `Parameter not found for ${key}` };
        p.value = Number(Math.max(0, Math.min(1, Number(params.value ?? 0))).toFixed(4));
        p.value_string = `${Math.round(p.value * 100)}%`;
        this.emit('plugin.changed', { target_key: key, param_index: p.index, value: p.value });
        return { name: p.name, value: p.value, value_string: p.value_string };
      }
      case 'plugins.getPresetCount': {
        const key = this.pluginKey(Number(params.index ?? 0), Number(params.slot_index ?? -1));
        return { count: this.plugins.get(key)?.preset_count ?? 0 };
      }
      case 'plugins.nextPreset': {
        const key = this.pluginKey(Number(params.index ?? 0), Number(params.slot_index ?? -1));
        const plugin = this.plugins.get(key);
        if (!plugin) return { error: `No plugin at ${key}` };
        plugin.preset_index = (plugin.preset_index + 1) % Math.max(1, plugin.preset_count);
        return { plugin_name: plugin.name, preset_index: plugin.preset_index };
      }
      case 'plugins.prevPreset': {
        const key = this.pluginKey(Number(params.index ?? 0), Number(params.slot_index ?? -1));
        const plugin = this.plugins.get(key);
        if (!plugin) return { error: `No plugin at ${key}` };
        plugin.preset_index = (plugin.preset_index - 1 + plugin.preset_count) % Math.max(1, plugin.preset_count);
        return { plugin_name: plugin.name, preset_index: plugin.preset_index };
      }
      case 'plugins.getColor': {
        const key = this.pluginKey(Number(params.index ?? 0), Number(params.slot_index ?? -1));
        return { color: this.plugins.get(key)?.color ?? '#475569' };
      }

      // ---- Patterns & Playlist ----
      case 'patterns.getAll':
        return {
          current: this.currentPattern,
          patterns: this.patterns.map((p) => ({
            index: p.index,
            name: p.name,
            color: p.color,
            length_steps: p.length_steps,
            is_current: p.index === this.currentPattern,
          })),
        };
      case 'patterns.set': {
        const idx = Number(params.index ?? 1);
        const pat = this.patterns.find((p) => p.index === idx);
        if (!pat) return { error: `Pattern ${idx} not found` };
        pat.name = String(params.name ?? pat.name);
        if (params.r !== undefined) {
          pat.color = rgbToHex(Number(params.r), Number(params.g ?? 0), Number(params.b ?? 0));
        }
        this.emit('pattern.changed', { index: idx, name: pat.name });
        return { index: idx, name: pat.name, color: pat.color };
      }
      case 'patterns.clone': {
        const srcIdx = Number(params.index ?? this.currentPattern);
        const src = this.patterns.find((p) => p.index === srcIdx);
        if (!src) return { error: `Pattern ${srcIdx} not found` };
        const nextIdx = Math.max(...this.patterns.map((p) => p.index), 0) + 1;
        const cloned: PatternInfo = {
          index: nextIdx,
          name: String(params.name ?? `${src.name} (Var)`),
          color: src.color,
          length_steps: src.length_steps,
          is_current: true,
          grid: src.grid.map((r) => ({
            channel: r.channel,
            name: r.name,
            steps: [...r.steps],
            velocities: [...r.velocities],
          })),
        };
        for (const p of this.patterns) p.is_current = false;
        this.patterns.push(cloned);
        this.currentPattern = nextIdx;
        this.emit('pattern.changed', { action: 'clone', source: srcIdx, index: nextIdx });
        return { source_index: srcIdx, new_index: nextIdx, name: cloned.name };
      }
      case 'patterns.select': {
        const idx = Number(params.index ?? 1);
        const target = this.patterns.find((p) => p.index === idx);
        if (!target) return { error: `Pattern ${idx} not found` };
        for (const p of this.patterns) p.is_current = p.index === idx;
        this.currentPattern = idx;
        this.emit('pattern.changed', { action: 'select', index: idx });
        return { index: idx, name: target.name };
      }
      case 'patterns.getCurrent': {
        const pat = this.currentPat();
        return { index: pat.index, name: pat.name, color: pat.color, length_steps: pat.length_steps };
      }
      case 'patterns.getLength': {
        const idx = Number(params.index ?? this.currentPattern);
        const pat = this.patterns.find((p) => p.index === idx);
        return { index: idx, length_steps: pat?.length_steps ?? 16 };
      }
      case 'playlist.getTracks':
        return { tracks: this.playlistTracks.map((t) => ({ ...t })) };
      case 'playlist.setTrack': {
        const idx = Number(params.index ?? 1);
        const tr = this.playlistTracks.find((t) => t.index === idx);
        const color = rgbToHex(Number(params.r ?? 100), Number(params.g ?? 120), Number(params.b ?? 200));
        if (tr) {
          tr.name = String(params.name ?? tr.name);
          tr.color = color;
        } else {
          this.playlistTracks.push({ index: idx, name: String(params.name ?? `Track ${idx}`), color });
        }
        return { index: idx, name: String(params.name ?? '') };
      }
      default:
        return { error: `Unknown action: ${action}` };
    }
  }

  private getSlotsForTrack(trackIndex: number) {
    const slots = [];
    for (const plugin of this.plugins.values()) {
      if (plugin.slot_index >= 0 && plugin.plugin_index === trackIndex) {
        slots.push({
          slot: plugin.slot_index,
          valid: true,
          name: plugin.name,
          param_count: plugin.params.length,
          color: plugin.color,
          preset_count: plugin.preset_count,
          preset_index: plugin.preset_index,
        });
      }
    }
    return slots.sort((a, b) => a.slot - b.slot);
  }

  getAllPlugins(): PluginInfo[] {
    return Array.from(this.plugins.values()).map((p) => ({
      ...p,
      params: p.params.map((x) => ({ ...x })),
    }));
  }

  getAllPatternsFull(): PatternInfo[] {
    return this.patterns.map((p) => ({
      ...p,
      is_current: p.index === this.currentPattern,
      grid: p.grid.map((r) => ({ ...r, steps: [...r.steps], velocities: [...r.velocities] })),
    }));
  }

  async executePianoRoll(operations: PianoRollOperation[]): Promise<PianoRollExecutionResult> {
    const request_id = `pr_sim_${crypto.randomUUID().slice(0, 8)}`;
    let notes_added = 0;
    let notes_deleted = 0;

    for (const op of operations) {
      if (op.action === 'clear') {
        notes_deleted += this.pianoRollNotes.length;
        this.pianoRollNotes = [];
      } else if (op.action === 'replace_notes') {
        notes_deleted += this.pianoRollNotes.length;
        this.pianoRollNotes = [];
        for (const n of op.notes ?? []) {
          this.pianoRollNotes.push(this.normalizeNote(n, 0, 1));
          notes_added += 1;
        }
      } else if (op.action === 'add_notes') {
        for (const n of op.notes ?? []) {
          this.pianoRollNotes.push(this.normalizeNote(n, 0, 1));
          notes_added += 1;
        }
      } else if (op.action === 'add_chord') {
        for (const n of op.notes ?? []) {
          this.pianoRollNotes.push(
            this.normalizeNote(n, op.time ?? 0, op.duration ?? 1)
          );
          notes_added += 1;
        }
      } else if (op.action === 'delete_notes') {
        for (const target of op.notes ?? []) {
          const before = this.pianoRollNotes.length;
          this.pianoRollNotes = this.pianoRollNotes.filter(
            (existing) =>
              !(existing.midi === target.midi && Math.abs(existing.time - (target.time ?? 0)) < 0.05)
          );
          notes_deleted += before - this.pianoRollNotes.length;
        }
      }
    }

    const state = await this.getPianoRollState();
    this.emit('piano_roll.changed', {
      request_id,
      notes_added,
      notes_deleted,
      note_count: state?.noteCount ?? 0,
    });
    return {
      success: true,
      request_id,
      queued: true,
      triggered: true,
      verified: true,
      status_message: `Verified in simulator (${request_id}): +${notes_added}/-${notes_deleted} notes, total ${state?.noteCount ?? 0}.`,
      notes_added,
      notes_deleted,
      note_count: state?.noteCount ?? 0,
      state_hash: state?.state_hash,
      mismatches: [],
      state,
    };
  }

  private normalizeNote(
    n: Partial<PianoRollNote> & { midi: number; offset?: number },
    baseTime: number,
    baseDuration: number
  ): PianoRollNote {
    const midi = Math.max(0, Math.min(127, Math.round(n.midi)));
    return {
      midi,
      number: midi,
      note_name: midiToName(midi),
      time: Number((n.time ?? baseTime + (n.offset ?? 0)).toFixed(6)),
      duration: Number(Math.max(0.0625, n.duration ?? baseDuration).toFixed(6)),
      velocity: Number(Math.max(0, Math.min(1, n.velocity ?? 0.8)).toFixed(4)),
      pan: n.pan ?? 0,
      color: n.color ?? 0,
      slide: Boolean(n.slide),
      porta: Boolean(n.porta),
      selected: Boolean(n.selected),
      muted: Boolean(n.muted),
    };
  }

  async getPianoRollState(): Promise<PianoRollState> {
    const notes = this.pianoRollNotes.map((n) => ({ ...n }));
    return {
      ppq: this.ppq,
      noteCount: notes.length,
      state_hash: hashNotes(notes),
      timestamp: Date.now() / 1000,
      notes,
    };
  }

  async clearPianoRollQueue(): Promise<void> {
    // no-op
  }

  async triggerPianoRollScript(): Promise<{ triggered: boolean; message: string }> {
    return { triggered: true, message: 'Simulator executes Piano Roll operations immediately.' };
  }

  getPianoRollInfo(): Record<string, unknown> {
    return {
      platform: process.platform,
      mode: 'simulator',
      auto_trigger_supported: true,
      trigger_keystroke: 'instant (simulator)',
      scripts_dir: 'simulator://piano-roll',
      note_count: this.pianoRollNotes.length,
    };
  }

  onEvent(listener: BridgeEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

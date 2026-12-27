export type WorkspaceId =
  | 'dashboard'
  | 'pattern-lab'
  | 'piano-roll'
  | 'mixer'
  | 'sound-design'
  | 'arrangement'
  | 'spatial-renderer'
  | 'samples';

export interface TransportData {
  is_playing: boolean;
  is_recording: boolean;
  position: string;
  loop_mode: 'pattern' | 'song';
  tempo: number;
  playback_speed: number;
}

export interface ChannelData {
  index: number;
  name: string;
  color: string;
  volume: number;
  pan: number;
  pitch: number;
  is_muted: boolean;
  is_solo: boolean;
  is_selected: boolean;
  target_fx_track: number;
  role?: string;
  plugin_name?: string;
}

export interface PatternRowData {
  channel: number;
  name: string;
  steps: boolean[];
  velocities: number[];
  shifts?: number[];
}

export interface PatternData {
  index: number;
  name: string;
  color: string;
  length_steps: number;
  is_current: boolean;
  grid: PatternRowData[];
}

export interface MixerSlotData {
  slot: number;
  valid: boolean;
  name: string;
  param_count: number;
  color: string;
}

export interface MixerTrackData {
  index: number;
  name: string;
  volume: number;
  volume_db: number;
  pan: number;
  stereo_separation: number;
  is_muted: boolean;
  is_solo: boolean;
  is_armed: boolean;
  color: string;
  peak_left?: number;
  peak_right?: number;
  peak?: number;
  slots?: MixerSlotData[];
}

export interface RoutingEdgeData {
  source: number;
  dest: number;
  level: number;
  active: boolean;
}

export interface NoteData {
  midi: number;
  note_name?: string;
  time: number;
  duration: number;
  velocity: number;
  color?: number;
  muted?: boolean;
  selected?: boolean;
}

export interface PluginParamData {
  index: number;
  name: string;
  value: number;
  value_string: string;
  category?: string;
}

export interface PluginData {
  target_key: string;
  plugin_index: number;
  slot_index: number;
  name: string;
  color: string;
  param_count: number;
  preset_count: number;
  preset_index: number;
  params: PluginParamData[];
}

export interface PluginSnapshotData {
  id: string;
  plugin_name: string;
  target_key: string;
  name: string;
  params: Array<{ index: number; name: string; value: number; value_string: string }>;
  created_at: string;
}

export interface LockData {
  id: string;
  target_type: string;
  target_id: string;
  reason?: string;
  created_at: string;
}

export interface ChangePlanData {
  id: string;
  title: string;
  description?: string;
  status: 'draft' | 'approved' | 'applied' | 'rolled_back' | 'failed' | 'conflict';
  operations: Array<{
    id: string;
    kind: string;
    target_label: string;
    before_summary?: string;
    after_summary?: string;
  }>;
  conflicts: Array<{ op_id: string; lock_id: string; reason: string }>;
  verification?: { verified: boolean; mismatches: string[] } | null;
  created_at: string;
}

export interface SnapshotSummary {
  id: string;
  name: string;
  scope: string;
  revision: number;
  created_at: string;
}

export interface TaskData {
  task_id: string;
  kind: string;
  status: 'working' | 'input_required' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  message: string;
  result?: Record<string, unknown> | null;
  updated_at: string;
}

export interface SampleData {
  id: string;
  path: string;
  name: string;
  sha256: string;
  duration_sec: number;
  sample_rate: number;
  channels: number;
  bpm?: number | null;
  key_sig?: string | null;
  peak_db: number;
  lufs: number;
  tags: string[];
  kit_group: string;
  waveform_peaks: number[];
  spectral_centroid: number;
}

export interface AudioAnalysisData {
  engine: string;
  name?: string;
  sampleRate: number;
  durationSec: number;
  integratedLufs: number;
  peakDb: number;
  truePeakDb: number;
  rmsDb: number;
  crestFactorDb: number;
  dynamicRangeDb: number;
  stereoCorrelation: number;
  stereoWidth: number;
  clippingSamples: number;
  spectralCentroidHz: number;
  dominantFreqHz: number;
  estimatedBpm?: number;
  estimatedKey?: string;
  bands: Array<{ name: string; lowHz: number; highHz: number; db: number }>;
  maskingWarnings: string[];
  recommendations: string[];
  waveformPeaks: number[];
}

export interface ArrangementSectionData {
  id: string;
  name: string;
  type: string;
  start_bar: number;
  bars: number;
  energy: number;
  color: string;
  pattern_indices: number[];
  active_channels: number[];
  notes?: string;
}

export interface ArrangementData {
  id: string;
  name: string;
  sections: ArrangementSectionData[];
  energy_curve: Array<{ bar: number; energy: number }>;
  updated_at?: string;
}

export interface VocalLayerSpecData {
  section: string;
  lead: boolean;
  doubles_lr: boolean;
  harmonies_high_low: boolean;
  adlibs: boolean;
  fx_throws: string;
}

export interface VocalDspData {
  sibilance_ratio_db: number;
  sibilance_risk: 'low' | 'moderate' | 'high';
  plosive_rumble_db: number;
  plosive_risk: 'low' | 'moderate' | 'high';
  mud_to_presence_db: number;
  active_ratio: number;
  silence_ratio: number;
  phrase_count: number;
  recommendations: string[];
}

export interface VocalMaskingData {
  overall_collision_count: number;
  summary: string;
  bands: Array<{
    name: string;
    lowHz: number;
    highHz: number;
    vocal_db: number;
    instrumental_db: number;
    margin_db: number;
    collision: boolean;
    recommendation: string;
  }>;
  recommendations: string[];
}

export interface GeminiAudioAuditData {
  gemini_used: boolean;
  model: string;
  focus: string;
  upload_mode?: 'inline' | 'files_api';
  fallback_reason?: string;
  vocal_dsp: VocalDspData | null;
  masking: VocalMaskingData | null;
  gemini_analysis: {
    summary: string;
    timbre_and_delivery: string;
    pitch_and_timing: string;
    sibilance_and_dynamics: string;
    masking_and_balance: string;
    section_timestamps: Array<{ start: string; end: string; label: string; notes: string }>;
    eq_and_chain_actions: string[];
    vocal_arrangement_ideas: string[];
  } | null;
}

export type SpatialMonitorLayout = '9.1.6' | '7.1.4' | '5.1.4' | '5.1' | '2.0' | 'binaural';
export type BinauralRenderMode = 'off' | 'near' | 'mid' | 'far';

export interface SpatialVstBindingData {
  target_key: string;
  plugin_name: string;
  plugin_index: number;
  slot_index: number;
  param_map: { x?: number; y?: number; z?: number; size?: number; binaural?: number };
}

export interface SpatialNodeData {
  id: string;
  channel_number: number;
  name: string;
  kind: 'bed_712' | 'object';
  group: 'Drums' | 'Bass' | 'Music' | 'Vocals' | 'FX' | 'Bed';
  color: string;
  mixer_track_index: number | null;
  x: number;
  y: number;
  z: number;
  size: number;
  gain_db: number;
  lfe_send: number;
  binaural_mode: BinauralRenderMode;
  muted: boolean;
  solo: boolean;
  sync_mode: 'mixer_sync' | 'vst3_panner' | 'stem_only';
  vst_binding?: SpatialVstBindingData | null;
  stem_path?: string | null;
  peak: number;
}

export interface SpatialLoudnessData {
  integrated_lkfs: number;
  short_term_lkfs: number;
  momentary_lkfs: number;
  true_peak_dbtp: number;
  lra_lu: number;
  target_lkfs: number;
  target_true_peak_dbtp: number;
  compliant: boolean;
  measured_at: string;
  source: 'offline_render' | 'estimated_telemetry';
}

export interface SpatialSpeakerMeterData {
  id: string;
  label: string;
  layer: 'floor' | 'height' | 'lfe' | 'ear';
  x: number;
  y: number;
  z: number;
  level: number;
  db: number;
  muted: boolean;
}

export interface SpatialSessionData {
  id: string;
  name: string;
  project_title: string;
  sample_rate: 48000;
  frame_rate: 24 | 25 | 30;
  monitor_layout: SpatialMonitorLayout;
  master_gain_db: number;
  dim_enabled: boolean;
  muted_arrays: { floor: boolean; height: boolean; lfe: boolean };
  head_yaw_deg: number;
  head_pitch_deg: number;
  trims: {
    surround_trim_db: number;
    height_trim_db: number;
    lfe_trim_db: number;
    downmix_51: 'standard' | 'pro_logic_iix' | 'direct';
    downmix_20: 'lo_ro' | 'lt_rt';
  };
  nodes: SpatialNodeData[];
  last_loudness: SpatialLoudnessData | null;
  stem_dir?: string | null;
  updated_at: string;
}

export interface SpatialPayloadData {
  session: SpatialSessionData;
  speaker_meters: SpatialSpeakerMeterData[];
  detected_vsts: SpatialVstBindingData[];
  presets: Array<{ id: string; name: string; description: string }>;
  layouts: SpatialMonitorLayout[];
}

export interface FullStudioState {
  project: {
    title: string;
    revision: number;
    mode: 'live' | 'simulator';
    key_root: string;
    scale: string;
    transport: TransportData;
    channels: ChannelData[];
    mixer_tracks: MixerTrackData[];
    mixer_routing: RoutingEdgeData[];
    patterns: PatternData[];
    current_pattern: number;
    piano_roll: {
      ppq: number;
      noteCount: number;
      state_hash: string;
      notes: NoteData[];
    };
    playlist_tracks: Array<{ index: number; name: string; color: string }>;
    plugins: PluginData[];
    capabilities: {
      protocol_version: string;
      fl_version: string;
      live_connected: boolean;
      reason?: string;
      supports_plugin_loading: boolean;
      supports_playlist_clip_editing: boolean;
      supports_live_audio_buffers: boolean;
    };
  };
  locks: LockData[];
  plans: ChangePlanData[];
  snapshots: SnapshotSummary[];
  history: Array<{ id: string; action: string; summary: string; created_at: string }>;
  memory: Array<{ scope: string; key: string; value: unknown; updated_at: string }>;
  notes: Array<{ id: number; category: string; content: string; created_at: string }>;
  tasks: TaskData[];
  plugin_snapshots: PluginSnapshotData[];
  arrangements: ArrangementData[];
  samples: SampleData[];
  events: Array<{ seq: number; type: string; timestamp: string; data: Record<string, unknown> }>;
  harmony: {
    detected_key: string;
    detected_scale: string;
    range_label: string;
    note_count: number;
    chords_by_bar: Array<{ bar: number; chord: string; notes: string[] }>;
    overlaps: Array<{ noteAIndex: number; noteBIndex: number; midi: number; note_name: string; timeA: number; timeB: number; kind: string }>;
    out_of_scale_notes: Array<{ index: number; midi: number; note_name: string; time: number }>;
  };
  standalone_ui_url: string | null;
  spatial?: SpatialPayloadData;
}

export interface PatternVariationData {
  id: string;
  label: string;
  description: string;
  grid: PatternRowData[];
  diffs: Array<{ channel: number; name: string; added: number[]; removed: number[]; locked: boolean }>;
}

/**
 * Canonical domain types for FL Studio Producer Studio (MCP v2 + MCP App).
 */

export type BridgeMode = 'live' | 'simulator' | 'auto';
export type ActiveBridgeMode = 'live' | 'simulator';

export interface TransportState {
  is_playing: boolean;
  is_recording: boolean;
  position: string;
  position_ticks?: number;
  loop_mode: 'pattern' | 'song';
  tempo: number;
  playback_speed: number;
  length_ticks: number;
  length_seconds: number;
  length_ms: number;
}

export interface StepParams {
  pitch: number;
  velocity: number;
  release: number;
  fine_pitch: number;
  pan: number;
  mod_x: number;
  mod_y: number;
  shift: number;
}

export interface ChannelInfo {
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
  role?: 'kick' | 'snare' | 'clap' | 'hat' | 'perc' | 'bass' | 'keys' | 'lead' | 'pad' | 'vocal' | 'fx' | 'other';
  plugin_name?: string;
}

export interface PatternChannelSequence {
  channel: number;
  name: string;
  steps: boolean[];
  velocities: number[];
  shifts?: number[];
}

export interface PatternInfo {
  index: number;
  name: string;
  color: string;
  length_steps: number;
  is_current: boolean;
  grid: PatternChannelSequence[];
}

export interface PluginParameter {
  index: number;
  name: string;
  value: number;
  value_string: string;
  category?: string;
}

export interface PluginSlotInfo {
  slot: number;
  valid: boolean;
  name: string;
  param_count: number;
  color: string;
  preset_count: number;
  preset_index: number;
}

export interface PluginInfo {
  target_key: string; // e.g. "ch:5" or "mx:2:0"
  plugin_index: number;
  slot_index: number; // -1 for channel rack
  name: string;
  color: string;
  param_count: number;
  preset_count: number;
  preset_index: number;
  params: PluginParameter[];
}

export interface PluginMacro {
  id: string;
  name: string;
  value: number;
  bindings: Array<{ param_index: number; min: number; max: number; inverted?: boolean }>;
}

export interface PluginSnapshot {
  id: string;
  plugin_name: string;
  target_key: string;
  name: string;
  params: Array<{ index: number; name: string; value: number; value_string: string }>;
  created_at: string;
}

export interface MixerTrack {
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
  slots?: PluginSlotInfo[];
}

export interface MixerRoutingEdge {
  source: number;
  dest: number;
  level: number;
  active: boolean;
}

export interface PianoRollNote {
  midi: number;
  number?: number;
  note_name?: string;
  time: number; // quarter notes
  duration: number; // quarter notes
  velocity: number; // 0..1
  pan?: number;
  color?: number;
  fcut?: number;
  fres?: number;
  slide?: boolean;
  porta?: boolean;
  pitchofs?: number;
  selected?: boolean;
  muted?: boolean;
}

export interface PianoRollState {
  ppq: number;
  noteCount: number;
  state_hash: string;
  request_id?: string | null;
  timestamp: number;
  notes: PianoRollNote[];
}

export interface PlaylistTrack {
  index: number;
  name: string;
  color: string;
}

export interface ArrangementSection {
  id: string;
  name: string;
  type: 'intro' | 'verse' | 'prechorus' | 'chorus' | 'bridge' | 'breakdown' | 'drop' | 'outro';
  start_bar: number;
  bars: number;
  energy: number; // 0..1
  color: string;
  pattern_indices: number[];
  active_channels: number[];
  notes?: string;
}

export interface ArrangementPlan {
  id: string;
  name: string;
  sections: ArrangementSection[];
  energy_curve: Array<{ bar: number; energy: number }>;
  created_at: string;
  updated_at: string;
}

export interface BridgeCapabilities {
  protocol_version: string;
  fl_version: string;
  project_title: string;
  mode: ActiveBridgeMode;
  live_connected: boolean;
  reason?: string;
  supports_queue: boolean;
  supports_batch: boolean;
  supports_events: boolean;
  supports_step_params: boolean;
  supports_pattern_clone: boolean;
  supports_pattern_select: boolean;
  supports_pattern_length: boolean;
  supports_mixer_routing: boolean;
  supports_peak_meters: boolean;
  supports_plugin_loading: boolean;
  supports_playlist_clip_editing: boolean;
  supports_stem_rendering: boolean;
  supports_live_audio_buffers: boolean;
  actions: string[];
}

export interface ProjectState {
  title: string;
  revision: number;
  mode: ActiveBridgeMode;
  key_root: string;
  scale: string;
  transport: TransportState;
  channels: ChannelInfo[];
  mixer_tracks: MixerTrack[];
  mixer_routing: MixerRoutingEdge[];
  patterns: PatternInfo[];
  current_pattern: number;
  piano_roll: PianoRollState;
  playlist_tracks: PlaylistTrack[];
  plugins: PluginInfo[];
  capabilities: BridgeCapabilities;
  updated_at: string;
}

export interface LockRule {
  id: string;
  target_type: 'channel' | 'mixer_track' | 'pattern' | 'step_region' | 'note_region';
  target_id: string;
  region?: { start?: number; end?: number };
  reason?: string;
  created_at: string;
}

export interface ChangeOperation {
  id: string;
  kind:
    | 'set_step_sequence'
    | 'set_grid_bit'
    | 'set_step_param'
    | 'replace_piano_roll'
    | 'add_piano_roll_notes'
    | 'set_mixer_volume'
    | 'set_mixer_pan'
    | 'set_mixer_mute'
    | 'set_mixer_stereo_sep'
    | 'set_mixer_routing'
    | 'set_plugin_param'
    | 'clone_pattern'
    | 'select_pattern'
    | 'set_pattern_meta'
    | 'set_channel_volume'
    | 'set_channel_pan'
    | 'set_channel_mute'
    | 'route_channel';
  target_label: string;
  target_ref: { type: LockRule['target_type']; id: string; start?: number; end?: number };
  params: Record<string, unknown>;
  before_summary?: string;
  after_summary?: string;
}

export interface ChangePlanVerification {
  verified: boolean;
  checked_at: string;
  checks: Array<{ op_id: string; ok: boolean; expected: string; actual: string }>;
  mismatches: string[];
}

export interface ChangePlan {
  id: string;
  title: string;
  description?: string;
  status: 'draft' | 'approved' | 'applied' | 'rolled_back' | 'failed' | 'conflict';
  operations: ChangeOperation[];
  conflicts: Array<{ op_id: string; lock_id: string; reason: string }>;
  before_snapshot_id?: string | null;
  after_snapshot_id?: string | null;
  verification?: ChangePlanVerification | null;
  created_at: string;
  updated_at: string;
}

export interface SnapshotRecord {
  id: string;
  name: string;
  scope: 'project' | 'mixer' | 'pattern' | 'piano_roll';
  revision: number;
  state: Record<string, unknown>;
  created_at: string;
}

export interface ChangeHistoryEntry {
  id: string;
  plan_id?: string | null;
  action: string;
  summary: string;
  revision_before: number;
  revision_after: number;
  reversible: boolean;
  created_at: string;
}

export interface ProducerMemoryEntry {
  scope: string; // 'user' or project:<title>
  key: string;
  value: unknown;
  updated_at: string;
}

export interface ProjectNoteEntry {
  id: number;
  project_id: string;
  category: 'decision' | 'todo' | 'mix_note' | 'idea' | 'session';
  content: string;
  created_at: string;
}

export interface FrequencyBand {
  name: string;
  lowHz: number;
  highHz: number;
  db: number;
}

export interface AudioAnalysisResult {
  engine: 'typescript-dsp' | 'python-dsp';
  path?: string;
  name?: string;
  sampleRate: number;
  channels: number;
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
  transientCount?: number;
  bands: FrequencyBand[];
  maskingWarnings: string[];
  recommendations: string[];
  waveformPeaks: number[];
}

export interface SampleItem {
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
  band_vector?: number[];
  updated_at: string;
}

export interface BackgroundTaskRecord {
  task_id: string;
  kind: string;
  status: 'working' | 'input_required' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  message: string;
  params: Record<string, unknown>;
  result?: Record<string, unknown> | null;
  error?: { code: number; message: string } | null;
  input_request?: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  ttl_ms: number | null;
  principal?: string | null;
}

export interface StudioEvent {
  seq: number;
  type:
    | 'project.loaded'
    | 'pattern.changed'
    | 'channel.selected'
    | 'mixer.changed'
    | 'mixer.meters'
    | 'transport.changed'
    | 'plugin.changed'
    | 'piano_roll.changed'
    | 'plan.updated'
    | 'task.updated'
    | 'bridge.initialized';
  timestamp: string;
  data: Record<string, unknown>;
}

export interface SelectionContext {
  workspace: string;
  pattern_index?: number;
  selected_channels?: number[];
  selected_mixer_tracks?: number[];
  selected_note_indices?: number[];
  selected_time_range?: { start_beat: number; end_beat: number };
  selected_plugin_target?: string;
}

export interface ProjectInsight {
  project_title: string;
  mode: ActiveBridgeMode;
  revision: number;
  tempo: number;
  detected_key: string;
  detected_scale: string;
  summary: string;
  instrument_roles: Array<{ channel: number; name: string; role: string; mixer_track: number }>;
  health_warnings: string[];
  next_steps: string[];
  recent_history: ChangeHistoryEntry[];
  active_locks: LockRule[];
  notes: ProjectNoteEntry[];
}

// ---- Spatial Renderer (Dolby Atmos-Compatible Workflow & ADM BWF) ----

export type SpatialMonitorLayout = '9.1.6' | '7.1.4' | '5.1.4' | '5.1' | '2.0' | 'binaural';
export type BinauralRenderMode = 'off' | 'near' | 'mid' | 'far';
export type SpatialDownmix51Mode = 'standard' | 'pro_logic_iix' | 'direct';
export type SpatialDownmix20Mode = 'lo_ro' | 'lt_rt';
export type SpatialNodeKind = 'bed_712' | 'object';
export type SpatialStemGroup = 'Drums' | 'Bass' | 'Music' | 'Vocals' | 'FX' | 'Bed';
export type SpatialSyncMode = 'mixer_sync' | 'vst3_panner' | 'stem_only';

export interface SpatialVstBinding {
  target_key: string; // e.g. "mx:6:0" or "ch:7"
  plugin_name: string;
  plugin_index: number;
  slot_index: number;
  param_map: {
    x?: number;
    y?: number;
    z?: number;
    size?: number;
    binaural?: number;
  };
}

export interface SpatialNode {
  id: string;
  channel_number: number; // 1..128 (Beds occupy 1..10, Objects 11+)
  name: string;
  kind: SpatialNodeKind;
  group: SpatialStemGroup;
  color: string;
  mixer_track_index: number | null;
  x: number; // -1 (Left) .. +1 (Right)
  y: number; // -1 (Rear) .. +1 (Front)
  z: number; // 0 (Floor) .. +1 (Ceiling)
  size: number; // 0 (Point) .. 1 (Diffuse)
  gain_db: number; // -60 .. +6
  lfe_send: number; // 0 .. 1
  binaural_mode: BinauralRenderMode;
  muted: boolean;
  solo: boolean;
  sync_mode: SpatialSyncMode;
  vst_binding?: SpatialVstBinding | null;
  stem_path?: string | null;
  peak: number; // live 0..1 telemetry
}

export interface SpatialTrimSettings {
  surround_trim_db: number; // -12 .. +6
  height_trim_db: number; // -12 .. +6
  lfe_trim_db: number; // -12 .. +6
  downmix_51: SpatialDownmix51Mode;
  downmix_20: SpatialDownmix20Mode;
}

export interface SpatialLoudnessReport {
  integrated_lkfs: number;
  short_term_lkfs: number;
  momentary_lkfs: number;
  true_peak_dbtp: number;
  lra_lu: number;
  target_lkfs: number; // -18.0 Dolby Atmos streaming target
  target_true_peak_dbtp: number; // -1.0 dBTP ceiling
  compliant: boolean;
  measured_at: string;
  source: 'offline_render' | 'estimated_telemetry';
}

export interface SpatialSpeakerMeter {
  id: string;
  label: string;
  layer: 'floor' | 'height' | 'lfe' | 'ear';
  x: number;
  y: number;
  z: number;
  level: number; // 0..1
  db: number; // -60..+6
  muted: boolean;
}

export interface SpatialExportResult {
  format: 'adm_bwf' | 'binaural' | '2.0' | '5.1' | '7.1.4';
  path: string;
  sidecar_xml_path?: string;
  bytes: number;
  sample_rate: number;
  bit_depth: number;
  channels: number;
  duration_sec: number;
  loudness: SpatialLoudnessReport;
  used_real_stems: boolean;
}

export interface SpatialSession {
  id: string;
  name: string;
  project_title: string;
  sample_rate: 48000;
  frame_rate: 24 | 25 | 30;
  monitor_layout: SpatialMonitorLayout;
  master_gain_db: number;
  dim_enabled: boolean;
  muted_arrays: { floor: boolean; height: boolean; lfe: boolean };
  head_yaw_deg: number; // -180..+180
  head_pitch_deg: number; // -90..+90
  trims: SpatialTrimSettings;
  nodes: SpatialNode[];
  last_loudness: SpatialLoudnessReport | null;
  stem_dir?: string | null;
  updated_at: string;
}

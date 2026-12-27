import type {
  ActiveBridgeMode,
  BridgeCapabilities,
  PianoRollNote,
  PianoRollState,
  StudioEvent,
} from '../shared/types.js';

export interface BridgeCommandResult {
  success: boolean;
  request_id?: string;
  error?: string;
  [key: string]: unknown;
}

export interface PianoRollOperation {
  action: 'clear' | 'replace_notes' | 'add_notes' | 'add_chord' | 'delete_notes' | 'export_state';
  notes?: Array<Partial<PianoRollNote> & { midi: number; offset?: number }>;
  time?: number;
  duration?: number;
}

export interface PianoRollExecutionResult {
  success: boolean;
  request_id: string;
  queued: boolean;
  triggered: boolean;
  verified: boolean;
  status_message: string;
  notes_added?: number;
  notes_deleted?: number;
  note_count?: number;
  state_hash?: string;
  mismatches?: string[];
  state?: PianoRollState | null;
  error?: string;
}

export interface BridgeStatus {
  connected: boolean;
  mode: ActiveBridgeMode;
  live_connected: boolean;
  port_name: string | null;
  available_ports: string[];
  hardware_dir: string;
  scripts_dir: string;
  queue_dir: string;
  protocol_version: string;
  fl_version: string;
  project_title: string;
  last_handshake_at: string | null;
  error: string | null;
}

export type BridgeEventListener = (event: StudioEvent) => void;

export interface FLBridgeAdapter {
  readonly mode: ActiveBridgeMode;
  connect(): Promise<boolean>;
  disconnect(): Promise<void>;
  handshake(): Promise<{ ok: boolean; capabilities?: BridgeCapabilities; error?: string }>;
  sendCommand(
    action: string,
    params?: Record<string, unknown>,
    timeoutMs?: number
  ): Promise<BridgeCommandResult>;
  executeBatch(
    commands: Array<{ action: string; params?: Record<string, unknown> }>,
    stopOnError?: boolean
  ): Promise<BridgeCommandResult>;
  getCapabilities(): Promise<BridgeCapabilities>;
  getStatus(): BridgeStatus;
  // Piano Roll operations
  executePianoRoll(
    operations: PianoRollOperation[],
    options?: { autoTrigger?: boolean; verify?: boolean; timeoutMs?: number }
  ): Promise<PianoRollExecutionResult>;
  getPianoRollState(): Promise<PianoRollState | null>;
  clearPianoRollQueue(): Promise<void>;
  triggerPianoRollScript(): Promise<{ triggered: boolean; message: string }>;
  getPianoRollInfo(): Record<string, unknown>;
  onEvent(listener: BridgeEventListener): () => void;
}

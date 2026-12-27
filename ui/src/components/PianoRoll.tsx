import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Eye, EyeOff, MessageSquare, Sparkles, Trash2 } from 'lucide-react';
import type { FullStudioState, NoteData } from '../types';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SCALES: Record<string, number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
};

function notePc(name: string): number {
  const idx = NOTE_NAMES.indexOf(name);
  return idx >= 0 ? idx : 9;
}

interface ReharmAlt {
  id: string;
  label: string;
  description: string;
  target_scale: string;
  notes: NoteData[];
}

interface Props {
  state: FullStudioState;
  theme?: 'light' | 'dark';
  onAction: (action: string, params?: Record<string, unknown>) => Promise<unknown>;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
  onAttachContext?: (label: string, text: string, desc?: string) => Promise<boolean>;
  onSendAi?: (text: string) => Promise<boolean>;
  canAttachContext: boolean;
  canMessageAi: boolean;
}

const MIN_MIDI = 48; // C3
const MAX_MIDI = 83; // B5
const TOTAL_BEATS = 16; // 4 bars
const KEY_W = 46;
const ROW_H = 12;

export const PianoRoll: React.FC<Props> = ({
  state,
  theme = 'dark',
  onAction,
  onRefresh,
  onNotify,
  onAttachContext,
  onSendAi,
  canAttachContext,
  canMessageAi,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [notes, setNotes] = useState<NoteData[]>(state.project.piano_roll.notes);
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [ghostNotes, setGhostNotes] = useState<NoteData[]>([]);
  const [showGhost, setShowGhost] = useState(true);
  const [reharmAlts, setReharmAlts] = useState<ReharmAlt[]>([]);
  const [scaleRoot, setScaleRoot] = useState(state.harmony.detected_key || 'A');
  const [scaleName, setScaleName] = useState(state.harmony.detected_scale || 'minor');
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!dirty) {
      setNotes(state.project.piano_roll.notes);
    }
  }, [state.project.piano_roll.notes, dirty]);

  const scalePcs = useMemo(() => {
    const r = notePc(scaleRoot);
    return new Set((SCALES[scaleName] ?? SCALES.minor).map((i) => (r + i) % 12));
  }, [scaleRoot, scaleName]);

  const chordPcs = useMemo(() => {
    const r = notePc(scaleRoot);
    const intervals = SCALES[scaleName] ?? SCALES.minor;
    return new Set([r, (r + intervals[2]) % 12, (r + intervals[4]) % 12]);
  }, [scaleRoot, scaleName]);

  const overlapSet = useMemo(() => {
    const s = new Set<number>();
    for (const o of state.harmony.overlaps) {
      s.add(o.noteAIndex);
      s.add(o.noteBIndex);
    }
    return s;
  }, [state.harmony.overlaps]);

  // Draw Canvas Piano Roll
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rows = MAX_MIDI - MIN_MIDI + 1;
    const width = Math.max(760, canvas.parentElement?.clientWidth ?? 760);
    const height = rows * ROW_H;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const gridW = width - KEY_W;
    const beatW = gridW / TOTAL_BEATS;

    const isLight = theme === 'light';

    // Background rows with scale & chord tone highlighting
    for (let m = MIN_MIDI; m <= MAX_MIDI; m++) {
      const y = (MAX_MIDI - m) * ROW_H;
      const pc = m % 12;
      const isBlack = [1, 3, 6, 8, 10].includes(pc);
      const inScale = scalePcs.has(pc);
      const isChordTone = chordPcs.has(pc);

      ctx.fillStyle = isLight
        ? isChordTone
          ? 'rgba(217, 119, 6, 0.13)'
          : inScale
            ? 'rgba(2, 132, 199, 0.08)'
            : isBlack
              ? '#eef2f6'
              : '#ffffff'
        : isChordTone
          ? 'rgba(245, 158, 11, 0.09)'
          : inScale
            ? 'rgba(56, 189, 248, 0.04)'
            : isBlack
              ? '#0c0e14'
              : '#10131b';
      ctx.fillRect(KEY_W, y, gridW, ROW_H);

      ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.07)' : 'rgba(255,255,255,0.04)';
      ctx.beginPath();
      ctx.moveTo(KEY_W, y + ROW_H);
      ctx.lineTo(width, y + ROW_H);
      ctx.stroke();

      // Piano keyboard key
      ctx.fillStyle = isBlack ? (isLight ? '#334155' : '#171b24') : (isLight ? '#f8fafc' : '#cbd5e1');
      ctx.fillRect(0, y, KEY_W - 1, ROW_H - 0.5);
      if (pc === 0 || m === MIN_MIDI || m === MAX_MIDI) {
        ctx.fillStyle = isBlack ? '#f1f5f9' : '#0f172a';
        ctx.font = '9px monospace';
        ctx.fillText(`${NOTE_NAMES[pc]}${Math.floor(m / 12) - 1}`, 4, y + ROW_H - 2.5);
      }
    }

    // Beat / bar grid lines
    for (let b = 0; b <= TOTAL_BEATS; b++) {
      const x = KEY_W + b * beatW;
      ctx.strokeStyle = isLight
        ? b % 4 === 0 ? 'rgba(15, 23, 42, 0.24)' : 'rgba(15, 23, 42, 0.09)'
        : b % 4 === 0 ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.07)';
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }

    // AI Ghost notes
    if (showGhost && ghostNotes.length > 0) {
      for (const n of ghostNotes) {
        if (n.midi < MIN_MIDI || n.midi > MAX_MIDI) continue;
        const x = KEY_W + n.time * beatW;
        const y = (MAX_MIDI - n.midi) * ROW_H + 1;
        const w = Math.max(4, n.duration * beatW - 1);
        ctx.fillStyle = isLight ? 'rgba(2, 132, 199, 0.25)' : 'rgba(56, 189, 248, 0.35)';
        ctx.strokeStyle = isLight ? '#0284c7' : '#38bdf8';
        ctx.lineWidth = 1;
        ctx.fillRect(x, y, w, ROW_H - 2);
        ctx.strokeRect(x, y, w, ROW_H - 2);
      }
    }

    // Actual notes
    notes.forEach((n, idx) => {
      if (n.midi < MIN_MIDI || n.midi > MAX_MIDI) return;
      const x = KEY_W + n.time * beatW;
      const y = (MAX_MIDI - n.midi) * ROW_H + 1;
      const w = Math.max(5, n.duration * beatW - 1);
      const isSel = selectedIndices.includes(idx);
      const isOverlap = overlapSet.has(idx);
      ctx.fillStyle = isSel ? '#fde047' : n.color === 1 ? '#9333ea' : isLight ? '#d97706' : '#f59e0b';
      ctx.globalAlpha = 0.6 + (n.velocity ?? 0.8) * 0.4;
      ctx.fillRect(x, y, w, ROW_H - 2);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = isOverlap ? '#dc2626' : isSel ? '#0f172a' : isLight ? 'rgba(15,23,42,0.35)' : 'rgba(0,0,0,0.45)';
      ctx.lineWidth = isOverlap || isSel ? 1.5 : 1;
      ctx.strokeRect(x, y, w, ROW_H - 2);
    });
  }, [notes, ghostNotes, showGhost, selectedIndices, scalePcs, chordPcs, overlapSet, theme]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x < KEY_W) return;

    const beatW = (rect.width - KEY_W) / TOTAL_BEATS;
    const clickBeat = Math.floor(((x - KEY_W) / beatW) * 2) / 2; // 8th-note snap
    const clickMidi = MAX_MIDI - Math.floor(y / ROW_H);

    // Hit test existing note
    const hitIdx = notes.findIndex(
      (n) =>
        n.midi === clickMidi &&
        (x - KEY_W) / beatW >= n.time &&
        (x - KEY_W) / beatW <= n.time + n.duration
    );

    if (hitIdx >= 0) {
      if (e.shiftKey) {
        setSelectedIndices((prev) =>
          prev.includes(hitIdx) ? prev.filter((i) => i !== hitIdx) : [...prev, hitIdx]
        );
      } else {
        setSelectedIndices([hitIdx]);
      }
      return;
    }

    // Add new note on empty cell
    const newNote: NoteData = {
      midi: Math.max(MIN_MIDI, Math.min(MAX_MIDI, clickMidi)),
      note_name: `${NOTE_NAMES[clickMidi % 12]}${Math.floor(clickMidi / 12) - 1}`,
      time: Math.max(0, Math.min(TOTAL_BEATS - 0.5, clickBeat)),
      duration: 1.0,
      velocity: 0.82,
      color: 1,
    };
    setNotes((prev) => [...prev, newNote]);
    setDirty(true);
  };

  const deleteSelected = () => {
    if (selectedIndices.length === 0) return;
    const sel = new Set(selectedIndices);
    setNotes((prev) => prev.filter((_, i) => !sel.has(i)));
    setSelectedIndices([]);
    setDirty(true);
  };

  const applyToFl = async (overrideNotes?: NoteData[]) => {
    const target = overrideNotes ?? notes;
    const res = (await onAction('apply_piano_roll', { notes: target })) as {
      verified?: boolean;
      note_count?: number;
    };
    setNotes(target);
    setGhostNotes([]);
    setDirty(false);
    await onRefresh();
    onNotify(`Applied ${res.note_count ?? target.length} notes (verified=${Boolean(res.verified)}).`);
  };

  const runTransform = async (kind: string) => {
    const res = (await onAction('piano_roll_transform', {
      notes,
      kind,
      root: scaleRoot,
      scale: scaleName,
    })) as {
      alternatives?: ReharmAlt[];
      ghost_notes?: NoteData[];
      transformed?: NoteData[];
    };
    if (res.alternatives) {
      setReharmAlts(res.alternatives);
      setGhostNotes(res.alternatives[0]?.notes ?? []);
      setShowGhost(true);
      onNotify(`Generated ${res.alternatives.length} rhythm-locked reharmonizations (shown as cyan ghost notes).`);
    } else if (res.ghost_notes) {
      setGhostNotes(res.ghost_notes);
      setShowGhost(true);
      onNotify(`Generated ${res.ghost_notes.length} ghost note(s).`);
    } else if (res.transformed) {
      setNotes(res.transformed);
      setDirty(true);
      onNotify(`Applied ${kind} transform (click "Apply Verified" to commit).`);
    }
  };

  return (
    <div className="stack">
      <div className="card stack">
        <div className="card-header">
          <div className="row">
            <span className="card-title">Interactive Piano Roll</span>
            <select id="piano-roll-scale-root" name="scaleRoot" aria-label="Scale root" value={scaleRoot} onChange={(e) => setScaleRoot(e.target.value)}>
              {NOTE_NAMES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <select id="piano-roll-scale-name" name="scaleName" aria-label="Scale type" value={scaleName} onChange={(e) => setScaleName(e.target.value)}>
              {Object.keys(SCALES).map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            {state.harmony.overlaps.length > 0 && (
              <span className="badge red"><AlertTriangle size={11} /> {state.harmony.overlaps.length} overlap(s)</span>
            )}
          </div>
          <div className="row">
            <button onClick={() => void runTransform('reharmonize')} className="cyan">
              <Sparkles size={12} /> 3 Reharmonizations
            </button>
            <button onClick={() => void runTransform('harmony')}>Harmony</button>
            <button onClick={() => void runTransform('counter')}>Counter</button>
            <button onClick={() => void runTransform('quantize')}>Quantize</button>
            <button onClick={() => void runTransform('humanize')}>Humanize</button>
            <button onClick={() => setShowGhost((v) => !v)} title="Toggle ghost notes">
              {showGhost ? <Eye size={12} /> : <EyeOff size={12} />} Ghost
            </button>
            {selectedIndices.length > 0 && (
              <button className="danger" onClick={deleteSelected}>
                <Trash2 size={12} /> Delete ({selectedIndices.length})
              </button>
            )}
            <button className="primary" onClick={() => void applyToFl()}>
              <Check size={12} /> Apply Verified{dirty ? '*' : ''}
            </button>
          </div>
        </div>

        <div className="piano-wrap">
          <canvas
            ref={canvasRef}
            className="piano-canvas"
            onClick={handleCanvasClick}
            onContextMenu={(e) => {
              e.preventDefault();
              deleteSelected();
            }}
          />
        </div>

        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="tiny">
            Click grid to add note · Click note to select (Shift+Click multi-select) · Right-click or Delete button to remove.
            Scale notes tinted blue; chord tones tinted amber; AI ghost notes in cyan.
          </span>
          <div className="row">
            {canAttachContext && onAttachContext && (
              <button
                onClick={async () => {
                  const chosen = selectedIndices.length > 0 ? selectedIndices.map((i) => notes[i]) : notes;
                  await onAttachContext(
                    `Piano Roll (${chosen.length} notes)`,
                    JSON.stringify({ root: scaleRoot, scale: scaleName, notes: chosen }),
                    `Selected region from FL Studio Piano Roll (${scaleRoot} ${scaleName})`
                  );
                  onNotify(`Attached ${chosen.length} note(s) to AI context.`);
                }}
              >
                Send Selection to AI Context
              </button>
            )}
            {canMessageAi && onSendAi && (
              <button
                className="cyan"
                onClick={() =>
                  void onSendAi(
                    `Keep the rhythm of these ${selectedIndices.length || notes.length} Piano Roll notes in ${scaleRoot} ${scaleName}, change the harmony, and create three alternatives.`
                  )
                }
              >
                <MessageSquare size={12} /> Ask AI
              </button>
            )}
          </div>
        </div>
      </div>

      {reharmAlts.length > 0 && (
        <div className="grid-3">
          {reharmAlts.map((alt) => (
            <div key={alt.id} className="card stack" style={{ gap: 6 }}>
              <div className="card-header" style={{ marginBottom: 2 }}>
                <strong style={{ fontSize: 12 }}>{alt.label}</strong>
                <span className="badge cyan">{alt.target_scale}</span>
              </div>
              <div className="tiny">{alt.description}</div>
              <div className="row">
                <button onClick={() => { setGhostNotes(alt.notes); setShowGhost(true); }}>
                  Preview Ghost
                </button>
                <button className="primary" onClick={() => void applyToFl(alt.notes)}>
                  Apply
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Velocity lane */}
      <div className="card">
        <div className="tiny" style={{ marginBottom: 6 }}>Velocity Lane ({notes.length} notes)</div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 52, overflowX: 'auto' }}>
          {notes.slice(0, 64).map((n, i) => (
            <div
              key={i}
              title={`${n.note_name ?? n.midi} @${n.time} vel ${Math.round(n.velocity * 127)}`}
              style={{
                width: 8,
                minWidth: 8,
                height: `${Math.max(12, Math.round(n.velocity * 100))}%`,
                background: selectedIndices.includes(i) ? '#fde047' : n.color === 1 ? '#a855f7' : '#f59e0b',
                borderRadius: '2px 2px 0 0',
                cursor: 'pointer',
              }}
              onClick={() => setSelectedIndices([i])}
            />
          ))}
        </div>
      </div>
    </div>
  );
};

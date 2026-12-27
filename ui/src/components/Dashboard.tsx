import React, { useState } from 'react';
import { Activity, Bookmark, Lock, Plus, RotateCcw, Sparkles, Unlock } from 'lucide-react';
import type { FullStudioState, WorkspaceId } from '../types';

interface Props {
  state: FullStudioState;
  onAction: (action: string, params?: Record<string, unknown>) => Promise<unknown>;
  onRefresh: () => Promise<void>;
  onNavigate: (ws: WorkspaceId) => void;
  onNotify: (msg: string) => void;
  onSendAi?: (text: string) => Promise<boolean>;
  canMessageAi: boolean;
}

export const Dashboard: React.FC<Props> = ({
  state,
  onAction,
  onRefresh,
  onNavigate,
  onNotify,
  onSendAi,
  canMessageAi,
}) => {
  const [noteText, setNoteText] = useState('');
  const [memKey, setMemKey] = useState('');
  const [memVal, setMemVal] = useState('');
  const [snapName, setSnapName] = useState('');

  const { project, harmony, locks, snapshots, history, notes, memory, events } = state;

  return (
    <div className="stack">
      <div className="grid-4">
        <div className="stat-box">
          <div className="stat-lbl">TEMPO & KEY</div>
          <div className="stat-val">{project.transport.tempo} BPM</div>
          <div className="tiny">{harmony.detected_key} {harmony.detected_scale}</div>
        </div>
        <div className="stat-box">
          <div className="stat-lbl">PROJECT REVISION</div>
          <div className="stat-val">rev #{project.revision}</div>
          <div className="tiny">{project.channels.length} channels · {project.patterns.length} patterns</div>
        </div>
        <div className="stat-box">
          <div className="stat-lbl">PIANO ROLL</div>
          <div className="stat-val">{project.piano_roll.noteCount} notes</div>
          <div className="tiny">{harmony.overlaps.length} overlap(s) · {harmony.range_label}</div>
        </div>
        <div className="stat-box">
          <div className="stat-lbl">PROTECTION</div>
          <div className="stat-val">{locks.length} locks</div>
          <div className="tiny">{snapshots.length} snapshot(s) saved</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card stack">
          <div className="card-header">
            <div className="card-title"><Sparkles size={14} color="#f59e0b" /> Quick Workspaces</div>
            {canMessageAi && onSendAi && (
              <button
                className="cyan"
                onClick={() => void onSendAi('Where were we with this track, and what still needs work?')}
              >
                Ask AI: Catch Up
              </button>
            )}
          </div>
          <div className="row">
            <button onClick={() => onNavigate('pattern-lab')}>Pattern Lab</button>
            <button onClick={() => onNavigate('piano-roll')}>Piano Roll</button>
            <button onClick={() => onNavigate('mixer')}>Intelligent Mixer</button>
            <button onClick={() => onNavigate('sound-design')}>Sound Design</button>
            <button onClick={() => onNavigate('arrangement')}>Arrangement</button>
            <button className="cyan" onClick={() => onNavigate('spatial-renderer')}>Spatial Renderer (3D)</button>
            <button onClick={() => onNavigate('samples')}>Sample Browser</button>
          </div>
          <div>
            <div className="tiny" style={{ marginBottom: 4 }}>Detected Chords</div>
            <div className="row">
              {harmony.chords_by_bar.length === 0 ? (
                <span className="muted">No chords detected yet</span>
              ) : (
                harmony.chords_by_bar.map((c) => (
                  <span key={c.bar} className="badge cyan">Bar {c.bar}: {c.chord}</span>
                ))
              )}
            </div>
          </div>
          <div>
            <div className="tiny" style={{ marginBottom: 4 }}>Honest FL Studio Capabilities</div>
            <div className="row">
              <span className="badge live">Mixer / Step Seq / Patterns</span>
              <span className="badge live">Verified Piano Roll</span>
              <span className="badge sim">No VST Loading via Script</span>
              <span className="badge sim">Planner Only for Playlist Clips</span>
            </div>
          </div>
        </div>

        <div className="card stack">
          <div className="card-header">
            <div className="card-title"><Lock size={14} color="#f59e0b" /> Active Locks & Checkpoints</div>
            <div className="row">
              <input
                id="dashboard-snapshot-name"
                name="snapshotName"
                type="text"
                aria-label="Snapshot name"
                placeholder="Snapshot name..."
                value={snapName}
                onChange={(e) => setSnapName(e.target.value)}
                style={{ width: 140 }}
              />
              <button
                className="primary"
                onClick={async () => {
                  await onAction('create_snapshot', { name: snapName || `Checkpoint rev ${project.revision}` });
                  setSnapName('');
                  await onRefresh();
                  onNotify('Snapshot saved.');
                }}
              >
                <Bookmark size={12} /> Save
              </button>
            </div>
          </div>

          {locks.length === 0 ? (
            <div className="muted">No channels or regions locked. Lock kick/snare in Pattern Lab to guard against edits.</div>
          ) : (
            <div className="stack" style={{ gap: 4 }}>
              {locks.map((l) => (
                <div key={l.id} className="row" style={{ justifyContent: 'space-between', background: 'var(--bg-0)', padding: '4px 8px', borderRadius: 5 }}>
                  <span>
                    <Lock size={11} style={{ marginRight: 5, color: '#f59e0b' }} />
                    <strong>{l.target_type}:{l.target_id}</strong> {l.reason ? <span className="muted">— {l.reason}</span> : null}
                  </span>
                  <button
                    onClick={async () => {
                      await onAction('set_lock', { target_type: l.target_type, target_id: l.target_id, locked: false });
                      await onRefresh();
                      onNotify('Lock removed.');
                    }}
                  >
                    <Unlock size={11} /> Unlock
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="tiny" style={{ marginTop: 4 }}>Recent Snapshots</div>
          <div className="stack" style={{ gap: 4, maxHeight: 130, overflowY: 'auto' }}>
            {snapshots.length === 0 && <div className="muted">No snapshots yet.</div>}
            {snapshots.slice(0, 6).map((s) => (
              <div key={s.id} className="row" style={{ justifyContent: 'space-between', background: 'var(--bg-0)', padding: '4px 8px', borderRadius: 5 }}>
                <span>{s.name} <span className="tiny">({s.scope}, rev #{s.revision})</span></span>
                <button
                  onClick={async () => {
                    await onAction('restore_snapshot', { snapshot_id: s.id });
                    await onRefresh();
                    onNotify(`Restored "${s.name}".`);
                  }}
                >
                  <RotateCcw size={11} /> Restore
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card stack">
          <div className="card-title">Session Notes & Producer Memory</div>
          <div className="row">
            <input
              id="dashboard-note-text"
              name="noteText"
              type="text"
              aria-label="Session note"
              placeholder="Add decision / mix note..."
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              style={{ flex: 1 }}
            />
            <button
              onClick={async () => {
                if (!noteText.trim()) return;
                await onAction('add_note', { category: 'decision', content: noteText.trim() });
                setNoteText('');
                await onRefresh();
                onNotify('Note logged.');
              }}
            >
              <Plus size={12} /> Log
            </button>
          </div>
          <div className="stack" style={{ gap: 4, maxHeight: 100, overflowY: 'auto' }}>
            {notes.length === 0 && <div className="muted">No project notes yet.</div>}
            {notes.map((n) => (
              <div key={n.id} className="tiny" style={{ background: 'var(--bg-0)', padding: '4px 8px', borderRadius: 4 }}>
                <span className="badge" style={{ marginRight: 6 }}>{n.category}</span>{n.content}
              </div>
            ))}
          </div>
          <div className="row" style={{ marginTop: 4 }}>
            <input id="dashboard-memory-key" name="memoryKey" type="text" aria-label="Preference key" placeholder="Preference key" value={memKey} onChange={(e) => setMemKey(e.target.value)} style={{ width: 130 }} />
            <input id="dashboard-memory-value" name="memoryValue" type="text" aria-label="Preference value" placeholder="Value" value={memVal} onChange={(e) => setMemVal(e.target.value)} style={{ flex: 1 }} />
            <button
              onClick={async () => {
                if (!memKey.trim()) return;
                await onAction('save_memory', { scope: 'user', key: memKey.trim(), value: memVal.trim() });
                setMemKey(''); setMemVal('');
                await onRefresh();
                onNotify('Saved producer preference.');
              }}
            >
              Save
            </button>
          </div>
          {memory.length > 0 && (
            <div className="row">
              {memory.map((m) => (
                <span key={`${m.scope}:${m.key}`} className="badge">{m.key}: {String(m.value)}</span>
              ))}
            </div>
          )}
        </div>

        <div className="card stack">
          <div className="card-title"><Activity size={14} color="#38bdf8" /> Change History & Live Events</div>
          <div className="stack" style={{ gap: 4, maxHeight: 190, overflowY: 'auto' }}>
            {history.length === 0 && events.length === 0 && (
              <div className="muted">No activity recorded yet.</div>
            )}
            {history.slice(0, 6).map((h) => (
              <div key={h.id} className="tiny" style={{ background: 'var(--bg-0)', padding: '4px 8px', borderRadius: 4 }}>
                <strong style={{ color: '#22c55e' }}>[{h.action}]</strong> {h.summary}
              </div>
            ))}
            {events.slice(-6).reverse().map((e) => (
              <div key={`${e.seq}-${e.type}`} className="tiny mono" style={{ padding: '2px 6px', borderLeft: '2px solid var(--cyan)' }}>
                #{e.seq} {e.type}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

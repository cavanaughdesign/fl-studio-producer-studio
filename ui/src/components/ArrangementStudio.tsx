import React, { useEffect, useState } from 'react';
import { Copy, LayoutList, Mic2, Save } from 'lucide-react';
import type { ArrangementData, ArrangementSectionData, FullStudioState, VocalLayerSpecData } from '../types';

const DEFAULT_SECTIONS: ArrangementSectionData[] = [
  { id: 's1', name: 'Intro', type: 'intro', start_bar: 1, bars: 8, energy: 0.25, color: '#38bdf8', pattern_indices: [2], active_channels: [0, 3, 6], notes: 'Filter sweep in; establish mood.' },
  { id: 's2', name: 'Verse 1', type: 'verse', start_bar: 9, bars: 16, energy: 0.58, color: '#3b82f6', pattern_indices: [1], active_channels: [0, 1, 3, 5, 6], notes: 'Drop bass on bar 13.' },
  { id: 's3', name: 'Chorus / Drop 1', type: 'chorus', start_bar: 25, bars: 16, energy: 0.92, color: '#f59e0b', pattern_indices: [3], active_channels: [0, 1, 2, 3, 4, 5, 6, 7], notes: 'Full kit + lead hook.' },
  { id: 's4', name: 'Breakdown', type: 'breakdown', start_bar: 41, bars: 8, energy: 0.34, color: '#a855f7', pattern_indices: [4], active_channels: [4, 5, 6], notes: 'Remove kick; wash reverb send.' },
  { id: 's5', name: 'Drop 2', type: 'drop', start_bar: 49, bars: 8, energy: 0.98, color: '#ef4444', pattern_indices: [3], active_channels: [0, 1, 2, 3, 4, 5, 6, 7], notes: 'Snare roll pickup on bar 48.' },
  { id: 's6', name: 'Outro', type: 'outro', start_bar: 57, bars: 8, energy: 0.2, color: '#14b8a6', pattern_indices: [2], active_channels: [0, 3, 6], notes: 'DJ tail out.' },
];

interface Props {
  state: FullStudioState;
  theme?: 'light' | 'dark';
  onAction: (action: string, params?: Record<string, unknown>) => Promise<unknown>;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const ArrangementStudio: React.FC<Props> = ({ state, theme = 'dark', onAction, onRefresh, onNotify }) => {
  const isLight = theme === 'light';
  const [selectedPlanId, setSelectedPlanId] = useState<string>(state.arrangements[0]?.id ?? '');
  const saved = state.arrangements.find((a) => a.id === selectedPlanId) ?? state.arrangements[0];
  const [sections, setSections] = useState<ArrangementSectionData[]>(
    saved?.sections?.length ? saved.sections : DEFAULT_SECTIONS
  );
  const [vocalStyle, setVocalStyle] = useState<'pop_rnb' | 'hiphop_trap' | 'edm_vocal'>('pop_rnb');
  const [vocalLayers, setVocalLayers] = useState<VocalLayerSpecData[]>([]);
  const [busyVocal, setBusyVocal] = useState(false);

  // Sync sections when chat/server adds or updates arrangement plans
  const latestArrSignature = state.arrangements.map((a) => `${a.id}:${a.updated_at ?? a.sections.length}`).join('|');
  useEffect(() => {
    const target = state.arrangements.find((a) => a.id === selectedPlanId) ?? state.arrangements[0];
    if (!target) return;
    if (target.id !== selectedPlanId) {
      setSelectedPlanId(target.id);
    }
    if (target.sections?.length) {
      setSections(target.sections);
    }
  }, [latestArrSignature, selectedPlanId, state.arrangements]);

  const totalBars = sections.reduce((sum, s) => sum + s.bars, 0);

  const curvePoints = sections
    .map((s) => {
      const midBar = s.start_bar + s.bars / 2;
      const x = (midBar / Math.max(1, totalBars)) * 600;
      const y = 92 - s.energy * 74;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="stack">
      <div className="card stack">
        <div className="card-header">
          <div className="card-title"><LayoutList size={14} color="#f59e0b" /> Arrangement Studio ({totalBars} bars)</div>
          <div className="row">
            {state.arrangements.length > 0 && (
              <select
                id="arr-plan-select"
                name="arrangementPlanSelect"
                aria-label="Saved arrangement plan"
                value={saved?.id ?? ''}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedPlanId(nextId);
                  const found = state.arrangements.find((a) => a.id === nextId);
                  if (found?.sections?.length) setSections(found.sections);
                }}
              >
                {state.arrangements.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({a.sections.length}s)</option>
                ))}
              </select>
            )}
            <span className="badge sim">Planner Mode (Playlist clip editing limited by FL API)</span>
            <button
              className="primary"
              onClick={async () => {
                const energy_curve = sections.flatMap((s) => [
                  { bar: s.start_bar, energy: s.energy },
                  { bar: s.start_bar + s.bars - 1, energy: s.energy },
                ]);
                await onAction('save_arrangement', {
                  id: saved?.id,
                  name: saved?.name ?? `${state.project.title} Blueprint`,
                  sections,
                  energy_curve,
                });
                await onRefresh();
                onNotify('Saved arrangement blueprint to SQLite.');
              }}
            >
              <Save size={12} /> Save Blueprint
            </button>
          </div>
        </div>

        {/* Vocal Stack Arrangement Generator */}
        <div className="row" style={{ background: 'var(--bg-0)', padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border-0)', justifyContent: 'space-between' }}>
          <div className="row">
            <Mic2 size={13} color="var(--cyan)" />
            <span className="tiny" style={{ fontWeight: 700 }}>Vocal Stack Blueprint</span>
            <select
              id="arr-vocal-style"
              name="vocalArrangementStyle"
              aria-label="Vocal arrangement style"
              value={vocalStyle}
              onChange={(e) => setVocalStyle(e.target.value as 'pop_rnb' | 'hiphop_trap' | 'edm_vocal')}
            >
              <option value="pop_rnb">Pop / R&amp;B</option>
              <option value="hiphop_trap">Hip-Hop / Trap</option>
              <option value="edm_vocal">EDM Vocal</option>
            </select>
          </div>
          <button
            className="cyan"
            disabled={busyVocal}
            onClick={async () => {
              setBusyVocal(true);
              try {
                const res = (await onAction('plan_vocal_arrangement', {
                  name: `${state.project.title} — ${vocalStyle.toUpperCase()} Vocal`,
                  style: vocalStyle,
                  total_bars: Math.max(32, Math.min(256, totalBars || 64)),
                })) as { plan?: ArrangementData; vocal_layers?: VocalLayerSpecData[] };
                if (res.plan) {
                  setSelectedPlanId(res.plan.id);
                  setSections(res.plan.sections);
                }
                if (Array.isArray(res.vocal_layers)) {
                  setVocalLayers(res.vocal_layers);
                }
                await onRefresh();
                onNotify(`Generated ${vocalStyle} vocal arrangement blueprint.`);
              } catch (err) {
                onNotify(`Vocal plan failed: ${err instanceof Error ? err.message : String(err)}`);
              } finally {
                setBusyVocal(false);
              }
            }}
          >
            <Mic2 size={12} /> {busyVocal ? 'Generating...' : 'Generate Vocal Plan'}
          </button>
        </div>

        {vocalLayers.length > 0 && (
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {vocalLayers.map((vl) => (
              <div key={vl.section} className="stat-box" style={{ padding: '4px 8px', minWidth: 145 }}>
                <div style={{ fontSize: 10.5, fontWeight: 700 }}>{vl.section}</div>
                <div className="row" style={{ gap: 3, marginTop: 2 }}>
                  {vl.lead && <span className="badge live" style={{ fontSize: 9, padding: '1px 4px' }}>Lead</span>}
                  {vl.doubles_lr && <span className="badge cyan" style={{ fontSize: 9, padding: '1px 4px' }}>2x L/R</span>}
                  {vl.harmonies_high_low && <span className="badge sim" style={{ fontSize: 9, padding: '1px 4px' }}>Harm</span>}
                  {vl.adlibs && <span className="badge" style={{ fontSize: 9, padding: '1px 4px' }}>Ad-lib</span>}
                </div>
                <div className="tiny" style={{ fontSize: 9.5, marginTop: 2 }}>{vl.fx_throws}</div>
              </div>
            ))}
          </div>
        )}

        <div className="arr-bar-track">
          {sections.map((s, idx) => (
            <div
              key={s.id}
              className="arr-block"
              style={{
                flex: s.bars,
                background: `${s.color}26`,
                borderTop: `4px solid ${s.color}`,
              }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: 12 }}>{s.name}</div>
                <div className="tiny">Bars {s.start_bar}–{s.start_bar + s.bars - 1} ({s.bars}b)</div>
              </div>
              <div className="stack" style={{ gap: 3, marginTop: 6 }}>
                <label className="tiny">
                  Energy {Math.round(s.energy * 100)}%
                  <input
                    id={`arr-energy-${s.id}`}
                    name={`arrEnergy_${s.id}`}
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    style={{ width: '100%' }}
                    value={s.energy}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setSections((prev) => prev.map((x, i) => (i === idx ? { ...x, energy: val } : x)));
                    }}
                  />
                </label>
                <div className="tiny">{s.notes}</div>
              </div>
            </div>
          ))}
        </div>

        {/* Energy Curve SVG */}
        <div style={{ background: 'var(--bg-0)', border: '1px solid var(--border-0)', borderRadius: 6, padding: 8 }}>
          <div className="tiny" style={{ marginBottom: 4 }}>Song Energy Curve</div>
          <svg viewBox="0 0 600 112" style={{ width: '100%', height: 112, display: 'block' }}>
            <line x1="0" y1="92" x2="600" y2="92" stroke={isLight ? '#cbd5e1' : '#2a3142'} strokeWidth="1" />
            <line x1="0" y1="54" x2="600" y2="54" stroke={isLight ? '#cbd5e1' : '#2a3142'} strokeDasharray="4 4" strokeWidth="1" />
            <line x1="0" y1="16" x2="600" y2="16" stroke={isLight ? '#cbd5e1' : '#2a3142'} strokeDasharray="4 4" strokeWidth="1" />
            {curvePoints && (
              <polyline fill="none" stroke={isLight ? '#d97706' : '#f59e0b'} strokeWidth="2.5" points={curvePoints} />
            )}
            {sections.map((s) => {
              const x = ((s.start_bar + s.bars / 2) / Math.max(1, totalBars)) * 600;
              const y = 92 - s.energy * 74;
              const labelY = s.energy < 0.45 ? y + 15 : Math.max(12, y - 9);
              return (
                <g key={s.id}>
                  <circle cx={x} cy={y} r="4.5" fill={s.color} stroke={isLight ? '#ffffff' : '#0f1117'} strokeWidth="1.5" />
                  <text x={x} y={labelY} textAnchor="middle" fill={isLight ? '#334155' : '#cbd5e1'} fontSize="9">{s.name}</text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      <div className="grid-2">
        <div className="card stack">
          <div className="card-title">Instrument Density Matrix</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: 4 }}>Channel</th>
                  {sections.map((s) => <th key={s.id} style={{ padding: 4 }}>{s.name}</th>)}
                </tr>
              </thead>
              <tbody>
                {state.project.channels.map((ch) => (
                  <tr key={ch.index} style={{ borderTop: '1px solid var(--border-0)' }}>
                    <td style={{ padding: 4, fontWeight: 600 }}>{ch.name}</td>
                    {sections.map((s, sIdx) => {
                      const on = s.active_channels.includes(ch.index);
                      return (
                        <td key={s.id} style={{ textAlign: 'center', padding: 3 }}>
                          <button
                            style={{
                              width: '100%',
                              height: 18,
                              padding: 0,
                              background: on ? s.color : 'var(--bg-0)',
                              borderColor: on ? s.color : 'var(--border-0)',
                            }}
                            onClick={() =>
                              setSections((prev) =>
                                prev.map((sec, i) =>
                                  i !== sIdx
                                    ? sec
                                    : {
                                        ...sec,
                                        active_channels: on
                                          ? sec.active_channels.filter((x) => x !== ch.index)
                                          : [...sec.active_channels, ch.index],
                                      }
                                )
                              )
                            }
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card stack">
          <div className="card-title">FL Studio Patterns Organizer</div>
          <div className="stack" style={{ gap: 6 }}>
            {state.project.patterns.map((p) => (
              <div key={p.index} className="row" style={{ justifyContent: 'space-between', background: 'var(--bg-0)', padding: '6px 8px', borderRadius: 6, borderLeft: `3px solid ${p.color}` }}>
                <span>
                  <strong>#{p.index} {p.name}</strong>{' '}
                  <span className="tiny">({p.length_steps} steps){p.is_current ? ' · ACTIVE' : ''}</span>
                </span>
                <div className="row">
                  <button
                    onClick={async () => {
                      await onAction('select_pattern', { index: p.index });
                      await onRefresh();
                    }}
                  >
                    Select
                  </button>
                  <button
                    onClick={async () => {
                      await onAction('clone_pattern', { index: p.index, name: `${p.name} Copy` });
                      await onRefresh();
                      onNotify(`Cloned "${p.name}".`);
                    }}
                  >
                    <Copy size={11} /> Clone
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

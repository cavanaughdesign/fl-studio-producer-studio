import React, { useState } from 'react';
import { AudioLines, Bookmark, GitMerge, Mic2, SlidersHorizontal, Sparkles } from 'lucide-react';
import type {
  AudioAnalysisData,
  FullStudioState,
  GeminiAudioAuditData,
  VocalDspData,
  VocalMaskingData,
} from '../types';

interface Props {
  state: FullStudioState;
  onAction: (action: string, params?: Record<string, unknown>) => Promise<unknown>;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const IntelligentMixer: React.FC<Props> = ({ state, onAction, onRefresh, onNotify }) => {
  const { project, snapshots } = state;
  const [analysis, setAnalysis] = useState<AudioAnalysisData | null>(null);
  const [groupDelta, setGroupDelta] = useState(-0.05);
  const [selectedGroup, setSelectedGroup] = useState<number[]>([1, 2, 3]);
  const [vocalPath, setVocalPath] = useState('');
  const [beatPath, setBeatPath] = useState('');
  const [geminiFocus, setGeminiFocus] = useState<'vocal_take' | 'vocal_vs_beat' | 'full_mix' | 'reference_compare' | 'arrangement_map'>('vocal_take');
  const [vocalDsp, setVocalDsp] = useState<VocalDspData | null>(null);
  const [vocalMasking, setVocalMasking] = useState<VocalMaskingData | null>(null);
  const [geminiAudit, setGeminiAudit] = useState<GeminiAudioAuditData | null>(null);
  const [leadTrack, setLeadTrack] = useState(Math.min(6, Math.max(1, state.project.mixer_tracks.find((t) => t.index > 0)?.index ?? 1)));
  const [reverbSend, setReverbSend] = useState(8);
  const [delaySend, setDelaySend] = useState(9);
  const [busyVocalAction, setBusyVocalAction] = useState<string | null>(null);

  const runMixAnalysis = async () => {
    const res = (await onAction('analyze_mix_demo', {})) as { analysis?: AudioAnalysisData };
    if (res.analysis) {
      setAnalysis(res.analysis);
      onNotify(`Analyzed audio (${res.analysis.engine}, ${res.analysis.integratedLufs} LUFS).`);
    }
  };

  const runVocalDsp = async () => {
    setBusyVocalAction('dsp');
    try {
      const res = (await onAction('analyze_vocal_dsp', {
        ...(vocalPath.trim() ? { vocal_path: vocalPath.trim() } : {}),
        ...(beatPath.trim() ? { instrumental_path: beatPath.trim() } : {}),
      })) as { vocal?: VocalDspData; masking?: VocalMaskingData | null; demo?: boolean };
      if (res.vocal) setVocalDsp(res.vocal);
      setVocalMasking(res.masking ?? null);
      onNotify(
        res.demo
          ? 'Ran Vocal DSP & Masking preview (synthesized demo stem).'
          : `Analyzed vocal stem (sibilance: ${res.vocal?.sibilance_risk ?? 'ok'}).`
      );
    } catch (err) {
      onNotify(`Vocal DSP failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyVocalAction(null);
    }
  };

  const runGeminiAudit = async () => {
    if (!vocalPath.trim()) {
      onNotify('Enter a local vocal/mix file path (inside allowed dirs) to run Gemini Audio Audit.');
      return;
    }
    setBusyVocalAction('gemini');
    try {
      const res = (await onAction('analyze_audio_gemini', {
        file_path: vocalPath.trim(),
        ...(beatPath.trim() ? { secondary_file_path: beatPath.trim() } : {}),
        focus: geminiFocus,
      })) as GeminiAudioAuditData;
      setGeminiAudit(res);
      if (res.vocal_dsp) setVocalDsp(res.vocal_dsp);
      if (res.masking) setVocalMasking(res.masking);
      onNotify(
        res.gemini_used
          ? `Gemini (${res.model}) completed ${res.focus} critique.`
          : 'Gemini key unset — returned local DSP measurements.'
      );
    } catch (err) {
      onNotify(`Gemini audit failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyVocalAction(null);
    }
  };

  const stageVocalChain = async () => {
    setBusyVocalAction('chain');
    try {
      await onAction('stage_vocal_chain_plan', {
        lead_track: leadTrack,
        reverb_send_track: reverbSend > 0 ? reverbSend : undefined,
        delay_send_track: delaySend > 0 ? delaySend : undefined,
      });
      await onRefresh();
      onNotify(`Staged non-destructive vocal chain plan for Track ${leadTrack}. Review in top banner!`);
    } catch (err) {
      onNotify(`Stage vocal chain failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyVocalAction(null);
    }
  };

  return (
    <div className="stack">
      <div className="card">
        <div className="card-header">
          <div className="card-title"><SlidersHorizontal size={14} color="#f59e0b" /> Intelligent Mixer ({project.mixer_tracks.length} tracks)</div>
          <div className="row">
            <button
              onClick={async () => {
                await onAction('create_snapshot', { name: `Mix Snap rev #${project.revision}`, scope: 'mixer' });
                await onRefresh();
                onNotify('Saved Mixer A/B snapshot.');
              }}
            >
              <Bookmark size={12} /> Save Mix Snap
            </button>
            <button
              onClick={async () => {
                await onAction('group_adjust_mixer', { tracks: selectedGroup, delta: groupDelta });
                await onRefresh();
                onNotify(`Adjusted Drum tracks (${selectedGroup.join(',')}) by ${groupDelta}.`);
              }}
            >
              Group Trim ({groupDelta >= 0 ? '+' : ''}{groupDelta})
            </button>
            <button className="cyan" onClick={() => void runMixAnalysis()}>
              <AudioLines size={12} /> Measure Audio
            </button>
          </div>
        </div>

        <div className="mixer-rack">
          {project.mixer_tracks.map((t) => {
            const pL = Math.min(100, Math.round((t.peak_left ?? t.peak ?? 0.2) * 100));
            const pR = Math.min(100, Math.round((t.peak_right ?? t.peak ?? 0.2) * 100));
            const inGroup = selectedGroup.includes(t.index);
            return (
              <div
                key={t.index}
                className="mixer-strip"
                style={{ borderTop: `3px solid ${t.color}` }}
              >
                <div className="mixer-strip-name" title={t.name}>{t.name}</div>
                <div className="row" style={{ gap: 2 }}>
                  <button
                    className={`icon-btn tiny ${inGroup ? 'active' : ''}`}
                    style={{ padding: '1px 4px', fontSize: 10 }}
                    onClick={() =>
                      setSelectedGroup((prev) =>
                        prev.includes(t.index) ? prev.filter((x) => x !== t.index) : [...prev, t.index]
                      )
                    }
                    title="Include in group trim"
                  >
                    G
                  </button>
                  <button
                    className={`icon-btn tiny ${t.is_muted ? 'danger' : ''}`}
                    style={{ padding: '1px 4px', fontSize: 10 }}
                    onClick={async () => {
                      await onAction('set_mixer', { track: t.index, field: 'mute', value: null });
                      await onRefresh();
                    }}
                  >
                    M
                  </button>
                  <button
                    className={`icon-btn tiny ${t.is_solo ? 'active' : ''}`}
                    style={{ padding: '1px 4px', fontSize: 10 }}
                    onClick={async () => {
                      await onAction('set_mixer', { track: t.index, field: 'solo', value: null });
                      await onRefresh();
                    }}
                  >
                    S
                  </button>
                  <button
                    className={`icon-btn tiny ${t.is_armed ? 'danger' : ''}`}
                    style={{ padding: '1px 4px', fontSize: 10 }}
                    onClick={async () => {
                      await onAction('set_mixer', { track: t.index, field: 'arm' });
                      await onRefresh();
                    }}
                  >
                    R
                  </button>
                </div>

                <div className="row" style={{ alignItems: 'flex-end', gap: 6, flexWrap: 'nowrap' }}>
                  <div className="meter-bar-wrap">
                    <div className="meter-col" style={{ height: `${pL}%` }} />
                    <div className="meter-col" style={{ height: `${pR}%` }} />
                  </div>
                  <input
                    id={`mixer-vol-${t.index}`}
                    name={`mixerVol_${t.index}`}
                    className="fader-slider"
                    type="range"
                    min={0}
                    max={1.25}
                    step={0.01}
                    aria-label={`${t.name} volume`}
                    value={t.volume}
                    onChange={async (e) => {
                      await onAction('set_mixer', { track: t.index, field: 'volume', value: Number(e.target.value) });
                      await onRefresh();
                    }}
                  />
                </div>

                <div className="tiny mono">{t.volume_db >= 0 ? `+${t.volume_db.toFixed(1)}` : t.volume_db.toFixed(1)} dB</div>

                <label className="tiny" style={{ width: '100%' }}>
                  Pan {t.pan.toFixed(1)}
                  <input
                    id={`mixer-pan-${t.index}`}
                    name={`mixerPan_${t.index}`}
                    type="range"
                    min={-1}
                    max={1}
                    step={0.05}
                    style={{ width: '100%' }}
                    value={t.pan}
                    onChange={async (e) => {
                      await onAction('set_mixer', { track: t.index, field: 'pan', value: Number(e.target.value) });
                      await onRefresh();
                    }}
                  />
                </label>

                <label className="tiny" style={{ width: '100%' }}>
                  Width {t.stereo_separation.toFixed(1)}
                  <input
                    id={`mixer-width-${t.index}`}
                    name={`mixerWidth_${t.index}`}
                    type="range"
                    min={-1}
                    max={1}
                    step={0.05}
                    style={{ width: '100%' }}
                    value={t.stereo_separation}
                    onChange={async (e) => {
                      await onAction('set_mixer', { track: t.index, field: 'stereo_sep', value: Number(e.target.value) });
                      await onRefresh();
                    }}
                  />
                </label>

                {(t.slots?.length ?? 0) > 0 && (
                  <div className="tiny" style={{ width: '100%', textAlign: 'center', color: 'var(--cyan)' }}>
                    {t.slots!.map((s) => s.name.replace('Fruity ', '')).join(', ')}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="row" style={{ marginTop: 6 }}>
          <label className="tiny">
            Group Delta:
            <input
              id="group-delta-input"
              name="groupDelta"
              type="number"
              step={0.01}
              min={-0.3}
              max={0.3}
              value={groupDelta}
              onChange={(e) => setGroupDelta(Number(e.target.value))}
              style={{ width: 68, marginLeft: 6 }}
            />
          </label>
          <span className="tiny">Selected group: [{selectedGroup.join(', ')}]</span>
        </div>
      </div>

      <div className="grid-2">
        <div className="card stack">
          <div className="card-title"><GitMerge size={14} color="#38bdf8" /> Routing Matrix & Mix Snapshots</div>
          <div className="row" style={{ gap: 6 }}>
            {project.mixer_routing.map((e, i) => {
              const srcName = project.mixer_tracks.find((t) => t.index === e.source)?.name ?? `#${e.source}`;
              const dstName = project.mixer_tracks.find((t) => t.index === e.dest)?.name ?? `#${e.dest}`;
              return (
                <span key={i} className="badge">
                  {srcName} → {dstName} ({Math.round(e.level * 100)}%)
                </span>
              );
            })}
          </div>
          <div className="tiny">Mixer A/B Snapshots</div>
          <div className="row">
            {snapshots.filter((s) => s.scope === 'mixer' || s.scope === 'project').slice(0, 5).map((s) => (
              <button
                key={s.id}
                onClick={async () => {
                  await onAction('restore_snapshot', { snapshot_id: s.id });
                  await onRefresh();
                  onNotify(`Recalled "${s.name}".`);
                }}
              >
                {s.name}
              </button>
            ))}
          </div>
        </div>

        <div className="card stack">
          <div className="card-header" style={{ marginBottom: 4 }}>
            <div className="card-title"><AudioLines size={14} color="#22c55e" /> Local DSP Audio Analysis</div>
            {analysis && <span className="badge live">{analysis.engine}</span>}
          </div>
          {!analysis ? (
            <div className="muted">Click "Measure Audio" above to run FFT spectrum, LUFS, true-peak, dynamic range, and stereo correlation analysis.</div>
          ) : (
            <>
              <div className="grid-4">
                <div className="stat-box"><div className="stat-lbl">LUFS</div><div className="stat-val" style={{ fontSize: 13 }}>{analysis.integratedLufs}</div></div>
                <div className="stat-box"><div className="stat-lbl">TRUE PEAK</div><div className="stat-val" style={{ fontSize: 13 }}>{analysis.truePeakDb} dB</div></div>
                <div className="stat-box"><div className="stat-lbl">DR / CREST</div><div className="stat-val" style={{ fontSize: 13 }}>{analysis.crestFactorDb} dB</div></div>
                <div className="stat-box"><div className="stat-lbl">STEREO CORR</div><div className="stat-val" style={{ fontSize: 13 }}>{analysis.stereoCorrelation}</div></div>
              </div>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 68, padding: '6px 0' }}>
                {analysis.bands.map((b) => {
                  const pct = Math.max(8, Math.min(100, ((b.db + 70) / 70) * 100));
                  return (
                    <div key={b.name} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', height: '100%', justifyContent: 'flex-end' }}>
                      <div title={`${b.name}: ${b.db} dB`} style={{ width: '100%', height: `${pct}%`, background: 'linear-gradient(to top, #38bdf8, #a855f7)', borderRadius: '3px 3px 0 0' }} />
                      <div className="tiny" style={{ fontSize: 9, marginTop: 2 }}>{b.name.replace('_', ' ')}</div>
                    </div>
                  );
                })}
              </div>
              {analysis.recommendations.map((r, i) => (
                <div key={i} className="tiny">• {r}</div>
              ))}
            </>
          )}
        </div>
      </div>

      {/* Vocal DSP, Masking & Gemini Multimodal Audio Intelligence */}
      <div className="card stack">
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div className="card-title"><Mic2 size={14} color="#a855f7" /> Vocal DSP, Masking &amp; Gemini Audio Audit</div>
          <div className="row">
            <button disabled={busyVocalAction !== null} onClick={() => void runVocalDsp()}>
              <AudioLines size={12} /> {busyVocalAction === 'dsp' ? 'Analyzing...' : 'Vocal DSP Check'}
            </button>
            <button className="cyan" disabled={busyVocalAction !== null} onClick={() => void runGeminiAudit()}>
              <Sparkles size={12} /> {busyVocalAction === 'gemini' ? 'Listening...' : 'Gemini Audio Audit'}
            </button>
          </div>
        </div>

        <div className="row" style={{ gap: 6 }}>
          <input
            id="mixer-vocal-path"
            name="vocalStemPath"
            type="text"
            aria-label="Vocal or mix audio file path"
            placeholder="Optional vocal/mix WAV/MP3 path..."
            value={vocalPath}
            onChange={(e) => setVocalPath(e.target.value)}
            style={{ flex: 1, minWidth: 180 }}
          />
          <input
            id="mixer-beat-path"
            name="instrumentalStemPath"
            type="text"
            aria-label="Optional instrumental or reference file path"
            placeholder="Optional beat/reference path..."
            value={beatPath}
            onChange={(e) => setBeatPath(e.target.value)}
            style={{ flex: 1, minWidth: 180 }}
          />
          <select
            id="mixer-gemini-focus"
            name="geminiAuditFocus"
            aria-label="Gemini audio analysis focus"
            value={geminiFocus}
            onChange={(e) => setGeminiFocus(e.target.value as typeof geminiFocus)}
          >
            <option value="vocal_take">Vocal Take</option>
            <option value="vocal_vs_beat">Vocal vs Beat</option>
            <option value="full_mix">Full Mix</option>
            <option value="reference_compare">Reference Compare</option>
            <option value="arrangement_map">Arrangement Map</option>
          </select>
        </div>

        <div className="row" style={{ gap: 6, background: 'var(--bg-0)', padding: '6px 8px', borderRadius: 6 }}>
          <span className="tiny" style={{ fontWeight: 700 }}>Vocal Chain Plan:</span>
          <label className="tiny row" style={{ gap: 4 }}>
            Lead Trk
            <input id="vocal-lead-track" name="vocalLeadTrack" type="number" min={1} max={125} value={leadTrack} onChange={(e) => setLeadTrack(Number(e.target.value))} style={{ width: 52 }} />
          </label>
          <label className="tiny row" style={{ gap: 4 }}>
            Reverb Send
            <input id="vocal-reverb-send" name="vocalReverbSend" type="number" min={0} max={125} value={reverbSend} onChange={(e) => setReverbSend(Number(e.target.value))} style={{ width: 52 }} />
          </label>
          <label className="tiny row" style={{ gap: 4 }}>
            Delay Send
            <input id="vocal-delay-send" name="vocalDelaySend" type="number" min={0} max={125} value={delaySend} onChange={(e) => setDelaySend(Number(e.target.value))} style={{ width: 52 }} />
          </label>
          <button className="primary" disabled={busyVocalAction !== null} onClick={() => void stageVocalChain()}>
            {busyVocalAction === 'chain' ? 'Staging...' : 'Stage Vocal Chain Plan'}
          </button>
        </div>

        {vocalDsp && (
          <div className="grid-4">
            <div className="stat-box">
              <div className="stat-lbl">SIBILANCE (5–9 kHz)</div>
              <div className="stat-val" style={{ fontSize: 13 }}>{vocalDsp.sibilance_ratio_db} dB</div>
              <div className="tiny">{vocalDsp.sibilance_risk.toUpperCase()}</div>
            </div>
            <div className="stat-box">
              <div className="stat-lbl">PLOSIVE / RUMBLE</div>
              <div className="stat-val" style={{ fontSize: 13 }}>{vocalDsp.plosive_rumble_db} dB</div>
              <div className="tiny">{vocalDsp.plosive_risk.toUpperCase()}</div>
            </div>
            <div className="stat-box">
              <div className="stat-lbl">PHRASES / ACTIVE</div>
              <div className="stat-val" style={{ fontSize: 13 }}>{vocalDsp.phrase_count}</div>
              <div className="tiny">{Math.round(vocalDsp.active_ratio * 100)}% active</div>
            </div>
            <div className="stat-box">
              <div className="stat-lbl">MASKING COLLISIONS</div>
              <div className="stat-val" style={{ fontSize: 13 }}>{vocalMasking ? vocalMasking.overall_collision_count : '—'}</div>
              <div className="tiny">{vocalMasking ? vocalMasking.summary : 'Add beat stem'}</div>
            </div>
          </div>
        )}

        {geminiAudit && (
          <div className="stat-box stack" style={{ gap: 4 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="tiny" style={{ fontWeight: 700 }}>Gemini ({geminiAudit.model}) — {geminiAudit.focus}</span>
              <span className={`badge ${geminiAudit.gemini_used ? 'live' : 'sim'}`}>
                {geminiAudit.gemini_used ? 'GEMINI LIVE' : 'LOCAL DSP FALLBACK'}
              </span>
            </div>
            {geminiAudit.gemini_analysis ? (
              <>
                <div className="tiny">{geminiAudit.gemini_analysis.summary}</div>
                {geminiAudit.gemini_analysis.eq_and_chain_actions.slice(0, 4).map((a, i) => (
                  <div key={i} className="tiny">• {a}</div>
                ))}
              </>
            ) : (
              <div className="tiny muted">{geminiAudit.fallback_reason}</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

import React, { useMemo, useRef, useState } from 'react';
import { Copy, FolderSearch, Play, Search, Scissors, Sparkles } from 'lucide-react';
import type { FullStudioState, SampleData } from '../types';

interface Props {
  state: FullStudioState;
  onAction: (action: string, params?: Record<string, unknown>) => Promise<unknown>;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const WaveformMini: React.FC<{ peaks: number[]; color: string }> = ({ peaks, color }) => {
  const step = Math.max(1, Math.floor(peaks.length / 48));
  const bars = [];
  for (let i = 0; i < peaks.length; i += step) bars.push(peaks[i]);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 1, height: 28, width: 120 }}>
      {bars.map((p, i) => (
        <div
          key={i}
          style={{
            flex: 1,
            height: `${Math.max(10, Math.min(100, Math.round(p * 100)))}%`,
            background: color,
            borderRadius: 1,
            opacity: 0.85,
          }}
        />
      ))}
    </div>
  );
};

export const SampleBrowser: React.FC<Props> = ({ state, onAction, onRefresh, onNotify }) => {
  const [query, setQuery] = useState('');
  const [kitFilter, setKitFilter] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [similar, setSimilar] = useState<Array<{ sample: SampleData; similarity: number }>>([]);
  const [dupeCount, setDupeCount] = useState<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const groups = useMemo(() => {
    const s = new Set<string>(['all']);
    for (const item of state.samples) s.add(item.kit_group);
    return Array.from(s);
  }, [state.samples]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.samples.filter((item) => {
      if (kitFilter !== 'all' && item.kit_group !== kitFilter) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.tags.some((t) => t.includes(q))) return false;
      return true;
    });
  }, [state.samples, query, kitFilter]);

  const audition = async (sample: SampleData) => {
    try {
      const res = (await onAction('get_sample_audio', { sample_id: sample.id })) as { data_url?: string };
      if (res.data_url && audioRef.current) {
        audioRef.current.src = res.data_url;
        await audioRef.current.play();
      }
      setSelectedId(sample.id);
    } catch (err) {
      onNotify(`Audition failed: ${err instanceof Error ? err.message : 'error'}`);
    }
  };

  return (
    <div className="stack">
      <audio ref={audioRef} style={{ display: 'none' }} />
      <div className="card stack">
        <div className="card-header">
          <div className="card-title"><FolderSearch size={14} color="#14b8a6" /> Sample & Audio Browser ({state.samples.length})</div>
          <div className="row">
            <button
              className="primary"
              onClick={async () => {
                const res = (await onAction('scan_samples', { seed_starter_kit: true })) as { scanned?: number };
                await onRefresh();
                onNotify(`Indexed ${res.scanned ?? 0} sample(s) (starter kit included).`);
              }}
            >
              Scan / Seed Starter Kit
            </button>
            <button
              onClick={async () => {
                const res = (await onAction('find_duplicates', {})) as { groups?: unknown[] };
                setDupeCount(res.groups?.length ?? 0);
                onNotify(`Duplicate check: ${res.groups?.length ?? 0} duplicate group(s).`);
              }}
            >
              <Copy size={12} /> Find Duplicates
            </button>
          </div>
        </div>

        <div className="row">
          <Search size={13} color="var(--text-2)" />
          <input
            id="sample-search-input"
            name="sampleQuery"
            type="text"
            aria-label="Search samples or tags"
            placeholder="Search samples or tags..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ flex: 1, minWidth: 160 }}
          />
          <select id="sample-kit-filter" name="kitFilter" aria-label="Filter by kit group" value={kitFilter} onChange={(e) => setKitFilter(e.target.value)}>
            {groups.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
          {dupeCount !== null && <span className="badge cyan">{dupeCount} duplicate group(s)</span>}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card muted">
          No samples indexed yet. Click <strong>Scan / Seed Starter Kit</strong> above to generate and analyze royalty-free starter drum & synth WAVs immediately.
        </div>
      ) : (
        <div className="card stack" style={{ gap: 6 }}>
          {filtered.map((s) => (
            <div
              key={s.id}
              className="row"
              style={{
                justifyContent: 'space-between',
                background: selectedId === s.id ? 'var(--bg-2)' : 'var(--bg-0)',
                padding: '6px 10px',
                borderRadius: 6,
                border: `1px solid ${selectedId === s.id ? 'var(--accent)' : 'var(--border-0)'}`,
              }}
            >
              <div className="row" style={{ gap: 10 }}>
                <button className="icon-btn primary" onClick={() => void audition(s)} title={`Audition ${s.name}`}>
                  <Play size={12} />
                </button>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 12 }}>{s.name}</div>
                  <div className="row" style={{ gap: 4 }}>
                    <span className="badge">{s.kit_group}</span>
                    {s.key_sig && <span className="badge cyan">{s.key_sig}</span>}
                    {s.bpm && <span className="badge sim">{s.bpm} BPM</span>}
                    <span className="tiny mono">{s.duration_sec.toFixed(2)}s · {s.peak_db} dB</span>
                  </div>
                </div>
              </div>

              <div className="row">
                <WaveformMini peaks={s.waveform_peaks} color={s.kit_group === 'kicks' ? '#ef4444' : s.kit_group === 'bass' ? '#06b6d4' : '#f59e0b'} />
                <button
                  onClick={async () => {
                    const res = (await onAction('find_similar', { sample_id: s.id })) as { matches?: Array<{ sample: SampleData; similarity: number }> };
                    setSimilar(res.matches ?? []);
                    setSelectedId(s.id);
                    onNotify(`Found ${res.matches?.length ?? 0} similar sound(s).`);
                  }}
                >
                  <Sparkles size={11} /> Similar
                </button>
                <button
                  onClick={async () => {
                    await onAction('process_sample', { sample_id: s.id, trim_threshold_db: -42, normalize_peak_db: -1.0 });
                    await onRefresh();
                    onNotify(`Trimmed & normalized copy created for ${s.name}.`);
                  }}
                >
                  <Scissors size={11} /> Trim/Norm
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {similar.length > 0 && (
        <div className="card stack">
          <div className="tiny">Sonically Similar Samples (Spectral Cosine Similarity)</div>
          <div className="row">
            {similar.map((m) => (
              <span key={m.sample.id} className="badge cyan">
                {m.sample.name} ({Math.round(m.similarity * 100)}%)
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

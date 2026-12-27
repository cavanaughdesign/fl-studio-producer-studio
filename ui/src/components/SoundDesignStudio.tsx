import React, { useMemo, useState } from 'react';
import { Bookmark, ChevronLeft, ChevronRight, Dices, Search, Sparkles, Sliders } from 'lucide-react';
import type { FullStudioState } from '../types';

interface SynthVar {
  id: string;
  label: string;
  intensity: number;
  params: Array<{ index: number; name: string; value: number }>;
}

interface Props {
  state: FullStudioState;
  onAction: (action: string, params?: Record<string, unknown>) => Promise<unknown>;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const SoundDesignStudio: React.FC<Props> = ({ state, onAction, onRefresh, onNotify }) => {
  const { project, plugin_snapshots } = state;
  const [selectedKey, setSelectedKey] = useState(project.plugins[0]?.target_key ?? '');
  const [search, setSearch] = useState('');
  const [direction, setDirection] = useState<'warmer' | 'brighter' | 'aggressive' | 'ambient'>('warmer');
  const [variations, setVariations] = useState<SynthVar[]>([]);
  const [randAmount, setRandAmount] = useState(0.12);
  const [snapName, setSnapName] = useState('');
  const [morphA, setMorphA] = useState('');
  const [morphB, setMorphB] = useState('');
  const [morphVal, setMorphVal] = useState(0.5);
  const [macroWarmth, setMacroWarmth] = useState(0.5);

  const plugin = project.plugins.find((p) => p.target_key === selectedKey) ?? project.plugins[0];
  const filteredParams = useMemo(() => {
    if (!plugin) return [];
    const q = search.trim().toLowerCase();
    return plugin.params.filter(
      (p) => !q || p.name.toLowerCase().includes(q) || (p.category?.toLowerCase().includes(q) ?? false)
    );
  }, [plugin, search]);

  const relevantSnaps = plugin
    ? plugin_snapshots.filter((s) => s.target_key === plugin.target_key)
    : [];

  if (!plugin) {
    return <div className="card muted">No exposed plugins detected in this project.</div>;
  }

  return (
    <div className="stack">
      <div className="card stack">
        <div className="card-header">
          <div className="row">
            <span className="card-title"><Sliders size={14} color="#a855f7" /> Sound Design Studio</span>
            <select
              id="sound-design-plugin-select"
              name="pluginSelect"
              aria-label="Select plugin"
              value={plugin.target_key}
              onChange={(e) => {
                setSelectedKey(e.target.value);
                setVariations([]);
              }}
            >
              {project.plugins.map((p) => (
                <option key={p.target_key} value={p.target_key}>
                  {p.name} ({p.target_key})
                </option>
              ))}
            </select>
            <button
              className="icon-btn"
              title="Previous preset"
              onClick={async () => {
                await onAction('plugin_preset', { index: plugin.plugin_index, slot_index: plugin.slot_index, dir: 'prev' });
                await onRefresh();
              }}
            >
              <ChevronLeft size={14} />
            </button>
            <span className="tiny mono">Preset #{plugin.preset_index + 1}/{Math.max(1, plugin.preset_count)}</span>
            <button
              className="icon-btn"
              title="Next preset"
              onClick={async () => {
                await onAction('plugin_preset', { index: plugin.plugin_index, slot_index: plugin.slot_index, dir: 'next' });
                await onRefresh();
              }}
            >
              <ChevronRight size={14} />
            </button>
          </div>

          <div className="row">
            <select id="sound-design-direction" name="variationDirection" aria-label="Variation direction" value={direction} onChange={(e) => setDirection(e.target.value as typeof direction)}>
              <option value="warmer">Warmer / Less Bright</option>
              <option value="brighter">Brighter / Open</option>
              <option value="aggressive">More Aggressive</option>
              <option value="ambient">Lush / Ambient</option>
            </select>
            <button
              className="primary"
              onClick={async () => {
                const res = (await onAction('generate_synth_variations', {
                  plugin_index: plugin.plugin_index,
                  slot_index: plugin.slot_index,
                  direction,
                })) as { variations?: SynthVar[] };
                if (res.variations) {
                  setVariations(res.variations);
                  onNotify(`Generated 4 progressive "${direction}" variations.`);
                }
              }}
            >
              <Sparkles size={12} /> 4 Progressive Variations
            </button>
            <button
              onClick={async () => {
                await onAction('randomize_plugin', {
                  plugin_index: plugin.plugin_index,
                  slot_index: plugin.slot_index,
                  amount: randAmount,
                });
                await onRefresh();
                onNotify(`Randomized ${plugin.name} (±${Math.round(randAmount * 100)}%).`);
              }}
            >
              <Dices size={12} /> Randomize
            </button>
          </div>
        </div>

        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="row">
            <Search size={13} color="var(--text-2)" />
            <input
              id="sound-design-param-search"
              name="paramSearch"
              type="text"
              aria-label="Search parameters"
              placeholder="Search parameters (cutoff, drive, release...)"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ width: 240 }}
            />
          </div>
          <div className="row">
            <label className="tiny">
              Random ±{Math.round(randAmount * 100)}%
              <input id="sound-design-rand-amount" name="randAmount" type="range" min={0.02} max={0.4} step={0.02} value={randAmount} onChange={(e) => setRandAmount(Number(e.target.value))} style={{ width: 80, marginLeft: 6 }} />
            </label>
            <label className="tiny">
              Macro Warmth
              <input
                id="sound-design-macro-warmth"
                name="macroWarmth"
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={macroWarmth}
                style={{ width: 90, marginLeft: 6 }}
                onChange={async (e) => {
                  const val = Number(e.target.value);
                  setMacroWarmth(val);
                  const cutoff = plugin.params.find((p) => /cutoff|high/i.test(p.name));
                  const drive = plugin.params.find((p) => /drive|sat|warm/i.test(p.name));
                  if (cutoff) {
                    await onAction('set_plugin_param', { plugin_index: plugin.plugin_index, slot_index: plugin.slot_index, param_index: cutoff.index, value: Number((1 - val * 0.65).toFixed(3)) });
                  }
                  if (drive) {
                    await onAction('set_plugin_param', { plugin_index: plugin.plugin_index, slot_index: plugin.slot_index, param_index: drive.index, value: Number((val * 0.75).toFixed(3)) });
                  }
                  await onRefresh();
                }}
              />
            </label>
          </div>
        </div>
      </div>

      {variations.length > 0 && (
        <div className="grid-4">
          {variations.map((v) => (
            <div key={v.id} className="card stack" style={{ gap: 6 }}>
              <div className="card-header" style={{ marginBottom: 0 }}>
                <strong style={{ fontSize: 12 }}>{v.label}</strong>
                <span className="badge cyan">{Math.round(v.intensity * 100)}%</span>
              </div>
              <div className="tiny">
                {v.params.slice(0, 3).map((p) => `${p.name}: ${Math.round(p.value * 100)}%`).join(' · ')}
              </div>
              <button
                className="cyan"
                style={{ justifyContent: 'center' }}
                onClick={async () => {
                  for (const p of v.params) {
                    await onAction('set_plugin_param', {
                      plugin_index: plugin.plugin_index,
                      slot_index: plugin.slot_index,
                      param_index: p.index,
                      value: p.value,
                    });
                  }
                  await onRefresh();
                  onNotify(`Auditioning "${v.label}".`);
                }}
              >
                Audition
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="grid-2">
        <div className="card stack">
          <div className="tiny">Auto-Generated Parameter Surface ({filteredParams.length}/{plugin.param_count})</div>
          <div className="grid-2" style={{ gap: 8 }}>
            {filteredParams.map((p) => (
              <div key={p.index} style={{ background: 'var(--bg-0)', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border-0)' }}>
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 3 }}>
                  <span style={{ fontSize: 11, fontWeight: 600 }}>{p.name}</span>
                  <span className="tiny mono" style={{ color: 'var(--accent)' }}>{p.value_string}</span>
                </div>
                <input
                  id={`plugin-param-${plugin.target_key.replace(/[^a-zA-Z0-9_-]/g, '_')}-${p.index}`}
                  name={`pluginParam_${p.index}`}
                  type="range"
                  aria-label={p.name}
                  min={0}
                  max={1}
                  step={0.01}
                  style={{ width: '100%' }}
                  value={p.value}
                  onChange={async (e) => {
                    await onAction('set_plugin_param', {
                      plugin_index: plugin.plugin_index,
                      slot_index: plugin.slot_index,
                      param_index: p.index,
                      value: Number(e.target.value),
                    });
                    await onRefresh();
                  }}
                />
              </div>
            ))}
          </div>
        </div>

        <div className="card stack">
          <div className="card-title"><Bookmark size={14} color="#f59e0b" /> Parameter Snapshots & Morphing</div>
          <div className="row">
            <input id="sound-design-snap-name" name="pluginSnapName" type="text" aria-label="Plugin snapshot name" placeholder="Snapshot name..." value={snapName} onChange={(e) => setSnapName(e.target.value)} style={{ flex: 1 }} />
            <button
              className="primary"
              onClick={async () => {
                await onAction('save_plugin_snapshot', {
                  plugin_index: plugin.plugin_index,
                  slot_index: plugin.slot_index,
                  name: snapName || `${plugin.name} #${relevantSnaps.length + 1}`,
                });
                setSnapName('');
                await onRefresh();
                onNotify('Saved plugin parameter snapshot.');
              }}
            >
              Save Snap
            </button>
          </div>
          {relevantSnaps.length < 2 ? (
            <div className="muted">Save at least 2 snapshots of {plugin.name} to enable smooth A↔B parameter morphing.</div>
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              <div className="row">
                <select id="sound-design-morph-a" name="morphA" aria-label="Morph snapshot A" value={morphA || relevantSnaps[0].id} onChange={(e) => setMorphA(e.target.value)}>
                  {relevantSnaps.map((s) => <option key={s.id} value={s.id}>A: {s.name}</option>)}
                </select>
                <span className="tiny">↔</span>
                <select id="sound-design-morph-b" name="morphB" aria-label="Morph snapshot B" value={morphB || relevantSnaps[1].id} onChange={(e) => setMorphB(e.target.value)}>
                  {relevantSnaps.map((s) => <option key={s.id} value={s.id}>B: {s.name}</option>)}
                </select>
              </div>
              <label className="tiny">
                Morph Position: {Math.round(morphVal * 100)}%
                <input
                  id="sound-design-morph-slider"
                  name="morphVal"
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  style={{ width: '100%' }}
                  value={morphVal}
                  onChange={async (e) => {
                    const v = Number(e.target.value);
                    setMorphVal(v);
                    await onAction('morph_plugin_snapshots', {
                      a_id: morphA || relevantSnaps[0].id,
                      b_id: morphB || relevantSnaps[1].id,
                      amount: v,
                    });
                    await onRefresh();
                  }}
                />
              </label>
            </div>
          )}
          <div className="stack" style={{ gap: 4 }}>
            {relevantSnaps.map((s) => (
              <div key={s.id} className="row" style={{ justifyContent: 'space-between', background: 'var(--bg-0)', padding: '4px 8px', borderRadius: 5 }}>
                <span className="tiny">{s.name} ({s.params.length} params)</span>
                <button
                  onClick={async () => {
                    for (const p of s.params) {
                      await onAction('set_plugin_param', {
                        plugin_index: plugin.plugin_index,
                        slot_index: plugin.slot_index,
                        param_index: p.index,
                        value: p.value,
                      });
                    }
                    await onRefresh();
                    onNotify(`Recalled "${s.name}".`);
                  }}
                >
                  Recall
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

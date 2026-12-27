import React, { useMemo, useState } from 'react';
import { Check, Copy, Lock, ShieldCheck, Sparkles, Unlock } from 'lucide-react';
import type { FullStudioState, PatternVariationData } from '../types';

interface Props {
  state: FullStudioState;
  onAction: (action: string, params?: Record<string, unknown>) => Promise<unknown>;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const PatternLab: React.FC<Props> = ({ state, onAction, onRefresh, onNotify }) => {
  const { project, locks } = state;
  const activePat = project.patterns.find((p) => p.index === project.current_pattern) ?? project.patterns[0];

  const [viewMode, setViewMode] = useState<'A' | 'B'>('A');
  const [variations, setVariations] = useState<PatternVariationData[]>([]);
  const [selectedVarIdx, setSelectedVarIdx] = useState(0);
  const [energy, setEnergy] = useState(0.75);
  const [complexity, setComplexity] = useState(0.55);
  const [swing, setSwing] = useState(0.2);
  const [humanize, setHumanize] = useState(0.25);
  const [lockedSteps, setLockedSteps] = useState<number[]>([]);
  const [seed, setSeed] = useState(4201);
  const [busy, setBusy] = useState(false);

  const lockedChannels = useMemo(() => {
    const set = new Set<number>();
    for (const l of locks) {
      if (l.target_type === 'channel') set.add(Number(l.target_id));
    }
    return set;
  }, [locks]);

  const activeVar = variations[selectedVarIdx];

  const toggleStepLock = (stepIdx: number) => {
    setLockedSteps((prev) =>
      prev.includes(stepIdx) ? prev.filter((x) => x !== stepIdx) : [...prev, stepIdx]
    );
  };

  const generateVariations = async () => {
    setBusy(true);
    try {
      const nextSeed = seed + 17;
      setSeed(nextSeed);
      const res = (await onAction('generate_pattern_variations', {
        lockedChannels: Array.from(lockedChannels),
        lockedSteps,
        energy,
        complexity,
        swing,
        humanize,
        count: 3,
        seed: nextSeed,
      })) as { variations?: PatternVariationData[] };
      if (res.variations) {
        setVariations(res.variations);
        setSelectedVarIdx(0);
        setViewMode('B');
        onNotify(`Generated ${res.variations.length} variation(s) (${lockedChannels.size} locked channel(s) untouched).`);
      }
    } finally {
      setBusy(false);
    }
  };

  const acceptChannel = async (channel: number) => {
    if (!activeVar) return;
    const row = activeVar.grid.find((r) => r.channel === channel);
    if (!row) return;
    await onAction('set_step_sequence', { channel, pattern: row.steps });
    await onRefresh();
    onNotify(`Applied variation "${activeVar.label}" to ${row.name}.`);
  };

  const stagePlanAll = async () => {
    if (!activeVar) return;
    const ops = activeVar.grid
      .filter((r) => !lockedChannels.has(r.channel))
      .map((r) => ({
        kind: 'set_step_sequence',
        target_label: `${r.name} (${activePat?.name})`,
        target_ref: { type: 'channel', id: String(r.channel) },
        params: { channel: r.channel, pattern: r.steps },
        after_summary: `${r.steps.filter(Boolean).length}/16 active steps`,
      }));
    await onAction('plan_create', {
      title: `Pattern Lab: ${activeVar.label}`,
      description: activeVar.description,
      operations: ops,
    });
    await onRefresh();
    onNotify(`Staged "${activeVar.label}" as a reviewable Change Plan!`);
  };

  const saveToClonedPattern = async () => {
    if (!activePat) return;
    const cloned = (await onAction('clone_pattern', {
      index: activePat.index,
      name: `${activePat.name} — ${activeVar?.label ?? 'Var'}`,
    })) as { new_index?: number };
    if (activeVar) {
      for (const r of activeVar.grid) {
        if (!lockedChannels.has(r.channel)) {
          await onAction('set_step_sequence', { channel: r.channel, pattern: r.steps });
        }
      }
    }
    await onRefresh();
    onNotify(`Saved into new FL Studio Pattern #${cloned.new_index ?? '?'}.`);
  };

  if (!activePat) {
    return <div className="card muted">No pattern available.</div>;
  }

  return (
    <div className="stack">
      <div className="card stack">
        <div className="card-header">
          <div className="row">
            <span className="card-title">Pattern Lab</span>
            <select
              id="pattern-lab-select"
              name="patternSelect"
              aria-label="Select pattern"
              value={activePat.index}
              onChange={async (e) => {
                await onAction('select_pattern', { index: Number(e.target.value) });
                await onRefresh();
              }}
            >
              {project.patterns.map((p) => (
                <option key={p.index} value={p.index}>
                  #{p.index} {p.name} ({p.length_steps} steps)
                </option>
              ))}
            </select>
            <div className="row" style={{ gap: 2 }}>
              <button className={viewMode === 'A' ? 'active' : ''} onClick={() => setViewMode('A')}>
                A: Current
              </button>
              <button
                className={viewMode === 'B' ? 'cyan' : ''}
                disabled={!activeVar}
                onClick={() => setViewMode('B')}
              >
                B: Proposed {activeVar ? `(${activeVar.label})` : ''}
              </button>
            </div>
          </div>

          <div className="row">
            <button className="primary" disabled={busy} onClick={() => void generateVariations()}>
              <Sparkles size={13} /> Generate 3 Variations
            </button>
            <button disabled={!activeVar} onClick={() => void stagePlanAll()}>
              <ShieldCheck size={13} /> Stage Plan
            </button>
            <button onClick={() => void saveToClonedPattern()}>
              <Copy size={13} /> Clone to New Pattern
            </button>
          </div>
        </div>

        <div className="row" style={{ gap: 16 }}>
          <label className="tiny">
            Energy {Math.round(energy * 100)}%
            <br />
            <input id="pattern-lab-energy" name="energy" type="range" min={0} max={1} step={0.05} value={energy} onChange={(e) => setEnergy(Number(e.target.value))} />
          </label>
          <label className="tiny">
            Complexity {Math.round(complexity * 100)}%
            <br />
            <input id="pattern-lab-complexity" name="complexity" type="range" min={0} max={1} step={0.05} value={complexity} onChange={(e) => setComplexity(Number(e.target.value))} />
          </label>
          <label className="tiny">
            Swing {Math.round(swing * 100)}%
            <br />
            <input id="pattern-lab-swing" name="swing" type="range" min={0} max={1} step={0.05} value={swing} onChange={(e) => setSwing(Number(e.target.value))} />
          </label>
          <label className="tiny">
            Humanize {Math.round(humanize * 100)}%
            <br />
            <input id="pattern-lab-humanize" name="humanize" type="range" min={0} max={1} step={0.05} value={humanize} onChange={(e) => setHumanize(Number(e.target.value))} />
          </label>
        </div>

        {variations.length > 0 && (
          <div className="row">
            <span className="tiny">Variations:</span>
            {variations.map((v, i) => (
              <button
                key={v.id}
                className={i === selectedVarIdx && viewMode === 'B' ? 'cyan' : ''}
                onClick={() => {
                  setSelectedVarIdx(i);
                  setViewMode('B');
                }}
              >
                {v.label}
              </button>
            ))}
            {activeVar && <span className="tiny">{activeVar.description}</span>}
          </div>
        )}
      </div>

      <div className="card">
        <div className="seq-table">
          <div className="seq-row">
            <div style={{ width: 165, flexShrink: 0, whiteSpace: 'nowrap' }} className="tiny">Channel / Lock (click #)</div>
            <div className="seq-steps">
              {Array.from({ length: 16 }, (_, s) => (
                <button
                  key={s}
                  className={`tiny ${lockedSteps.includes(s) ? 'active' : ''}`}
                  style={{ justifyContent: 'center', padding: '2px 0' }}
                  onClick={() => toggleStepLock(s)}
                  title={`Toggle lock for step ${s + 1}`}
                >
                  {s + 1}
                </button>
              ))}
            </div>
            {viewMode === 'B' && activeVar && <div style={{ width: 64 }} className="tiny" />}
          </div>

          {activePat.grid.map((row) => {
            const chInfo = project.channels.find((c) => c.index === row.channel);
            const isLocked = lockedChannels.has(row.channel);
            const propRow = activeVar?.grid.find((r) => r.channel === row.channel);
            const displaySteps = viewMode === 'B' && propRow ? propRow.steps : row.steps;
            const diff = activeVar?.diffs.find((d) => d.channel === row.channel);
            const hasDiff = Boolean(diff && (diff.added.length > 0 || diff.removed.length > 0));

            return (
              <div key={row.channel} className="seq-row">
                <div className="seq-label" style={{ borderLeftColor: chInfo?.color ?? '#f59e0b' }}>
                  <span style={{ fontWeight: 600, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {row.name}
                  </span>
                  <button
                    className={`icon-btn ${isLocked ? 'active' : ''}`}
                    title={isLocked ? 'Unlock channel' : 'Lock channel'}
                    aria-label={isLocked ? `Unlock ${row.name}` : `Lock ${row.name}`}
                    onClick={async () => {
                      await onAction('set_lock', {
                        target_type: 'channel',
                        target_id: String(row.channel),
                        locked: !isLocked,
                        reason: 'Protected in Pattern Lab',
                      });
                      await onRefresh();
                      onNotify(`${isLocked ? 'Unlocked' : 'Locked'} ${row.name}.`);
                    }}
                  >
                    {isLocked ? <Lock size={12} /> : <Unlock size={12} />}
                  </button>
                </div>

                <div className="seq-steps">
                  {Array.from({ length: 16 }, (_, s) => {
                    const orig = Boolean(row.steps[s]);
                    const cur = Boolean(displaySteps[s]);
                    let cls = 'step-cell';
                    if (s % 4 === 0) cls += ' beat-start';
                    if (lockedSteps.includes(s)) cls += ' step-locked';
                    if (viewMode === 'B' && activeVar) {
                      if (!orig && cur) cls += ' diff-add';
                      else if (orig && !cur) cls += ' diff-remove';
                      else if (cur) cls += ' on';
                    } else if (cur) {
                      cls += ' on';
                    }
                    const vel = (viewMode === 'B' && propRow ? propRow.velocities[s] : row.velocities[s]) || 100;
                    return (
                      <button
                        key={s}
                        className={cls}
                        title={`${row.name} Step ${s + 1} (vel ${vel})`}
                        style={cur && !cls.includes('diff-') ? { opacity: 0.45 + (vel / 127) * 0.55 } : undefined}
                        onClick={async () => {
                          await onAction('set_grid_bit', { channel: row.channel, position: s, value: !orig });
                          await onRefresh();
                        }}
                      />
                    );
                  })}
                </div>

                {viewMode === 'B' && activeVar && (
                  <div style={{ width: 64, display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      disabled={!hasDiff || isLocked}
                      className={hasDiff && !isLocked ? 'cyan' : ''}
                      onClick={() => void acceptChannel(row.channel)}
                      title="Accept this channel's variation"
                    >
                      <Check size={12} /> Use
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="row" style={{ marginTop: 10 }}>
          <span className="badge sim">Amber = Current</span>
          <span className="badge cyan">Cyan = AI Added Step</span>
          <span className="badge red">Dashed Red = AI Removed Step</span>
          <span className="tiny">Click any step to toggle directly; lock icon protects a track from variations.</span>
        </div>
      </div>
    </div>
  );
};

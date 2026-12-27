import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  ClipboardList,
  Disc3,
  FolderSearch,
  Grid3x3,
  LayoutDashboard,
  LayoutList,
  Maximize2,
  Minimize2,
  Moon,
  Music,
  Orbit,
  Play,
  RefreshCw,
  RotateCcw,
  Sliders,
  SlidersHorizontal,
  Square,
  Sun,
  X,
} from 'lucide-react';
import fsLogo from './assets/fs-logo.png';
import { ArrangementStudio } from './components/ArrangementStudio';
import { Dashboard } from './components/Dashboard';
import { IntelligentMixer } from './components/IntelligentMixer';
import { PatternLab } from './components/PatternLab';
import { PianoRoll } from './components/PianoRoll';
import { SampleBrowser } from './components/SampleBrowser';
import { SoundDesignStudio } from './components/SoundDesignStudio';
import { SpatialRenderer } from './components/SpatialRenderer';
import { useFullscreen } from './hooks/useFullscreen';
import { type ThemeMode, useStudioHost } from './hooks/useStudioHost';
import type { WorkspaceId } from './types';

const TABS: Array<{ id: WorkspaceId; label: string; icon: React.ReactNode }> = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={13} /> },
  { id: 'pattern-lab', label: 'Pattern Lab', icon: <Grid3x3 size={13} /> },
  { id: 'piano-roll', label: 'Piano Roll', icon: <Music size={13} /> },
  { id: 'mixer', label: 'Mixer', icon: <SlidersHorizontal size={13} /> },
  { id: 'sound-design', label: 'Sound Design', icon: <Sliders size={13} /> },
  { id: 'arrangement', label: 'Arrangement', icon: <LayoutList size={13} /> },
  { id: 'spatial-renderer', label: 'Spatial Renderer', icon: <Orbit size={13} /> },
  { id: 'samples', label: 'Samples', icon: <FolderSearch size={13} /> },
];

export const App: React.FC<{ mode?: 'standalone' | 'hosted' }> = ({ mode = 'standalone' }) => {
  const host = useStudioHost(mode);
  const [workspace, setWorkspace] = useState<WorkspaceId>('dashboard');
  const [themeOverride, setThemeOverride] = useState<ThemeMode | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showTasksModal, setShowTasksModal] = useState(false);

  const systemPrefersLight =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: light)').matches;
  const effectiveTheme: ThemeMode =
    themeOverride ?? host.hostTheme ?? (mode === 'standalone' && systemPrefersLight ? 'light' : 'dark');

  useEffect(() => {
    if (host.initialTheme) setThemeOverride(host.initialTheme);
  }, [host.initialTheme]);

  useEffect(() => {
    document.documentElement.dataset.theme = effectiveTheme;
    document.documentElement.dataset.themeSource = themeOverride ? 'user' : host.hostTheme ? 'host' : 'default';
  }, [effectiveTheme, themeOverride, host.hostTheme]);

  const handleToggleTheme = () => {
    setThemeOverride((prev) => {
      const cur = prev ?? effectiveTheme;
      return cur === 'dark' ? 'light' : 'dark';
    });
  };

  const fs = useFullscreen({
    app: host.app,
    standalone: host.standalone,
    hostContext: host.hostContext,
    hostCapabilities: host.hostCapabilities,
    createHandoffUrl: host.createHandoffUrl,
  });

  const handleToggleFullscreen = () => {
    void fs.toggleFullscreen({ workspace, theme: effectiveTheme });
  };

  useEffect(() => {
    if (host.initialWorkspace) setWorkspace(host.initialWorkspace);
  }, [host.initialWorkspace]);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  };

  const state = host.state;
  const pendingPlan = state?.plans.find((p) => p.status === 'draft' || p.status === 'approved' || p.status === 'conflict');
  const latestApplied = state?.plans.find((p) => p.status === 'applied');

  return (
    <div className="studio-shell">
      {/* Top Transport & Action Bar */}
      <header className="topbar">
        <div className="brand-group">
          <img src={fsLogo} alt="FS" className="brand-logo" width={24} height={24} />
          <span className="brand-title">FL Studio Producer Studio</span>
          {state && (
            <>
              <span className={`badge ${state.project.mode === 'live' ? 'live' : 'sim'}`}>
                {state.project.mode === 'live' ? 'LIVE FL' : 'SIMULATOR'}
              </span>
              <span className="tiny" style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {state.project.title}
              </span>
            </>
          )}
        </div>

        {state && (
          <div className="transport-group">
            <button
              className={state.project.transport.is_playing ? 'primary' : ''}
              aria-label="Play or pause"
              onClick={async () => {
                await host.runAction('transport', { cmd: 'play' });
                await host.refresh();
              }}
            >
              <Play size={12} /> {state.project.transport.is_playing ? 'Pause' : 'Play'}
            </button>
            <button
              aria-label="Stop"
              onClick={async () => {
                await host.runAction('transport', { cmd: 'stop' });
                await host.refresh();
              }}
            >
              <Square size={12} />
            </button>
            <button
              className={state.project.transport.is_recording ? 'danger' : ''}
              aria-label="Toggle record"
              onClick={async () => {
                await host.runAction('transport', { cmd: 'record' });
                await host.refresh();
              }}
            >
              <Circle size={10} fill="currentColor" />
            </button>
            <span className="tempo-readout">{state.project.transport.tempo.toFixed(1)} BPM</span>
            <button
              className="tiny"
              onClick={async () => {
                const next = state.project.transport.loop_mode === 'pattern' ? 'song' : 'pattern';
                await host.runAction('transport', { cmd: 'loop_mode', mode: next });
                await host.refresh();
              }}
            >
              <Disc3 size={11} /> {state.project.transport.loop_mode.toUpperCase()}
            </button>
          </div>
        )}

        <div className="actions-group">
          <button onClick={() => setShowTasksModal(true)} title="Background Tasks">
            <ClipboardList size={12} /> Tasks ({state?.tasks.length ?? 0})
          </button>
          <button onClick={() => void host.refresh()} title="Refresh project state" aria-label="Refresh project state">
            <RefreshCw size={12} />
          </button>
          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label={effectiveTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={effectiveTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {effectiveTheme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
          </button>
          {/* Portable 3-step Fullscreen / Pop-out button (always visible) */}
          <button
            type="button"
            onClick={handleToggleFullscreen}
            aria-label={fs.canUseHostFullscreen ? 'Toggle fullscreen' : 'Open fullscreen in browser'}
            title={fs.canUseHostFullscreen ? 'Toggle fullscreen' : 'Open fullscreen in browser'}
          >
            {fs.isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>
      </header>

      {/* Navigation Tabs */}
      <nav className="nav-tabs" aria-label="Studio workspaces">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`nav-tab ${workspace === t.id ? 'active' : ''}`}
            onClick={() => setWorkspace(t.id)}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </nav>

      {/* Fullscreen Fallback / Copyable URL Banner */}
      {(fs.copyableUrl || fs.statusMessage) && (
        <div className="banner warn">
          <div className="row">
            <span>{fs.statusMessage}</span>
            {fs.copyableUrl && (
              <input
                id="handoff-copy-url"
                name="handoffCopyUrl"
                type="text"
                readOnly
                aria-label="Standalone UI URL"
                value={fs.copyableUrl}
                style={{ width: 320 }}
                onFocus={(e) => e.currentTarget.select()}
              />
            )}
          </div>
          <button className="icon-btn" onClick={fs.dismissFallback} aria-label="Dismiss notice">
            <X size={12} />
          </button>
        </div>
      )}

      {/* Pending Change Plan Review Banner */}
      {pendingPlan && (
        <div className="banner">
          <div className="row">
            <span className="badge cyan">PLAN: {pendingPlan.status.toUpperCase()}</span>
            <strong>{pendingPlan.title}</strong>
            <span className="tiny">({pendingPlan.operations.length} op(s), {pendingPlan.conflicts.length} conflict(s))</span>
          </div>
          <div className="row">
            {pendingPlan.status === 'draft' && (
              <button
                className="cyan"
                onClick={async () => {
                  await host.runAction('plan_approve', { plan_id: pendingPlan.id });
                  await host.refresh();
                  notify(`Approved "${pendingPlan.title}".`);
                }}
              >
                Approve
              </button>
            )}
            <button
              className="primary"
              disabled={pendingPlan.status === 'conflict'}
              onClick={async () => {
                await host.runAction('plan_apply', { plan_id: pendingPlan.id, auto_approve: true });
                await host.refresh();
                notify(`Applied & verified "${pendingPlan.title}".`);
              }}
            >
              <CheckCircle2 size={12} /> Apply & Verify
            </button>
          </div>
        </div>
      )}

      {!pendingPlan && latestApplied && (
        <div className="banner" style={{ background: 'rgba(34,197,94,0.1)', borderBottomColor: 'rgba(34,197,94,0.3)' }}>
          <span className="tiny">
            Last applied: <strong>{latestApplied.title}</strong> (verified={String(latestApplied.verification?.verified ?? false)})
          </span>
          <button
            onClick={async () => {
              await host.runAction('plan_rollback', { plan_id: latestApplied.id });
              await host.refresh();
              notify(`Rolled back "${latestApplied.title}".`);
            }}
          >
            <RotateCcw size={11} /> Rollback
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="workspace-scroll">
        {host.loading && <div className="card muted">Connecting to FL Studio Producer Studio...</div>}
        {!host.loading && host.error && (
          <div className="card" style={{ borderColor: 'var(--red)', color: 'var(--danger-text)' }}>
            Error: {host.error}
          </div>
        )}
        {state && (
          <>
            {workspace === 'dashboard' && (
              <Dashboard
                state={state}
                onAction={host.runAction}
                onRefresh={host.refresh}
                onNavigate={setWorkspace}
                onNotify={notify}
                onSendAi={host.sendAiMessage}
                canMessageAi={Boolean(host.hostCapabilities?.message)}
              />
            )}
            {workspace === 'pattern-lab' && (
              <PatternLab state={state} onAction={host.runAction} onRefresh={host.refresh} onNotify={notify} />
            )}
            {workspace === 'piano-roll' && (
              <PianoRoll
                state={state}
                theme={effectiveTheme}
                onAction={host.runAction}
                onRefresh={host.refresh}
                onNotify={notify}
                onAttachContext={host.attachContext}
                onSendAi={host.sendAiMessage}
                canAttachContext={Boolean(host.hostCapabilities?.updateModelContext)}
                canMessageAi={Boolean(host.hostCapabilities?.message)}
              />
            )}
            {workspace === 'mixer' && (
              <IntelligentMixer state={state} onAction={host.runAction} onRefresh={host.refresh} onNotify={notify} />
            )}
            {workspace === 'sound-design' && (
              <SoundDesignStudio state={state} onAction={host.runAction} onRefresh={host.refresh} onNotify={notify} />
            )}
            {workspace === 'arrangement' && (
              <ArrangementStudio state={state} theme={effectiveTheme} onAction={host.runAction} onRefresh={host.refresh} onNotify={notify} />
            )}
            {workspace === 'spatial-renderer' && (
              <SpatialRenderer state={state} theme={effectiveTheme} onAction={host.runAction} onRefresh={host.refresh} onNotify={notify} />
            )}
            {workspace === 'samples' && (
              <SampleBrowser state={state} onAction={host.runAction} onRefresh={host.refresh} onNotify={notify} />
            )}
          </>
        )}
      </main>

      {/* Background Tasks Modal */}
      {showTasksModal && state && (
        <div className="modal-backdrop" onClick={() => setShowTasksModal(false)}>
          <div className="modal-panel stack" onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <span className="card-title">Durable Background Tasks (SQLite)</span>
              <button className="icon-btn" onClick={() => setShowTasksModal(false)}><X size={14} /></button>
            </div>
            <div className="row">
              <button
                className="primary"
                onClick={async () => {
                  await host.runAction('start_task', { kind: 'project_analysis' });
                  await host.refresh();
                  notify('Started project analysis background task.');
                }}
              >
                Analyze Project
              </button>
              <button
                onClick={async () => {
                  await host.runAction('start_task', { kind: 'mix_report' });
                  await host.refresh();
                  notify('Started mix report task.');
                }}
              >
                Run Mix Report
              </button>
              <button
                onClick={async () => {
                  await host.runAction('start_task', { kind: 'sample_index', seed_starter_kit: true });
                  await host.refresh();
                  notify('Started sample indexing task.');
                }}
              >
                Index Samples
              </button>
            </div>
            <div className="stack" style={{ gap: 6 }}>
              {state.tasks.length === 0 && <div className="muted">No tasks yet.</div>}
              {state.tasks.map((t) => (
                <div key={t.task_id} style={{ background: 'var(--bg-0)', padding: 8, borderRadius: 6, border: '1px solid var(--border-0)' }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <strong>{t.kind}</strong>
                    <span className={`badge ${t.status === 'completed' ? 'live' : t.status === 'failed' ? 'red' : 'cyan'}`}>
                      {t.status} ({Math.round(t.progress * 100)}%)
                    </span>
                  </div>
                  <div className="tiny" style={{ marginTop: 3 }}>{t.message}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast-bar">{toast}</div>}
    </div>
  );
};

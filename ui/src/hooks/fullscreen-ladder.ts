export interface FullscreenLadderOutcome {
  isFullscreen: boolean;
  copyableUrl: string | null;
  statusMessage: string | null;
  stepUsed: 'browser' | 'host' | 'open_link' | 'copy_url' | 'unavailable';
}

export interface FullscreenLadderDeps {
  standalone: boolean;
  hasApp: boolean;
  currentHostDisplayMode?: string;
  hostAvailableDisplayModes?: string[];
  canOpenLinks: boolean;
  browserIsFullscreen: boolean;
  enterBrowserFullscreen: () => Promise<void>;
  exitBrowserFullscreen: () => Promise<void>;
  requestHostDisplayMode: (mode: 'inline' | 'fullscreen') => Promise<{ mode: string }>;
  createHandoffUrl: () => Promise<string | null>;
  openLink: (url: string) => Promise<{ isError?: boolean }>;
  openLinkTimeoutMs?: number;
}

/**
 * Pure 3-step portable fullscreen capability ladder for MCP Apps:
 * 1. Standalone page: toggle browser Fullscreen API directly.
 * 2. Hosted MCP App: request host displayMode ('fullscreen' <-> 'inline') when advertised;
 *    treat the returned mode as authoritative.
 * 3. Fallback: pop out via ui/open-link with one-time handoff URL, or reveal copyable URL.
 */
export async function executeFullscreenLadder(
  deps: FullscreenLadderDeps
): Promise<FullscreenLadderOutcome> {
  if (deps.standalone || !deps.hasApp) {
    try {
      if (deps.browserIsFullscreen) {
        await deps.exitBrowserFullscreen();
        return { isFullscreen: false, copyableUrl: null, statusMessage: null, stepUsed: 'browser' };
      }
      await deps.enterBrowserFullscreen();
      return { isFullscreen: true, copyableUrl: null, statusMessage: null, stepUsed: 'browser' };
    } catch (err) {
      return {
        isFullscreen: deps.browserIsFullscreen,
        copyableUrl: null,
        statusMessage: `Browser fullscreen unavailable: ${err instanceof Error ? err.message : 'denied'}`,
        stepUsed: 'unavailable',
      };
    }
  }

  const currentlyFull = deps.currentHostDisplayMode === 'fullscreen';
  if (deps.hostAvailableDisplayModes?.includes('fullscreen')) {
    try {
      const result = await deps.requestHostDisplayMode(currentlyFull ? 'inline' : 'fullscreen');
      const nowFull = result.mode === 'fullscreen';
      if (currentlyFull || nowFull) {
        return {
          isFullscreen: nowFull,
          copyableUrl: null,
          statusMessage: null,
          stepUsed: 'host',
        };
      }
      // Host returned 'inline' when we asked for 'fullscreen' -> fall through to pop-out fallback.
    } catch {
      // Host rejected display mode change -> fall through to pop-out fallback.
    }
  }

  const url = await deps.createHandoffUrl();
  if (!url) {
    return {
      isFullscreen: false,
      copyableUrl: null,
      statusMessage: 'Standalone pop-out URL is unavailable (server started with --no-standalone-ui).',
      stepUsed: 'unavailable',
    };
  }

  if (deps.canOpenLinks) {
    const timeoutMs = deps.openLinkTimeoutMs ?? 3000;
    try {
      const opened = await Promise.race([
        deps.openLink(url),
        new Promise<{ isError: boolean }>((_, reject) =>
          setTimeout(() => reject(new Error('openLink timeout')), timeoutMs)
        ),
      ]);
      if (!opened?.isError) {
        return {
          isFullscreen: false,
          copyableUrl: null,
          statusMessage: 'Opened fullscreen studio in browser.',
          stepUsed: 'open_link',
        };
      }
    } catch {
      // Fall through to copyable URL fallback.
    }
  }

  return {
    isFullscreen: false,
    copyableUrl: url,
    statusMessage: 'Host cannot open links automatically. Copy this URL to open fullscreen in your browser.',
    stepUsed: 'copy_url',
  };
}

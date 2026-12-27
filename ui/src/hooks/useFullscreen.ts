import { useCallback, useEffect, useState } from 'react';
import type { App, McpUiHostCapabilities, McpUiHostContext } from '@modelcontextprotocol/ext-apps';
import { executeFullscreenLadder } from './fullscreen-ladder';

export interface FullscreenController {
  isFullscreen: boolean;
  canUseHostFullscreen: boolean;
  copyableUrl: string | null;
  statusMessage: string | null;
  dismissFallback: () => void;
  toggleFullscreen: (handoffState?: Record<string, unknown>) => Promise<void>;
}

/**
 * React hook wrapping the pure 3-step MCP App fullscreen capability ladder.
 */
export function useFullscreen(options: {
  app: App | null;
  standalone: boolean;
  hostContext: McpUiHostContext | undefined;
  hostCapabilities: McpUiHostCapabilities | undefined;
  createHandoffUrl: (state: Record<string, unknown>) => Promise<string | null>;
}): FullscreenController {
  const { app, standalone, hostContext, hostCapabilities, createHandoffUrl } = options;
  const [isFullscreen, setIsFullscreen] = useState(hostContext?.displayMode === 'fullscreen');
  const [copyableUrl, setCopyableUrl] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const canUseHostFullscreen = Boolean(
    !standalone && hostContext?.availableDisplayModes?.includes('fullscreen')
  );

  // Track host displayMode changes
  useEffect(() => {
    if (hostContext?.displayMode) {
      setIsFullscreen(hostContext.displayMode === 'fullscreen');
    }
  }, [hostContext?.displayMode]);

  // Track browser fullscreenchange in standalone mode
  useEffect(() => {
    const sync = () => {
      if (standalone) {
        setIsFullscreen(Boolean(document.fullscreenElement));
      }
    };
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [standalone]);

  const toggleFullscreen = useCallback(
    async (handoffState: Record<string, unknown> = {}) => {
      setStatusMessage(null);
      const liveContext = app?.getHostContext();
      const outcome = await executeFullscreenLadder({
        standalone,
        hasApp: Boolean(app),
        currentHostDisplayMode: liveContext?.displayMode,
        hostAvailableDisplayModes: liveContext?.availableDisplayModes,
        canOpenLinks: Boolean(hostCapabilities?.openLinks || app?.getHostCapabilities()?.openLinks),
        browserIsFullscreen: Boolean(document.fullscreenElement),
        enterBrowserFullscreen: () => document.documentElement.requestFullscreen(),
        exitBrowserFullscreen: () => document.exitFullscreen(),
        requestHostDisplayMode: async (mode) => {
          const result = await app!.requestDisplayMode({ mode });
          setIsFullscreen(result.mode === 'fullscreen');
          return { mode: result.mode };
        },
        createHandoffUrl: () => createHandoffUrl(handoffState),
        openLink: (url) => app!.openLink({ url }),
      });

      setIsFullscreen(outcome.isFullscreen);
      setCopyableUrl(outcome.copyableUrl);
      setStatusMessage(outcome.statusMessage);
    },
    [app, standalone, hostCapabilities, createHandoffUrl]
  );

  return {
    isFullscreen,
    canUseHostFullscreen,
    copyableUrl,
    statusMessage,
    dismissFallback: () => {
      setCopyableUrl(null);
      setStatusMessage(null);
    },
    toggleFullscreen,
  };
}

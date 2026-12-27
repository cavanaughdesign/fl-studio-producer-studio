import { useCallback, useEffect, useRef, useState } from 'react';
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostCapabilities,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import type { FullStudioState, WorkspaceId } from '../types';

export type ThemeMode = 'light' | 'dark';

export interface StudioHostHook {
  app: App | null;
  standalone: boolean;
  connected: boolean;
  hostContext: McpUiHostContext | undefined;
  hostCapabilities: McpUiHostCapabilities | undefined;
  hostTheme: ThemeMode | undefined;
  initialTheme: ThemeMode | null;
  state: FullStudioState | null;
  initialWorkspace: WorkspaceId | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  runAction: <T = Record<string, unknown>>(action: string, params?: Record<string, unknown>) => Promise<T>;
  sendAiMessage: (text: string) => Promise<boolean>;
  attachContext: (label: string, text: string, description?: string) => Promise<boolean>;
  createHandoffUrl: (extraState: Record<string, unknown>) => Promise<string | null>;
}

export function useStudioHost(mode: 'standalone' | 'hosted'): StudioHostHook {
  const standalone = mode === 'standalone';
  const appRef = useRef<App | null>(null);
  const [connected, setConnected] = useState(standalone);
  const [hostContext, setHostContext] = useState<McpUiHostContext | undefined>(undefined);
  const [hostCapabilities, setHostCapabilities] = useState<McpUiHostCapabilities | undefined>(undefined);
  const [hostTheme, setHostTheme] = useState<ThemeMode | undefined>(undefined);
  const [initialTheme, setInitialTheme] = useState<ThemeMode | null>(null);
  const [state, setState] = useState<FullStudioState | null>(null);
  const [initialWorkspace, setInitialWorkspace] = useState<WorkspaceId | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const runAction = useCallback(
    async <T = Record<string, unknown>>(action: string, params: Record<string, unknown> = {}): Promise<T> => {
      if (standalone) {
        const res = await fetch('/api/studio/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, params }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as T;
      }
      const app = appRef.current;
      if (!app) throw new Error('MCP App bridge not connected yet');
      const result = await app.callServerTool({
        name: 'app_action',
        arguments: { action, params },
      });
      if (result.isError) {
        const msg =
          result.content?.[0]?.type === 'text' ? result.content[0].text : 'Tool call failed';
        throw new Error(msg);
      }
      return (result.structuredContent ?? {}) as T;
    },
    [standalone]
  );

  const refresh = useCallback(async () => {
    try {
      if (standalone) {
        const res = await fetch('/api/studio/state', { cache: 'no-store' });
        if (!res.ok) throw new Error(`Failed to fetch studio state (${res.status})`);
        setState((await res.json()) as FullStudioState);
      } else {
        const app = appRef.current;
        if (!app) return;
        const result = await app.callServerTool({ name: 'app_get_state', arguments: {} });
        if (result.structuredContent) {
          setState(result.structuredContent as unknown as FullStudioState);
        }
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [standalone]);

  useEffect(() => {
    let cancelled = false;

    if (standalone) {
      // Standalone browser mode: consume optional one-time handoff token, never hang waiting for postMessage
      const params = new URLSearchParams(window.location.search);
      const handoff = params.get('handoff');
      const bootstrap = async () => {
        if (handoff) {
          try {
            const res = await fetch(`/api/handoff/${encodeURIComponent(handoff)}`, { cache: 'no-store' });
            if (res.ok) {
              const payload = (await res.json()) as {
                state?: { workspace?: WorkspaceId; theme?: ThemeMode };
              };
              if (payload.state?.workspace) setInitialWorkspace(payload.state.workspace);
              if (payload.state?.theme === 'light' || payload.state?.theme === 'dark') {
                setInitialTheme(payload.state.theme);
              }
            }
          } catch {
            // ignore invalid/expired token
          }
          // Remove consumed token from address bar
          const clean = new URL(window.location.href);
          clean.searchParams.delete('handoff');
          window.history.replaceState({}, '', clean.toString());
        }
        if (!cancelled) await refresh();
      };
      void bootstrap();

      // Subscribe to live Server-Sent Events in standalone mode
      let es: EventSource | null = null;
      try {
        es = new EventSource('/api/studio/events');
        es.onmessage = () => {
          if (!cancelled) void refresh();
        };
      } catch {
        // SSE optional
      }
      return () => {
        cancelled = true;
        es?.close();
      };
    }

    // Hosted MCP App mode: register handlers BEFORE connect()
    const capabilities = { availableDisplayModes: ['inline', 'fullscreen'] as Array<'inline' | 'fullscreen'> };
    const app = new App(
      { name: 'FL Studio Producer Studio', version: '2.0.0' },
      capabilities
    );
    appRef.current = app;

    app.ontoolinput = ({ arguments: args }) => {
      const ws = (args as { workspace?: WorkspaceId } | undefined)?.workspace;
      if (ws) setInitialWorkspace(ws);
    };

    app.ontoolresult = (result) => {
      const sc = result.structuredContent as { workspace?: WorkspaceId } | undefined;
      if (sc?.workspace) setInitialWorkspace(sc.workspace);
      void refresh();
    };

    app.ontoolcancelled = () => {
      setError('Tool execution cancelled by host.');
    };

    app.onhostcontextchanged = (ctx) => {
      setHostContext((prev) => ({ ...prev, ...ctx }));
      if (ctx.theme === 'light' || ctx.theme === 'dark') {
        setHostTheme(ctx.theme);
        applyDocumentTheme(ctx.theme);
      }
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    void (async () => {
      try {
        await app.connect();
        if (cancelled) return;
        const ctx = app.getHostContext();
        setHostContext(ctx);
        setHostCapabilities(app.getHostCapabilities());
        if (ctx?.theme === 'light' || ctx?.theme === 'dark') {
          setHostTheme(ctx.theme);
          applyDocumentTheme(ctx.theme);
        }
        if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
        setConnected(true);
        await refresh();
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to connect MCP App host.');
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [standalone, refresh]);

  const sendAiMessage = useCallback(
    async (text: string): Promise<boolean> => {
      const app = appRef.current;
      if (!app || !hostCapabilities?.message) return false;
      try {
        await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] });
        return true;
      } catch {
        return false;
      }
    },
    [hostCapabilities]
  );

  const attachContext = useCallback(
    async (label: string, text: string, description?: string): Promise<boolean> => {
      const app = appRef.current;
      if (!app || !hostCapabilities?.updateModelContext) return false;
      try {
        await app.updateModelContext({
          content: [
            {
              type: 'text',
              text,
              _meta: {
                'com.google.antigravity/ui': {
                  label,
                  ...(description ? { description } : {}),
                },
              },
            },
          ],
        });
        return true;
      } catch {
        return false;
      }
    },
    [hostCapabilities]
  );

  const createHandoffUrl = useCallback(
    async (extraState: Record<string, unknown>): Promise<string | null> => {
      if (standalone) return window.location.href;
      const app = appRef.current;
      if (!app) return state?.standalone_ui_url ?? null;
      try {
        const res = await app.callServerTool({
          name: 'app_create_handoff_token',
          arguments: { state: extraState },
        });
        const sc = res.structuredContent as { url?: string | null } | undefined;
        return sc?.url ?? state?.standalone_ui_url ?? null;
      } catch {
        return state?.standalone_ui_url ?? null;
      }
    },
    [standalone, state]
  );

  return {
    app: appRef.current,
    standalone,
    connected,
    hostContext,
    hostCapabilities,
    hostTheme,
    initialTheme,
    state,
    initialWorkspace,
    loading,
    error,
    refresh,
    runAction,
    sendAiMessage,
    attachContext,
    createHandoffUrl,
  };
}

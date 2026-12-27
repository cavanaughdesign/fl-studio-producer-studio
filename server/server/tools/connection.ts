import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { StudioContext } from '../context.js';
import { okResult } from '../context.js';

export function registerConnectionTools(server: McpServer, ctx: StudioContext): void {
  // Legacy 1/2
  server.registerTool(
    'fl_connect',
    {
      title: 'Connect to FL Studio',
      description: 'Connect or reconnect to FL Studio via the local bridge handshake (falls back honestly to Simulator when auto mode is enabled).',
      inputSchema: z.object({
        mode: z.enum(['auto', 'live', 'simulator']).optional().describe('Optional preferred bridge mode'),
      }),
      outputSchema: z.object({
        connected: z.boolean(),
        mode: z.enum(['live', 'simulator']),
        live_connected: z.boolean(),
        project_title: z.string(),
        message: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ mode }) => {
      const st = await ctx.bridge.reconnect(mode);
      const message = st.live_connected
        ? `Connected to live FL Studio (${st.fl_version}) — project "${st.project_title}".`
        : st.mode === 'simulator'
          ? `Running in stateful Simulator mode ("${st.project_title}"). ${st.error ?? ''}`.trim()
          : `Connection failed: ${st.error ?? 'FL Studio controller script unreachable.'}`;
      return okResult(message, {
        connected: st.connected,
        mode: st.mode,
        live_connected: st.live_connected,
        project_title: st.project_title,
        message,
      });
    }
  );

  // Legacy 2/2
  server.registerTool(
    'fl_connection_status',
    {
      title: 'Connection Status',
      description: 'Get FL Studio bridge connection status, mode (live vs simulator), protocol version, and paths.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        connected: z.boolean(),
        mode: z.enum(['live', 'simulator']),
        live_connected: z.boolean(),
        port_name: z.string().nullable(),
        available_ports: z.array(z.string()),
        protocol_version: z.string(),
        fl_version: z.string(),
        project_title: z.string(),
        last_handshake_at: z.string().nullable(),
        error: z.string().nullable(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const s = ctx.bridge.getStatus();
      return okResult(
        s.live_connected
          ? `Live FL Studio connected (${s.fl_version})`
          : `Bridge active in ${s.mode} mode (${s.project_title})`,
        {
          connected: s.connected,
          mode: s.mode,
          live_connected: s.live_connected,
          port_name: s.port_name,
          available_ports: s.available_ports,
          protocol_version: s.protocol_version,
          fl_version: s.fl_version,
          project_title: s.project_title,
          last_handshake_at: s.last_handshake_at,
          error: s.error,
        }
      );
    }
  );

  // New: explicit handshake
  server.registerTool(
    'fl_handshake',
    {
      title: 'FL Studio Handshake',
      description: 'Run an active echo handshake (system.ping) against the connected FL Studio controller script.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        ok: z.boolean(),
        mode: z.enum(['live', 'simulator']),
        live_connected: z.boolean(),
        protocol_version: z.string(),
        fl_version: z.string(),
        error: z.string().optional(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const res = await ctx.bridge.adapter.handshake();
      const st = ctx.bridge.getStatus();
      return okResult(
        res.ok
          ? `Handshake succeeded (${st.mode}, protocol ${res.capabilities?.protocol_version ?? st.protocol_version}).`
          : `Handshake failed: ${res.error ?? 'unknown'}`,
        {
          ok: res.ok,
          mode: st.mode,
          live_connected: st.live_connected,
          protocol_version: res.capabilities?.protocol_version ?? st.protocol_version,
          fl_version: res.capabilities?.fl_version ?? st.fl_version,
          ...(res.error ? { error: res.error } : {}),
        }
      );
    }
  );

  // New: capability detection
  server.registerTool(
    'fl_get_capabilities',
    {
      title: 'Get Bridge Capabilities',
      description: 'Return detected FL Studio scripting API capabilities and honest platform limits.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        mode: z.enum(['live', 'simulator']),
        live_connected: z.boolean(),
        protocol_version: z.string(),
        fl_version: z.string(),
        project_title: z.string(),
        reason: z.string().optional(),
        supports_queue: z.boolean(),
        supports_batch: z.boolean(),
        supports_events: z.boolean(),
        supports_step_params: z.boolean(),
        supports_pattern_clone: z.boolean(),
        supports_pattern_select: z.boolean(),
        supports_pattern_length: z.boolean(),
        supports_mixer_routing: z.boolean(),
        supports_peak_meters: z.boolean(),
        supports_plugin_loading: z.boolean(),
        supports_playlist_clip_editing: z.boolean(),
        supports_stem_rendering: z.boolean(),
        supports_live_audio_buffers: z.boolean(),
        action_count: z.number(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const caps = await ctx.bridge.getCapabilities();
      return okResult(
        `Capabilities (${caps.mode}, live=${caps.live_connected}): ${caps.actions.length} actions available.`,
        {
          mode: caps.mode,
          live_connected: caps.live_connected,
          protocol_version: caps.protocol_version,
          fl_version: caps.fl_version,
          project_title: caps.project_title,
          ...(caps.reason ? { reason: caps.reason } : {}),
          supports_queue: caps.supports_queue,
          supports_batch: caps.supports_batch,
          supports_events: caps.supports_events,
          supports_step_params: caps.supports_step_params,
          supports_pattern_clone: caps.supports_pattern_clone,
          supports_pattern_select: caps.supports_pattern_select,
          supports_pattern_length: caps.supports_pattern_length,
          supports_mixer_routing: caps.supports_mixer_routing,
          supports_peak_meters: caps.supports_peak_meters,
          supports_plugin_loading: caps.supports_plugin_loading,
          supports_playlist_clip_editing: caps.supports_playlist_clip_editing,
          supports_stem_rendering: caps.supports_stem_rendering,
          supports_live_audio_buffers: caps.supports_live_audio_buffers,
          action_count: caps.actions.length,
        }
      );
    }
  );

  // New: bridge diagnostics
  server.registerTool(
    'fl_bridge_diagnostics',
    {
      title: 'Bridge Diagnostics',
      description: 'Inspect bridge directories, SQLite store path, revision counter, recent events, and Piano Roll script status.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        status: z.record(z.string(), z.unknown()),
        revision: z.number(),
        db_path: z.string(),
        standalone_ui_url: z.string().nullable(),
        recent_event_count: z.number(),
        piano_roll_info: z.record(z.string(), z.unknown()),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const status = ctx.bridge.getStatus();
      const events = ctx.bridge.getRecentEvents(20);
      const data = {
        status: status as unknown as Record<string, unknown>,
        revision: ctx.bridge.currentRevision,
        db_path: ctx.store.dbPath,
        standalone_ui_url: ctx.standaloneUi?.url ?? null,
        recent_event_count: events.length,
        piano_roll_info: ctx.bridge.adapter.getPianoRollInfo(),
      };
      return okResult(
        `Diagnostics: mode=${status.mode}, revision=${data.revision}, db=${ctx.store.dbPath}, standalone=${data.standalone_ui_url ?? 'disabled'}`,
        data
      );
    }
  );
}

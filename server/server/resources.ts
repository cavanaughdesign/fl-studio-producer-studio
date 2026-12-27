import { McpServer, ResourceTemplate, completable } from '@modelcontextprotocol/server';
import type { StudioContext } from './context.js';
import { readUiHtmlCached, resolveUiHtmlPath } from './standalone-ui.js';

export const APP_RESOURCE_URI = 'ui://fl-studio-producer-studio/app.html';
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

function jsonResource(uri: URL, data: unknown) {
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

export function registerResources(server: McpServer, ctx: StudioContext): void {
  // Interactive MCP App UI resource
  server.registerResource(
    'fl-producer-studio-app',
    APP_RESOURCE_URI,
    {
      title: 'FL Studio Producer Studio App',
      description: 'Interactive MCP App workspace for Pattern Lab, Piano Roll, Mixer, Sound Design, Arrangement, Spatial Renderer, and Samples.',
      mimeType: MCP_APP_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
          csp: {
            connectDomains: [],
            resourceDomains: [],
          },
        },
        'com.google.antigravity/ui': {
          scrollable: false,
        },
      },
    },
    async (uri) => {
      const htmlPath = resolveUiHtmlPath();
      const html =
        (await readUiHtmlCached(htmlPath)) ??
        '<!doctype html><html><body><h1>FL Studio Producer Studio UI not built. Run npm run build:ui.</h1></body></html>';
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: MCP_APP_MIME_TYPE,
            text: html,
          },
        ],
      };
    }
  );

  // Legacy status resource
  server.registerResource(
    'fl-status',
    'fl://status',
    { title: 'FL Studio Status', description: 'Live or Simulator bridge connection status', mimeType: 'text/plain' },
    async (uri) => {
      const st = ctx.bridge.getStatus();
      const text = st.live_connected
        ? `Connected to live FL Studio (${st.fl_version}, project: ${st.project_title})`
        : st.mode === 'simulator'
          ? `Running in FL Studio Simulator mode (${st.project_title}). ${st.error ?? ''}`.trim()
          : `Not connected: ${st.error ?? 'Unknown error'}`;
      return { contents: [{ uri: uri.href, mimeType: 'text/plain', text }] };
    }
  );

  server.registerResource(
    'fl-project',
    'fl://project',
    { title: 'Active Project State', description: 'Full structured FL Studio project state with revision tracking', mimeType: 'application/json' },
    async (uri) => jsonResource(uri, await ctx.bridge.getProjectState())
  );

  server.registerResource(
    'fl-project-summary',
    'fl://project/summary',
    { title: 'Project Summary', description: 'Compact overview of active project, tempo, key, tracks, patterns, and locks', mimeType: 'application/json' },
    async (uri) => {
      const state = await ctx.bridge.getProjectState();
      return jsonResource(uri, {
        title: state.title,
        mode: state.mode,
        revision: state.revision,
        key: `${state.key_root} ${state.scale}`,
        tempo: state.transport.tempo,
        is_playing: state.transport.is_playing,
        channel_count: state.channels.length,
        mixer_track_count: state.mixer_tracks.length,
        pattern_count: state.patterns.length,
        current_pattern: state.current_pattern,
        piano_roll_note_count: state.piano_roll.noteCount,
        plugin_count: state.plugins.length,
        active_locks: ctx.store.listLocks().length,
        pending_plans: ctx.store.listChangePlans(20).filter((p) => p.status === 'draft' || p.status === 'approved').length,
      });
    }
  );

  server.registerResource(
    'fl-project-history',
    'fl://project/history',
    { title: 'Project Change History', description: 'Non-destructive change history and applied plans', mimeType: 'application/json' },
    async (uri) => jsonResource(uri, {
      history: ctx.store.listHistory(50),
      plans: ctx.store.listChangePlans(25),
      notes: ctx.store.listProjectNotes(undefined, 25),
    })
  );

  server.registerResource(
    'fl-transport',
    'fl://transport',
    { title: 'Transport State', description: 'Playback, recording, position, loop mode, and tempo', mimeType: 'application/json' },
    async (uri) => jsonResource(uri, (await ctx.bridge.getProjectState()).transport)
  );

  server.registerResource(
    'fl-channels',
    'fl://channels',
    { title: 'Channel Rack', description: 'All channels with volume, pan, mute/solo, routing, and plugin names', mimeType: 'application/json' },
    async (uri) => jsonResource(uri, { channels: (await ctx.bridge.getProjectState()).channels })
  );

  server.registerResource(
    'fl-mixer',
    'fl://mixer',
    { title: 'Mixer Overview', description: 'All active mixer tracks with faders, pan, stereo separation, peaks, and slots', mimeType: 'application/json' },
    async (uri) => jsonResource(uri, { tracks: (await ctx.bridge.getProjectState()).mixer_tracks })
  );

  server.registerResource(
    'fl-mixer-track',
    new ResourceTemplate('fl://mixer/tracks/{id}', {
      list: async () => {
        const state = await ctx.bridge.getProjectState();
        return {
          resources: state.mixer_tracks.map((t) => ({
            uri: `fl://mixer/tracks/${t.index}`,
            name: `Mixer Track ${t.index}: ${t.name}`,
          })),
        };
      },
      complete: {
        id: async (val) => {
          const state = await ctx.bridge.getProjectState();
          return state.mixer_tracks
            .map((t) => String(t.index))
            .filter((s) => s.startsWith(val));
        },
      },
    }),
    { title: 'Mixer Track Detail', description: 'Detailed state of one mixer track by index', mimeType: 'application/json' },
    async (uri, { id }) => {
      const idx = Number(Array.isArray(id) ? id[0] : id);
      const res = await ctx.bridge.sendCommand('mixer.getTrackInfo', { track: idx });
      return jsonResource(uri, res);
    }
  );

  server.registerResource(
    'fl-mixer-routing',
    'fl://mixer/routing',
    { title: 'Mixer Routing Matrix', description: 'Active audio routing edges and send levels between mixer tracks', mimeType: 'application/json' },
    async (uri) => jsonResource(uri, { edges: (await ctx.bridge.getProjectState()).mixer_routing })
  );

  server.registerResource(
    'fl-patterns',
    'fl://patterns',
    { title: 'Patterns', description: 'All project patterns with names, colors, lengths, and active indicator', mimeType: 'application/json' },
    async (uri) => {
      const state = await ctx.bridge.getProjectState();
      return jsonResource(uri, { current: state.current_pattern, patterns: state.patterns });
    }
  );

  server.registerResource(
    'fl-pattern-detail',
    new ResourceTemplate('fl://patterns/{id}', {
      list: async () => {
        const state = await ctx.bridge.getProjectState();
        return {
          resources: state.patterns.map((p) => ({
            uri: `fl://patterns/${p.index}`,
            name: `Pattern ${p.index}: ${p.name}`,
          })),
        };
      },
      complete: {
        id: async (val) => {
          const state = await ctx.bridge.getProjectState();
          return state.patterns.map((p) => String(p.index)).filter((s) => s.startsWith(val));
        },
      },
    }),
    { title: 'Pattern Detail', description: 'Full step grid for a pattern index', mimeType: 'application/json' },
    async (uri, { id }) => {
      const idx = Number(Array.isArray(id) ? id[0] : id);
      const state = await ctx.bridge.getProjectState();
      const pat = state.patterns.find((p) => p.index === idx);
      return jsonResource(uri, pat ?? { error: `Pattern ${idx} not found` });
    }
  );

  server.registerResource(
    'fl-piano-roll-current',
    'fl://piano-roll/current',
    { title: 'Current Piano Roll', description: 'Notes, PPQ, and verification hash for the active Piano Roll', mimeType: 'application/json' },
    async (uri) => jsonResource(uri, (await ctx.bridge.getProjectState()).piano_roll)
  );

  server.registerResource(
    'fl-plugin-detail',
    new ResourceTemplate('fl://plugins/{id}', {
      list: async () => {
        const state = await ctx.bridge.getProjectState();
        return {
          resources: state.plugins.map((p) => ({
            uri: `fl://plugins/${encodeURIComponent(p.target_key)}`,
            name: `${p.name} (${p.target_key})`,
          })),
        };
      },
      complete: {
        id: async (val) => {
          const state = await ctx.bridge.getProjectState();
          return state.plugins.map((p) => p.target_key).filter((k) => k.startsWith(val));
        },
      },
    }),
    { title: 'Plugin Detail', description: 'Plugin parameters and presets by target key (e.g. ch:7 or mx:0:1)', mimeType: 'application/json' },
    async (uri, { id }) => {
      const key = decodeURIComponent(String(Array.isArray(id) ? id[0] : id));
      const state = await ctx.bridge.getProjectState();
      const plugin = state.plugins.find((p) => p.target_key === key || p.name.toLowerCase() === key.toLowerCase());
      return jsonResource(uri, plugin ?? { error: `Plugin ${key} not found` });
    }
  );

  server.registerResource(
    'fl-samples-library',
    'fl://samples/library',
    { title: 'Sample Library', description: 'Indexed local samples with BPM, key, loudness, tags, and kit groups', mimeType: 'application/json' },
    async (uri) => jsonResource(uri, { samples: ctx.store.listSamples(250) })
  );

  server.registerResource(
    'fl-analysis-mix',
    'fl://analysis/mix',
    { title: 'Mix Analysis Summary', description: 'Live gain-staging, clipping, routing, and headroom inspection', mimeType: 'application/json' },
    async (uri) => {
      const state = await ctx.bridge.getProjectState();
      const warnings: string[] = [];
      for (const t of state.mixer_tracks) {
        if (t.volume > 1.0) warnings.push(`Mixer "${t.name}" above unity (${t.volume_db} dB)`);
        if ((t.peak ?? 0) > 0.98) warnings.push(`Mixer "${t.name}" near clipping (peak ${t.peak})`);
      }
      return jsonResource(uri, {
        revision: state.revision,
        tracks: state.mixer_tracks.map((t) => ({
          index: t.index,
          name: t.name,
          volume_db: t.volume_db,
          peak: t.peak ?? 0,
          stereo_separation: t.stereo_separation,
        })),
        warnings,
      });
    }
  );

  server.registerResource(
    'fl-snapshots',
    'fl://snapshots',
    { title: 'Saved Snapshots', description: 'Before/after checkpoints and manual mix/project snapshots', mimeType: 'application/json' },
    async (uri) => jsonResource(uri, {
      snapshots: ctx.store.listSnapshots(50).map((s) => ({
        id: s.id,
        name: s.name,
        scope: s.scope,
        revision: s.revision,
        created_at: s.created_at,
      })),
    })
  );

  server.registerResource(
    'fl-capabilities',
    'fl://capabilities',
    { title: 'Bridge Capabilities', description: 'Detected FL Studio API capabilities, protocol version, and known limits', mimeType: 'application/json' },
    async (uri) => jsonResource(uri, await ctx.bridge.getCapabilities())
  );

  server.registerResource(
    'fl-spatial-renderer',
    'fl://spatial/renderer',
    { title: 'Spatial Renderer Session', description: 'Dolby Atmos-compatible 3D beds/objects, speaker meters, detected VST3 spatial panners, and loudness compliance', mimeType: 'application/json' },
    async (uri) => jsonResource(uri, await ctx.spatialEngine.getFullSpatialPayload())
  );

  void completable;
}

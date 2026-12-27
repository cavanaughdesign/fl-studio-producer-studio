import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { RgbSchema } from '../../shared/schemas.js';
import type { StudioContext } from '../context.js';
import { errResult, okResult } from '../context.js';

export function registerMixerTools(server: McpServer, ctx: StudioContext): void {
  // 1/11
  server.registerTool(
    'fl_get_mixer_track_count',
    {
      title: 'Get Mixer Track Count',
      description: 'Get total number of mixer tracks available.',
      inputSchema: z.object({}),
      outputSchema: z.object({ count: z.number() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const res = await ctx.bridge.sendCommand('mixer.getTrackCount');
      if (!res.success) return errResult(String(res.error ?? 'Failed to get mixer track count'));
      const count = Number(res.count ?? 0);
      return okResult(`Mixer track count: ${count}`, { count });
    }
  );

  // 2/11
  server.registerTool(
    'fl_get_mixer_track_info',
    {
      title: 'Get Mixer Track Info',
      description: 'Get detailed state for a specific mixer track (0 = Master).',
      inputSchema: z.object({ track: z.number().int().min(0).max(125).describe('Mixer track index') }),
      outputSchema: z.object({
        index: z.number(),
        name: z.string(),
        volume: z.number(),
        volume_db: z.number(),
        pan: z.number(),
        stereo_separation: z.number(),
        is_muted: z.boolean(),
        is_solo: z.boolean(),
        is_armed: z.boolean(),
        color: z.string(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ track }) => {
      const res = await ctx.bridge.sendCommand('mixer.getTrackInfo', { track });
      if (!res.success) return errResult(String(res.error ?? 'Mixer track error'));
      const data = {
        index: Number(res.index ?? track),
        name: String(res.name ?? ''),
        volume: Number(res.volume ?? 0),
        volume_db: Number(res.volume_db ?? 0),
        pan: Number(res.pan ?? 0),
        stereo_separation: Number(res.stereo_separation ?? 0),
        is_muted: Boolean(res.is_muted),
        is_solo: Boolean(res.is_solo),
        is_armed: Boolean(res.is_armed),
        color: String(res.color ?? '#000000'),
      };
      return okResult(`Track ${data.index} (${data.name}): ${data.volume_db} dB, pan ${data.pan}`, data);
    }
  );

  // 3/11
  server.registerTool(
    'fl_get_all_mixer_tracks',
    {
      title: 'Get All Mixer Tracks',
      description: 'List active mixer tracks (or all including empty inserts).',
      inputSchema: z.object({
        include_empty: z.boolean().optional().default(false),
      }),
      outputSchema: z.object({ tracks: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ include_empty }) => {
      const res = await ctx.bridge.sendCommand('mixer.getAllTracks', { include_empty });
      if (!res.success) return errResult(String(res.error ?? 'Failed to list mixer tracks'));
      const tracks = (Array.isArray(res.tracks) ? res.tracks : []) as Array<Record<string, unknown>>;
      return okResult(`Found ${tracks.length} mixer track(s).`, { tracks });
    }
  );

  // 4/11
  server.registerTool(
    'fl_set_track_volume',
    {
      title: 'Set Track Volume',
      description: 'Set mixer track volume (0.0 to 1.25; 0.8 is default unity reference).',
      inputSchema: z.object({
        track: z.number().int().min(0).max(125),
        volume: z.number().min(0).max(1.25),
      }),
      outputSchema: z.object({ volume: z.number(), volume_db: z.number() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ track, volume }) => {
      const res = await ctx.bridge.sendCommand('mixer.setTrackVolume', { track, volume });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set volume'));
      const v = Number(res.volume ?? volume);
      const db = Number(res.volume_db ?? 0);
      return okResult(`Track ${track} volume set to ${v.toFixed(3)} (${db.toFixed(1)} dB)`, {
        volume: v,
        volume_db: db,
      });
    }
  );

  // 5/11
  server.registerTool(
    'fl_set_track_pan',
    {
      title: 'Set Track Pan',
      description: 'Set mixer track pan (-1.0 left to 1.0 right).',
      inputSchema: z.object({
        track: z.number().int().min(0).max(125),
        pan: z.number().min(-1).max(1),
      }),
      outputSchema: z.object({ pan: z.number() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ track, pan }) => {
      const res = await ctx.bridge.sendCommand('mixer.setTrackPan', { track, pan });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set pan'));
      const p = Number(res.pan ?? pan);
      return okResult(`Track ${track} pan set to ${p.toFixed(2)}`, { pan: p });
    }
  );

  // 6/11
  server.registerTool(
    'fl_mute_track',
    {
      title: 'Mute Mixer Track',
      description: 'Mute, unmute, or toggle a mixer track.',
      inputSchema: z.object({
        track: z.number().int().min(0).max(125),
        muted: z.boolean().nullable().optional(),
      }),
      outputSchema: z.object({ is_muted: z.boolean(), track_name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ track, muted }) => {
      const res = await ctx.bridge.sendCommand('mixer.muteTrack', { track, muted: muted ?? null });
      if (!res.success) return errResult(String(res.error ?? 'Failed to mute track'));
      const is_muted = Boolean(res.is_muted);
      const track_name = String(res.track_name ?? `Track ${track}`);
      return okResult(`${track_name} ${is_muted ? 'muted' : 'unmuted'}`, { is_muted, track_name });
    }
  );

  // 7/11
  server.registerTool(
    'fl_solo_track',
    {
      title: 'Solo Mixer Track',
      description: 'Solo, unsolo, or toggle a mixer track.',
      inputSchema: z.object({
        track: z.number().int().min(0).max(125),
        solo: z.boolean().nullable().optional(),
        mode: z.number().int().min(1).max(4).optional().default(3),
      }),
      outputSchema: z.object({ is_solo: z.boolean(), track_name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ track, solo, mode }) => {
      const res = await ctx.bridge.sendCommand('mixer.soloTrack', { track, solo: solo ?? null, mode });
      if (!res.success) return errResult(String(res.error ?? 'Failed to solo track'));
      const is_solo = Boolean(res.is_solo);
      const track_name = String(res.track_name ?? `Track ${track}`);
      return okResult(`${track_name} ${is_solo ? 'soloed' : 'unsoloed'}`, { is_solo, track_name });
    }
  );

  // 8/11
  server.registerTool(
    'fl_arm_track',
    {
      title: 'Arm Mixer Track',
      description: 'Toggle recording arm state on a mixer track.',
      inputSchema: z.object({ track: z.number().int().min(0).max(125) }),
      outputSchema: z.object({ is_armed: z.boolean(), track_name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ track }) => {
      const res = await ctx.bridge.sendCommand('mixer.armTrack', { track });
      if (!res.success) return errResult(String(res.error ?? 'Failed to arm track'));
      const is_armed = Boolean(res.is_armed);
      const track_name = String(res.track_name ?? `Track ${track}`);
      return okResult(`${track_name} recording ${is_armed ? 'armed' : 'disarmed'}`, { is_armed, track_name });
    }
  );

  // 9/11
  server.registerTool(
    'fl_set_track_name',
    {
      title: 'Rename Mixer Track',
      description: 'Set the name of a mixer track.',
      inputSchema: z.object({ track: z.number().int().min(0).max(125), name: z.string().max(80) }),
      outputSchema: z.object({ name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ track, name }) => {
      const res = await ctx.bridge.sendCommand('mixer.setTrackName', { track, name });
      if (!res.success) return errResult(String(res.error ?? 'Failed to rename track'));
      return okResult(`Track ${track} renamed to '${name}'`, { name });
    }
  );

  // 10/11
  server.registerTool(
    'fl_set_track_color',
    {
      title: 'Color Mixer Track',
      description: 'Set mixer track RGB color.',
      inputSchema: z.object({ track: z.number().int().min(0).max(125), ...RgbSchema }),
      outputSchema: z.object({ color: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ track, red, green, blue }) => {
      const res = await ctx.bridge.sendCommand('mixer.setTrackColor', { track, r: red, g: green, b: blue });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set color'));
      const color = String(res.color ?? `RGB(${red}, ${green}, ${blue})`);
      return okResult(`Track ${track} color set to ${color}`, { color });
    }
  );

  // 11/11
  server.registerTool(
    'fl_set_stereo_separation',
    {
      title: 'Set Stereo Separation',
      description: 'Set mixer track stereo separation (-1.0 merged/mono to 1.0 full stereo separation).',
      inputSchema: z.object({
        track: z.number().int().min(0).max(125),
        separation: z.number().min(-1).max(1),
      }),
      outputSchema: z.object({ separation: z.number() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ track, separation }) => {
      const res = await ctx.bridge.sendCommand('mixer.setStereoSep', { track, separation });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set stereo separation'));
      return okResult(`Track ${track} stereo separation set to ${separation}`, { separation });
    }
  );

  // --- New Intelligent Mixer tools ---
  server.registerTool(
    'fl_get_mixer_routing',
    {
      title: 'Get Mixer Routing',
      description: 'Read active audio sends and bus routing connections between mixer tracks.',
      inputSchema: z.object({}),
      outputSchema: z.object({ edges: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const res = await ctx.bridge.sendCommand('mixer.getRouting');
      if (!res.success) return errResult(String(res.error ?? 'Failed to get routing'));
      const edges = (Array.isArray(res.edges) ? res.edges : []) as Array<Record<string, unknown>>;
      return okResult(`Found ${edges.length} routing connection(s).`, { edges });
    }
  );

  server.registerTool(
    'fl_set_mixer_routing',
    {
      title: 'Set Mixer Routing',
      description: 'Enable/disable or set send level for a mixer routing connection.',
      inputSchema: z.object({
        source: z.number().int().min(0).max(125),
        dest: z.number().int().min(0).max(125),
        active: z.boolean().default(true),
        level: z.number().min(0).max(1.25).optional(),
      }),
      outputSchema: z.object({
        source: z.number(),
        dest: z.number(),
        active: z.boolean(),
        level: z.number(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ source, dest, active, level }) => {
      const res = await ctx.bridge.sendCommand('mixer.setRouting', { source, dest, active, level });
      if (!res.success) return errResult(String(res.error ?? 'Failed to update routing'));
      const data = {
        source,
        dest,
        active,
        level: Number(res.level ?? level ?? 1),
      };
      return okResult(`Routing ${source} -> ${dest} ${active ? 'enabled' : 'disabled'} (${data.level.toFixed(2)})`, data);
    }
  );

  server.registerTool(
    'fl_get_mixer_meters',
    {
      title: 'Get Mixer Peak Meters',
      description: 'Read left/right/max peak meter values across mixer tracks.',
      inputSchema: z.object({}),
      outputSchema: z.object({ meters: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const res = await ctx.bridge.sendCommand('mixer.getPeakMeters');
      if (!res.success) return errResult(String(res.error ?? 'Failed to read meters'));
      const meters = (Array.isArray(res.meters) ? res.meters : []) as Array<Record<string, unknown>>;
      return okResult(`Read ${meters.length} meter(s).`, { meters });
    }
  );

  server.registerTool(
    'fl_group_adjust_mixer',
    {
      title: 'Group Adjust Mixer Tracks',
      description: 'Adjust volume across a group of mixer tracks by a relative delta, preserving internal balance.',
      inputSchema: z.object({
        tracks: z.array(z.number().int().min(0).max(125)).min(1).max(32),
        volume_delta: z.number().min(-0.5).max(0.5),
      }),
      outputSchema: z.object({
        adjusted: z.array(z.object({ track: z.number(), before: z.number(), after: z.number() })),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ tracks, volume_delta }) => {
      const adjusted: Array<{ track: number; before: number; after: number }> = [];
      for (const track of tracks) {
        const info = await ctx.bridge.sendCommand('mixer.getTrackInfo', { track });
        if (!info.success) continue;
        const before = Number(info.volume ?? 0.8);
        const after = Number(Math.max(0, Math.min(1.25, before + volume_delta)).toFixed(4));
        await ctx.bridge.sendCommand('mixer.setTrackVolume', { track, volume: after });
        adjusted.push({ track, before, after });
      }
      return okResult(
        `Adjusted ${adjusted.length} track(s) by ${volume_delta >= 0 ? '+' : ''}${volume_delta.toFixed(3)}.`,
        { adjusted }
      );
    }
  );

  server.registerTool(
    'fl_analyze_gain_staging',
    {
      title: 'Analyze Gain Staging',
      description: 'Inspect mixer faders, peak meters, stereo separation, and routing for gain-staging recommendations.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        warnings: z.array(z.string()),
        recommendations: z.array(z.string()),
        tracks_checked: z.number(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const state = await ctx.bridge.getProjectState();
      const warnings: string[] = [];
      const recommendations: string[] = [];
      for (const t of state.mixer_tracks) {
        if (t.volume > 1.0) {
          warnings.push(`Track ${t.index} (${t.name}) fader is above unity (${t.volume_db} dB).`);
          recommendations.push(`Trim "${t.name}" back to <= 0.85 to preserve bus headroom.`);
        }
        if ((t.peak ?? 0) > 0.95) {
          warnings.push(`Track ${t.index} (${t.name}) peak is hot (${t.peak?.toFixed(2)}).`);
        }
        if (t.index > 0 && /bass|sub|kick/i.test(t.name) && t.stereo_separation > 0.05) {
          recommendations.push(`Narrow "${t.name}" toward mono (stereo_separation <= -0.4) for tighter low end.`);
        }
      }
      if (warnings.length === 0 && recommendations.length === 0) {
        recommendations.push('Gain staging and low-end stereo discipline look well balanced.');
      }
      return okResult(
        `Checked ${state.mixer_tracks.length} tracks: ${warnings.length} warning(s), ${recommendations.length} recommendation(s).`,
        { warnings, recommendations, tracks_checked: state.mixer_tracks.length }
      );
    }
  );
}

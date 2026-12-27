import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { StudioContext } from '../context.js';
import { errResult, okResult } from '../context.js';

export function registerTransportTools(server: McpServer, ctx: StudioContext): void {
  // 1/8
  server.registerTool(
    'fl_play',
    {
      title: 'Play / Pause',
      description: 'Start or pause FL Studio playback.',
      inputSchema: z.object({}),
      outputSchema: z.object({ is_playing: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async () => {
      const res = await ctx.bridge.sendCommand('transport.start');
      if (!res.success) return errResult(String(res.error ?? 'Failed to toggle playback'));
      const is_playing = Boolean(res.is_playing);
      return okResult(`Playback ${is_playing ? 'started' : 'paused'}`, { is_playing });
    }
  );

  // 2/8
  server.registerTool(
    'fl_stop',
    {
      title: 'Stop Playback',
      description: 'Stop FL Studio playback and reset position.',
      inputSchema: z.object({}),
      outputSchema: z.object({ stopped: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const res = await ctx.bridge.sendCommand('transport.stop');
      if (!res.success) return errResult(String(res.error ?? 'Failed to stop playback'));
      return okResult('Playback stopped', { stopped: true });
    }
  );

  // 3/8
  server.registerTool(
    'fl_record',
    {
      title: 'Toggle Recording',
      description: 'Toggle recording mode in FL Studio.',
      inputSchema: z.object({}),
      outputSchema: z.object({ is_recording: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async () => {
      const res = await ctx.bridge.sendCommand('transport.record');
      if (!res.success) return errResult(String(res.error ?? 'Failed to toggle recording'));
      const is_recording = Boolean(res.is_recording);
      return okResult(`Recording ${is_recording ? 'enabled' : 'disabled'}`, { is_recording });
    }
  );

  // 4/8
  server.registerTool(
    'fl_get_transport_status',
    {
      title: 'Get Transport Status',
      description: 'Get playback state, recording state, position, loop mode, and tempo (BPM).',
      inputSchema: z.object({}),
      outputSchema: z.object({
        is_playing: z.boolean(),
        is_recording: z.boolean(),
        position: z.string(),
        loop_mode: z.enum(['pattern', 'song']),
        tempo: z.number().nullable(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const res = await ctx.bridge.sendCommand('transport.getStatus');
      if (!res.success) return errResult(String(res.error ?? 'Failed to get transport status'));
      const data = {
        is_playing: Boolean(res.is_playing),
        is_recording: Boolean(res.is_recording),
        position: String(res.position ?? ''),
        loop_mode: (res.loop_mode === 'song' ? 'song' : 'pattern') as 'pattern' | 'song',
        tempo: typeof res.tempo === 'number' ? res.tempo : null,
      };
      return okResult(
        `Transport: ${data.is_playing ? 'playing' : 'stopped'}, ${data.tempo ?? '?'} BPM, ${data.loop_mode} mode, pos ${data.position}`,
        data
      );
    }
  );

  // 5/8
  server.registerTool(
    'fl_set_song_position',
    {
      title: 'Set Song Position',
      description: 'Set playback position in FL Studio (mode: 0=percent, 1=ms, 2=seconds, 3=ticks, 4=bars:steps:ticks).',
      inputSchema: z.object({
        position: z.number().finite().min(0).describe('Position value'),
        mode: z.number().int().min(0).max(4).optional().default(2).describe('Position format'),
      }),
      outputSchema: z.object({ position: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ position, mode }) => {
      const res = await ctx.bridge.sendCommand('transport.setPosition', { position, mode });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set position'));
      const newPos = String(res.position ?? '');
      return okResult(`Position set to ${newPos}`, { position: newPos });
    }
  );

  // 6/8
  server.registerTool(
    'fl_get_song_length',
    {
      title: 'Get Song Length',
      description: 'Get total length of the current song/pattern in ticks, seconds, and milliseconds.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        ticks: z.number(),
        seconds: z.number(),
        milliseconds: z.number(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const res = await ctx.bridge.sendCommand('transport.getLength');
      if (!res.success) return errResult(String(res.error ?? 'Failed to get song length'));
      const data = {
        ticks: Number(res.ticks ?? 0),
        seconds: Number(res.seconds ?? 0),
        milliseconds: Number(res.milliseconds ?? 0),
      };
      return okResult(`Length: ${data.seconds}s (${data.ticks} ticks)`, data);
    }
  );

  // 7/8
  server.registerTool(
    'fl_set_loop_mode',
    {
      title: 'Set Loop Mode',
      description: 'Switch between pattern and song loop mode.',
      inputSchema: z.object({
        mode: z.enum(['pattern', 'song']).describe('Loop mode'),
      }),
      outputSchema: z.object({ mode: z.enum(['pattern', 'song']) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ mode }) => {
      const res = await ctx.bridge.sendCommand('transport.setLoopMode', { mode });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set loop mode'));
      return okResult(`Loop mode set to ${mode}`, { mode });
    }
  );

  // 8/8
  server.registerTool(
    'fl_set_playback_speed',
    {
      title: 'Set Playback Speed',
      description: 'Set playback speed multiplier (0.25x to 4.0x).',
      inputSchema: z.object({
        speed: z.number().min(0.25).max(4.0).describe('Speed multiplier'),
      }),
      outputSchema: z.object({ speed: z.number() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ speed }) => {
      const res = await ctx.bridge.sendCommand('transport.setPlaybackSpeed', { speed });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set speed'));
      return okResult(`Playback speed set to ${speed}x`, { speed });
    }
  );
}

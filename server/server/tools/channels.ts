import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { RgbSchema, StepParamNameSchema } from '../../shared/schemas.js';
import type { StudioContext } from '../context.js';
import { errResult, midiToNoteName, okResult } from '../context.js';

export function registerChannelTools(server: McpServer, ctx: StudioContext): void {
  // 1/18
  server.registerTool(
    'fl_get_channel_count',
    {
      title: 'Get Channel Count',
      description: 'Get the number of channels in the Channel Rack.',
      inputSchema: z.object({ global_count: z.boolean().optional().default(true) }),
      outputSchema: z.object({ count: z.number() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ global_count }) => {
      const res = await ctx.bridge.sendCommand('channels.getCount', { global_count });
      if (!res.success) return errResult(String(res.error ?? 'Failed to get channel count'));
      const count = Number(res.count ?? 0);
      return okResult(`Channel count: ${count}`, { count });
    }
  );

  // 2/18
  server.registerTool(
    'fl_get_channel_info',
    {
      title: 'Get Channel Info',
      description: 'Get detailed properties for one channel.',
      inputSchema: z.object({
        index: z.number().int().min(0).max(255),
        use_global_index: z.boolean().optional().default(true),
      }),
      outputSchema: z.object({
        index: z.number(),
        name: z.string(),
        color: z.string(),
        volume: z.number(),
        pan: z.number(),
        pitch: z.number(),
        is_muted: z.boolean(),
        is_solo: z.boolean(),
        is_selected: z.boolean(),
        target_fx_track: z.number(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, use_global_index }) => {
      const res = await ctx.bridge.sendCommand('channels.getInfo', { index, use_global: use_global_index });
      if (!res.success) return errResult(String(res.error ?? 'Failed to get channel info'));
      const data = {
        index: Number(res.index ?? index),
        name: String(res.name ?? ''),
        color: String(res.color ?? '#000000'),
        volume: Number(res.volume ?? 0),
        pan: Number(res.pan ?? 0),
        pitch: Number(res.pitch ?? 0),
        is_muted: Boolean(res.is_muted),
        is_solo: Boolean(res.is_solo),
        is_selected: Boolean(res.is_selected),
        target_fx_track: Number(res.target_fx_track ?? 0),
      };
      return okResult(`Channel ${data.index} (${data.name}) -> Mixer ${data.target_fx_track}`, data);
    }
  );

  // 3/18
  server.registerTool(
    'fl_get_all_channels',
    {
      title: 'Get All Channels',
      description: 'List all channels in the Channel Rack.',
      inputSchema: z.object({}),
      outputSchema: z.object({ channels: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const res = await ctx.bridge.sendCommand('channels.getAll');
      if (!res.success) return errResult(String(res.error ?? 'Failed to list channels'));
      const channels = (Array.isArray(res.channels) ? res.channels : []) as Array<Record<string, unknown>>;
      return okResult(`Found ${channels.length} channel(s).`, { channels });
    }
  );

  // 4/18
  server.registerTool(
    'fl_get_selected_channel',
    {
      title: 'Get Selected Channel',
      description: 'Get the currently selected channel in the Channel Rack.',
      inputSchema: z.object({}),
      outputSchema: z.object({ channel: z.record(z.string(), z.unknown()).nullable() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const res = await ctx.bridge.sendCommand('channels.getSelected');
      if (!res.success) return errResult(String(res.error ?? 'Failed to get selected channel'));
      const channel = (res.channel ?? null) as Record<string, unknown> | null;
      return okResult(
        channel ? `Selected channel: ${String(channel.name ?? channel.index)}` : 'No channel selected',
        { channel }
      );
    }
  );

  // 5/18
  server.registerTool(
    'fl_select_channel',
    {
      title: 'Select Channel',
      description: 'Select or deselect a channel.',
      inputSchema: z.object({
        index: z.number().int().min(0).max(255),
        select: z.boolean().optional().default(true),
      }),
      outputSchema: z.object({ selected: z.boolean(), channel_name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, select }) => {
      const res = await ctx.bridge.sendCommand('channels.select', { index, select });
      if (!res.success) return errResult(String(res.error ?? 'Failed to select channel'));
      const channel_name = String(res.channel_name ?? `Channel ${index}`);
      return okResult(`Channel '${channel_name}' ${select ? 'selected' : 'deselected'}`, {
        selected: select,
        channel_name,
      });
    }
  );

  // 6/18
  server.registerTool(
    'fl_select_one_channel',
    {
      title: 'Select One Channel',
      description: 'Exclusively select a single channel, deselecting all others.',
      inputSchema: z.object({ index: z.number().int().min(0).max(255) }),
      outputSchema: z.object({ channel_name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ index }) => {
      const res = await ctx.bridge.sendCommand('channels.selectOne', { index });
      if (!res.success) return errResult(String(res.error ?? 'Failed to select channel'));
      const channel_name = String(res.channel_name ?? `Channel ${index}`);
      return okResult(`Channel '${channel_name}' selected exclusively`, { channel_name });
    }
  );

  // 7/18
  server.registerTool(
    'fl_trigger_note',
    {
      title: 'Trigger Real-Time Note',
      description: 'Trigger a real-time MIDI note on a channel (does NOT persist unless FL Studio is recording; use fl_set_step_sequence or fl_send_notes for persistent notes).',
      inputSchema: z.object({
        channel: z.number().int().min(0).max(255),
        note: z.number().int().min(0).max(127),
        velocity: z.number().int().min(0).max(127).optional().default(100),
        midi_channel: z.number().int().min(-1).max(15).optional().default(-1),
      }),
      outputSchema: z.object({
        triggered: z.boolean(),
        note: z.number(),
        note_name: z.string(),
        velocity: z.number(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ channel, note, velocity, midi_channel }) => {
      const res = await ctx.bridge.sendCommand('channels.triggerNote', { channel, note, velocity, midi_channel });
      if (!res.success) return errResult(String(res.error ?? 'Failed to trigger note'));
      const note_name = midiToNoteName(note);
      return okResult(
        velocity === 0
          ? `Note ${note_name} released on channel ${channel}`
          : `Note ${note_name} triggered (vel ${velocity}) on channel ${channel}`,
        { triggered: true, note, note_name, velocity }
      );
    }
  );

  // 8/18
  server.registerTool(
    'fl_set_channel_volume',
    {
      title: 'Set Channel Volume',
      description: 'Set channel volume (0.0 to 1.0).',
      inputSchema: z.object({ index: z.number().int().min(0).max(255), volume: z.number().min(0).max(1) }),
      outputSchema: z.object({ volume: z.number(), channel_name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, volume }) => {
      const res = await ctx.bridge.sendCommand('channels.setVolume', { index, volume });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set channel volume'));
      const data = { volume: Number(res.volume ?? volume), channel_name: String(res.channel_name ?? `Channel ${index}`) };
      return okResult(`Channel '${data.channel_name}' volume set to ${data.volume.toFixed(2)}`, data);
    }
  );

  // 9/18
  server.registerTool(
    'fl_set_channel_pan',
    {
      title: 'Set Channel Pan',
      description: 'Set channel pan (-1.0 left to 1.0 right).',
      inputSchema: z.object({ index: z.number().int().min(0).max(255), pan: z.number().min(-1).max(1) }),
      outputSchema: z.object({ pan: z.number(), channel_name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, pan }) => {
      const res = await ctx.bridge.sendCommand('channels.setPan', { index, pan });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set channel pan'));
      const data = { pan: Number(res.pan ?? pan), channel_name: String(res.channel_name ?? `Channel ${index}`) };
      return okResult(`Channel '${data.channel_name}' pan set to ${data.pan.toFixed(2)}`, data);
    }
  );

  // 10/18
  server.registerTool(
    'fl_mute_channel',
    {
      title: 'Mute Channel',
      description: 'Mute, unmute, or toggle a channel.',
      inputSchema: z.object({ index: z.number().int().min(0).max(255), muted: z.boolean().nullable().optional() }),
      outputSchema: z.object({ is_muted: z.boolean(), channel_name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ index, muted }) => {
      const res = await ctx.bridge.sendCommand('channels.mute', { index, muted: muted ?? null });
      if (!res.success) return errResult(String(res.error ?? 'Failed to mute channel'));
      const data = { is_muted: Boolean(res.is_muted), channel_name: String(res.channel_name ?? `Channel ${index}`) };
      return okResult(`Channel '${data.channel_name}' ${data.is_muted ? 'muted' : 'unmuted'}`, data);
    }
  );

  // 11/18
  server.registerTool(
    'fl_solo_channel',
    {
      title: 'Solo Channel',
      description: 'Solo, unsolo, or toggle a channel.',
      inputSchema: z.object({ index: z.number().int().min(0).max(255), solo: z.boolean().nullable().optional() }),
      outputSchema: z.object({ is_solo: z.boolean(), channel_name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ index, solo }) => {
      const res = await ctx.bridge.sendCommand('channels.solo', { index, solo: solo ?? null });
      if (!res.success) return errResult(String(res.error ?? 'Failed to solo channel'));
      const data = { is_solo: Boolean(res.is_solo), channel_name: String(res.channel_name ?? `Channel ${index}`) };
      return okResult(`Channel '${data.channel_name}' ${data.is_solo ? 'soloed' : 'unsoloed'}`, data);
    }
  );

  // 12/18
  server.registerTool(
    'fl_set_channel_name',
    {
      title: 'Rename Channel',
      description: 'Set the name of a channel.',
      inputSchema: z.object({ index: z.number().int().min(0).max(255), name: z.string().max(80) }),
      outputSchema: z.object({ name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, name }) => {
      const res = await ctx.bridge.sendCommand('channels.setName', { index, name });
      if (!res.success) return errResult(String(res.error ?? 'Failed to rename channel'));
      return okResult(`Channel ${index} renamed to '${name}'`, { name });
    }
  );

  // 13/18
  server.registerTool(
    'fl_set_channel_color',
    {
      title: 'Color Channel',
      description: 'Set a channel RGB color.',
      inputSchema: z.object({ index: z.number().int().min(0).max(255), ...RgbSchema }),
      outputSchema: z.object({ color: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, red, green, blue }) => {
      const res = await ctx.bridge.sendCommand('channels.setColor', { index, r: red, g: green, b: blue });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set channel color'));
      const color = String(res.color ?? `RGB(${red}, ${green}, ${blue})`);
      return okResult(`Channel ${index} color set to ${color}`, { color });
    }
  );

  // 14/18
  server.registerTool(
    'fl_route_channel_to_mixer',
    {
      title: 'Route Channel to Mixer',
      description: 'Route a channel to a target mixer track.',
      inputSchema: z.object({
        channel_index: z.number().int().min(0).max(255),
        mixer_track: z.number().int().min(0).max(125),
      }),
      outputSchema: z.object({ channel_name: z.string(), mixer_track: z.number() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ channel_index, mixer_track }) => {
      const res = await ctx.bridge.sendCommand('channels.routeToMixer', { channel_index, mixer_track });
      if (!res.success) return errResult(String(res.error ?? 'Failed to route channel'));
      const data = { channel_name: String(res.channel_name ?? `Channel ${channel_index}`), mixer_track };
      return okResult(`Channel '${data.channel_name}' routed to mixer track ${mixer_track}`, data);
    }
  );

  // 15/18
  server.registerTool(
    'fl_get_grid_bit',
    {
      title: 'Get Step Grid Bit',
      description: 'Check whether a step sequencer position is active.',
      inputSchema: z.object({
        channel: z.number().int().min(0).max(255),
        position: z.number().int().min(0).max(255),
      }),
      outputSchema: z.object({ value: z.boolean() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ channel, position }) => {
      const res = await ctx.bridge.sendCommand('channels.getGridBit', { channel, position });
      if (!res.success) return errResult(String(res.error ?? 'Failed to read grid bit'));
      const value = Boolean(res.value);
      return okResult(`Channel ${channel} step ${position}: ${value ? 'ON' : 'OFF'}`, { value });
    }
  );

  // 16/18
  server.registerTool(
    'fl_set_grid_bit',
    {
      title: 'Set Step Grid Bit',
      description: 'Enable or disable a single step sequencer step.',
      inputSchema: z.object({
        channel: z.number().int().min(0).max(255),
        position: z.number().int().min(0).max(255),
        value: z.boolean(),
      }),
      outputSchema: z.object({ value: z.boolean(), channel_name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ channel, position, value }) => {
      const res = await ctx.bridge.sendCommand('channels.setGridBit', { channel, position, value });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set grid bit'));
      const data = { value, channel_name: String(res.channel_name ?? `Channel ${channel}`) };
      return okResult(`Channel '${data.channel_name}' step ${position} ${value ? 'enabled' : 'disabled'}`, data);
    }
  );

  // 17/18
  server.registerTool(
    'fl_get_step_sequence',
    {
      title: 'Get Step Sequence',
      description: 'Retrieve the step sequencer pattern for one channel.',
      inputSchema: z.object({
        channel: z.number().int().min(0).max(255),
        steps: z.number().int().min(1).max(64).optional().default(16),
      }),
      outputSchema: z.object({ sequence: z.array(z.boolean()) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ channel, steps }) => {
      const res = await ctx.bridge.sendCommand('channels.getStepSequence', { channel, steps });
      if (!res.success) return errResult(String(res.error ?? 'Failed to read step sequence'));
      const sequence = Array.isArray(res.sequence) ? res.sequence.map(Boolean) : [];
      return okResult(
        `Channel ${channel} (${sequence.filter(Boolean).length}/${sequence.length}): ${sequence.map((b) => (b ? 'X' : '.')).join('')}`,
        { sequence }
      );
    }
  );

  // 18/18
  server.registerTool(
    'fl_set_step_sequence',
    {
      title: 'Set Step Sequence',
      description: 'Set the complete step sequence for a channel.',
      inputSchema: z.object({
        channel: z.number().int().min(0).max(255),
        pattern: z.array(z.boolean()).min(1).max(64),
      }),
      outputSchema: z.object({ active_steps: z.number(), total_steps: z.number(), channel_name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ channel, pattern }) => {
      const res = await ctx.bridge.sendCommand('channels.setStepSequence', { channel, pattern });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set step sequence'));
      const data = {
        active_steps: Number(res.active_steps ?? pattern.filter(Boolean).length),
        total_steps: Number(res.total_steps ?? pattern.length),
        channel_name: String(res.channel_name ?? `Channel ${channel}`),
      };
      return okResult(`Channel '${data.channel_name}' pattern set (${data.active_steps}/${data.total_steps} active)`, data);
    }
  );

  // --- New step param & batch tools ---
  server.registerTool(
    'fl_get_step_params',
    {
      title: 'Get Step Parameter',
      description: 'Read a per-step parameter (pitch, velocity, release, fine_pitch, pan, mod_x, mod_y, shift).',
      inputSchema: z.object({
        channel: z.number().int().min(0).max(255),
        step: z.number().int().min(0).max(63),
        param: StepParamNameSchema.default('velocity'),
      }),
      outputSchema: z.object({ channel: z.number(), step: z.number(), param: z.string(), value: z.number() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ channel, step, param }) => {
      const res = await ctx.bridge.sendCommand('channels.getStepParam', { channel, step, param });
      if (!res.success) return errResult(String(res.error ?? 'Step param unavailable'));
      const data = { channel, step, param, value: Number(res.value ?? 0) };
      return okResult(`Channel ${channel} step ${step} ${param}: ${data.value}`, data);
    }
  );

  server.registerTool(
    'fl_set_step_param',
    {
      title: 'Set Step Parameter',
      description: 'Set a per-step parameter (velocity, pitch, pan, shift, release, mod_x, mod_y).',
      inputSchema: z.object({
        channel: z.number().int().min(0).max(255),
        step: z.number().int().min(0).max(63),
        param: StepParamNameSchema.default('velocity'),
        value: z.number().int().min(0).max(255),
      }),
      outputSchema: z.object({ channel: z.number(), step: z.number(), param: z.string(), value: z.number() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ channel, step, param, value }) => {
      const res = await ctx.bridge.sendCommand('channels.setStepParam', { channel, step, param, value });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set step param'));
      return okResult(`Channel ${channel} step ${step} ${param} set to ${value}`, { channel, step, param, value });
    }
  );

  server.registerTool(
    'fl_batch_step_sequence',
    {
      title: 'Batch Update Step Sequences',
      description: 'Update multiple channel step sequences in a single validated batch operation.',
      inputSchema: z.object({
        updates: z.array(z.object({
          channel: z.number().int().min(0).max(255),
          pattern: z.array(z.boolean()).min(1).max(64),
        })).min(1).max(32),
      }),
      outputSchema: z.object({ executed: z.number(), errors: z.number() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ updates }) => {
      const res = await ctx.bridge.executeBatch(
        updates.map((u) => ({ action: 'channels.setStepSequence', params: { channel: u.channel, pattern: u.pattern } }))
      );
      if (!res.success) return errResult(String(res.error ?? 'Batch update failed'));
      const data = { executed: Number(res.executed ?? updates.length), errors: Number(res.errors ?? 0) };
      return okResult(`Batch applied ${data.executed} sequence(s) (${data.errors} error(s)).`, data);
    }
  );
}

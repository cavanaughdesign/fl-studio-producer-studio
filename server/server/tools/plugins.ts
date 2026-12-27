import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { StudioContext } from '../context.js';
import { errResult, okResult } from '../context.js';

const PluginLocSchema = {
  index: z.number().int().min(0).max(255).describe('Channel index or mixer track index'),
  slot_index: z.number().int().min(-1).max(9).optional().default(-1).describe('Mixer slot (0-9) or -1 for channel rack'),
  use_global_index: z.boolean().optional().default(true),
};

export function registerPluginTools(server: McpServer, ctx: StudioContext): void {
  // 1/10
  server.registerTool(
    'fl_is_plugin_valid',
    {
      title: 'Check Plugin Exists',
      description: 'Check if a plugin exists at a channel index or mixer effect slot.',
      inputSchema: z.object(PluginLocSchema),
      outputSchema: z.object({ valid: z.boolean() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, slot_index, use_global_index }) => {
      const res = await ctx.bridge.sendCommand('plugins.isValid', { index, slot_index, use_global: use_global_index });
      if (!res.success) return errResult(String(res.error ?? 'Failed to check plugin'));
      const valid = Boolean(res.valid);
      return okResult(`Plugin at (${index}, slot ${slot_index}): ${valid ? 'valid' : 'empty'}`, { valid });
    }
  );

  // 2/10
  server.registerTool(
    'fl_get_plugin_name',
    {
      title: 'Get Plugin Name',
      description: 'Get the name of an existing plugin.',
      inputSchema: z.object(PluginLocSchema),
      outputSchema: z.object({ name: z.string() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, slot_index, use_global_index }) => {
      const res = await ctx.bridge.sendCommand('plugins.getName', { index, slot_index, use_global: use_global_index });
      if (!res.success) return errResult(String(res.error ?? 'Failed to get plugin name'));
      const name = String(res.name ?? '');
      return okResult(name || '(no plugin)', { name });
    }
  );

  // 3/10
  server.registerTool(
    'fl_get_plugin_param_count',
    {
      title: 'Get Plugin Parameter Count',
      description: 'Get the number of exposed parameters for a plugin.',
      inputSchema: z.object(PluginLocSchema),
      outputSchema: z.object({ count: z.number() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, slot_index, use_global_index }) => {
      const res = await ctx.bridge.sendCommand('plugins.getParamCount', { index, slot_index, use_global: use_global_index });
      if (!res.success) return errResult(String(res.error ?? 'Failed to get param count'));
      const count = Number(res.count ?? 0);
      return okResult(`Parameter count: ${count}`, { count });
    }
  );

  // 4/10
  server.registerTool(
    'fl_get_plugin_params',
    {
      title: 'Get Plugin Parameters',
      description: 'Read exposed plugin parameters and their current values.',
      inputSchema: z.object({
        ...PluginLocSchema,
        max_params: z.number().int().min(1).max(200).optional().default(50),
      }),
      outputSchema: z.object({ params: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, slot_index, use_global_index, max_params }) => {
      const res = await ctx.bridge.sendCommand('plugins.getParams', {
        index,
        slot_index,
        use_global: use_global_index,
        max_params,
      });
      if (!res.success) return errResult(String(res.error ?? 'Failed to read plugin params'));
      const params = (Array.isArray(res.params) ? res.params : []) as Array<Record<string, unknown>>;
      return okResult(`Loaded ${params.length} plugin parameter(s).`, { params });
    }
  );

  // 5/10
  server.registerTool(
    'fl_get_plugin_param_value',
    {
      title: 'Get Plugin Parameter Value',
      description: 'Read a single plugin parameter value and formatted label.',
      inputSchema: z.object({
        param_index: z.number().int().min(0).max(4096),
        plugin_index: z.number().int().min(0).max(255),
        slot_index: z.number().int().min(-1).max(9).optional().default(-1),
        use_global_index: z.boolean().optional().default(true),
      }),
      outputSchema: z.object({
        index: z.number(),
        name: z.string(),
        value: z.number(),
        value_string: z.string(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ param_index, plugin_index, slot_index, use_global_index }) => {
      const res = await ctx.bridge.sendCommand('plugins.getParamValue', {
        param_index,
        plugin_index,
        slot_index,
        use_global: use_global_index,
      });
      if (!res.success) return errResult(String(res.error ?? 'Failed to get param value'));
      const data = {
        index: Number(res.index ?? param_index),
        name: String(res.name ?? ''),
        value: Number(res.value ?? 0),
        value_string: String(res.value_string ?? ''),
      };
      return okResult(`${data.name}: ${data.value.toFixed(4)} (${data.value_string})`, data);
    }
  );

  // 6/10
  server.registerTool(
    'fl_set_plugin_param_value',
    {
      title: 'Set Plugin Parameter Value',
      description: 'Set an exposed plugin parameter value (typically 0.0 to 1.0).',
      inputSchema: z.object({
        param_index: z.number().int().min(0).max(4096),
        value: z.number().min(0).max(1),
        plugin_index: z.number().int().min(0).max(255),
        slot_index: z.number().int().min(-1).max(9).optional().default(-1),
        use_global_index: z.boolean().optional().default(true),
      }),
      outputSchema: z.object({
        name: z.string(),
        value: z.number(),
        value_string: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ param_index, value, plugin_index, slot_index, use_global_index }) => {
      const res = await ctx.bridge.sendCommand('plugins.setParamValue', {
        param_index,
        value,
        plugin_index,
        slot_index,
        use_global: use_global_index,
      });
      if (!res.success) return errResult(String(res.error ?? 'Failed to set param value'));
      const data = {
        name: String(res.name ?? `Parameter ${param_index}`),
        value: Number(res.value ?? value),
        value_string: String(res.value_string ?? ''),
      };
      return okResult(`Parameter '${data.name}' set to ${data.value.toFixed(4)} (${data.value_string})`, data);
    }
  );

  // 7/10
  server.registerTool(
    'fl_get_preset_count',
    {
      title: 'Get Plugin Preset Count',
      description: 'Get available preset count for a plugin.',
      inputSchema: z.object(PluginLocSchema),
      outputSchema: z.object({ count: z.number() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, slot_index, use_global_index }) => {
      const res = await ctx.bridge.sendCommand('plugins.getPresetCount', { index, slot_index, use_global: use_global_index });
      if (!res.success) return errResult(String(res.error ?? 'Failed to get preset count'));
      const count = Number(res.count ?? 0);
      return okResult(`Preset count: ${count}`, { count });
    }
  );

  // 8/10
  server.registerTool(
    'fl_next_preset',
    {
      title: 'Next Plugin Preset',
      description: 'Advance a plugin to its next preset.',
      inputSchema: z.object(PluginLocSchema),
      outputSchema: z.object({ plugin_name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ index, slot_index, use_global_index }) => {
      const res = await ctx.bridge.sendCommand('plugins.nextPreset', { index, slot_index, use_global: use_global_index });
      if (!res.success) return errResult(String(res.error ?? 'Failed to switch preset'));
      const plugin_name = String(res.plugin_name ?? 'Plugin');
      return okResult(`Switched '${plugin_name}' to next preset`, { plugin_name });
    }
  );

  // 9/10
  server.registerTool(
    'fl_prev_preset',
    {
      title: 'Previous Plugin Preset',
      description: 'Switch a plugin to its previous preset.',
      inputSchema: z.object(PluginLocSchema),
      outputSchema: z.object({ plugin_name: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ index, slot_index, use_global_index }) => {
      const res = await ctx.bridge.sendCommand('plugins.prevPreset', { index, slot_index, use_global: use_global_index });
      if (!res.success) return errResult(String(res.error ?? 'Failed to switch preset'));
      const plugin_name = String(res.plugin_name ?? 'Plugin');
      return okResult(`Switched '${plugin_name}' to previous preset`, { plugin_name });
    }
  );

  // 10/10
  server.registerTool(
    'fl_get_plugin_color',
    {
      title: 'Get Plugin Color',
      description: 'Get the background hex color of a plugin.',
      inputSchema: z.object(PluginLocSchema),
      outputSchema: z.object({ color: z.string() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, slot_index, use_global_index }) => {
      const res = await ctx.bridge.sendCommand('plugins.getColor', { index, slot_index, use_global: use_global_index });
      if (!res.success) return errResult(String(res.error ?? 'Failed to get plugin color'));
      const color = String(res.color ?? '#000000');
      return okResult(`Plugin color: ${color}`, { color });
    }
  );

  // --- New Sound Design Studio tools ---
  server.registerTool(
    'fl_search_plugin_params',
    {
      title: 'Search Plugin Parameters',
      description: 'Search a plugin parameter list by keyword (e.g. cutoff, drive, release, reverb).',
      inputSchema: z.object({
        ...PluginLocSchema,
        query: z.string().max(100),
      }),
      outputSchema: z.object({ matches: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, slot_index, use_global_index, query }) => {
      const res = await ctx.bridge.sendCommand('plugins.getParams', {
        index,
        slot_index,
        use_global: use_global_index,
        max_params: 200,
      });
      if (!res.success) return errResult(String(res.error ?? 'Failed to search plugin params'));
      const q = query.trim().toLowerCase();
      const all = (Array.isArray(res.params) ? res.params : []) as Array<{ index: number; name: string; value: number; value_string: string; category?: string }>;
      const matches = all.filter(
        (p) => p.name.toLowerCase().includes(q) || (p.category?.toLowerCase().includes(q) ?? false)
      );
      return okResult(`Found ${matches.length} parameter(s) matching "${query}".`, { matches });
    }
  );

  server.registerTool(
    'fl_save_plugin_snapshot',
    {
      title: 'Save Plugin Snapshot',
      description: 'Persist all current plugin parameter values as a named snapshot in SQLite for A/B comparison or morphing.',
      inputSchema: z.object({
        ...PluginLocSchema,
        name: z.string().min(1).max(80),
      }),
      outputSchema: z.object({ snapshot: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ index, slot_index, use_global_index, name }) => {
      const pluginNameRes = await ctx.bridge.sendCommand('plugins.getName', { index, slot_index, use_global: use_global_index });
      const paramsRes = await ctx.bridge.sendCommand('plugins.getParams', { index, slot_index, use_global: use_global_index, max_params: 128 });
      const params = (Array.isArray(paramsRes.params) ? paramsRes.params : []) as Array<{ index: number; name: string; value: number; value_string: string }>;
      const targetKey = slot_index >= 0 ? `mx:${index}:${slot_index}` : `ch:${index}`;
      const snap = ctx.store.savePluginSnapshot({
        plugin_name: String(pluginNameRes.name ?? 'Plugin'),
        target_key: targetKey,
        name,
        params,
      });
      return okResult(`Saved plugin snapshot "${name}" (${snap.id}) with ${params.length} parameters.`, {
        snapshot: snap as unknown as Record<string, unknown>,
      });
    }
  );

  server.registerTool(
    'fl_morph_plugin_snapshots',
    {
      title: 'Morph Plugin Snapshots',
      description: 'Interpolate between two compatible plugin parameter snapshots (amount 0.0 = A, 1.0 = B) and optionally apply.',
      inputSchema: z.object({
        snapshot_a_id: z.string().min(1),
        snapshot_b_id: z.string().min(1),
        amount: z.number().min(0).max(1),
        apply: z.boolean().optional().default(true),
      }),
      outputSchema: z.object({
        amount: z.number(),
        morphed_params: z.array(z.object({ index: z.number(), name: z.string(), value: z.number() })),
        applied: z.boolean(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ snapshot_a_id, snapshot_b_id, amount, apply }) => {
      const snapA = ctx.store.getPluginSnapshot(snapshot_a_id);
      const snapB = ctx.store.getPluginSnapshot(snapshot_b_id);
      if (!snapA || !snapB) return errResult('One or both plugin snapshots were not found.');
      const bMap = new Map(snapB.params.map((p) => [p.index, p]));
      const morphed = snapA.params.map((pa) => {
        const pb = bMap.get(pa.index);
        const value = pb ? Number((pa.value + (pb.value - pa.value) * amount).toFixed(4)) : pa.value;
        return { index: pa.index, name: pa.name, value };
      });
      if (apply) {
        const [kind, pIdx, sIdx] = snapA.target_key.split(':');
        const plugin_index = Number(pIdx);
        const slot_index = kind === 'mx' ? Number(sIdx) : -1;
        for (const m of morphed) {
          await ctx.bridge.sendCommand('plugins.setParamValue', {
            plugin_index,
            slot_index,
            param_index: m.index,
            value: m.value,
          });
        }
      }
      return okResult(
        `Morphed ${snapA.name} -> ${snapB.name} at ${Math.round(amount * 100)}% (${morphed.length} params, applied=${apply}).`,
        { amount, morphed_params: morphed, applied: apply }
      );
    }
  );

  server.registerTool(
    'fl_randomize_plugin_params',
    {
      title: 'Controlled Plugin Randomization',
      description: 'Apply subtle bounded randomization around current plugin parameter values.',
      inputSchema: z.object({
        ...PluginLocSchema,
        amount: z.number().min(0.01).max(0.6).default(0.15),
        apply: z.boolean().optional().default(true),
      }),
      outputSchema: z.object({
        updates: z.array(z.object({ index: z.number(), name: z.string(), before: z.number(), after: z.number() })),
        applied: z.boolean(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ index, slot_index, use_global_index, amount, apply }) => {
      const res = await ctx.bridge.sendCommand('plugins.getParams', { index, slot_index, use_global: use_global_index, max_params: 64 });
      if (!res.success) return errResult(String(res.error ?? 'Failed to read plugin params'));
      const params = (Array.isArray(res.params) ? res.params : []) as Array<{ index: number; name: string; value: number }>;
      const updates: Array<{ index: number; name: string; before: number; after: number }> = [];
      for (const p of params) {
        if (/volume|output|ceiling|level/i.test(p.name)) continue; // Protect output gain
        const delta = (Math.random() * 2 - 1) * amount;
        const after = Number(Math.max(0, Math.min(1, p.value + delta)).toFixed(4));
        updates.push({ index: p.index, name: p.name, before: p.value, after });
        if (apply) {
          await ctx.bridge.sendCommand('plugins.setParamValue', {
            plugin_index: index,
            slot_index,
            param_index: p.index,
            value: after,
          });
        }
      }
      return okResult(`Randomized ${updates.length} non-gain parameter(s) by ±${Math.round(amount * 100)}%.`, { updates, applied: apply });
    }
  );

  server.registerTool(
    'fl_generate_synth_variations',
    {
      title: 'Generate Progressive Synth Variations',
      description: 'Generate 4 progressively stronger parameter configurations (e.g. warmer, darker, brighter, more aggressive) for auditioning.',
      inputSchema: z.object({
        ...PluginLocSchema,
        direction: z.enum(['warmer', 'brighter', 'aggressive', 'ambient']).default('warmer'),
        count: z.number().int().min(2).max(6).default(4),
      }),
      outputSchema: z.object({
        direction: z.string(),
        variations: z.array(z.object({
          id: z.string(),
          label: z.string(),
          intensity: z.number(),
          params: z.array(z.object({ index: z.number(), name: z.string(), value: z.number() })),
        })),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ index, slot_index, use_global_index, direction, count }) => {
      const res = await ctx.bridge.sendCommand('plugins.getParams', { index, slot_index, use_global: use_global_index, max_params: 64 });
      if (!res.success) return errResult(String(res.error ?? 'Failed to read params'));
      const params = (Array.isArray(res.params) ? res.params : []) as Array<{ index: number; name: string; value: number }>;
      const tierLabels = ['Subtle', 'Moderate', 'Bold', 'Aggressive', 'Extreme', 'Experimental'];
      const variations = Array.from({ length: count }, (_, i) => {
        const intensity = Number((((i + 1) / count) * 0.45).toFixed(2));
        const modified = params.map((p) => {
          const n = p.name.toLowerCase();
          let v = p.value;
          if (direction === 'warmer') {
            if (n.includes('cutoff') || n.includes('high')) v -= intensity * 0.7;
            if (n.includes('drive') || n.includes('sat') || n.includes('warm')) v += intensity * 0.6;
            if (n.includes('reso')) v -= intensity * 0.25;
            if (n.includes('release')) v += intensity * 0.2;
          } else if (direction === 'brighter') {
            if (n.includes('cutoff') || n.includes('high') || n.includes('presence') || n.includes('air')) v += intensity * 0.7;
            if (n.includes('detune') || n.includes('wavetable')) v += intensity * 0.35;
          } else if (direction === 'aggressive') {
            if (n.includes('drive') || n.includes('dist') || n.includes('sat')) v += intensity * 0.9;
            if (n.includes('reso')) v += intensity * 0.55;
            if (n.includes('detune') || n.includes('fm')) v += intensity * 0.4;
          } else {
            if (n.includes('reverb') || n.includes('chorus') || n.includes('decay')) v += intensity * 0.7;
            if (n.includes('attack')) v += intensity * 0.5;
            if (n.includes('cutoff')) v -= intensity * 0.35;
          }
          return { index: p.index, name: p.name, value: Number(Math.max(0, Math.min(1, v)).toFixed(4)) };
        });
        return {
          id: `svar_${i + 1}`,
          label: `${tierLabels[i % tierLabels.length]} ${direction}`,
          intensity,
          params: modified,
        };
      });
      return okResult(`Generated ${variations.length} progressive "${direction}" variations.`, { direction, variations });
    }
  );
}

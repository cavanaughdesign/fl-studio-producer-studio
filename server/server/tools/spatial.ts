import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { computeSpeakerMeters } from '../../engines/spatial-engine.js';
import type { StudioContext } from '../context.js';
import { errResult, okResult } from '../context.js';

const MonitorLayoutSchema = z.enum(['9.1.6', '7.1.4', '5.1.4', '5.1', '2.0', 'binaural']);
const BinauralModeSchema = z.enum(['off', 'near', 'mid', 'far']);
const StemGroupSchema = z.enum(['Drums', 'Bass', 'Music', 'Vocals', 'FX', 'Bed']);

export function registerSpatialTools(server: McpServer, ctx: StudioContext): void {
  server.registerTool(
    'fl_spatial_get_session',
    {
      title: 'Get Spatial Renderer Session',
      description: 'Return active Dolby Atmos-compatible Spatial Renderer session, 3D beds/objects, speaker meters, detected VST3 spatial panners, and presets.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        session: z.record(z.string(), z.unknown()),
        speaker_meters: z.array(z.record(z.string(), z.unknown())),
        detected_vsts: z.array(z.record(z.string(), z.unknown())),
        presets: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      const payload = await ctx.spatialEngine.getFullSpatialPayload();
      return okResult(
        `Spatial session "${payload.session.name}" (${payload.session.monitor_layout}, ${payload.session.nodes.length} nodes, ${payload.detected_vsts.length} spatial VST3 detected).`,
        payload as unknown as Record<string, unknown>
      );
    }
  );

  server.registerTool(
    'fl_spatial_update_node',
    {
      title: 'Update Spatial Object or Bed',
      description: 'Move or configure a 7.1.2 Bed or 3D Object (X, Y, Z, size, gain, LFE send, binaural render mode, mute/solo).',
      inputSchema: z.object({
        node_id: z.string().min(1),
        x: z.number().min(-1).max(1).optional(),
        y: z.number().min(-1).max(1).optional(),
        z: z.number().min(0).max(1).optional(),
        size: z.number().min(0).max(1).optional(),
        gain_db: z.number().min(-60).max(6).optional(),
        lfe_send: z.number().min(0).max(1).optional(),
        binaural_mode: BinauralModeSchema.optional(),
        kind: z.enum(['bed_712', 'object']).optional(),
        group: StemGroupSchema.optional(),
        muted: z.boolean().optional(),
        solo: z.boolean().optional(),
      }),
      outputSchema: z.object({
        session: z.record(z.string(), z.unknown()),
        speaker_meters: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ node_id, ...patch }) => {
      try {
        const session = await ctx.spatialEngine.updateNode(node_id, patch);
        return okResult(`Updated spatial node "${node_id}".`, {
          session: session as unknown as Record<string, unknown>,
          speaker_meters: computeSpeakerMeters(session) as unknown as Array<Record<string, unknown>>,
        });
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_spatial_set_monitoring',
    {
      title: 'Configure Spatial Monitoring',
      description: 'Switch monitor layout (9.1.6, 7.1.4, 5.1.4, 5.1, 2.0, binaural), master gain, dim, array mutes, head orientation, trims, and downmix modes.',
      inputSchema: z.object({
        monitor_layout: MonitorLayoutSchema.optional(),
        master_gain_db: z.number().min(-48).max(6).optional(),
        dim_enabled: z.boolean().optional(),
        muted_arrays: z.object({
          floor: z.boolean().optional(),
          height: z.boolean().optional(),
          lfe: z.boolean().optional(),
        }).optional(),
        head_yaw_deg: z.number().min(-180).max(180).optional(),
        head_pitch_deg: z.number().min(-90).max(90).optional(),
        trims: z.object({
          surround_trim_db: z.number().min(-12).max(6).optional(),
          height_trim_db: z.number().min(-12).max(6).optional(),
          lfe_trim_db: z.number().min(-12).max(6).optional(),
          downmix_51: z.enum(['standard', 'pro_logic_iix', 'direct']).optional(),
          downmix_20: z.enum(['lo_ro', 'lt_rt']).optional(),
        }).optional(),
      }),
      outputSchema: z.object({
        session: z.record(z.string(), z.unknown()),
        speaker_meters: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (patch) => {
      try {
        const session = await ctx.spatialEngine.setMonitoring(patch);
        return okResult(`Updated monitoring (${session.monitor_layout}, dim=${session.dim_enabled}).`, {
          session: session as unknown as Record<string, unknown>,
          speaker_meters: computeSpeakerMeters(session) as unknown as Array<Record<string, unknown>>,
        });
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_spatial_apply_preset',
    {
      title: 'Apply AI Spatial Preset',
      description: 'Arrange all beds and objects using an Atmos-style spatial staging preset (immersive_club, intimate_vocal, cinematic_wide, overhead_ambient, tight_punch_bed).',
      inputSchema: z.object({
        preset_id: z.enum(['immersive_club', 'intimate_vocal', 'cinematic_wide', 'overhead_ambient', 'tight_punch_bed']),
      }),
      outputSchema: z.object({
        session: z.record(z.string(), z.unknown()),
        speaker_meters: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ preset_id }) => {
      const session = await ctx.spatialEngine.applyPreset(preset_id);
      return okResult(`Applied spatial preset "${preset_id}".`, {
        session: session as unknown as Record<string, unknown>,
        speaker_meters: computeSpeakerMeters(session) as unknown as Array<Record<string, unknown>>,
      });
    }
  );

  server.registerTool(
    'fl_spatial_bind_vst3',
    {
      title: 'Bind Spatial Node to FL VST3 Panner',
      description: 'Bind a spatial node to a detected FL Studio VST3 spatial panner plugin (e.g. Dolby Atmos Beam, DearVR Pro) so X/Y/Z/Size/Binaural sync directly into FL Studio.',
      inputSchema: z.object({
        node_id: z.string().min(1),
        target_key: z.string().nullable().describe('Plugin target key like mx:6:0, or null to unbind'),
      }),
      outputSchema: z.object({ session: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ node_id, target_key }) => {
      try {
        const session = await ctx.spatialEngine.bindVst3Panner(node_id, target_key);
        return okResult(
          target_key ? `Bound ${node_id} to VST3 panner ${target_key}.` : `Unbound VST3 panner from ${node_id}.`,
          { session: session as unknown as Record<string, unknown> }
        );
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_spatial_sync_to_fl',
    {
      title: 'Stage Spatial Sync Plan to FL Studio',
      description: 'Create a non-destructive Change Plan mapping spatial X-pan/width/level/mute to FL Mixer and X/Y/Z/Size/Binaural to bound VST3 spatial panners.',
      inputSchema: z.object({}),
      outputSchema: z.object({ plan: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async () => {
      const plan = await ctx.spatialEngine.stageSyncPlan(ctx.planner);
      return okResult(
        `Staged Change Plan "${plan.title}" (${plan.operations.length} ops, ${plan.conflicts.length} lock conflict(s)).`,
        { plan: plan as unknown as Record<string, unknown> }
      );
    }
  );

  server.registerTool(
    'fl_spatial_import_stems',
    {
      title: 'Import FL Split-Mixer WAV Stems',
      description: 'Scan a folder of FL Studio "Split mixer tracks" WAV stems inside allowed roots and auto-match them to spatial nodes.',
      inputSchema: z.object({
        directory: z.string().min(1),
      }),
      outputSchema: z.object({
        matched: z.number(),
        files: z.array(z.string()),
        session: z.record(z.string(), z.unknown()),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ directory }) => {
      try {
        const res = await ctx.spatialEngine.importStemDirectory(directory);
        return okResult(`Matched ${res.matched}/${res.files.length} WAV stem(s) in ${directory}.`, {
          matched: res.matched,
          files: res.files,
          session: res.session as unknown as Record<string, unknown>,
        });
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    'fl_spatial_render_export',
    {
      title: 'Render Spatial Mix or Export ADM BWF',
      description: 'Render 24-bit/48 kHz spatial audio (binaural, 2.0, 5.1, 7.1.4) or export a standards-compliant ITU-R BS.2076 ADM BWF .wav (with binary chna + axml chunks and .adm.xml sidecar) plus BS.1770-4 loudness report.',
      inputSchema: z.object({
        format: z.enum(['adm_bwf', 'binaural', '2.0', '5.1', '7.1.4']),
        duration_sec: z.number().min(0.5).max(30).optional().default(2.0),
        output_path: z.string().min(1).optional(),
      }),
      outputSchema: z.object({ result: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ format, duration_sec, output_path }) => {
      try {
        const result = await ctx.spatialEngine.renderOrExport(format, {
          durationSec: duration_sec,
          outputPath: output_path,
        });
        return okResult(
          `Exported ${format.toUpperCase()} (${result.channels}ch, 48kHz/24-bit, ${result.loudness.integrated_lkfs} LKFS, ${result.loudness.true_peak_dbtp} dBTP, compliant=${result.loudness.compliant}) -> ${result.path}.`,
          { result: result as unknown as Record<string, unknown> }
        );
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    }
  );
}

import {
  McpServer,
  acceptedContent,
  inputRequired,
  inputResponse,
} from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { buildChord } from '../../engines/music-theory.js';
import type { TaskKind } from '../../tasks/task-manager.js';
import type { StudioContext } from '../context.js';
import { errResult, okResult } from '../context.js';

export function registerJobsAndElicitationTools(server: McpServer, ctx: StudioContext): void {
  const starters: Array<{ name: string; title: string; kind: TaskKind; desc: string }> = [
    { name: 'fl_start_project_analysis', title: 'Start Project Analysis Job', kind: 'project_analysis', desc: 'Launch a durable background task analyzing harmony, overlaps, mixer headroom, and recommendations.' },
    { name: 'fl_start_sample_index', title: 'Start Sample Library Index Job', kind: 'sample_index', desc: 'Launch a durable background task scanning and fingerprinting local WAV samples.' },
    { name: 'fl_start_mix_report', title: 'Start Mix Report Job', kind: 'mix_report', desc: 'Launch a durable background task generating a full gain-staging and routing report.' },
    { name: 'fl_start_batch_audio_analysis', title: 'Start Batch Audio Analysis Job', kind: 'batch_audio_analysis', desc: 'Launch a durable background task analyzing multiple audio files/stems.' },
  ];

  for (const s of starters) {
    server.registerTool(
      s.name,
      {
        title: s.title,
        description: s.desc,
        inputSchema: z.object({
          directory: z.string().optional(),
          files: z.array(z.string()).optional(),
          seed_starter_kit: z.boolean().optional(),
        }),
        outputSchema: z.object({
          task_id: z.string(),
          kind: z.string(),
          status: z.string(),
          progress: z.number(),
          message: z.string(),
        }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      },
      async (args) => {
        const rec = ctx.taskManager.startTask(s.kind, args as Record<string, unknown>);
        return okResult(`Started background task ${rec.task_id} (${rec.kind}). Use fl_job_status to track.`, {
          task_id: rec.task_id,
          kind: rec.kind,
          status: rec.status,
          progress: rec.progress,
          message: rec.message,
        });
      }
    );
  }

  server.registerTool(
    'fl_job_status',
    {
      title: 'Get Background Job Status',
      description: 'Inspect status, progress, and durable result of a background task.',
      inputSchema: z.object({ task_id: z.string().min(1) }),
      outputSchema: z.object({ task: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ task_id }) => {
      const rec = ctx.taskManager.getTask(task_id);
      if (!rec) return errResult(`Task ${task_id} not found.`);
      return okResult(`Task ${rec.task_id}: ${rec.status} (${Math.round(rec.progress * 100)}%) — ${rec.message}`, {
        task: rec as unknown as Record<string, unknown>,
      });
    }
  );

  server.registerTool(
    'fl_job_cancel',
    {
      title: 'Cancel Background Job',
      description: 'Cooperatively cancel a running background task.',
      inputSchema: z.object({ task_id: z.string().min(1) }),
      outputSchema: z.object({ task: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ task_id }) => {
      const rec = ctx.taskManager.cancelTask(task_id);
      if (!rec) return errResult(`Task ${task_id} not found.`);
      return okResult(`Task ${rec.task_id}: ${rec.status}.`, {
        task: rec as unknown as Record<string, unknown>,
      });
    }
  );

  server.registerTool(
    'fl_list_jobs',
    {
      title: 'List Background Jobs',
      description: 'List recent durable background tasks stored in SQLite.',
      inputSchema: z.object({ limit: z.number().int().min(1).max(100).optional().default(20) }),
      outputSchema: z.object({ tasks: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ limit }) => {
      const tasks = ctx.taskManager.listTasks(limit);
      return okResult(`Found ${tasks.length} durable task(s).`, {
        tasks: tasks as unknown as Array<Record<string, unknown>>,
      });
    }
  );

  // ---- 2026-07-28 Elicitation tools (with graceful fallback when client lacks form elicitation) ----

  const ComposeFormSchema = z.object({
    key_root: z.enum(['C', 'D', 'E', 'F', 'G', 'A', 'B']),
    scale: z.enum(['minor', 'major', 'dorian', 'phrygian']),
    bars: z.number().int().min(1).max(8),
    replace_existing: z.boolean(),
  });

  server.registerTool(
    'fl_guided_compose',
    {
      title: 'Guided Chord Progression Composer',
      description: 'Interactively elicit musical key, scale, bar count, and replace/append choice (2026-07-28 form elicitation), then stage or compose chords.',
      inputSchema: z.object({
        key_root: z.enum(['C', 'D', 'E', 'F', 'G', 'A', 'B']).optional(),
        scale: z.enum(['minor', 'major', 'dorian', 'phrygian']).optional(),
        bars: z.number().int().min(1).max(8).optional(),
        replace_existing: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (args, extra) => {
      let chosen = {
        key_root: args.key_root,
        scale: args.scale,
        bars: args.bars,
        replace_existing: args.replace_existing,
      };

      const needsForm = !chosen.key_root || !chosen.scale || chosen.bars === undefined || chosen.replace_existing === undefined;

      if (needsForm) {
        const metaCaps = (extra?.mcpReq?._meta as Record<string, unknown> | undefined)?.[
          'io.modelcontextprotocol/clientCapabilities'
        ] as { elicitation?: unknown } | undefined;
        const canFormElicit = Boolean(metaCaps && 'elicitation' in metaCaps && metaCaps.elicitation !== undefined);
        const responses = (extra?.mcpReq as unknown as { inputResponses?: Record<string, unknown> } | undefined)?.inputResponses;
        const answer = inputResponse(responses, 'compose_params');

        if (answer.kind === 'elicit' && answer.action === 'accept') {
          const validated = acceptedContent(responses, 'compose_params', ComposeFormSchema);
          if (validated) {
            chosen = {
              key_root: validated.key_root,
              scale: validated.scale,
              bars: validated.bars,
              replace_existing: validated.replace_existing,
            };
          } else {
            return errResult('Invalid elicitation form response.');
          }
        } else if (answer.kind === 'elicit' && (answer.action === 'decline' || answer.action === 'cancel')) {
          return okResult('Guided compose cancelled by user.', { cancelled: true });
        } else if (canFormElicit) {
          return inputRequired({
            inputRequests: {
              compose_params: inputRequired.elicit({
                message: 'Choose composition settings for FL Studio Piano Roll:',
                requestedSchema: {
                  type: 'object',
                  properties: {
                    key_root: { type: 'string', title: 'Key Root', enum: ['C', 'D', 'E', 'F', 'G', 'A', 'B'], default: 'A' },
                    scale: { type: 'string', title: 'Scale', enum: ['minor', 'major', 'dorian', 'phrygian'], default: 'minor' },
                    bars: { type: 'integer', title: 'Bars', minimum: 1, maximum: 8, default: 4 },
                    replace_existing: { type: 'boolean', title: 'Replace existing Piano Roll notes?', default: false },
                  },
                  required: ['key_root', 'scale', 'bars', 'replace_existing'],
                },
              }),
            },
          });
        } else {
          // Graceful fallback when client does not declare form elicitation
          chosen = {
            key_root: chosen.key_root ?? 'A',
            scale: chosen.scale ?? 'minor',
            bars: chosen.bars ?? 4,
            replace_existing: chosen.replace_existing ?? false,
          };
        }
      }

      const root = chosen.key_root ?? 'A';
      const scale = chosen.scale ?? 'minor';
      const bars = chosen.bars ?? 4;
      const qualities = scale === 'major' ? ['maj7', 'min7', 'min7', 'maj7'] : ['min7', 'maj7', '7', 'min7'];
      const offsets = scale === 'major' ? [0, 2, 9, 5] : [0, 8, 10, 7];
      const notes = [];
      for (let b = 0; b < bars; b++) {
        const quality = qualities[b % qualities.length] ?? 'min7';
        const offset = offsets[b % offsets.length] ?? 0;
        const chordMidis = buildChord(root, quality, 4, 0).map((m) => m + offset);
        for (const midi of chordMidis) {
          notes.push({
            midi: Math.max(36, Math.min(84, midi)),
            time: b * 4,
            duration: 4,
            velocity: 0.78,
          });
        }
      }
      const res = await ctx.bridge.executePianoRoll([
        chosen.replace_existing ? { action: 'replace_notes', notes } : { action: 'add_notes', notes },
      ]);
      return okResult(
        `Composed ${bars}-bar progression in ${root} ${scale} (${notes.length} notes, verified=${res.verified}).`,
        {
          key_root: root,
          scale,
          bars,
          replace_existing: Boolean(chosen.replace_existing),
          notes_added: notes.length,
          verified: res.verified,
        }
      );
    }
  );

  const ConfirmClearSchema = z.object({ confirm_clear: z.boolean() });

  server.registerTool(
    'fl_confirmed_clear_piano_roll',
    {
      title: 'Confirmed Clear Piano Roll',
      description: 'Ask for explicit confirmation via elicitation before clearing all notes from the active Piano Roll.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async (_args, extra) => {
      const responses = (extra?.mcpReq as unknown as { inputResponses?: Record<string, unknown> } | undefined)?.inputResponses;
      const answer = inputResponse(responses, 'confirm');
      if (answer.kind === 'elicit' && answer.action === 'accept') {
        const parsed = acceptedContent(responses, 'confirm', ConfirmClearSchema);
        if (!parsed?.confirm_clear) {
          return okResult('Clear cancelled — no notes were deleted.', { cleared: false });
        }
        const snap = await ctx.planner.createSnapshot('Before confirmed clear', 'piano_roll');
        const res = await ctx.bridge.executePianoRoll([{ action: 'clear' }]);
        return okResult(`Cleared Piano Roll (backup snapshot: ${snap.id}, verified=${res.verified}).`, {
          cleared: true,
          snapshot_id: snap.id,
          verified: res.verified,
        });
      }
      if (answer.kind === 'elicit' && (answer.action === 'decline' || answer.action === 'cancel')) {
        return okResult('Clear declined — Piano Roll unchanged.', { cleared: false });
      }
      const metaCaps = (extra?.mcpReq?._meta as Record<string, unknown> | undefined)?.[
        'io.modelcontextprotocol/clientCapabilities'
      ] as { elicitation?: unknown } | undefined;
      const canElicit = Boolean(metaCaps && 'elicitation' in metaCaps && metaCaps.elicitation !== undefined);
      if (canElicit) {
        return inputRequired({
          inputRequests: {
            confirm: inputRequired.elicit({
              message: 'This will remove all notes from the active FL Studio Piano Roll (a snapshot backup will be saved). Proceed?',
              requestedSchema: {
                type: 'object',
                properties: {
                  confirm_clear: { type: 'boolean', title: 'Yes, clear all notes', default: false },
                },
                required: ['confirm_clear'],
              },
            }),
          },
        });
      }
      return okResult(
        'Client does not support interactive elicitation confirmation. Use fl_create_snapshot followed by fl_clear_piano_roll to proceed safely.',
        { cleared: false, requires_manual_confirmation: true }
      );
    }
  );
}

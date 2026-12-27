import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventsExtension } from '@modelcontextprotocol/server/ext/events';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';
import { TasksExtension } from '@modelcontextprotocol/server/ext/tasks';
import * as z from 'zod/v4';
import { loadConfig } from '../config.js';
import { BridgeManager } from '../bridge/bridge-manager.js';
import { ChangePlanner } from '../engines/change-planner.js';
import { SampleLibrary } from '../engines/sample-library.js';
import { SpatialEngine } from '../engines/spatial-engine.js';
import { StudioStore } from '../persistence/store.js';
import { logger } from '../shared/logger.js';
import { TaskManager } from '../tasks/task-manager.js';
import type { BridgeMode } from '../shared/types.js';
import type { StudioContext } from './context.js';
import { StandaloneUiServer, resolveUiHtmlPath } from './standalone-ui.js';
import { dispatchStudioAction } from './tools/app-internal.js';

export function resolveSkillsPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../skills'),
    path.resolve(here, '../../dist/skills'),
    path.resolve(here, '../../skills'),
    path.resolve(process.cwd(), 'skills'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[candidates.length - 1] ?? path.resolve(process.cwd(), 'skills');
}

export interface RuntimeOptions {
  dbPath?: string;
  bridgeMode?: BridgeMode;
  enableStandaloneUi?: boolean;
  standalonePort?: number;
}

export interface StudioRuntime {
  ctx: StudioContext;
  close: () => Promise<void>;
}

export async function createStudioRuntime(options: RuntimeOptions = {}): Promise<StudioRuntime> {
  const store = new StudioStore(options.dbPath);
  const bridge = new BridgeManager({ mode: options.bridgeMode });
  await bridge.initialize();

  const planner = new ChangePlanner(store, bridge);
  const sampleLibrary = new SampleLibrary(store);
  const spatialEngine = new SpatialEngine(store, bridge);
  const taskManager = new TaskManager(store, bridge, sampleLibrary);

  const skillsPath = resolveSkillsPath();
  const skillsCatalog = await loadSkills(skillsPath, { strict: true });

  const tasksExtension = new TasksExtension(taskManager.taskStore, {
    defaultTtlMs: 86_400_000,
    defaultPollIntervalMs: 2_000,
  });

  const eventsExtension = new EventsExtension();
  const studioEventHandle = eventsExtension.registerEvent('fl.studio.event', {
    description: 'Emitted when FL Studio transport, patterns, channels, mixer, plugins, plans, or tasks change.',
    emitOnly: true,
    payloadSchema: z.object({
      seq: z.number(),
      type: z.string(),
      timestamp: z.string(),
      data: z.record(z.string(), z.unknown()),
    }),
  });
  const unsubEvents = bridge.onEvent((evt) => {
    try {
      void studioEventHandle.emit({
        data: {
          seq: evt.seq,
          type: evt.type,
          timestamp: evt.timestamp,
          data: evt.data,
        },
      });
    } catch {
      // ignore if no subscribers
    }
  });

  const ctx: StudioContext = {
    store,
    bridge,
    planner,
    sampleLibrary,
    spatialEngine,
    taskManager,
    skillsCatalog,
    tasksExtension,
    eventsExtension,
  };

  const cfg = loadConfig();
  const noUiFlag = process.argv.includes('--no-standalone-ui') || cfg.noStandaloneUi;
  const enableUi = options.enableStandaloneUi ?? !noUiFlag;

  if (enableUi) {
    const standalone = new StandaloneUiServer(
      resolveUiHtmlPath(),
      {
        getState: () => dispatchStudioAction(ctx, 'get_full_state', {}),
        executeAction: (action, params) => dispatchStudioAction(ctx, action, params),
        subscribeEvents: (listener) => bridge.onEvent((evt) => listener(evt)),
      },
      options.standalonePort
    );
    try {
      const url = await standalone.start();
      ctx.standaloneUi = standalone;
      logger.info('Standalone MCP App fallback listening', { url });
    } catch (err) {
      logger.error('Standalone UI failed to start', { error: err });
    }
  }

  return {
    ctx,
    async close() {
      unsubEvents();
      taskManager.close();
      await ctx.standaloneUi?.close();
      await bridge.close();
      store.close();
    },
  };
}

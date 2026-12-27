import type { EventsExtension } from '@modelcontextprotocol/server/ext/events';
import type { SkillCatalog } from '@modelcontextprotocol/server/ext/skills';
import type { TasksExtension } from '@modelcontextprotocol/server/ext/tasks';
import type { BridgeManager } from '../bridge/bridge-manager.js';
import type { ChangePlanner } from '../engines/change-planner.js';
import type { SampleLibrary } from '../engines/sample-library.js';
import type { SpatialEngine } from '../engines/spatial-engine.js';
import type { StudioStore } from '../persistence/store.js';
import type { TaskManager } from '../tasks/task-manager.js';
import type { StandaloneUiServer } from './standalone-ui.js';

export interface StudioContext {
  store: StudioStore;
  bridge: BridgeManager;
  planner: ChangePlanner;
  sampleLibrary: SampleLibrary;
  spatialEngine: SpatialEngine;
  taskManager: TaskManager;
  skillsCatalog: SkillCatalog;
  tasksExtension: TasksExtension;
  eventsExtension: EventsExtension;
  standaloneUi?: StandaloneUiServer;
}

export function okResult<T extends Record<string, unknown>>(text: string, data: T) {
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent: data,
  };
}

export function errResult(message: string) {
  return {
    content: [{ type: 'text' as const, text: `Error: ${message}` }],
    isError: true as const,
  };
}

export function midiToNoteName(midi: number): string {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return `${names[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

import crypto from 'node:crypto';
import type {
  DetailedTask,
  InputRequests,
  InputResponses,
  Task,
  TaskAccess,
  TaskStore,
} from '@modelcontextprotocol/server/ext/tasks';
import {
  type CallToolResult,
  type ClientCapabilities,
  ProtocolError,
  ProtocolErrorCode,
} from '@modelcontextprotocol/server';
import type { StudioStore } from '../persistence/store.js';
import type { BackgroundTaskRecord } from '../shared/types.js';

/**
 * Durable SQLite-backed TaskStore implementing @modelcontextprotocol/server/ext/tasks.
 * Persists task state across server restarts while honoring cooperative cancellation.
 */
export class SqliteTaskStore implements TaskStore {
  private readonly controllers = new Map<string, AbortController>();

  constructor(private readonly store: StudioStore) {}

  getAbortController(taskId: string): AbortController {
    let ctrl = this.controllers.get(taskId);
    if (!ctrl) {
      ctrl = new AbortController();
      this.controllers.set(taskId, ctrl);
    }
    return ctrl;
  }

  private isAuthorized(rec: BackgroundTaskRecord, access?: TaskAccess): boolean {
    if (!rec.principal) return true;
    const caller = access?.principal ?? undefined;
    return caller === rec.principal;
  }

  async create(params: {
    ttlMs: number | null;
    pollIntervalMs?: number;
    principal?: string;
    context?: Record<string, unknown>;
    clientCapabilities?: ClientCapabilities;
  }): Promise<Task> {
    const taskId = `task_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const record: BackgroundTaskRecord = {
      task_id: taskId,
      kind: String(params.context?.kind ?? 'generic'),
      status: 'working',
      progress: 0,
      message: String(params.context?.message ?? 'Queued'),
      params: params.context ?? {},
      result: null,
      error: null,
      input_request: null,
      created_at: now,
      updated_at: now,
      ttl_ms: params.ttlMs,
      principal: params.principal ?? null,
    };
    this.store.saveTask(record);
    this.getAbortController(taskId);
    return {
      taskId,
      status: 'working',
      statusMessage: record.message,
      createdAt: now,
      lastUpdatedAt: now,
      ttlMs: params.ttlMs,
      ...(params.pollIntervalMs !== undefined ? { pollIntervalMs: params.pollIntervalMs } : {}),
    };
  }

  async get(taskId: string, access?: TaskAccess): Promise<DetailedTask | undefined> {
    const rec = this.store.getTask(taskId);
    if (!rec || !this.isAuthorized(rec, access)) return undefined;
    const base = {
      taskId: rec.task_id,
      statusMessage: rec.message,
      createdAt: rec.created_at,
      lastUpdatedAt: rec.updated_at,
      ttlMs: rec.ttl_ms,
    };
    if (rec.status === 'completed') {
      const toolResult: CallToolResult = (rec.result as CallToolResult | null) ?? {
        content: [{ type: 'text', text: rec.message || 'Completed' }],
      };
      return { ...base, status: 'completed', result: toolResult };
    }
    if (rec.status === 'failed') {
      return {
        ...base,
        status: 'failed',
        error: rec.error ?? { code: -32603, message: rec.message || 'Task failed' },
      };
    }
    if (rec.status === 'cancelled') {
      return { ...base, status: 'cancelled' };
    }
    if (rec.status === 'input_required' && rec.input_request) {
      return {
        ...base,
        status: 'input_required',
        inputRequests: rec.input_request as InputRequests,
      };
    }
    return { ...base, status: 'working' };
  }

  async update(
    taskId: string,
    _inputResponses: InputResponses,
    access?: TaskAccess
  ): Promise<boolean> {
    const rec = this.store.getTask(taskId);
    if (!rec || !this.isAuthorized(rec, access)) return false;
    if (rec.status !== 'input_required') {
      throw new ProtocolError(
        ProtocolErrorCode.InvalidParams,
        `Task ${taskId} is not waiting for input.`
      );
    }
    rec.status = 'working';
    rec.input_request = null;
    rec.message = 'Input received; resuming';
    rec.updated_at = new Date().toISOString();
    this.store.saveTask(rec);
    return true;
  }

  async cancel(taskId: string, access?: TaskAccess): Promise<boolean> {
    const rec = this.store.getTask(taskId);
    if (!rec || !this.isAuthorized(rec, access)) return false;
    if (rec.status === 'completed' || rec.status === 'failed' || rec.status === 'cancelled') {
      return true;
    }
    this.controllers.get(taskId)?.abort('cancelled');
    rec.status = 'cancelled';
    rec.message = 'Cancelled by caller';
    rec.updated_at = new Date().toISOString();
    this.store.saveTask(rec);
    return true;
  }

  close(): void {
    for (const ctrl of this.controllers.values()) {
      ctrl.abort('shutdown');
    }
    this.controllers.clear();
  }
}

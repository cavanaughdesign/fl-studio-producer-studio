import type { LogLevel } from '../config.js';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

function resolveConfiguredLevel(): LogLevel {
  const raw = process.env.FL_LOG_LEVEL;
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error' || raw === 'silent') {
    return raw;
  }
  return 'info';
}

function serializeError(value: unknown): unknown {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
  }
  return value;
}

/**
 * Structured JSON-lines logger strictly bound to stderr so stdio MCP
 * JSON-RPC traffic on stdout is never corrupted.
 */
function writeLog(level: Exclude<LogLevel, 'silent'>, msg: string, fields?: Record<string, unknown>): void {
  const minLevel = resolveConfiguredLevel();
  if (LEVEL_RANK[level] < LEVEL_RANK[minLevel]) return;

  const entry: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    msg,
  };
  if (fields) {
    for (const [k, v] of Object.entries(fields)) {
      entry[k] = serializeError(v);
    }
  }
  try {
    process.stderr.write(`${JSON.stringify(entry)}\n`);
  } catch {
    process.stderr.write(`${JSON.stringify({ ts: entry.ts, level, msg })}\n`);
  }
}

export const logger = {
  debug: (msg: string, fields?: Record<string, unknown>) => writeLog('debug', msg, fields),
  info: (msg: string, fields?: Record<string, unknown>) => writeLog('info', msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => writeLog('warn', msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => writeLog('error', msg, fields),
};

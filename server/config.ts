import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as z from 'zod/v4';
import { logger } from './shared/logger.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const IntPortSchema = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v === '' ? undefined : Number(v)))
  .refine((v) => v === undefined || (Number.isInteger(v) && v >= 0 && v <= 65535), {
    message: 'Port must be an integer between 0 and 65535',
  });

const PositiveBytesSchema = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v === '' ? undefined : Number(v)))
  .refine((v) => v === undefined || (Number.isInteger(v) && v > 0), {
    message: 'Byte limit must be a positive integer',
  });

const EnvSchema = z.object({
  FL_BRIDGE_MODE: z.enum(['live', 'simulator', 'auto']).optional().default('auto'),
  FL_STUDIO_HTTP_PORT: IntPortSchema,
  FL_STUDIO_UI_PORT: IntPortSchema,
  FL_STUDIO_MCP_DB_PATH: z.string().min(1).optional(),
  FL_STUDIO_APP_HTML: z.string().min(1).optional(),
  FL_STUDIO_SAMPLES_DIR: z.string().min(1).optional(),
  FL_STUDIO_DATA_DIR: z.string().min(1).optional(),
  FL_STUDIO_NO_STANDALONE_UI: z.enum(['0', '1']).optional().default('0'),
  FL_MAX_AUDIO_BYTES: PositiveBytesSchema,
  FL_MAX_BODY_BYTES: PositiveBytesSchema,
  FL_ALLOWED_DIRS: z.string().optional(),
  FL_DISABLE_PYTHON_DSP: z.enum(['0', '1']).optional().default('0'),
  FL_LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).optional().default('info'),
  GEMINI_API_KEY: z.string().min(1).optional(),
  GOOGLE_API_KEY: z.string().min(1).optional(),
  FL_GEMINI_MODEL: z.string().min(1).optional(),
});

export interface StudioConfig {
  bridgeMode: 'live' | 'simulator' | 'auto';
  httpPort: number;
  uiPort: number;
  dbPath: string;
  appHtmlPath?: string;
  studioHomeDir: string;
  samplesDir: string;
  exportsDir: string;
  dataDir?: string;
  noStandaloneUi: boolean;
  maxAudioBytes: number;
  maxSampleDataUrlBytes: number;
  maxBodyBytes: number;
  allowedDirs: string[];
  disablePythonDsp: boolean;
  logLevel: LogLevel;
  geminiApiKey?: string;
  geminiModel: string;
}

export const DEFAULT_MAX_AUDIO_BYTES = 100 * 1024 * 1024; // 100 MiB
export const DEFAULT_MAX_SAMPLE_DATA_URL_BYTES = 15 * 1024 * 1024; // 15 MiB
export const DEFAULT_MAX_BODY_BYTES = 4 * 1024 * 1024; // 4 MiB

/**
 * Loads key=value pairs from a local `.env` file into `process.env` without
 * overwriting already-set environment variables. Intended for CLI entrypoints only
 * so automated tests remain strictly isolated and offline.
 */
export function loadDotEnvIfPresent(envFilePath?: string): boolean {
  const defaultPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.env');
  const target = envFilePath ? path.resolve(envFilePath) : defaultPath;
  if (!fs.existsSync(target)) {
    return false;
  }
  try {
    if (typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(target);
      return true;
    }
    // Fallback parser for Node builds without process.loadEnvFile
    const raw = fs.readFileSync(target, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!key || Object.prototype.hasOwnProperty.call(process.env, key)) continue;
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
    return true;
  } catch (err) {
    logger.warn('Failed to load .env file', {
      path: target,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * Parse and validate runtime configuration from environment variables.
 * Fails fast with a descriptive Zod error on malformed values.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): StudioConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'env'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid FL Studio Producer Studio configuration: ${details}`);
  }
  const e = parsed.data;
  const studioHomeDir = path.join(os.homedir(), '.fl-studio-producer-studio');
  const samplesDir = e.FL_STUDIO_SAMPLES_DIR
    ? path.resolve(e.FL_STUDIO_SAMPLES_DIR)
    : path.join(studioHomeDir, 'samples');
  const exportsDir = path.join(studioHomeDir, 'exports');
  const dbPath = e.FL_STUDIO_MCP_DB_PATH ?? path.join(studioHomeDir, 'studio.db');
  const allowedDirs = e.FL_ALLOWED_DIRS
    ? e.FL_ALLOWED_DIRS.split(path.delimiter)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => path.resolve(s))
    : [];

  return {
    bridgeMode: e.FL_BRIDGE_MODE,
    httpPort: e.FL_STUDIO_HTTP_PORT ?? 3480,
    uiPort: e.FL_STUDIO_UI_PORT ?? 0,
    dbPath,
    appHtmlPath: e.FL_STUDIO_APP_HTML ? path.resolve(e.FL_STUDIO_APP_HTML) : undefined,
    studioHomeDir,
    samplesDir,
    exportsDir,
    dataDir: e.FL_STUDIO_DATA_DIR ? path.resolve(e.FL_STUDIO_DATA_DIR) : undefined,
    noStandaloneUi: e.FL_STUDIO_NO_STANDALONE_UI === '1',
    maxAudioBytes: e.FL_MAX_AUDIO_BYTES ?? DEFAULT_MAX_AUDIO_BYTES,
    maxSampleDataUrlBytes: DEFAULT_MAX_SAMPLE_DATA_URL_BYTES,
    maxBodyBytes: e.FL_MAX_BODY_BYTES ?? DEFAULT_MAX_BODY_BYTES,
    allowedDirs,
    disablePythonDsp: e.FL_DISABLE_PYTHON_DSP === '1',
    logLevel: e.FL_LOG_LEVEL,
    geminiApiKey: e.GEMINI_API_KEY ?? e.GOOGLE_API_KEY,
    geminiModel: e.FL_GEMINI_MODEL ?? 'gemini-4-hydrogen',
  };
}

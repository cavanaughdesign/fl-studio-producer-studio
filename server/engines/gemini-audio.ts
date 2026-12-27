import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import * as z from 'zod/v4';
import { loadConfig } from '../config.js';
import { logger } from '../shared/logger.js';
import { assertAllowedPath, assertFileSizeWithinLimit } from '../shared/path-guard.js';
import type { AudioAnalysisResult } from '../shared/types.js';
import {
  type VocalDspMetrics,
  type VocalMaskingReport,
  analyzeAudioFile,
  analyzeVocalFile,
  analyzeVocalVsInstrumentalMasking,
} from './audio-analysis.js';

export const GEMINI_MODEL_RE = /^[a-zA-Z0-9._-]{1,80}$/;

export type GeminiAudioFocus =
  | 'vocal_take'
  | 'vocal_vs_beat'
  | 'full_mix'
  | 'reference_compare'
  | 'arrangement_map';

export interface GeminiAudioCritique {
  summary: string;
  timbre_and_delivery: string;
  pitch_and_timing: string;
  sibilance_and_dynamics: string;
  masking_and_balance: string;
  section_timestamps: Array<{ start: string; end: string; label: string; notes: string }>;
  eq_and_chain_actions: string[];
  vocal_arrangement_ideas: string[];
}

export interface GeminiAudioAnalysisResult {
  gemini_used: boolean;
  model: string;
  focus: GeminiAudioFocus;
  upload_mode?: 'inline' | 'files_api';
  fallback_reason?: string;
  local_dsp: AudioAnalysisResult | null;
  secondary_dsp: AudioAnalysisResult | null;
  vocal_dsp: VocalDspMetrics | null;
  masking: VocalMaskingReport | null;
  gemini_analysis: GeminiAudioCritique | null;
}

export interface GeminiClientLike {
  files: {
    upload: (params: { file: string; config?: { mimeType?: string } }) => Promise<{
      uri?: string;
      mimeType?: string;
      name?: string;
    }>;
    delete: (params: { name: string }) => Promise<unknown>;
  };
  interactions: {
    create: (params: {
      model: string;
      input: Array<Record<string, unknown>>;
      response_format?: Record<string, unknown>;
    }) => Promise<{ output_text?: string }>;
  };
}

class HttpStatusError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'HttpStatusError';
    this.status = status;
  }
}

const DEFAULT_INLINE_LIMIT_BYTES = 20 * 1024 * 1024; // 20 MB per Gemini Audio guide
const DEFAULT_CALL_TIMEOUT_MS = 45_000;
const DEFAULT_CLEANUP_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_MS = 350;
const DEFAULT_MAX_CONCURRENT = 2;
const DEFAULT_MAX_PER_MINUTE = 15;
const RATE_WINDOW_MS = 60_000;

const MIME_MAP: Record<string, string> = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mp3',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.mpeg': 'audio/mpeg',
  '.mpg': 'audio/mpeg',
  '.m4a': 'audio/m4a',
  '.l16': 'audio/l16',
  '.opus': 'audio/opus',
  '.alaw': 'audio/alaw',
  '.mulaw': 'audio/mulaw',
  '.webm': 'audio/webm',
};

const GeminiAudioCritiqueSchema = z.object({
  summary: z.string(),
  timbre_and_delivery: z.string(),
  pitch_and_timing: z.string(),
  sibilance_and_dynamics: z.string(),
  masking_and_balance: z.string(),
  section_timestamps: z.array(
    z.object({
      start: z.string(),
      end: z.string(),
      label: z.string(),
      notes: z.string(),
    })
  ),
  eq_and_chain_actions: z.array(z.string()),
  vocal_arrangement_ideas: z.array(z.string()),
});

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    timbre_and_delivery: { type: 'string' },
    pitch_and_timing: { type: 'string' },
    sibilance_and_dynamics: { type: 'string' },
    masking_and_balance: { type: 'string' },
    section_timestamps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          start: { type: 'string' },
          end: { type: 'string' },
          label: { type: 'string' },
          notes: { type: 'string' },
        },
        required: ['start', 'end', 'label', 'notes'],
      },
    },
    eq_and_chain_actions: { type: 'array', items: { type: 'string' } },
    vocal_arrangement_ideas: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'summary',
    'timbre_and_delivery',
    'pitch_and_timing',
    'sibilance_and_dynamics',
    'masking_and_balance',
    'section_timestamps',
    'eq_and_chain_actions',
    'vocal_arrangement_ideas',
  ],
};

// Cached SDK clients keyed by SHA-256 hash of API key (never raw key)
const clientCache = new Map<string, GeminiClientLike>();

// In-process concurrency & sliding-window rate limiter for paid external Gemini calls
let activeGeminiCalls = 0;
let geminiCallTimestamps: number[] = [];

export function resetGeminiLimiterForTests(): void {
  activeGeminiCalls = 0;
  geminiCallTimestamps = [];
}

function getCachedGeminiClient(apiKey: string): GeminiClientLike {
  const keyHash = crypto.createHash('sha256').update(apiKey).digest('hex');
  const existing = clientCache.get(keyHash);
  if (existing) return existing;
  const created = new GoogleGenAI({ apiKey }) as unknown as GeminiClientLike;
  clientCache.set(keyHash, created);
  return created;
}

export function detectAudioMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_MAP[ext];
  if (!mime) {
    throw new HttpStatusError(
      `Unsupported audio format "${ext || '(none)'}". Supported extensions: ${Object.keys(MIME_MAP).join(', ')}.`,
      400
    );
  }
  return mime;
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const redacted = raw
    .replace(/(key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]');
  return redacted.length > 320 ? `${redacted.slice(0, 317)}...` : redacted;
}

function isRetryableError(err: unknown): boolean {
  if (err && typeof err === 'object') {
    const status = (err as { status?: unknown; code?: unknown }).status ?? (err as { code?: unknown }).code;
    if (typeof status === 'number' && (status === 429 || (status >= 500 && status <= 599))) {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('rate limit') ||
    msg.includes('resource_exhausted') ||
    msg.includes('unavailable') ||
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('econnreset')
  );
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new HttpStatusError(`Gemini ${label} timed out after ${timeoutMs} ms.`, 504)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function withRetries<T>(
  fn: () => Promise<T>,
  label: string,
  timeoutMs: number,
  maxRetries: number,
  retryBaseMs: number
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await withTimeout(fn(), timeoutMs, label);
    } catch (err) {
      lastErr = err;
      const canRetry = attempt < maxRetries && isRetryableError(err);
      if (!canRetry) break;
      const jitter = Math.floor(Math.random() * Math.max(10, retryBaseMs));
      const delay = retryBaseMs * Math.pow(2, attempt) + jitter;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastErr;
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenceMatch?.[1] ? fenceMatch[1].trim() : trimmed;
}

function acquireRateSlot(maxConcurrent: number, maxPerMinute: number): void {
  const now = Date.now();
  geminiCallTimestamps = geminiCallTimestamps.filter((ts) => now - ts < RATE_WINDOW_MS);
  if (activeGeminiCalls >= maxConcurrent) {
    throw new HttpStatusError(
      `Too many concurrent Gemini audio requests (max ${maxConcurrent}). Retry shortly.`,
      429
    );
  }
  if (geminiCallTimestamps.length >= maxPerMinute) {
    throw new HttpStatusError(
      `Gemini audio rate limit exceeded (max ${maxPerMinute} requests/minute). Retry shortly.`,
      429
    );
  }
  activeGeminiCalls += 1;
  geminiCallTimestamps.push(now);
}

function releaseRateSlot(): void {
  activeGeminiCalls = Math.max(0, activeGeminiCalls - 1);
}

function buildPrompt(
  focus: GeminiAudioFocus,
  localDsp: AudioAnalysisResult | null,
  vocalDsp: VocalDspMetrics | null,
  masking: VocalMaskingReport | null,
  customPrompt?: string
): string {
  const focusInstructions: Record<GeminiAudioFocus, string> = {
    vocal_take:
      'Analyze this solo vocal stem as a senior mixing engineer & vocal producer. Critique tone, pitch/timing stability, emotion, breath/phrasing, sibilance/plosive character, and propose concrete EQ/de-ess/compression/reverb moves plus vocal stack ideas.',
    vocal_vs_beat:
      'Audio 1 is the vocal stem; Audio 2 is the instrumental/beat. Analyze how the vocal sits in the pocket, identify masking collisions, rhythmic/energy conflicts, and recommend exact beat-carving EQ cuts, sidechain/ducking, reverb/delay sends, and arrangement contrast.',
    full_mix:
      'Analyze this full mixdown critically for loudness, dynamic punch, tonal balance, low-end clarity, vocal intelligibility, stereo width/phase safety, and translation across earbuds, club, and car speakers.',
    reference_compare:
      'Audio 1 is the target mix; Audio 2 is the commercial reference track. Compare tonal curve, vocal level/brightness, punch/compression, low-end weight, stereo width, and give concrete moves to close the gap.',
    arrangement_map:
      'Map the song structure with approximate MM:SS timestamps for each section (intro, verse, pre-chorus, chorus/drop, bridge, breakdown, outro), describe energy arcs, transition opportunities, and where vocal doubles/harmonies/ad-libs should enter.',
  };

  const telemetry: string[] = [];
  if (localDsp) {
    telemetry.push(
      `Local DSP (Audio 1): ${localDsp.integratedLufs} LUFS, True Peak ${localDsp.truePeakDb} dBTP, Crest ${localDsp.crestFactorDb} dB, Stereo Corr ${localDsp.stereoCorrelation}, Centroid ${localDsp.spectralCentroidHz} Hz, Key ${localDsp.estimatedKey ?? 'unknown'}.`
    );
  }
  if (vocalDsp) {
    telemetry.push(
      `Local Vocal DSP: sibilance_ratio=${vocalDsp.sibilance_ratio_db} dB (${vocalDsp.sibilance_risk}), plosive_rumble=${vocalDsp.plosive_rumble_db} dB (${vocalDsp.plosive_risk}), mud_to_presence=${vocalDsp.mud_to_presence_db} dB, active=${Math.round(vocalDsp.active_ratio * 100)}%, phrases=${vocalDsp.phrase_count}.`
    );
  }
  if (masking) {
    telemetry.push(
      `Local Masking Report: ${masking.summary} Collisions: ${masking.bands.filter((b) => b.collision).map((b) => `${b.name}(${b.margin_db}dB)`).join(', ') || 'none'}.`
    );
  }

  return [
    focusInstructions[focus],
    telemetry.length > 0 ? `\nGround your critique in these measured local DSP facts:\n${telemetry.join('\n')}` : '',
    customPrompt ? `\nAdditional producer request: ${customPrompt}` : '',
    '\nReturn strictly valid JSON matching the requested schema.',
  ]
    .filter(Boolean)
    .join('\n');
}

export async function analyzeAudioWithGemini(options: {
  filePath: string;
  secondaryFilePath?: string;
  focus?: GeminiAudioFocus;
  model?: string;
  customPrompt?: string;
  client?: GeminiClientLike;
  inlineLimitBytes?: number;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseMs?: number;
  rateLimit?: { maxPerMinute?: number; maxConcurrent?: number };
}): Promise<GeminiAudioAnalysisResult> {
  const startedAt = Date.now();
  const cfg = loadConfig();
  const focus = options.focus ?? (options.secondaryFilePath ? 'vocal_vs_beat' : 'vocal_take');
  const model = options.model ?? cfg.geminiModel;

  if (!GEMINI_MODEL_RE.test(model)) {
    throw new HttpStatusError(`Invalid Gemini model identifier: "${model}".`, 400);
  }

  const inlineLimitBytes = options.inlineLimitBytes ?? DEFAULT_INLINE_LIMIT_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const retryBaseMs = options.retryBaseMs ?? DEFAULT_RETRY_BASE_MS;

  const primaryPath = assertAllowedPath(options.filePath);
  const primarySize = await assertFileSizeWithinLimit(primaryPath, cfg.maxAudioBytes);
  const primaryMime = detectAudioMimeType(primaryPath);

  let secondaryPath: string | undefined;
  let secondarySize = 0;
  let secondaryMime: string | undefined;
  if (options.secondaryFilePath) {
    secondaryPath = assertAllowedPath(options.secondaryFilePath);
    secondarySize = await assertFileSizeWithinLimit(secondaryPath, cfg.maxAudioBytes);
    secondaryMime = detectAudioMimeType(secondaryPath);
  }

  // Always run local DSP automatically for WAV files (works offline and grounds Gemini!)
  let localDsp: AudioAnalysisResult | null = null;
  let secondaryDsp: AudioAnalysisResult | null = null;
  let vocalDsp: VocalDspMetrics | null = null;
  let masking: VocalMaskingReport | null = null;

  if (/\.wav$/i.test(primaryPath)) {
    const res = await analyzeVocalFile(primaryPath);
    localDsp = res.analysis;
    vocalDsp = res.vocal;
  }
  if (secondaryPath && /\.wav$/i.test(secondaryPath)) {
    secondaryDsp = await analyzeAudioFile(secondaryPath);
  }
  if (localDsp && secondaryDsp && (focus === 'vocal_vs_beat' || focus === 'reference_compare')) {
    masking = analyzeVocalVsInstrumentalMasking(localDsp, secondaryDsp);
  }

  // Resolve Gemini client (injected mock client for tests, or cached @google/genai if API key set)
  const client: GeminiClientLike | null =
    options.client ?? (cfg.geminiApiKey ? getCachedGeminiClient(cfg.geminiApiKey) : null);

  if (!client) {
    const fallbackReason =
      'GEMINI_API_KEY (or GOOGLE_API_KEY) is not configured. Returned local DSP/vocal measurements only. Set GEMINI_API_KEY in your environment to enable native Gemini multimodal audio listening.';
    logger.info('Gemini audio analysis skipped (offline fallback)', {
      focus,
      model,
      gemini_used: false,
      elapsed_ms: Date.now() - startedAt,
    });
    return {
      gemini_used: false,
      model,
      focus,
      fallback_reason: fallbackReason,
      local_dsp: localDsp,
      secondary_dsp: secondaryDsp,
      vocal_dsp: vocalDsp,
      masking,
      gemini_analysis: null,
    };
  }

  acquireRateSlot(
    options.rateLimit?.maxConcurrent ?? DEFAULT_MAX_CONCURRENT,
    options.rateLimit?.maxPerMinute ?? DEFAULT_MAX_PER_MINUTE
  );

  const uploadedNames: string[] = [];
  const forceFilesApi = primarySize + secondarySize > inlineLimitBytes;
  const uploadMode: 'inline' | 'files_api' = forceFilesApi ? 'files_api' : 'inline';

  logger.info('Gemini audio analysis started', {
    focus,
    model,
    upload_mode: uploadMode,
    total_bytes: primarySize + secondarySize,
    dual_file: Boolean(secondaryPath),
  });

  try {
    const makeAudioPart = async (filePath: string, mimeType: string) => {
      if (!forceFilesApi) {
        const buf = await fs.promises.readFile(filePath);
        return {
          type: 'audio',
          data: buf.toString('base64'),
          mime_type: mimeType,
        };
      }
      const uploaded = await withRetries(
        () =>
          client.files.upload({
            file: filePath,
            config: { mimeType },
          }),
        'files.upload',
        timeoutMs,
        maxRetries,
        retryBaseMs
      );
      if (uploaded.name) uploadedNames.push(uploaded.name);
      return {
        type: 'audio',
        uri: uploaded.uri,
        mime_type: uploaded.mimeType ?? mimeType,
      };
    };

    const promptText = buildPrompt(focus, localDsp, vocalDsp, masking, options.customPrompt);
    const input: Array<Record<string, unknown>> = [
      { type: 'text', text: promptText },
      await makeAudioPart(primaryPath, primaryMime),
    ];
    if (secondaryPath && secondaryMime) {
      input.push(await makeAudioPart(secondaryPath, secondaryMime));
    }

    const interaction = await withRetries(
      () =>
        client.interactions.create({
          model,
          input,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: RESPONSE_SCHEMA,
          },
        }),
      'interactions.create',
      timeoutMs,
      maxRetries,
      retryBaseMs
    );

    const rawText = stripJsonCodeFences(interaction.output_text ?? '');
    if (!rawText) {
      throw new HttpStatusError('Gemini returned an empty audio critique response.', 502);
    }

    let decoded: unknown;
    try {
      decoded = JSON.parse(rawText);
    } catch {
      throw new HttpStatusError('Gemini returned malformed JSON for audio critique.', 502);
    }

    const validated = GeminiAudioCritiqueSchema.safeParse(decoded);
    if (!validated.success) {
      const issues = validated.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`).join('; ');
      throw new HttpStatusError(`Gemini audio critique failed schema validation: ${issues}`, 502);
    }

    logger.info('Gemini audio analysis completed', {
      focus,
      model,
      upload_mode: uploadMode,
      gemini_used: true,
      elapsed_ms: Date.now() - startedAt,
    });

    return {
      gemini_used: true,
      model,
      focus,
      upload_mode: uploadMode,
      local_dsp: localDsp,
      secondary_dsp: secondaryDsp,
      vocal_dsp: vocalDsp,
      masking,
      gemini_analysis: validated.data,
    };
  } catch (err) {
    const safeMsg = sanitizeErrorMessage(err);
    const status =
      err && typeof err === 'object' && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 502;
    logger.warn('Gemini audio analysis failed', {
      focus,
      model,
      upload_mode: uploadMode,
      status,
      elapsed_ms: Date.now() - startedAt,
      error: safeMsg,
    });
    throw new HttpStatusError(safeMsg, status);
  } finally {
    releaseRateSlot();
    for (const name of uploadedNames) {
      try {
        await withTimeout(client.files.delete({ name }), DEFAULT_CLEANUP_TIMEOUT_MS, 'files.delete');
      } catch (cleanupErr) {
        logger.warn('Failed to delete temporary Gemini Files API upload', {
          file_name: name,
          error: sanitizeErrorMessage(cleanupErr),
        });
      }
    }
  }
}

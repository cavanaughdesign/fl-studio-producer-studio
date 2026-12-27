import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../config.js';

export class PathAccessError extends Error {
  readonly code = 'PATH_ACCESS_DENIED';
  readonly status = 403;

  constructor(message: string) {
    super(message);
    this.name = 'PathAccessError';
  }
}

export class FileSizeLimitError extends Error {
  readonly code = 'FILE_TOO_LARGE';
  readonly status = 413;

  constructor(message: string) {
    super(message);
    this.name = 'FileSizeLimitError';
  }
}

function normalizeForComparison(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Resolves a path strictly using realpathSync even if leaf segments do not exist yet,
 * preventing symlink escapes on both reads and writes.
 */
function resolveRealPathWithFallback(targetPath: string): string {
  const abs = path.resolve(targetPath);
  try {
    return fs.realpathSync(abs);
  } catch {
    const missing: string[] = [];
    let current = abs;
    while (true) {
      const parent = path.dirname(current);
      if (parent === current) {
        return abs;
      }
      missing.unshift(path.basename(current));
      current = parent;
      try {
        const realParent = fs.realpathSync(current);
        return path.join(realParent, ...missing);
      } catch {
        // Keep walking up
      }
    }
  }
}

function isWithinRoot(candidate: string, root: string): boolean {
  const normCandidate = normalizeForComparison(candidate);
  const normRoot = normalizeForComparison(root);
  if (normCandidate === normRoot) return true;
  const rel = path.relative(normRoot, normCandidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Returns default allowed filesystem roots for audio/sample/export operations.
 * Users can extend this via FL_ALLOWED_DIRS (path-delimiter separated).
 */
export function getDefaultAllowedRoots(): string[] {
  const cfg = loadConfig();
  const roots = [
    cfg.studioHomeDir,
    cfg.samplesDir,
    cfg.exportsDir,
    os.tmpdir(),
    ...cfg.allowedDirs,
  ];
  const unique = new Map<string, string>();
  for (const r of roots) {
    const real = resolveRealPathWithFallback(r);
    unique.set(normalizeForComparison(real), real);
  }
  return Array.from(unique.values());
}

/**
 * Validates that `inputPath` resolves inside one of the allowed root directories
 * after canonicalization and symlink resolution.
 */
export function assertAllowedPath(
  inputPath: string,
  allowedRoots: string[] = getDefaultAllowedRoots()
): string {
  if (!inputPath || inputPath.includes('\0')) {
    throw new PathAccessError('Invalid file path.');
  }
  const canonical = resolveRealPathWithFallback(inputPath);
  const canonicalRoots = allowedRoots.map((r) => resolveRealPathWithFallback(r));
  for (const root of canonicalRoots) {
    if (isWithinRoot(canonical, root)) {
      return canonical;
    }
  }
  throw new PathAccessError(
    `Access denied: path "${inputPath}" is outside allowed directories. Configure FL_ALLOWED_DIRS to permit additional roots.`
  );
}

/**
 * Asserts that a file's size does not exceed `maxBytes`.
 */
export async function assertFileSizeWithinLimit(
  filePath: string,
  maxBytes: number = loadConfig().maxAudioBytes
): Promise<number> {
  const stat = await fs.promises.stat(filePath);
  if (!stat.isFile()) {
    throw new PathAccessError(`Not a regular file: ${filePath}`);
  }
  if (stat.size > maxBytes) {
    throw new FileSizeLimitError(
      `File exceeds maximum allowed size (${stat.size} bytes > ${maxBytes} bytes): ${path.basename(filePath)}`
    );
  }
  return stat.size;
}

/**
 * Synchronous variant for sync callers where async refactor is unnecessary.
 */
export function assertFileSizeWithinLimitSync(
  filePath: string,
  maxBytes: number = loadConfig().maxAudioBytes
): number {
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    throw new PathAccessError(`Not a regular file: ${filePath}`);
  }
  if (stat.size > maxBytes) {
    throw new FileSizeLimitError(
      `File exceeds maximum allowed size (${stat.size} bytes > ${maxBytes} bytes): ${path.basename(filePath)}`
    );
  }
  return stat.size;
}

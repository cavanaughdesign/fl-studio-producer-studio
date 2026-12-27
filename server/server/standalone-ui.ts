import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  originValidationResponse,
} from '@modelcontextprotocol/server';
import { loadConfig } from '../config.js';
import { logger } from '../shared/logger.js';

export interface StandaloneActionHandler {
  getState: () => Promise<unknown>;
  executeAction: (action: string, params: Record<string, unknown>) => Promise<unknown>;
  subscribeEvents: (listener: (event: unknown) => void) => () => void;
}

interface HandoffEntry {
  state: Record<string, unknown>;
  expiresAt: number;
}

interface UiCacheEntry {
  htmlPath: string;
  mtimeMs: number;
  size: number;
  html: string;
}

export class PayloadTooLargeError extends Error {
  readonly code = 'PAYLOAD_TOO_LARGE';
  readonly status = 413;

  constructor(message = 'Request body too large') {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

let uiCache: UiCacheEntry | null = null;

export function resolveUiHtmlPath(): string {
  const cfg = loadConfig();
  if (cfg.appHtmlPath) {
    return cfg.appHtmlPath;
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../ui/mcp-app.html'),
    path.resolve(here, '../../dist/ui/mcp-app.html'),
    path.resolve(process.cwd(), 'dist/ui/mcp-app.html'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0] ?? path.resolve(process.cwd(), 'dist/ui/mcp-app.html');
}

/**
 * Async mtime-validated in-memory cache for the single-file MCP App HTML bundle.
 * Returns null if the bundle does not exist on disk.
 */
export async function readUiHtmlCached(htmlPath: string = resolveUiHtmlPath()): Promise<string | null> {
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(htmlPath);
  } catch {
    uiCache = null;
    return null;
  }
  if (!stat.isFile()) {
    return null;
  }
  if (uiCache && uiCache.htmlPath === htmlPath && uiCache.mtimeMs === stat.mtimeMs && uiCache.size === stat.size) {
    return uiCache.html;
  }
  const html = await fs.promises.readFile(htmlPath, 'utf8');
  uiCache = { htmlPath, mtimeMs: stat.mtimeMs, size: stat.size, html };
  return html;
}

function getErrorStatus(err: unknown): number {
  if (err && typeof err === 'object' && 'status' in err) {
    const status = (err as { status?: unknown }).status;
    if (typeof status === 'number' && status >= 400 && status < 600) return status;
  }
  return 400;
}

function buildValidationRequest(req: http.IncomingMessage): Request {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item);
    } else if (v !== undefined) {
      headers.set(k, v);
    }
  }
  const host = req.headers.host ?? '127.0.0.1';
  const reqUrl = new URL(req.url ?? '/', `http://${host}`);
  return new Request(reqUrl.href, { method: req.method ?? 'GET', headers });
}

/**
 * Local loopback-only (127.0.0.1) standalone UI server for the MCP App
 * fullscreen browser pop-out fallback.
 * - Uses official MCP SDK Host and Origin validators
 * - Serves cached built entry /mcp-app.html with Cache-Control: no-store
 * - Supports single-use expiring handoff tokens (no raw state/secrets in URLs)
 * - Exposes /api/studio/state, /api/studio/action, /api/studio/events (SSE)
 * - Tracks SSE clients for prompt, deterministic shutdown
 */
export class StandaloneUiServer {
  private server: http.Server | null = null;
  private boundPort: number | null = null;
  private readonly handoffs = new Map<string, HandoffEntry>();
  private readonly sseCleanups = new Set<() => void>();
  private readonly allowedHosts = localhostAllowedHostnames();
  private readonly allowedOrigins = localhostAllowedOrigins();

  constructor(
    private readonly htmlPath: string = resolveUiHtmlPath(),
    private readonly actions?: StandaloneActionHandler,
    private readonly preferredPort: number = loadConfig().uiPort
  ) {}

  get url(): string | null {
    if (!this.boundPort) return null;
    return `http://127.0.0.1:${this.boundPort}/mcp-app.html`;
  }

  get port(): number | null {
    return this.boundPort;
  }

  createHandoffToken(state: Record<string, unknown>, ttlMs = 120_000): { token: string; url: string | null } {
    this.pruneExpired();
    const token = crypto.randomBytes(24).toString('base64url');
    this.handoffs.set(token, { state, expiresAt: Date.now() + ttlMs });
    const base = this.url;
    return {
      token,
      url: base ? `${base}?standalone=1&handoff=${encodeURIComponent(token)}` : null,
    };
  }

  consumeHandoffToken(token: string): Record<string, unknown> | null {
    this.pruneExpired();
    const entry = this.handoffs.get(token);
    if (!entry) return null;
    this.handoffs.delete(token); // Single-use invalidation
    if (entry.expiresAt < Date.now()) return null;
    return entry.state;
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [k, v] of this.handoffs.entries()) {
      if (v.expiresAt < now) this.handoffs.delete(k);
    }
  }

  async start(): Promise<string> {
    if (this.server && this.boundPort) return this.url!;
    const srv = http.createServer((req, res) => {
      void this.handle(req, res).catch((err) => {
        logger.error('Standalone UI unhandled request error', { error: err, url: req.url });
        if (!res.headersSent) {
          res
            .writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(JSON.stringify({ error: 'Internal server error' }));
        } else if (!res.writableEnded) {
          res.end();
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      const tryListen = (port: number) => {
        const onError = (err: NodeJS.ErrnoException) => {
          srv.off('listening', onListening);
          if (err.code === 'EADDRINUSE' && port !== 0) {
            logger.warn('Standalone UI port in use; selecting ephemeral 127.0.0.1 port', { port });
            tryListen(0);
            return;
          }
          reject(err);
        };
        const onListening = () => {
          srv.off('error', onError);
          const addr = srv.address();
          this.boundPort = typeof addr === 'object' && addr ? addr.port : port;
          resolve();
        };
        srv.once('error', onError);
        srv.once('listening', onListening);
        srv.listen(port, '127.0.0.1');
      };
      tryListen(Number.isFinite(this.preferredPort) ? this.preferredPort : 0);
    });

    this.server = srv;
    return this.url!;
  }

  private async readBody(req: http.IncomingMessage, maxBytes = 1_048_576): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      let tooLarge = false;
      req.on('data', (chunk: Buffer) => {
        if (tooLarge) return;
        total += chunk.length;
        if (total > maxBytes) {
          tooLarge = true;
          reject(new PayloadTooLargeError(`Request body exceeds ${maxBytes} bytes`));
          req.resume();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (!tooLarge) resolve(Buffer.concat(chunks).toString('utf8'));
      });
      req.on('error', (err) => {
        if (!tooLarge) reject(err);
      });
    });
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = parsed.pathname;

    // Validate Host & Origin via official MCP SDK validators
    const webReq = buildValidationRequest(req);
    const rejected =
      hostHeaderValidationResponse(webReq, this.allowedHosts) ??
      originValidationResponse(webReq, this.allowedOrigins);
    if (rejected) {
      res.writeHead(rejected.status, Object.fromEntries(rejected.headers.entries()));
      res.end(await rejected.text());
      return;
    }

    if (req.method === 'GET' && (pathname === '/mcp-app.html' || pathname === '/')) {
      const html = await readUiHtmlCached(this.htmlPath);
      if (html === null) {
        res
          .writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
          .end('UI bundle not built. Run "npm run build:ui" and restart the MCP server.');
        return;
      }
      res
        .writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy':
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; media-src 'self' data: blob:; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none';",
        })
        .end(html);
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/api/handoff/')) {
      const token = decodeURIComponent(pathname.slice('/api/handoff/'.length));
      const state = this.consumeHandoffToken(token);
      if (!state) {
        res
          .writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ error: 'Handoff token invalid or expired' }));
        return;
      }
      res
        .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify({ state }));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/handoff') {
      try {
        const body = JSON.parse(await this.readBody(req)) as { state?: Record<string, unknown> };
        const result = this.createHandoffToken(body.state ?? {});
        res
          .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify(result));
      } catch (err) {
        const status = getErrorStatus(err);
        res
          .writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ error: err instanceof Error ? err.message : 'Invalid request' }));
      }
      return;
    }

    if (this.actions && req.method === 'GET' && pathname === '/api/studio/state') {
      try {
        const state = await this.actions.getState();
        res
          .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify(state));
      } catch (err) {
        logger.error('Standalone UI state error', { error: err });
        res
          .writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ error: err instanceof Error ? err.message : 'State error' }));
      }
      return;
    }

    if (this.actions && req.method === 'POST' && pathname === '/api/studio/action') {
      try {
        const body = JSON.parse(await this.readBody(req)) as {
          action?: string;
          params?: Record<string, unknown>;
        };
        if (!body.action || typeof body.action !== 'string') {
          res
            .writeHead(400, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(JSON.stringify({ error: 'Missing action' }));
          return;
        }
        const result = await this.actions.executeAction(body.action, body.params ?? {});
        res
          .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify(result));
      } catch (err) {
        const status = getErrorStatus(err);
        if (status >= 500) {
          logger.error('Standalone UI action error', { error: err });
        }
        res
          .writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ error: err instanceof Error ? err.message : 'Action error' }));
      }
      return;
    }

    if (this.actions && req.method === 'GET' && pathname === '/api/studio/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      const unsub = this.actions.subscribeEvents((event) => {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        }
      });
      const heartbeat = setInterval(() => {
        if (!res.writableEnded) res.write(': ping\n\n');
      }, 15_000);
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearInterval(heartbeat);
        unsub();
        this.sseCleanups.delete(cleanup);
        if (!res.writableEnded) {
          res.end();
        }
      };
      this.sseCleanups.add(cleanup);
      req.on('close', cleanup);
      res.on('close', cleanup);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
  }

  async close(): Promise<void> {
    if (!this.server) return;
    for (const cleanup of Array.from(this.sseCleanups)) {
      cleanup();
    }
    const srv = this.server;
    this.server = null;
    this.boundPort = null;
    srv.closeAllConnections?.();
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

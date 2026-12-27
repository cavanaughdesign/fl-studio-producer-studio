import http from 'node:http';
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  originValidationResponse,
} from '@modelcontextprotocol/server';
import { loadConfig, loadDotEnvIfPresent } from './config.js';
import { createStudioServer } from './server/create-server.js';
import { createStudioRuntime } from './server/runtime.js';
import { readUiHtmlCached, resolveUiHtmlPath } from './server/standalone-ui.js';
import { dispatchStudioAction } from './server/tools/app-internal.js';
import { logger } from './shared/logger.js';

export interface HttpServerHandle {
  url: string;
  mcpUrl: string;
  uiUrl: string;
  port: number;
  close: () => Promise<void>;
}

function getErrorStatus(err: unknown): number {
  if (err && typeof err === 'object' && 'status' in err) {
    const status = (err as { status?: unknown }).status;
    if (typeof status === 'number' && status >= 400 && status < 600) return status;
  }
  return 400;
}

/**
 * Starts the local Streamable HTTP MCP v2 server bound strictly to 127.0.0.1
 * with Host and Origin validation before MCP dispatch, plus /health, /healthz,
 * /readyz, /mcp-app.html, and loopback /api/studio/* routes for standalone use.
 */
export async function startStudioHttpServer(options: {
  port?: number;
  dbPath?: string;
  bridgeMode?: 'live' | 'simulator' | 'auto';
} = {}): Promise<HttpServerHandle> {
  const cfg = loadConfig();
  const runtime = await createStudioRuntime({
    dbPath: options.dbPath,
    bridgeMode: options.bridgeMode,
    enableStandaloneUi: false, // Served directly on this listener
  });

  const mcpHandler = createMcpHandler(() => createStudioServer(runtime.ctx), {
    legacy: 'stateless',
  });

  const allowedHosts = localhostAllowedHostnames();
  const allowedOrigins = localhostAllowedOrigins();
  const port = options.port ?? cfg.httpPort;
  const maxBodyBytes = cfg.maxBodyBytes;
  const sseCleanups = new Set<() => void>();

  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
    const pathname = reqUrl.pathname;

    // Liveness endpoints (loopback-only)
    if (req.method === 'GET' && (pathname === '/health' || pathname === '/healthz')) {
      const st = runtime.ctx.bridge.getStatus();
      res
        .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(
          JSON.stringify({
            ok: true,
            mode: st.mode,
            live_connected: st.live_connected,
            revision: runtime.ctx.bridge.currentRevision,
          })
        );
      return;
    }

    // Readiness endpoint: verifies SQLite DB and built UI bundle
    if (req.method === 'GET' && pathname === '/readyz') {
      const dbOk = runtime.ctx.store.ping();
      const uiHtml = await readUiHtmlCached(resolveUiHtmlPath());
      const uiOk = uiHtml !== null;
      const st = runtime.ctx.bridge.getStatus();
      const ready = dbOk && uiOk;
      res
        .writeHead(ready ? 200 : 503, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        })
        .end(
          JSON.stringify({
            ready,
            checks: {
              database: dbOk,
              ui_bundle: uiOk,
              bridge_mode: st.mode,
              live_connected: st.live_connected,
              schema_version: runtime.ctx.store.getSchemaVersion(),
            },
          })
        );
      return;
    }

    // Build Web Request for Host & Origin checks
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) {
        for (const item of v) headers.append(k, item);
      } else if (v !== undefined) {
        headers.set(k, v);
      }
    }

    const bodyChunks: Buffer[] = [];
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'DELETE') {
      let total = 0;
      for await (const chunk of req) {
        const buf = Buffer.from(chunk);
        total += buf.length;
        if (total > maxBodyBytes) {
          res
            .writeHead(413, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(JSON.stringify({ error: `Payload exceeds ${maxBodyBytes} bytes` }));
          return;
        }
        bodyChunks.push(buf);
      }
    }
    const body = bodyChunks.length > 0 ? Buffer.concat(bodyChunks) : undefined;
    const webReq = new Request(reqUrl.href, {
      method: req.method ?? 'GET',
      headers,
      body: body && body.length > 0 ? body : undefined,
    });

    // Strict Host & Origin validation before dispatch
    const rejected =
      hostHeaderValidationResponse(webReq, allowedHosts) ??
      originValidationResponse(webReq, allowedOrigins);
    if (rejected) {
      res.writeHead(rejected.status, Object.fromEntries(rejected.headers.entries()));
      res.end(await rejected.text());
      return;
    }

    if (pathname === '/mcp') {
      const mcpRes = await mcpHandler.fetch(webReq);
      res.writeHead(mcpRes.status, Object.fromEntries(mcpRes.headers.entries()));
      if (mcpRes.body) {
        const reader = mcpRes.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
        res.end();
      } else {
        res.end();
      }
      return;
    }

    if (req.method === 'GET' && (pathname === '/mcp-app.html' || pathname === '/')) {
      const html = await readUiHtmlCached(resolveUiHtmlPath());
      if (html === null) {
        res
          .writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
          .end('UI bundle not built. Run npm run build:ui.');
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

    if (req.method === 'GET' && pathname === '/api/studio/state') {
      const data = await dispatchStudioAction(runtime.ctx, 'get_full_state', {});
      res
        .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify(data));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/studio/action') {
      try {
        const parsed = JSON.parse(body?.toString('utf8') ?? '{}') as {
          action?: string;
          params?: Record<string, unknown>;
        };
        if (!parsed.action || typeof parsed.action !== 'string') {
          res
            .writeHead(400, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(JSON.stringify({ error: 'Missing action' }));
          return;
        }
        const data = await dispatchStudioAction(runtime.ctx, parsed.action, parsed.params ?? {});
        res
          .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify(data));
      } catch (err) {
        const status = getErrorStatus(err);
        if (status >= 500) {
          logger.error('HTTP studio action error', { error: err });
        }
        res
          .writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ error: err instanceof Error ? err.message : 'Bad request' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/studio/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      const unsub = runtime.ctx.bridge.onEvent((evt) => {
        if (!res.writableEnded) res.write(`data: ${JSON.stringify(evt)}\n\n`);
      });
      const hb = setInterval(() => {
        if (!res.writableEnded) res.write(': ping\n\n');
      }, 15_000);
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearInterval(hb);
        unsub();
        sseCleanups.delete(cleanup);
        if (!res.writableEnded) res.end();
      };
      sseCleanups.add(cleanup);
      req.on('close', cleanup);
      res.on('close', cleanup);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  };

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((err) => {
      const status =
        err && typeof err === 'object' && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
          ? ((err as { status: number }).status)
          : 500;
      logger.error('Unhandled HTTP request error', { error: err, method: req.method, url: req.url, status });
      if (!res.headersSent) {
        res
          .writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ error: status >= 500 ? 'Internal server error' : (err instanceof Error ? err.message : 'Request error') }));
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const baseUrl = `http://127.0.0.1:${actualPort}`;

  return {
    url: baseUrl,
    mcpUrl: `${baseUrl}/mcp`,
    uiUrl: `${baseUrl}/mcp-app.html`,
    port: actualPort,
    async close() {
      for (const cleanup of Array.from(sseCleanups)) {
        cleanup();
      }
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await mcpHandler.close();
      await runtime.close();
    },
  };
}

// Direct CLI execution
const isMain = process.argv[1] && process.argv[1].endsWith('http.js');
if (isMain) {
  loadDotEnvIfPresent();
  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled promise rejection (http)', { error: reason });
  });
  process.on('uncaughtException', (err) => {
    logger.error('Uncaught exception (http)', { error: err });
    process.exit(1);
  });

  startStudioHttpServer()
    .then((h) => {
      logger.info('FL Studio Producer Studio HTTP listening', {
        url: h.url,
        mcpUrl: h.mcpUrl,
        uiUrl: h.uiUrl,
      });
      const stop = () => void h.close().then(() => process.exit(0));
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    })
    .catch((err) => {
      logger.error('Fatal HTTP startup error', { error: err });
      process.exit(1);
    });
}

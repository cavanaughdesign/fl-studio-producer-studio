#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { loadDotEnvIfPresent } from './config.js';
import { createStudioServer } from './server/create-server.js';
import { createStudioRuntime } from './server/runtime.js';
import { logger } from './shared/logger.js';

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection (stdio)', { error: reason });
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception (stdio)', { error: err });
  process.exit(1);
});

async function main() {
  loadDotEnvIfPresent();
  const runtime = await createStudioRuntime();
  const handle = serveStdio(() => createStudioServer(runtime.ctx), {
    legacy: 'serve',
    onerror: (err) => logger.error('MCP stdio error', { error: err }),
  });

  const st = runtime.ctx.bridge.getStatus();
  logger.info('FL Studio Producer Studio v2.0.0 ready on stdio', {
    mode: st.mode,
    live: st.live_connected,
  });

  let shuttingDown = false;
  const shutDown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await handle.close();
      await runtime.close();
    } catch (err) {
      process.exitCode = 1;
      logger.error('Shutdown error', { signal, error: err });
    }
  };

  process.once('SIGINT', () => void shutDown('SIGINT'));
  process.once('SIGTERM', () => void shutDown('SIGTERM'));
}

main().catch((err) => {
  logger.error('Fatal stdio startup error', { error: err });
  process.exit(1);
});

import type { Server } from 'node:http';
import { logger } from './config/logger.js';
import { startServer, stopServer } from './lifecycle.js';

let server: Server | null = null;
let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutdown signal received');

  try {
    await stopServer(server);
    server = null;
    process.exit(0);
  } catch (shutdownError) {
    logger.error({ err: shutdownError }, 'Error during graceful shutdown');
    process.exit(1);
  }
}

process.on('SIGINT', (signal) => void shutdown(signal));
process.on('SIGTERM', (signal) => void shutdown(signal));

startServer()
  .then(async (startedServer) => {
    if (shuttingDown) {
      await stopServer(startedServer).catch((error: unknown) => {
        logger.error({ err: error }, 'Error during graceful shutdown');
      });
      process.exit(0);
      return;
    }
    server = startedServer;
  })
  .catch((error: unknown) => {
    logger.fatal({ err: error }, 'API startup failed');
    process.exit(1);
  });

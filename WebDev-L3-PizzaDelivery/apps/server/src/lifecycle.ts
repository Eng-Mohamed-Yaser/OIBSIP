import { createServer, type Server } from 'node:http';
import { app } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './infrastructure/database/connect.js';
import { connectRedis, disconnectRedis } from './infrastructure/redis/client.js';
import { closeQueues } from './infrastructure/queues/index.js';

async function closeInfrastructure(): Promise<void> {
  const errors: unknown[] = [];

  try {
    await closeQueues();
  } catch (error) {
    errors.push(error);
  }

  try {
    await disconnectRedis();
  } catch (error) {
    errors.push(error);
  }

  try {
    await disconnectDatabase();
  } catch (error) {
    errors.push(error);
  }

  if (errors.length > 0) {
    throw new AggregateError(errors, 'Failed to release one or more infrastructure resources');
  }
}

async function closeInfrastructureQuietly(context: string): Promise<void> {
  try {
    await closeInfrastructure();
  } catch (error) {
    logger.error({ err: error }, context);
  }
}

export async function startServer(port: number = env.PORT): Promise<Server> {
  try {
    await connectDatabase();
    await connectRedis();
  } catch (error) {
    await closeInfrastructureQuietly('Infrastructure cleanup after startup failure failed');
    throw error;
  }

  const server = createServer(app);

  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.off('listening', onListening);
        reject(error);
      };
      const onListening = (): void => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port);
    });
  } catch (error) {
    await closeInfrastructureQuietly('Infrastructure cleanup after listen failure failed');
    throw error;
  }

  logger.info({ port }, 'API server started');
  return server;
}

export async function stopServer(server: Server | null): Promise<void> {
  let closeError: unknown;

  if (server?.listening) {
    try {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
        server.closeIdleConnections();
      });
    } catch (error) {
      closeError = error;
    }
  }

  try {
    await closeInfrastructure();
  } catch (error) {
    if (closeError === undefined) closeError = error;
  }

  if (closeError !== undefined) throw closeError;
  logger.info('API server stopped');
}

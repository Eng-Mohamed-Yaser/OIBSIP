import { Redis } from 'ioredis';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

export const redis = new Redis(env.REDIS_URL, {
  lazyConnect: true,
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  connectTimeout: 5_000
});

redis.on('error', (error: Error) => logger.error({ err: error }, 'Redis client error'));

function waitForConnectionEnd(timeoutMs: number): Promise<void> {
  if (redis.status === 'end' || redis.status === 'wait') return Promise.resolve();

  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      redis.off('end', finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    timer.unref();
    redis.once('end', finish);
  });
}

export async function connectRedis(): Promise<void> {
  if (redis.status === 'ready') {
    await redis.ping();
    return;
  }

  // A client left in "reconnecting" after a failed attempt must be reset before connecting again.
  if (redis.status !== 'wait' && redis.status !== 'end') {
    redis.disconnect();
  }

  await redis.connect();
  await redis.ping();
  logger.info('Redis connection established');
}

export async function disconnectRedis(): Promise<void> {
  if (redis.status === 'end' || redis.status === 'wait') {
    redis.disconnect();
    return;
  }

  if (redis.status === 'ready') {
    // quit() resolves before the socket emits "end"; wait so an immediate reconnect does not race a closing socket.
    const closed = waitForConnectionEnd(1_000);
    try {
      await redis.quit();
    } catch (error) {
      logger.warn({ err: error }, 'Redis quit failed; forcing disconnect');
      redis.disconnect();
    }
    await closed;
    logger.info('Redis connection closed');
    return;
  }

  // disconnect() also cancels a scheduled reconnect without waiting for a dead connection.
  redis.disconnect();
  logger.info('Redis connection closed');
}

export function getRedisStatus(): 'connected' | 'disconnected' {
  return redis.status === 'ready' ? 'connected' : 'disconnected';
}

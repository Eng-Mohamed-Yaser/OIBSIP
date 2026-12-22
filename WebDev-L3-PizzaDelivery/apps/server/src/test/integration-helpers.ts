import { Redis } from 'ioredis';
import { MongoClient } from 'mongodb';
import { queueNames } from '../infrastructure/queues/index.js';

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing integration test environment variable: ${name}`);
  return value;
}

export function mongoTestDatabaseName(): string {
  return new URL(requireEnv('MONGODB_URI')).pathname.replace(/^\//, '');
}

export function redisTestKey(suffix: string): string {
  return `oibsip:it:${requireEnv('INTEGRATION_RUN_ID')}:${suffix}`;
}

export async function cleanupMongoTestDatabase(): Promise<void> {
  const client = new MongoClient(requireEnv('MONGODB_URI'), { serverSelectionTimeoutMS: 5_000 });
  try {
    await client.connect();
    await client.db().dropDatabase();
  } finally {
    await client.close();
  }
}

export async function cleanupRedisTestKeys(): Promise<void> {
  const client = new Redis(requireEnv('REDIS_URL'), {
    lazyConnect: true,
    connectTimeout: 5_000,
    maxRetriesPerRequest: 1
  });
  client.on('error', () => undefined);
  try {
    await client.connect();
    let cursor = '0';
    const pattern = `oibsip:it:${requireEnv('INTEGRATION_RUN_ID')}:*`;
    const queuePatterns = Object.values(queueNames).map((name) => `bull:${name}:*`);
    const patterns = [pattern, ...queuePatterns];
    for (const currentPattern of patterns) {
      do {
        const [nextCursor, keys] = await client.scan(cursor, 'MATCH', currentPattern, 'COUNT', 100);
        cursor = nextCursor;
        if (keys.length > 0) await client.del(...keys);
      } while (cursor !== '0');
    }
  } finally {
    client.disconnect();
  }
}

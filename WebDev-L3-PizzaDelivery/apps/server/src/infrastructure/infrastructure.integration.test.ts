import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { Redis } from 'ioredis';
import { MongoClient } from 'mongodb';
import { app } from '../app.js';
import { connectDatabase, disconnectDatabase, getDatabaseStatus } from './database/connect.js';
import { connectRedis, disconnectRedis, getRedisStatus, redis } from './redis/client.js';
import { closeQueues, getQueues, queueNames } from './queues/index.js';
import {
  cleanupMongoTestDatabase,
  cleanupRedisTestKeys,
  redisTestKey,
  requireEnv
} from '../test/integration-helpers.js';

afterAll(async () => {
  await disconnectDatabase();
  await disconnectRedis();
  await cleanupMongoTestDatabase();
  await cleanupRedisTestKeys();
});

describe('MongoDB integration', () => {
  beforeAll(async () => {
    await connectDatabase();
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it('connects to the configured replica set', async () => {
    expect(getDatabaseStatus()).toBe('connected');
    const database = mongoose.connection.db;
    expect(database).toBeDefined();
    if (!database) return;

    const ping = await database.admin().command({ ping: 1 });
    const hello: { setName?: string; isWritablePrimary?: boolean } = await database.admin().command({ hello: 1 });

    expect(ping.ok).toBe(1);
    expect(hello.setName).toBe('rs0');
    expect(hello.isWritablePrimary).toBe(true);
  });

  it('commits multi-document transactions', async () => {
    const collection = mongoose.connection.collection<{ _id: string; value: number }>('integration_tx');
    const session = await mongoose.startSession();

    try {
      await session.withTransaction(async () => {
        await collection.insertOne({ _id: 'tx-a', value: 1 }, { session });
        await collection.insertOne({ _id: 'tx-b', value: 2 }, { session });
      });
    } finally {
      await session.endSession();
    }

    expect(await collection.countDocuments({ _id: { $in: ['tx-a', 'tx-b'] } })).toBe(2);
  });

  it('rolls back aborted transactions', async () => {
    const collection = mongoose.connection.collection<{ _id: string; value: number }>('integration_tx');
    const session = await mongoose.startSession();

    try {
      session.startTransaction();
      await collection.insertOne({ _id: 'tx-aborted', value: 3 }, { session });
      await session.abortTransaction();
    } finally {
      await session.endSession();
    }

    expect(await collection.findOne({ _id: 'tx-aborted' })).toBeNull();
  });
});

describe('Redis integration', () => {
  beforeAll(async () => {
    await connectRedis();
  });

  afterAll(async () => {
    await disconnectRedis();
  });

  it('connects and performs read/write/delete operations', async () => {
    expect(getRedisStatus()).toBe('connected');
    expect(await redis.ping()).toBe('PONG');

    const key = redisTestKey('read-write');
    expect(await redis.set(key, 'value-1', 'EX', 30)).toBe('OK');
    expect(await redis.get(key)).toBe('value-1');
    expect(await redis.ttl(key)).toBeGreaterThan(0);

    expect(await redis.del(key)).toBe(1);
    expect(await redis.exists(key)).toBe(0);
    expect(await redis.get(key)).toBeNull();
  });
});

describe('BullMQ queue integration', () => {
  beforeAll(async () => {
    await connectRedis();
  });

  afterAll(async () => {
    await closeQueues();
    await disconnectRedis();
  });

  it('connects the centralized queues through the shared Redis client and closes them', async () => {
    const queues = getQueues();
    expect(getQueues()).toBe(queues);
    expect(Object.keys(queues).sort()).toEqual(Object.keys(queueNames).sort());

    const counts = await queues.notifications.getJobCounts('waiting', 'active', 'completed', 'failed');
    expect(counts).toEqual({ waiting: 0, active: 0, completed: 0, failed: 0 });
    expect(getRedisStatus()).toBe('connected');

    await closeQueues();
    expect(getRedisStatus()).toBe('connected');
  });
});

describe('readiness integration', () => {
  beforeAll(async () => {
    await connectDatabase();
    await connectRedis();
  });

  afterEach(async () => {
    if (getDatabaseStatus() === 'disconnected') await connectDatabase();
    if (getRedisStatus() === 'disconnected') await connectRedis();
  });

  afterAll(async () => {
    await disconnectDatabase();
    await disconnectRedis();
  });

  it('reports ready when MongoDB and Redis are connected', async () => {
    const response = await request(app).get('/api/v1/health/ready');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      data: {
        status: 'ready',
        dependencies: { mongodb: 'connected', redis: 'connected' }
      }
    });
  });

  it('reports not ready when Redis becomes unavailable', async () => {
    await disconnectRedis();

    const response = await request(app).get('/api/v1/health/ready');

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      success: false,
      data: {
        status: 'not_ready',
        dependencies: { mongodb: 'connected', redis: 'disconnected' }
      }
    });
  });

  it('reports not ready when MongoDB becomes unavailable', async () => {
    await disconnectDatabase();

    const response = await request(app).get('/api/v1/health/ready');

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      success: false,
      data: {
        status: 'not_ready',
        dependencies: { mongodb: 'disconnected', redis: 'connected' }
      }
    });
  });
});

describe('connection failure handling', () => {
  it('rejects MongoDB connections to an unavailable server', async () => {
    const client = new MongoClient('mongodb://127.0.0.1:1/oibsip_failure?serverSelectionTimeoutMS=500', {
      serverSelectionTimeoutMS: 500
    });

    await expect(client.connect()).rejects.toThrow();
    await client.close().catch(() => undefined);
  });

  it('rejects Redis connections to an unavailable server and stops retrying', async () => {
    let retryCount = 0;
    const client = new Redis('redis://127.0.0.1:6399', {
      lazyConnect: true,
      connectTimeout: 500,
      maxRetriesPerRequest: null,
      retryStrategy: (times) => {
        retryCount += 1;
        return Math.min(times * 100, 1_000);
      }
    });
    client.on('error', () => undefined);

    await expect(client.connect()).rejects.toThrow();
    expect(client.status).not.toBe('ready');

    client.disconnect();
    const retriesAtDisconnect = retryCount;
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(retryCount).toBe(retriesAtDisconnect);
    expect(client.status).not.toBe('ready');
  });

  it('keeps the integration test pointed at an isolated database and Redis database', () => {
    expect(mongoTestDatabaseNameForTest()).toMatch(/^oibsip_pizza_it_/);
    expect(requireEnv('INTEGRATION_REDIS_DB')).toBe('15');
  });
});

function mongoTestDatabaseNameForTest(): string {
  return new URL(requireEnv('MONGODB_URI')).pathname.replace(/^\//, '');
}

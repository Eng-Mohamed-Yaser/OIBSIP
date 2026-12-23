import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from 'pino';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

const bull = vi.hoisted(() => {
  const queueAdd = vi.fn();
  const workers: Array<{
    name: string;
    processor: (job: unknown) => Promise<void>;
    options: unknown;
    handlers: Map<string, (...args: unknown[]) => void>;
    waitUntilReady: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  }> = [];

  let waitUntilReadyImpl: () => Promise<void> = async () => undefined;

  const setWaitUntilReady = (impl: () => Promise<void>) => {
    waitUntilReadyImpl = impl;
  };

  const Queue = vi.fn(function (name: string) {
    return { name, add: queueAdd };
  });

  const Worker = vi.fn(function (
    name: string,
    processor: (job: unknown) => Promise<void>,
    options: unknown
  ) {
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const instance = {
      name,
      processor,
      options,
      handlers,
      on(event: string, handler: (...args: unknown[]) => void) {
        handlers.set(event, handler);
        return instance;
      },
      waitUntilReady: vi.fn(() => waitUntilReadyImpl()),
      close: vi.fn(async () => undefined)
    };
    workers.push(instance);
    return instance;
  });

  return { queueAdd, workers, Queue, Worker, setWaitUntilReady };
});

vi.mock('bullmq', () => ({ Queue: bull.Queue, Worker: bull.Worker }));

import { BullMqOutboxJobQueue } from './outbox-job-queue.js';

function logger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn()
  } as unknown as Logger;
}

function createQueue(options: {
  status?: string;
  enqueueTimeoutMs?: number;
} = {}) {
  const queue = { name: 'outbox-processing', add: bull.queueAdd } as unknown as Queue;
  const connection = { status: options.status ?? 'ready' } as unknown as Redis;
  const log = logger();
  const jobQueue = new BullMqOutboxJobQueue({
    queue,
    connection,
    logger: log,
    ...(options.enqueueTimeoutMs === undefined
      ? {}
      : { enqueueTimeoutMs: options.enqueueTimeoutMs })
  });
  return { jobQueue, log, connection };
}

describe('BullMqOutboxJobQueue', () => {
  beforeEach(() => {
    bull.queueAdd.mockReset();
    bull.workers.length = 0;
    bull.setWaitUntilReady(async () => undefined);
  });

  it('validates timeout and reports Redis availability from the connection status', () => {
    expect(() => createQueue({ enqueueTimeoutMs: 0 })).toThrow(RangeError);
    expect(createQueue({ status: 'ready' }).jobQueue.isAvailable()).toBe(true);
    expect(createQueue({ status: 'reconnecting' }).jobQueue.isAvailable()).toBe(false);
  });

  it('enqueues the approved valid payload with event-only data and attempts: 1 removal options', async () => {
    bull.queueAdd.mockResolvedValue({ id: 'job' });
    const eventId = new Types.ObjectId();
    const { jobQueue } = createQueue();

    await jobQueue.enqueue(eventId);

    expect(bull.queueAdd).toHaveBeenCalledTimes(1);
    expect(bull.queueAdd).toHaveBeenCalledWith(
      'process-outbox-event',
      { eventId: eventId.toString() },
      {
        jobId: eventId.toString(),
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true
      }
    );
  });

  it('rejects malformed or invalid event ids before publishing', async () => {
    const { jobQueue } = createQueue();
    await expect(
      jobQueue.enqueue('not-an-object-id' as unknown as Types.ObjectId)
    ).rejects.toThrow(RangeError);
    await expect(
      jobQueue.enqueue({ toString: () => 'invalid' } as unknown as Types.ObjectId)
    ).rejects.toThrow(RangeError);
    expect(bull.queueAdd).not.toHaveBeenCalled();
  });

  it('leaves the event pending when Redis is unavailable', async () => {
    const { jobQueue } = createQueue({ status: 'disconnected' });
    const eventId = new Types.ObjectId();

    await expect(jobQueue.enqueue(eventId)).rejects.toThrow(
      'Redis is unavailable; outbox event remains pending in MongoDB'
    );
    expect(bull.queueAdd).not.toHaveBeenCalled();
  });

  it('rejects an enqueue that exceeds the configured timeout', async () => {
    bull.queueAdd.mockReturnValue(new Promise(() => undefined));
    const { jobQueue } = createQueue({ enqueueTimeoutMs: 10 });

    await expect(jobQueue.enqueue(new Types.ObjectId())).rejects.toThrow(
      'Timed out publishing outbox job to BullMQ'
    );
  });

  it('propagates queue add failures', async () => {
    const failure = new Error('Redis connection lost');
    bull.queueAdd.mockRejectedValue(failure);
    const { jobQueue } = createQueue();

    await expect(jobQueue.enqueue(new Types.ObjectId())).rejects.toBe(failure);
  });

  it('preserves duplicate-enqueue handoff behavior by reusing the same job id', async () => {
    const jobs = new Map<string, { data: unknown; options: unknown }>();
    bull.queueAdd.mockImplementation(
      async (_name: string, data: { eventId: string }, options: { jobId: string }) => {
        if (jobs.has(options.jobId)) return jobs.get(options.jobId);
        const created = { data, options };
        jobs.set(options.jobId, created);
        return created;
      }
    );
    const eventId = new Types.ObjectId();
    const { jobQueue } = createQueue();

    await jobQueue.enqueue(eventId);
    await jobQueue.enqueue(eventId);

    expect(bull.queueAdd).toHaveBeenCalledTimes(2);
    expect(jobs.size).toBe(1);
    expect(jobs.get(eventId.toString())).toMatchObject({
      data: { eventId: eventId.toString() },
      options: {
        jobId: eventId.toString(),
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true
      }
    });
  });

  it('starts a consumer, invokes the handler with a parsed event id, and rejects malformed job data', async () => {
    const handler = vi.fn(async () => undefined);
    const { jobQueue } = createQueue();

    await jobQueue.start(handler);
    await jobQueue.start(handler);

    expect(bull.workers).toHaveLength(1);
    const worker = bull.workers[0]!;
    expect(worker.name).toBe('outbox-processing');
    expect(worker.options).toEqual({ connection: expect.objectContaining({ status: 'ready' }), concurrency: 1 });
    expect(worker.waitUntilReady).toHaveBeenCalledTimes(1);

    const validId = new Types.ObjectId();
    await worker.processor({ data: { eventId: validId.toString() } });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(validId);

    for (const [job, message] of [
      [{ data: null }, 'Outbox BullMQ job data must be an object'],
      [{ data: [] }, 'Outbox BullMQ job data must be an object'],
      [{ data: { eventId: 123 } }, 'Outbox BullMQ job is missing a valid eventId'],
      [{ data: { eventId: 'not-valid' } }, 'Outbox BullMQ job is missing a valid eventId'],
      [{ data: {} }, 'Outbox BullMQ job is missing a valid eventId']
    ] as const) {
      await expect(worker.processor(job)).rejects.toThrow(message);
    }
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('propagates handler rejection so BullMQ records the job failure', async () => {
    const handler = vi.fn(async () => {
      throw new Error('handler failed');
    });
    const { jobQueue } = createQueue();
    await jobQueue.start(handler);
    const worker = bull.workers[0]!;

    await expect(
      worker.processor({ data: { eventId: new Types.ObjectId().toString() } })
    ).rejects.toThrow('handler failed');
  });

  it('logs consumer and failed-job errors safely', async () => {
    const { jobQueue, log } = createQueue();
    await jobQueue.start(async () => undefined);
    const worker = bull.workers[0]!;

    const consumerHandler = worker.handlers.get('error');
    const failedHandler = worker.handlers.get('failed');
    expect(consumerHandler).toBeDefined();
    expect(failedHandler).toBeDefined();

    const consumerError = new Error('consumer unavailable');
    consumerHandler?.(consumerError);
    expect(log.error).toHaveBeenCalledWith(
      { err: consumerError },
      'Outbox BullMQ consumer error'
    );

    const jobError = new Error('job failed');
    failedHandler?.({ id: 'event-job-id' }, jobError);
    expect(log.error).toHaveBeenCalledWith(
      { jobId: 'event-job-id', err: jobError },
      'Outbox BullMQ job failed unexpectedly; MongoDB recovery will reclaim the event'
    );
  });

  it('coalesces concurrent start calls into a single Worker startup', async () => {
    let resolveReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    bull.setWaitUntilReady(() => ready);
    const { jobQueue } = createQueue();
    const handler = vi.fn(async () => undefined);

    const firstStart = jobQueue.start(handler);
    const secondStart = jobQueue.start(handler);
    expect(bull.workers).toHaveLength(1);

    resolveReady();
    await Promise.all([firstStart, secondStart]);
    await jobQueue.start(handler);

    expect(bull.workers).toHaveLength(1);
    expect(bull.workers[0]!.waitUntilReady).toHaveBeenCalledTimes(1);
  });

  it('closes the Worker and cleans up when startup readiness fails, allowing a successful retry', async () => {
    const startupError = new Error('Redis not ready');
    let readinessCalls = 0;
    bull.setWaitUntilReady(async () => {
      readinessCalls += 1;
      if (readinessCalls === 1) throw startupError;
    });
    const { jobQueue } = createQueue();
    const handler = vi.fn(async () => undefined);

    await expect(jobQueue.start(handler)).rejects.toBe(startupError);
    expect(bull.workers).toHaveLength(1);
    expect(bull.workers[0]!.close).toHaveBeenCalledTimes(1);

    await jobQueue.stop();
    expect(bull.workers[0]!.close).toHaveBeenCalledTimes(1);

    await jobQueue.start(handler);
    expect(bull.workers).toHaveLength(2);
    expect(bull.workers[1]!.waitUntilReady).toHaveBeenCalledTimes(1);
    expect(bull.workers[1]!.close).not.toHaveBeenCalled();

    await jobQueue.stop();
    expect(bull.workers[1]!.close).toHaveBeenCalledTimes(1);
  });

  it('stops the consumer and releases resources exactly once, allowing a clean restart', async () => {
    const { jobQueue } = createQueue();
    await jobQueue.start(async () => undefined);
    const first = bull.workers[0]!;

    await jobQueue.stop();
    expect(first.close).toHaveBeenCalledTimes(1);

    await jobQueue.stop();
    expect(first.close).toHaveBeenCalledTimes(1);

    await jobQueue.start(async () => undefined);
    expect(bull.workers).toHaveLength(2);
    expect(bull.workers[1]!.waitUntilReady).toHaveBeenCalledTimes(1);
  });
});

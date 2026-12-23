import { Types } from 'mongoose';
import type { Logger } from 'pino';
import { Queue, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';

export interface OutboxJobQueue {
  isAvailable(): boolean;
  enqueue(eventId: Types.ObjectId): Promise<void>;
  start(handler: (eventId: Types.ObjectId) => Promise<void>): Promise<void>;
  stop(): Promise<void>;
}

interface BullMqOutboxJobQueueOptions {
  queue: Queue;
  connection: Redis;
  logger: Logger;
  enqueueTimeoutMs?: number | undefined;
}

function parseEventId(job: Job): Types.ObjectId {
  const data = job.data as unknown;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error('Outbox BullMQ job data must be an object');
  }
  const eventId = (data as Record<string, unknown>).eventId;
  if (typeof eventId !== 'string' || !Types.ObjectId.isValid(eventId)) {
    throw new Error('Outbox BullMQ job is missing a valid eventId');
  }
  return new Types.ObjectId(eventId);
}

// BullMQ is the approved execution/scheduling handoff between the Outbox Worker and the
// Background Processor. MongoDB remains the durable source of truth: jobs carry only an event id,
// the processor claims atomically from MongoDB, and BullMQ retries/backoff are intentionally
// disabled so C6 remains the single retry policy.
export class BullMqOutboxJobQueue implements OutboxJobQueue {
  private readonly queue: Queue;
  private readonly connection: Redis;
  private readonly logger: Logger;
  private readonly enqueueTimeoutMs: number;
  private consumer: Worker | null = null;
  private starting: Promise<void> | null = null;

  constructor(options: BullMqOutboxJobQueueOptions) {
    this.queue = options.queue;
    this.connection = options.connection;
    this.logger = options.logger;
    this.enqueueTimeoutMs = options.enqueueTimeoutMs ?? 5_000;
    if (!Number.isInteger(this.enqueueTimeoutMs) || this.enqueueTimeoutMs <= 0) {
      throw new RangeError('Outbox enqueue timeout must be a positive integer');
    }
  }

  isAvailable(): boolean {
    return this.connection.status === 'ready';
  }

  async enqueue(eventId: Types.ObjectId): Promise<void> {
    if (!Types.ObjectId.isValid(eventId)) {
      throw new RangeError('Outbox event id must be a valid ObjectId');
    }
    if (!this.isAvailable()) {
      throw new Error('Redis is unavailable; outbox event remains pending in MongoDB');
    }
    const addPromise = this.queue.add(
      'process-outbox-event',
      { eventId: eventId.toString() },
      {
        jobId: eventId.toString(),
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true
      }
    );
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Timed out publishing outbox job to BullMQ'));
      }, this.enqueueTimeoutMs);
      timer.unref();
    });
    try {
      await Promise.race([addPromise, timeout]);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  async start(handler: (eventId: Types.ObjectId) => Promise<void>): Promise<void> {
    if (this.consumer) return;
    if (this.starting) {
      await this.starting;
      return;
    }
    const starting = this.startConsumer(handler);
    this.starting = starting;
    try {
      await starting;
    } finally {
      if (this.starting === starting) this.starting = null;
    }
  }

  private async startConsumer(handler: (eventId: Types.ObjectId) => Promise<void>): Promise<void> {
    const consumer = new Worker(
      this.queue.name,
      async (job) => {
        await handler(parseEventId(job));
      },
      {
        connection: this.connection,
        concurrency: 1
      }
    );
    consumer.on('error', (error: Error) => {
      this.logger.error({ err: error }, 'Outbox BullMQ consumer error');
    });
    consumer.on('failed', (job, error: Error) => {
      this.logger.error(
        { jobId: job?.id, err: error },
        'Outbox BullMQ job failed unexpectedly; MongoDB recovery will reclaim the event'
      );
    });
    try {
      await consumer.waitUntilReady();
    } catch (error) {
      try {
        await consumer.close();
      } catch {
        // Preserve the original startup failure; cleanup failures are not actionable here.
      }
      throw error;
    }
    this.consumer = consumer;
  }

  async stop(): Promise<void> {
    if (!this.consumer) return;
    const consumer = this.consumer;
    this.consumer = null;
    await consumer.close();
  }
}

import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './infrastructure/database/connect.js';
import { closeQueues, getQueues } from './infrastructure/queues/index.js';
import { connectRedis, disconnectRedis, redis } from './infrastructure/redis/client.js';
import { createResendTransport } from './modules/email/resend.client.js';
import { createNotificationDeliveryService } from './modules/notification/services/notification-delivery.service.js';
import { OutboxWorker } from './modules/outbox/worker/outbox.worker.js';
import { BullMqOutboxJobQueue } from './modules/outbox/worker/outbox-job-queue.js';

let worker: OutboxWorker | null = null;
let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Outbox worker shutdown signal received');
  try {
    if (worker) {
      await worker.stop();
      worker = null;
    }
    await closeQueues();
    await disconnectRedis();
    await disconnectDatabase();
    process.exit(0);
  } catch (shutdownError) {
    logger.error({ err: shutdownError }, 'Outbox worker graceful shutdown failed');
    process.exit(1);
  }
}

process.on('SIGINT', (signal) => void shutdown(signal));
process.on('SIGTERM', (signal) => void shutdown(signal));

async function startWorker(): Promise<OutboxWorker> {
  if (env.OUTBOX_PROCESSING_LEASE_MS === undefined) {
    throw new Error('OUTBOX_PROCESSING_LEASE_MS must be configured before starting the outbox worker');
  }
  if (env.EMAIL_PROVIDER !== 'resend' || !env.RESEND_API_KEY || !env.EMAIL_FROM) {
    throw new Error('EMAIL_PROVIDER=resend with RESEND_API_KEY and EMAIL_FROM is required for the outbox worker');
  }

  await connectDatabase();
  await connectRedis();
  const queues = getQueues();
  const jobQueue = new BullMqOutboxJobQueue({
    queue: queues.outbox,
    connection: redis,
    logger
  });
  const transport = createResendTransport({
    apiKey: env.RESEND_API_KEY,
    timeoutMs: env.EMAIL_HTTP_TIMEOUT_MS
  });
  const notificationService = createNotificationDeliveryService({
    transport,
    from: env.EMAIL_FROM
  });
  const startedWorker = new OutboxWorker({
    leaseDurationMs: env.OUTBOX_PROCESSING_LEASE_MS,
    pollIntervalMs: env.OUTBOX_WORKER_POLL_INTERVAL_MS,
    batchSize: env.OUTBOX_WORKER_BATCH_SIZE,
    maintenanceIntervalMs: env.OUTBOX_RETENTION_CLEANUP_INTERVAL_MS,
    handler: notificationService,
    jobQueue
  });
  await startedWorker.start();
  logger.info(
    {
      leaseDurationMs: env.OUTBOX_PROCESSING_LEASE_MS,
      pollIntervalMs: env.OUTBOX_WORKER_POLL_INTERVAL_MS,
      batchSize: env.OUTBOX_WORKER_BATCH_SIZE,
      queue: queues.outbox.name
    },
    'Outbox worker started'
  );
  return startedWorker;
}

startWorker()
  .then((startedWorker) => {
    if (shuttingDown) {
      void startedWorker
        .stop()
        .then(() => closeQueues())
        .then(() => disconnectRedis())
        .then(() => disconnectDatabase())
        .finally(() => process.exit(0));
      return;
    }
    worker = startedWorker;
  })
  .catch(async (error: unknown) => {
    logger.fatal({ err: error }, 'Outbox worker startup failed');
    await closeQueues().catch(() => undefined);
    await disconnectRedis().catch(() => undefined);
    await disconnectDatabase().catch(() => undefined);
    process.exit(1);
  });

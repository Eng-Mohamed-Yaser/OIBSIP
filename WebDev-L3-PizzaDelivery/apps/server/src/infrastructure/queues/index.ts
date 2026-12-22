import { Queue } from 'bullmq';
import { redis } from '../redis/client.js';

// Queue names are centralized to prevent accidental naming drift between producers and workers.
export const queueNames = {
  notifications: 'notifications',
  emails: 'emails',
  outbox: 'outbox-processing'
} as const;

export interface Queues {
  notifications: Queue;
  emails: Queue;
  outbox: Queue;
}

let queues: Queues | null = null;

// Created lazily so importing infrastructure modules does not open Redis connections before startup connects.
export function getQueues(): Queues {
  if (!queues) {
    queues = {
      notifications: new Queue(queueNames.notifications, { connection: redis }),
      emails: new Queue(queueNames.emails, { connection: redis }),
      outbox: new Queue(queueNames.outbox, { connection: redis })
    };
  }
  return queues;
}

export async function closeQueues(): Promise<void> {
  if (!queues) return;
  const currentQueues = queues;
  queues = null;
  await Promise.all([currentQueues.notifications.close(), currentQueues.emails.close(), currentQueues.outbox.close()]);
}

import { logger as defaultLogger } from '../../../config/logger.js';
import type { Types } from 'mongoose';
import type { Logger } from 'pino';
import {
  EmailTransportError
} from '../../../modules/email/resend.client.js';
import * as outboxRepository from '../repositories/outbox.repository.js';
import {
  OutboxClaimLostError,
  OutboxHandlerError,
  type OutboxHandlerFailureKind
} from '../errors/outbox-processing.error.js';
import type {
  OutboxClaimToken,
  OutboxDeliveryMetadata,
  OutboxEvent,
  OutboxEventHandler
} from '../types/outbox.types.js';
import { computeOutboxRetryDelayMs } from '../services/outbox-retry-policy.js';
import type { OutboxJobQueue } from './outbox-job-queue.js';

export interface OutboxWorkerOptions {
  leaseDurationMs: number;
  pollIntervalMs?: number | undefined;
  batchSize?: number | undefined;
  maintenanceIntervalMs?: number | undefined;
  now?: (() => Date) | undefined;
  random?: (() => number) | undefined;
  logger?: Logger | undefined;
  handler:
    | OutboxEventHandler
    | { handle: (context: { event: OutboxEvent; claim: OutboxClaimToken }) => Promise<unknown> };
  findDuePendingEvents?: typeof outboxRepository.findDuePendingEvents;
  claimOutboxEvent?: typeof outboxRepository.claimOutboxEvent;
  renewOutboxClaim?: typeof outboxRepository.renewOutboxClaim;
  completeOutboxEvent?: typeof outboxRepository.completeOutboxEvent;
  scheduleOutboxRetry?: typeof outboxRepository.scheduleOutboxRetry;
  failOutboxEvent?: typeof outboxRepository.failOutboxEvent;
  recoverExpiredClaims?: typeof outboxRepository.recoverExpiredClaims;
  deleteExpiredOutboxEvents?: typeof outboxRepository.deleteExpiredOutboxEvents;
  getOutboxOperationalStats?: typeof outboxRepository.getOutboxOperationalStats;
  enableLeaseHeartbeat?: boolean | undefined;
  jobQueue?: OutboxJobQueue | undefined;
}

interface NormalizedFailure {
  kind: OutboxHandlerFailureKind;
  code: string;
  retryAfterMs?: number | undefined;
  delivery?: OutboxDeliveryMetadata | undefined;
}

function normalizeFailure(error: unknown): NormalizedFailure {
  if (error instanceof OutboxHandlerError) {
    return {
      kind: error.kind,
      code: error.code,
      retryAfterMs: error.retryAfterMs,
      delivery: error.delivery
    };
  }
  if (error instanceof EmailTransportError) {
    return {
      kind: error.kind,
      code: error.code,
      retryAfterMs: error.retryAfterMs
    };
  }
  return { kind: 'transient', code: 'UNEXPECTED_HANDLER_ERROR' };
}

function terminalPrefix(kind: Exclude<OutboxHandlerFailureKind, 'transient'>): string {
  return kind === 'ambiguous' ? 'AMBIGUOUS_OUTCOME' : 'PERMANENT_ERROR';
}

function validatePositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer`);
  }
}

export class OutboxWorker {
  private readonly leaseDurationMs: number;
  private readonly pollIntervalMs: number;
  private readonly batchSize: number;
  private readonly maintenanceIntervalMs: number;
  private readonly now: () => Date;
  private readonly random: () => number;
  private readonly logger: Logger;
  private readonly handler: (context: {
    event: OutboxEvent;
    claim: OutboxClaimToken;
  }) => Promise<unknown>;
  private readonly findDuePendingEvents: typeof outboxRepository.findDuePendingEvents;
  private readonly claimOutboxEvent: typeof outboxRepository.claimOutboxEvent;
  private readonly renewOutboxClaim: typeof outboxRepository.renewOutboxClaim;
  private readonly completeOutboxEvent: typeof outboxRepository.completeOutboxEvent;
  private readonly scheduleOutboxRetry: typeof outboxRepository.scheduleOutboxRetry;
  private readonly failOutboxEvent: typeof outboxRepository.failOutboxEvent;
  private readonly recoverExpiredClaims: typeof outboxRepository.recoverExpiredClaims;
  private readonly deleteExpiredOutboxEvents: typeof outboxRepository.deleteExpiredOutboxEvents;
  private readonly getOutboxOperationalStats: typeof outboxRepository.getOutboxOperationalStats;
  private readonly enableLeaseHeartbeat: boolean;
  private readonly jobQueue: OutboxJobQueue | null;

  private stopped = true;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private activeRun: Promise<void> | null = null;
  private lastMaintenanceAt: number | null = null;
  private maintenancePromise: Promise<void> | null = null;

  constructor(options: OutboxWorkerOptions) {
    this.leaseDurationMs = options.leaseDurationMs;
    this.pollIntervalMs = options.pollIntervalMs ?? 1_000;
    this.batchSize = options.batchSize ?? 20;
    this.maintenanceIntervalMs = options.maintenanceIntervalMs ?? 60 * 60 * 1000;
    validatePositiveInteger('Outbox lease duration (ms)', this.leaseDurationMs);
    validatePositiveInteger('Outbox poll interval (ms)', this.pollIntervalMs);
    validatePositiveInteger('Outbox batch size', this.batchSize);
    validatePositiveInteger('Outbox maintenance interval (ms)', this.maintenanceIntervalMs);

    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
    this.logger = options.logger ?? defaultLogger;
    const handlerOption = options.handler;
    this.handler =
      typeof handlerOption === 'function'
        ? handlerOption
        : (context) => handlerOption.handle(context);
    this.findDuePendingEvents =
      options.findDuePendingEvents ?? outboxRepository.findDuePendingEvents;
    this.claimOutboxEvent = options.claimOutboxEvent ?? outboxRepository.claimOutboxEvent;
    this.renewOutboxClaim = options.renewOutboxClaim ?? outboxRepository.renewOutboxClaim;
    this.completeOutboxEvent = options.completeOutboxEvent ?? outboxRepository.completeOutboxEvent;
    this.scheduleOutboxRetry =
      options.scheduleOutboxRetry ?? outboxRepository.scheduleOutboxRetry;
    this.failOutboxEvent = options.failOutboxEvent ?? outboxRepository.failOutboxEvent;
    this.recoverExpiredClaims =
      options.recoverExpiredClaims ?? outboxRepository.recoverExpiredClaims;
    this.deleteExpiredOutboxEvents =
      options.deleteExpiredOutboxEvents ?? outboxRepository.deleteExpiredOutboxEvents;
    this.getOutboxOperationalStats =
      options.getOutboxOperationalStats ?? outboxRepository.getOutboxOperationalStats;
    this.enableLeaseHeartbeat = options.enableLeaseHeartbeat ?? true;
    this.jobQueue = options.jobQueue ?? null;
  }

  async start(): Promise<void> {
    if (!this.stopped) return;
    this.stopped = false;
    if (this.jobQueue) {
      await this.jobQueue.start(async (eventId) => {
        await this.processEventById(eventId);
      });
    }
    await this.runMaintenance().catch((error: unknown) => {
      this.logger.error({ err: error }, 'Outbox worker initial maintenance failed');
    });
    this.scheduleNext(0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.jobQueue) {
      await this.jobQueue.stop().catch((error: unknown) => {
        this.logger.warn({ err: error }, 'Outbox queue consumer shutdown failed');
      });
    }
    if (this.activeRun !== null) {
      await this.activeRun.catch(() => undefined);
    }
    if (this.maintenancePromise !== null) {
      await this.maintenancePromise.catch(() => undefined);
    }
  }

  private scheduleNext(delayMs: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      void this.runOnce()
        .catch((error: unknown) => {
          this.logger.error({ err: error }, 'Outbox worker tick failed');
        })
        .finally(() => {
          this.scheduleNext(this.pollIntervalMs);
        });
    }, delayMs);
    this.timer.unref();
  }

  // Processes one durable maintenance pass: recover expired claims, delete only retention-eligible
  // records, and log safe operational statistics.
  async runMaintenance(): Promise<void> {
    const now = this.now();
    const current = (async () => {
      const recovered = await this.recoverExpiredClaims({
        now,
        leaseDurationMs: this.leaseDurationMs,
        limit: this.batchSize,
        random: this.random
      });
      if (recovered.length > 0) {
        this.logger.warn(
          {
            recoveredCount: recovered.length,
            terminalFailedCount: recovered.filter((event) => event.status === 'failed').length
          },
          'Outbox expired claims recovered'
        );
      }
      const deleted = await this.deleteExpiredOutboxEvents(now);
      if (deleted.deletedProcessed > 0 || deleted.deletedFailed > 0) {
        this.logger.info(deleted, 'Outbox retention cleanup completed');
      }
      const stats = await this.getOutboxOperationalStats(now);
      this.logger.info(
        {
          statusCounts: stats.statusCounts,
          total: stats.total,
          ambiguousFailedCount: stats.ambiguousFailedCount,
          oldestPendingAgeMs: stats.oldestPendingAgeMs
        },
        'Outbox operational statistics'
      );
      this.lastMaintenanceAt = now.getTime();
    })();
    this.maintenancePromise = current;
    try {
      await current;
    } finally {
      if (this.maintenancePromise === current) this.maintenancePromise = null;
    }
  }

  // Processes a single bounded batch of due events. Exposed for tests and graceful manual runs.
  async runOnce(): Promise<void> {
    if (this.activeRun !== null) return this.activeRun;
    const run = this.executeOnce().finally(() => {
      if (this.activeRun === run) this.activeRun = null;
    });
    this.activeRun = run;
    return run;
  }

  private async executeOnce(): Promise<void> {
    const now = this.now();
    const recovered = await this.recoverExpiredClaims({
      now,
      leaseDurationMs: this.leaseDurationMs,
      limit: this.batchSize,
      random: this.random
    });
    if (recovered.length > 0) {
      this.logger.warn(
        {
          recoveredCount: recovered.length,
          terminalFailedCount: recovered.filter((event) => event.status === 'failed').length
        },
        'Outbox expired claims recovered'
      );
    }

    const dueEvents = await this.findDuePendingEvents(now, this.batchSize);
    if (this.jobQueue) {
      // Durable dispatch: publish only event ids and leave the event pending until the BullMQ
      // consumer atomically claims it. Failed enqueues are logged and retried by later polls
      // because the event remains pending in MongoDB; no event is lost during a Redis outage.
      for (const event of dueEvents) {
        try {
          await this.jobQueue.enqueue(event._id);
        } catch (error) {
          this.logger.warn(
            { eventId: event._id.toString(), err: error },
            'Outbox event could not be published to BullMQ; left pending for reconstruction'
          );
        }
      }
    } else {
      for (const event of dueEvents) {
        const claimed = await this.claimOutboxEvent(event._id, this.now());
        if (!claimed) continue;
        await this.processClaimed(claimed);
      }
    }

    if (
      this.lastMaintenanceAt === null ||
      now.getTime() - this.lastMaintenanceAt >= this.maintenanceIntervalMs
    ) {
      await this.runMaintenance();
    }
  }

  // Background Processor entry point for a BullMQ job. Claiming is atomic in MongoDB, so
  // duplicate/reconstructed jobs are safe and a job for a not-yet-due or already-claimed event
  // becomes a no-op.
  async processEventById(eventId: Types.ObjectId): Promise<void> {
    const claimed = await this.claimOutboxEvent(eventId, this.now());
    if (!claimed) return;
    await this.processClaimed(claimed);
  }

  private startLeaseHeartbeat(claim: OutboxClaimToken): {
    stop: () => Promise<boolean>;
  } {
    if (!this.enableLeaseHeartbeat) {
      return { stop: async () => false };
    }
    const interval = Math.max(50, Math.floor(this.leaseDurationMs / 3));
    let lost = false;
    let renewal: Promise<void> | null = null;
    const timer = setInterval(() => {
      if (renewal !== null || lost) return;
      renewal = this.renewOutboxClaim(claim, this.now())
        .then((updated) => {
          if (!updated) lost = true;
        })
        .catch((error: unknown) => {
          this.logger.warn({ err: error, eventId: claim.eventId.toString() }, 'Outbox lease renewal failed');
        })
        .finally(() => {
          renewal = null;
        });
    }, interval);
    timer.unref();
    return {
      stop: async () => {
        clearInterval(timer);
        if (renewal !== null) await renewal;
        return lost;
      }
    };
  }

  private async processClaimed(event: OutboxEvent): Promise<void> {
    const claim: OutboxClaimToken = { eventId: event._id, attempt: event.attempts };
    const heartbeat = this.startLeaseHeartbeat(claim);
    try {
      await this.handler({ event, claim });
      const lost = await heartbeat.stop();
      if (lost) {
        this.logger.warn(
          { eventId: event._id.toString(), eventType: event.eventType, attempts: event.attempts },
          'Outbox claim lost before completion; leaving event to current owner'
        );
        return;
      }
      const completed = await this.completeOutboxEvent(claim, this.now());
      if (!completed) {
        this.logger.warn(
          { eventId: event._id.toString(), eventType: event.eventType, attempts: event.attempts },
          'Outbox completion rejected by fencing check'
        );
        return;
      }
      this.logger.info(
        {
          eventId: event._id.toString(),
          eventType: event.eventType,
          attempts: event.attempts,
          outcome: 'processed'
        },
        'Outbox event processed'
      );
    } catch (error) {
      const lost = await heartbeat.stop();
      if (error instanceof OutboxClaimLostError || lost) {
        this.logger.warn(
          { eventId: event._id.toString(), eventType: event.eventType, attempts: event.attempts },
          'Outbox claim lost while handling event; state left untouched'
        );
        return;
      }
      await this.handleFailure(event, claim, normalizeFailure(error));
    }
  }

  private async handleFailure(
    event: OutboxEvent,
    claim: OutboxClaimToken,
    failure: NormalizedFailure
  ): Promise<void> {
    const now = this.now();
    const baseLog = {
      eventId: event._id.toString(),
      eventType: event.eventType,
      attempts: event.attempts,
      errorCode: failure.code
    };

    if (failure.kind === 'permanent') {
      const delivery = failure.delivery
        ? { ...failure.delivery, phase: 'failed' as const }
        : undefined;
      const failed = await this.failOutboxEvent(claim, {
        failedAt: now,
        lastError: `${terminalPrefix('permanent')}: ${failure.code}`,
        delivery
      });
      if (!failed) {
        this.logClaimLostOnFailureUpdate(baseLog);
        return;
      }
      this.logger.error({ ...baseLog, outcome: 'failed_permanent' }, 'Outbox event permanently failed');
      return;
    }

    if (failure.kind === 'ambiguous') {
      const delivery: OutboxDeliveryMetadata = {
        ...(failure.delivery ?? {}),
        phase: 'ambiguous',
        ambiguous: true
      };
      const failed = await this.failOutboxEvent(claim, {
        failedAt: now,
        lastError: `${terminalPrefix('ambiguous')}: ${failure.code}`,
        delivery
      });
      if (!failed) {
        this.logClaimLostOnFailureUpdate(baseLog);
        return;
      }
      this.logger.error(
        { ...baseLog, outcome: 'failed_ambiguous_manual_review' },
        'Outbox event has ambiguous delivery outcome and requires manual review'
      );
      return;
    }

    if (event.attempts >= event.maxAttempts) {
      const failed = await this.failOutboxEvent(claim, {
        failedAt: now,
        lastError: `RETRY_EXHAUSTED: ${failure.code} after ${event.attempts} attempts`,
        delivery: failure.delivery
      });
      if (!failed) {
        this.logClaimLostOnFailureUpdate(baseLog);
        return;
      }
      this.logger.error({ ...baseLog, outcome: 'failed_retry_exhausted' }, 'Outbox retries exhausted');
      return;
    }

    const delayMs = computeOutboxRetryDelayMs({
      nextAttemptNumber: event.attempts + 1,
      random: this.random,
      retryAfterMs: failure.retryAfterMs
    });
    const nextAttemptAt = new Date(now.getTime() + delayMs);
    const scheduled = await this.scheduleOutboxRetry(claim, {
      now,
      nextAttemptAt,
      lastError: `TRANSIENT_ERROR: ${failure.code}`,
      delivery: failure.delivery
    });
    if (!scheduled) {
      this.logClaimLostOnFailureUpdate(baseLog);
      return;
    }
    this.logger.warn(
      {
        ...baseLog,
        outcome: 'scheduled_retry',
        nextAttemptNumber: event.attempts + 1,
        nextAttemptAt: nextAttemptAt.toISOString()
      },
      'Outbox transient failure scheduled for retry'
    );
  }

  private logClaimLostOnFailureUpdate(baseLog: Record<string, unknown>): void {
    this.logger.warn(
      { ...baseLog, outcome: 'claim_lost_on_failure_update' },
      'Outbox claim lost before failure state could be persisted; current owner state left untouched'
    );
  }
}

export function createOutboxWorker(options: OutboxWorkerOptions): OutboxWorker {
  return new OutboxWorker(options);
}

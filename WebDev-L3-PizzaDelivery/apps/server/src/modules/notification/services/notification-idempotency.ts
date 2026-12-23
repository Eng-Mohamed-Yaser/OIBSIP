import { createHash } from 'node:crypto';

export interface NotificationIdempotencyKeyInput {
  eventIdentity: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  recipientIdentity: string;
  templateId: string;
  templateVersion: number;
}

// Durable, deterministic logical notification key. Uses SHA-256 so the stored key is compact and
// contains no recipient email address. The same logical notification always produces the same key,
// independent of retries, process restarts, or random provider message IDs.
export function buildNotificationIdempotencyKey(input: NotificationIdempotencyKeyInput): string {
  const canonical = JSON.stringify([
    input.eventIdentity,
    input.eventType,
    input.aggregateType,
    input.aggregateId,
    input.recipientIdentity,
    input.templateId,
    input.templateVersion
  ]);
  return `notif:v1:${createHash('sha256').update(canonical).digest('hex')}`;
}

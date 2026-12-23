import { randomBytes } from 'node:crypto';

// Human-readable unique order number. Exact format is not specified by approved docs; this is
// a technical implementation choice recorded in the phase decision register.
export function generateOrderNumber(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const day = String(now.getUTCDate()).padStart(2, '0');
  const random = randomBytes(6).toString('hex').toUpperCase();
  return `ORD-${year}${month}${day}-${random}`;
}

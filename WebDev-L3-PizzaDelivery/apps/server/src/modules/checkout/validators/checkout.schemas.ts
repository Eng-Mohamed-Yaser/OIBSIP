import { z } from 'zod';
import { Types } from 'mongoose';
import { deliveryAddressInputSchema } from '../../order/validators/order.schemas.js';

const objectIdSchema = z
  .string()
  .refine((value) => Types.ObjectId.isValid(value), 'Invalid ObjectId');

export const checkoutConfirmInputSchema = z
  .object({
    deliveryAddress: deliveryAddressInputSchema,
    expectedQuoteFingerprint: z
      .string()
      .regex(/^[0-9a-f]{64}$/, 'Quote fingerprint must be a lowercase SHA-256 hex digest'),
    // Client-scoped duplicate-submission key. Repeated confirmations with the same key return
    // the originally created order/payment attempt instead of creating a second order.
    idempotencyKey: z.string().trim().min(8).max(120)
  })
  .strict();

export const checkoutUserIdSchema = objectIdSchema;
export type CheckoutConfirmInput = z.infer<typeof checkoutConfirmInputSchema>;

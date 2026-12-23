import { z } from 'zod';
import { Types } from 'mongoose';
import {
  ORDER_PAYMENT_STATUSES,
  ORDER_STATUSES,
  ORDER_LIST_DEFAULT_LIMIT,
  ORDER_LIST_DEFAULT_PAGE,
  ORDER_LIST_MAX_LIMIT
} from '../types/order.types.js';

export const orderObjectIdSchema = z
  .string()
  .refine((value) => Types.ObjectId.isValid(value), 'Invalid ObjectId');

export const deliveryAddressInputSchema = z
  .object({
    recipientName: z.string().trim().min(2).max(120),
    phone: z
      .string()
      .trim()
      .min(8)
      .max(20)
      .regex(/^\+?[0-9][0-9\s-]*$/, 'Phone number must contain digits and optional leading +'),
    addressLine: z.string().trim().min(5).max(240),
    city: z.string().trim().min(2).max(100),
    additionalDetails: z.string().trim().max(500).optional()
  })
  .strict();

export const orderStatusUpdateInputSchema = z
  .object({
    status: z.enum(ORDER_STATUSES),
    note: z.string().trim().min(1).max(500).optional()
  })
  .strict();

export const customerOrderListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(ORDER_LIST_DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(ORDER_LIST_MAX_LIMIT)
      .default(ORDER_LIST_DEFAULT_LIMIT)
  })
  .strict();

export const adminOrderListQuerySchema = z
  .object({
    status: z.enum(ORDER_STATUSES).optional(),
    paymentStatus: z.enum(ORDER_PAYMENT_STATUSES).optional(),
    userId: orderObjectIdSchema.optional(),
    page: z.coerce.number().int().min(1).default(ORDER_LIST_DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(ORDER_LIST_MAX_LIMIT)
      .default(ORDER_LIST_DEFAULT_LIMIT)
  })
  .strict();

export type DeliveryAddressInput = z.infer<typeof deliveryAddressInputSchema>;
export type OrderStatusUpdateInput = z.infer<typeof orderStatusUpdateInputSchema>;
export type CustomerOrderListQuery = z.infer<typeof customerOrderListQuerySchema>;
export type AdminOrderListQuery = z.infer<typeof adminOrderListQuerySchema>;

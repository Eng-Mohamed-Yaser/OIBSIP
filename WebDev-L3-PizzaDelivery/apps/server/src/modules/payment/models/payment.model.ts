import { Schema, model, type HydratedDocument } from 'mongoose';
import {
  PAYMENT_CURRENCY,
  PAYMENT_PROVIDERS,
  PAYMENT_STATUSES
} from '../types/payment.types.js';
import type { Payment } from '../types/payment.types.js';

const paymentSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, required: true, ref: 'Order' },
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    provider: { type: String, required: true, enum: PAYMENT_PROVIDERS },
    providerOrderId: { type: String, trim: true, maxlength: 200 },
    providerPaymentId: { type: String, trim: true, maxlength: 200 },
    amount: {
      type: Number,
      required: true,
      validate: {
        validator: (value: number) => Number.isSafeInteger(value) && value >= 0,
        message: 'Payment amount must be a non-negative integer in EGP minor units'
      }
    },
    currency: { type: String, required: true, enum: [PAYMENT_CURRENCY], default: PAYMENT_CURRENCY },
    status: { type: String, required: true, enum: PAYMENT_STATUSES, default: 'created' },
    idempotencyKey: { type: String, required: true, trim: true, minlength: 1, maxlength: 200 },
    signatureVerifiedAt: { type: Date },
    failureReason: { type: String, trim: true, maxlength: 1000 },
    paidAt: { type: Date }
  },
  {
    timestamps: true,
    collection: 'payments',
    versionKey: false,
    strict: 'throw'
  }
);

paymentSchema.pre('validate', function validatePaymentRules() {
  if (this.status === 'captured' && !this.paidAt) {
    throw new Error('Captured payments require paidAt');
  }
});

paymentSchema.index({ orderId: 1, createdAt: -1 });
paymentSchema.index({ idempotencyKey: 1 }, { unique: true });
paymentSchema.index(
  { providerPaymentId: 1 },
  { unique: true, partialFilterExpression: { providerPaymentId: { $type: 'string' } } }
);
paymentSchema.index(
  { providerOrderId: 1 },
  { unique: true, partialFilterExpression: { providerOrderId: { $type: 'string' } } }
);

export type PaymentDocument = HydratedDocument<Payment>;
export const PaymentModel = model<Payment>('Payment', paymentSchema);
export { paymentSchema };

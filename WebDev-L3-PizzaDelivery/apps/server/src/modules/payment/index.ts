// Payment module domain and persistence (approved Group 4 database contract).
// The Payments HTTP API contract is Pending Owner Approval (docs/api/api-contract.md section 7);
// no routes are mounted for this module.
export { PaymentModel, paymentSchema } from './models/payment.model.js';
export type { PaymentDocument } from './models/payment.model.js';
export { WebhookEventModel, webhookEventSchema } from './models/webhook-event.model.js';
export type { WebhookEventDocument } from './models/webhook-event.model.js';
export { createPaymentService, PaymentService } from './services/payment.service.js';
export type {
  PaymentServiceDependencies,
  PaymentWorkflowResult,
  ProviderOrderResult,
  ReservationExpiryPolicy,
  WebhookProcessingResult
} from './services/payment.service.js';
export * as paymentRepository from './repositories/payment.repository.js';
export {
  DEFAULT_RAZORPAY_API_BASE_URL,
  computeRazorpayPaymentSignature,
  computeRazorpayWebhookSignature,
  createRazorpayClient,
  mapRazorpayPaymentStatus,
  parseRazorpayConfig,
  razorpayConfigSchema,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature
} from './services/razorpay.adapter.js';
export type {
  CreateRazorpayOrderInput,
  RazorpayClient,
  RazorpayConfig,
  RazorpayOrderResponse,
  RazorpayPaymentResponse
} from './services/razorpay.adapter.js';
export {
  PAYMENT_CURRENCY,
  PAYMENT_PROVIDERS,
  PAYMENT_STATUSES,
  WEBHOOK_PROCESSING_STATUSES
} from './types/payment.types.js';
export type {
  Payment,
  PaymentProvider,
  PaymentStatus,
  WebhookEvent,
  WebhookProcessingStatus
} from './types/payment.types.js';

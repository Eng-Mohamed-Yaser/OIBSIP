import { createHash } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import * as cartRepository from '../../cart/repositories/cart.repository.js';
import * as cartReferenceRepository from '../../cart/repositories/cart-reference.repository.js';
import {
  computeRequiredIngredientQuantities,
  priceCartItem
} from '../../cart/services/cart-pricing.js';
import { storedCartItemToRawCustomization } from '../../cart/services/cart.service.js';
import {
  createInventoryReservationService,
  type InventoryReservationService
} from '../../inventory/services/inventory-reservation.service.js';
import * as orderRepository from '../../order/repositories/order.repository.js';
import { generateOrderNumber } from '../../order/services/order-number.js';
import { toOrderResponse } from '../../order/services/order.service.js';
import { ORDER_CURRENCY, type OrderItemSnapshot, type OrderPricing } from '../../order/types/order.types.js';
import type { OrderDocument } from '../../order/models/order.model.js';
import * as paymentRepository from '../../payment/repositories/payment.repository.js';
import type { PaymentService } from '../../payment/services/payment.service.js';
import type { IngredientUnit } from '../../inventory/types/inventory.types.js';
import {
  CHECKOUT_DEFAULT_DELIVERY_FEE_MINOR_UNITS,
  CHECKOUT_DEFAULT_RESERVATION_TTL_MINUTES,
  CHECKOUT_QUOTE_VERSION,
  type CheckoutQuote,
  type CheckoutQuoteItem,
  type CheckoutResult
} from '../types/checkout.types.js';
import {
  checkoutConfirmInputSchema,
  checkoutUserIdSchema,
  type CheckoutConfirmInput
} from '../validators/checkout.schemas.js';

export interface CheckoutServiceDependencies {
  cartRepository: Pick<typeof cartRepository, 'findCartByUserId'>;
  referenceRepository: Pick<
    typeof cartReferenceRepository,
    'findProductById' | 'findCategoryById' | 'findRecipeVersion' | 'findIngredientsByIds'
  >;
  reservationService: Pick<InventoryReservationService, 'reserve'>;
  orderRepository: Pick<typeof orderRepository, 'createOrder' | 'findOrderById'>;
  paymentRepository: Pick<typeof paymentRepository, 'createPayment' | 'findPaymentByIdempotencyKey'>;
  paymentService: Pick<PaymentService, 'initiateProviderOrder' | 'failPayment'>;
  now?: (() => Date) | undefined;
  deliveryFeeMinorUnits?: number | undefined;
  reservationTtlMinutes?: number | undefined;
}

interface AuthoritativeQuote {
  quote: CheckoutQuote;
  orderItems: OrderItemSnapshot[];
  requirements: Array<{ ingredientId: Types.ObjectId; quantity: number; unit: IngredientUnit }>;
  pricing: OrderPricing;
}

function assertSafeMoney(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AppError(500, `${label} exceeds supported range`, 'CHECKOUT_PRICING_ERROR');
  }
  return value === 0 ? 0 : value;
}

function fingerprintQuote(quote: CheckoutQuote): string {
  const canonicalItems = quote.items
    .map((item) =>
      JSON.stringify({
        productId: item.productId,
        recipeId: item.recipeId,
        recipeVersion: item.recipeVersion,
        productName: item.productName,
        quantity: item.quantity,
        removedIngredientIds: [...item.removedIngredientIds].sort(),
        customization: [...item.customization]
          .sort((a, b) => a.ingredientId.localeCompare(b.ingredientId))
          .map((entry) => ({
            ingredientId: entry.ingredientId,
            name: entry.name,
            category: entry.category,
            quantity: entry.quantity,
            unit: entry.unit,
            unitPrice: entry.unitPrice,
            ...(entry.replacesIngredientId === undefined
              ? {}
              : { replacesIngredientId: entry.replacesIngredientId })
          })),
        unitPrice: item.unitPrice,
        lineTotal: item.lineTotal
      })
    )
    .sort();
  const canonical = JSON.stringify({
    version: quote.version,
    items: canonicalItems,
    pricing: quote.pricing
  });
  return createHash('sha256').update(canonical).digest('hex');
}

function parseUserId(raw: string): Types.ObjectId {
  const valid = checkoutUserIdSchema.parse(raw);
  return new Types.ObjectId(valid);
}

export class CheckoutService {
  constructor(private readonly dependencies: CheckoutServiceDependencies) {}

  private currentDate(): Date {
    return this.dependencies.now ? this.dependencies.now() : new Date();
  }

  private deliveryFee(): number {
    const fee =
      this.dependencies.deliveryFeeMinorUnits ?? CHECKOUT_DEFAULT_DELIVERY_FEE_MINOR_UNITS;
    if (!Number.isSafeInteger(fee) || fee < 0) {
      throw new AppError(500, 'Delivery fee configuration is invalid', 'CHECKOUT_CONFIG_INVALID');
    }
    return fee;
  }

  private reservationTtlMinutes(): number {
    const ttl =
      this.dependencies.reservationTtlMinutes ?? CHECKOUT_DEFAULT_RESERVATION_TTL_MINUTES;
    if (!Number.isSafeInteger(ttl) || ttl <= 0) {
      throw new AppError(500, 'Reservation TTL configuration is invalid', 'CHECKOUT_CONFIG_INVALID');
    }
    return ttl;
  }

  // Authoritative recalculation independent of cached cart prices (FR-06, database-design §8.1
  // steps 2-7). Never trusts stored unitPrice/lineTotal; recalculates using current catalog data
  // and validates product/category availability, active-recipe/version matches, customization
  // eligibility/units, and pricing. Ingredient stock availability is not checked here: it is
  // enforced atomically by the inventory reservation created during confirmation.
  private async buildAuthoritativeQuote(
    userId: Types.ObjectId
  ): Promise<AuthoritativeQuote> {
    const cart = await this.dependencies.cartRepository.findCartByUserId(userId);
    if (!cart || cart.items.length === 0) {
      throw new AppError(400, 'Cart is empty', 'CART_EMPTY');
    }
    const now = this.currentDate();
    const quoteItems: CheckoutQuoteItem[] = [];
    const orderItems: OrderItemSnapshot[] = [];
    const requirementMap = new Map<
      string,
      { ingredientId: Types.ObjectId; quantity: number; unit: IngredientUnit }
    >();
    let subtotal = 0;

    for (const cartItem of cart.items) {
      const product = await this.dependencies.referenceRepository.findProductById(
        cartItem.productId
      );
      if (!product) throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
      if (!product.isAvailable) {
        throw new AppError(409, 'Product is not available for purchase', 'PRODUCT_UNAVAILABLE');
      }
      const category = await this.dependencies.referenceRepository.findCategoryById(
        product.categoryId
      );
      if (!category || !category.isActive) {
        throw new AppError(409, 'Product is not available for purchase', 'PRODUCT_UNAVAILABLE');
      }
      if (!product.activeRecipeId || !product.activeRecipeId.equals(cartItem.recipeId)) {
        throw new AppError(
          409,
          'Product recipe changed; refresh the cart before checkout',
          'CART_ITEM_STALE'
        );
      }
      const recipe = await this.dependencies.referenceRepository.findRecipeVersion(
        cartItem.recipeId,
        cartItem.recipeVersion
      );
      if (!recipe) {
        throw new AppError(404, 'Recipe version not found', 'RECIPE_VERSION_NOT_FOUND');
      }
      if (!recipe.productId.equals(product._id)) {
        throw new AppError(
          409,
          'Recipe does not match the selected product; refresh the cart',
          'CART_ITEM_STALE'
        );
      }

      const rawCustomization = storedCartItemToRawCustomization(
        cartItem.customization
          ? {
              removedIngredientIds: [...cartItem.customization.removedIngredientIds],
              addedIngredients: cartItem.customization.addedIngredients.map((selection) => ({
                ingredientId: selection.ingredientId,
                quantity: selection.quantity,
                unit: selection.unit,
                pricingSnapshot: {
                  unitQuantity: selection.pricingSnapshot.unitQuantity,
                  unit: selection.pricingSnapshot.unit,
                  price: selection.pricingSnapshot.price
                },
                additionalPrice: selection.additionalPrice,
                ...(selection.replacesIngredientId == null
                  ? {}
                  : { replacesIngredientId: selection.replacesIngredientId })
              }))
            }
          : undefined
      );
      const ingredientIds = new Set<string>();
      for (const line of recipe.ingredients) ingredientIds.add(line.ingredientId.toString());
      for (const selection of rawCustomization?.addedIngredients ?? []) {
        ingredientIds.add(selection.ingredientId);
      }
      const ingredients = await this.dependencies.referenceRepository.findIngredientsByIds(
        [...ingredientIds].map((id) => new Types.ObjectId(id))
      );

      const priced = priceCartItem({
        product,
        recipe,
        ingredients,
        quantity: cartItem.quantity,
        customization: rawCustomization,
        now
      });

      const removedIngredientIds = (priced.customization?.removedIngredientIds ?? []).map((id) =>
        id.toString()
      );
      const customization: CheckoutQuoteItem['customization'] = [];
      const orderCustomization: OrderItemSnapshot['customization'] = [];
      for (const selection of priced.customization?.addedIngredients ?? []) {
        const ingredient = ingredients.get(selection.ingredientId.toString());
        if (!ingredient) {
          throw new AppError(409, 'Selected ingredient is unavailable', 'INGREDIENT_NOT_FOUND');
        }
        const entry = {
          ingredientId: selection.ingredientId.toString(),
          name: { en: ingredient.name.en, ar: ingredient.name.ar },
          category: ingredient.category,
          quantity: selection.quantity,
          unit: selection.unit,
          unitPrice: selection.additionalPrice,
          ...(selection.replacesIngredientId === undefined
            ? {}
            : { replacesIngredientId: selection.replacesIngredientId.toString() })
        };
        customization.push(entry);
        orderCustomization.push({
          ingredientId: selection.ingredientId,
          name: { en: ingredient.name.en, ar: ingredient.name.ar },
          category: ingredient.category,
          quantity: selection.quantity,
          unit: selection.unit,
          unitPrice: selection.additionalPrice
        });
      }

      const requirements = computeRequiredIngredientQuantities(
        recipe,
        priced.customization,
        cartItem.quantity
      );
      for (const requirement of requirements) {
        const key = requirement.ingredientId.toString();
        const existing = requirementMap.get(key);
        if (existing) {
          if (existing.unit !== requirement.unit) {
            throw new AppError(
              409,
              'Order contains conflicting units for one ingredient',
              'RECIPE_INGREDIENT_UNIT_MISMATCH'
            );
          }
          existing.quantity += requirement.quantity;
        } else {
          requirementMap.set(key, {
            ingredientId: requirement.ingredientId,
            quantity: requirement.quantity,
            unit: requirement.unit
          });
        }
      }

      subtotal = assertSafeMoney(subtotal + priced.lineTotal, 'Order subtotal');
      quoteItems.push({
        productId: product._id.toString(),
        recipeId: recipe._id.toString(),
        recipeVersion: recipe.version,
        productName: { en: product.name.en, ar: product.name.ar },
        quantity: cartItem.quantity,
        removedIngredientIds,
        customization,
        unitPrice: priced.unitPrice,
        lineTotal: priced.lineTotal
      });
      orderItems.push({
        productId: product._id,
        recipeId: recipe._id,
        recipeVersion: recipe.version,
        productName: { en: product.name.en, ar: product.name.ar },
        customization: orderCustomization,
        unitPrice: priced.unitPrice,
        quantity: cartItem.quantity,
        lineTotal: priced.lineTotal
      });
    }

    const deliveryFee = this.deliveryFee();
    const total = assertSafeMoney(subtotal + deliveryFee, 'Order total');
    const pricing: OrderPricing = {
      subtotal,
      discount: 0,
      deliveryFee,
      total,
      currency: ORDER_CURRENCY
    };
    const quoteWithoutFingerprint: CheckoutQuote = {
      version: CHECKOUT_QUOTE_VERSION,
      items: quoteItems,
      pricing,
      fingerprint: ''
    };
    const quote: CheckoutQuote = {
      ...quoteWithoutFingerprint,
      fingerprint: fingerprintQuote(quoteWithoutFingerprint)
    };
    return {
      quote,
      orderItems,
      requirements: [...requirementMap.values()].sort((a, b) =>
        a.ingredientId.toString().localeCompare(b.ingredientId.toString())
      ),
      pricing
    };
  }

  async quoteCheckout(rawUserId: string): Promise<CheckoutQuote> {
    const userId = parseUserId(rawUserId);
    const { quote } = await this.buildAuthoritativeQuote(userId);
    return quote;
  }

  // Checkout confirmation: recalculates the authoritative quote, requires the customer to have
  // confirmed the current fingerprint (otherwise CHECKOUT_QUOTE_CHANGED), then atomically creates
  // the order snapshot, inventory reservation, and initial payment attempt in one transaction.
  // Provider order creation happens after commit; a provider failure releases the reservation.
  async confirmCheckout(rawUserId: string, rawInput: unknown): Promise<CheckoutResult> {
    const userId = parseUserId(rawUserId);
    const input: CheckoutConfirmInput = checkoutConfirmInputSchema.parse(rawInput);
    const paymentKey = `checkout:${userId.toString()}:${input.idempotencyKey}`;
    const existing = await this.dependencies.paymentRepository.findPaymentByIdempotencyKey(
      paymentKey
    );
    if (existing) {
      if (!existing.userId.equals(userId)) {
        throw new AppError(409, 'Idempotency key was used for another checkout', 'CHECKOUT_IDEMPOTENCY_CONFLICT');
      }
      const existingOrder = await this.dependencies.orderRepository.findOrderById(
        existing.orderId
      );
      if (!existingOrder) throw new AppError(409, 'Existing checkout order not found', 'ORDER_NOT_FOUND');
      return {
        order: toOrderResponse(existingOrder),
        paymentId: existing._id.toString(),
        ...(existing.providerOrderId === undefined
          ? {}
          : { providerOrderId: existing.providerOrderId })
      };
    }

    const authoritative = await this.buildAuthoritativeQuote(userId);
    if (authoritative.quote.fingerprint !== input.expectedQuoteFingerprint) {
      throw new AppError(
        409,
        'Checkout quote changed; review the refreshed quote before confirming',
        'CHECKOUT_QUOTE_CHANGED'
      );
    }
    const now = this.currentDate();
    const expiresAt = new Date(now.getTime() + this.reservationTtlMinutes() * 60 * 1000);
    const deliveryAddress = {
      recipientName: input.deliveryAddress.recipientName,
      phone: input.deliveryAddress.phone,
      addressLine: input.deliveryAddress.addressLine,
      city: input.deliveryAddress.city,
      ...(input.deliveryAddress.additionalDetails === undefined
        ? {}
        : { additionalDetails: input.deliveryAddress.additionalDetails })
    };

    let orderDocument: OrderDocument | undefined;
    let paymentId: Types.ObjectId | undefined;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const createdOrder = await this.dependencies.orderRepository.createOrder(
          {
            orderNumber: generateOrderNumber(now),
            userId,
            items: authoritative.orderItems,
            pricing: authoritative.pricing,
            deliveryAddress,
            status: 'order_received',
            paymentStatus: 'pending',
            statusHistory: [
              {
                status: 'order_received',
                changedAt: now,
                changedBy: userId,
                note: 'Order placed'
              }
            ]
          },
          session
        );
        await this.dependencies.reservationService.reserve(
          {
            orderId: createdOrder._id,
            userId,
            ingredients: authoritative.requirements,
            expiresAt
          },
          session
        );
        const payment = await this.dependencies.paymentRepository.createPayment(
          {
            orderId: createdOrder._id,
            userId,
            provider: 'razorpay',
            amount: authoritative.pricing.total,
            currency: authoritative.pricing.currency,
            status: 'created',
            idempotencyKey: paymentKey
          },
          session
        );
        orderDocument = createdOrder;
        paymentId = payment._id;
      });
    } catch (error) {
      if (error instanceof AppError && error.code === 'PAYMENT_IDEMPOTENCY_CONFLICT') {
        const raced = await this.dependencies.paymentRepository.findPaymentByIdempotencyKey(
          paymentKey
        );
        if (raced) {
          const racedOrder = await this.dependencies.orderRepository.findOrderById(raced.orderId);
          if (racedOrder) {
            return {
              order: toOrderResponse(racedOrder),
              paymentId: raced._id.toString(),
              ...(raced.providerOrderId === undefined
                ? {}
                : { providerOrderId: raced.providerOrderId })
            };
          }
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
    if (!orderDocument || !paymentId) {
      throw new Error('Checkout transaction did not produce an order and payment');
    }

    try {
      const providerOrder = await this.dependencies.paymentService.initiateProviderOrder(
        paymentId.toString()
      );
      return {
        order: toOrderResponse(orderDocument),
        paymentId: paymentId.toString(),
        providerOrderId: providerOrder.providerOrderId,
        quote: authoritative.quote
      };
    } catch (error) {
      // Provider initiation failed after the local commit. Release the reservation exactly once
      // and mark the payment attempt failed so inventory is not held until expiry.
      try {
        await this.dependencies.paymentService.failPayment({
          paymentId,
          reason: 'Payment provider order creation failed',
          targetStatus: 'released'
        });
      } catch {
        // Keep the original provider failure; expiry processing remains a safety net.
      }
      if (error instanceof AppError) throw error;
      throw new AppError(502, 'Payment provider request failed', 'PAYMENT_PROVIDER_ERROR');
    }
  }
}

export function createCheckoutService(dependencies: CheckoutServiceDependencies): CheckoutService {
  return new CheckoutService({
    ...dependencies,
    reservationService:
      dependencies.reservationService ?? createInventoryReservationService()
  });
}

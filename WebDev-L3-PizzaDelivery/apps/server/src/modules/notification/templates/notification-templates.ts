import type { Language } from '../../identity/types/identity.types.js';

export type NotificationLanguage = Language;

export const NOTIFICATION_TEMPLATES = {
  orderConfirmation: { id: 'order_confirmation', version: 1 },
  orderStatusInKitchen: { id: 'order_status_in_kitchen', version: 1 },
  orderStatusOutForDelivery: { id: 'order_status_sent_to_delivery', version: 1 },
  lowStockAlert: { id: 'low_stock_alert', version: 1 }
} as const;

export type NotificationTemplateId =
  (typeof NOTIFICATION_TEMPLATES)[keyof typeof NOTIFICATION_TEMPLATES]['id'];

export interface OrderConfirmationData {
  firstName: string;
  orderNumber: string;
  totalFormatted: string;
}

export interface OrderStatusData {
  firstName: string;
  orderNumber: string;
}

export interface LowStockAlertData {
  firstName: string;
  ingredientName: { en: string; ar: string };
  availableQuantity: number;
  unit: string;
  lowStockThreshold: number;
}

export type NotificationTemplateData =
  | OrderConfirmationData
  | OrderStatusData
  | LowStockAlertData;

export interface RenderedNotificationEmail {
  subject: string;
  html: string;
  text: string;
}

export type NotificationEmailContent = Record<NotificationLanguage, RenderedNotificationEmail>;

export function escapeTemplateHtml(value: unknown): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function htmlDocument(language: NotificationLanguage, body: string): string {
  const direction = language === 'ar' ? 'rtl' : 'ltr';
  return (
    `<!doctype html><html lang="${language}" dir="${direction}">` +
    `<head><meta charset="utf-8"><title>OIBSIP Pizza</title></head>` +
    `<body style="font-family:Arial,sans-serif;line-height:1.5;direction:${direction};text-align:${language === 'ar' ? 'right' : 'left'}">` +
    `${body}</body></html>`
  );
}

function contentPair(
  en: RenderedNotificationEmail,
  ar: RenderedNotificationEmail
): NotificationEmailContent {
  return { en, ar };
}

export function renderOrderConfirmation(data: OrderConfirmationData): NotificationEmailContent {
  const firstNameEn = escapeTemplateHtml(data.firstName);
  const firstNameAr = escapeTemplateHtml(data.firstName);
  const orderEn = escapeTemplateHtml(data.orderNumber);
  const orderAr = escapeTemplateHtml(data.orderNumber);
  const total = escapeTemplateHtml(data.totalFormatted);
  return contentPair(
    {
      subject: `Order confirmation ${data.orderNumber}`,
      html: htmlDocument(
        'en',
        `<p>Hello ${firstNameEn},</p><p>Your order ${orderEn} has been confirmed.</p><p>Order total: ${total}.</p>`
      ),
      text: `Hello ${data.firstName},\n\nYour order ${data.orderNumber} has been confirmed.\nOrder total: ${data.totalFormatted}.\n`
    },
    {
      subject: `تأكيد الطلب ${data.orderNumber}`,
      html: htmlDocument(
        'ar',
        `<p>مرحباً ${firstNameAr}،</p><p>تم تأكيد طلبك ${orderAr}.</p><p>إجمالي الطلب: ${total}.</p>`
      ),
      text: `مرحباً ${data.firstName}،\n\nتم تأكيد طلبك ${data.orderNumber}.\nإجمالي الطلب: ${data.totalFormatted}.\n`
    }
  );
}

export function renderOrderStatusInKitchen(data: OrderStatusData): NotificationEmailContent {
  const firstNameEn = escapeTemplateHtml(data.firstName);
  const firstNameAr = escapeTemplateHtml(data.firstName);
  const orderEn = escapeTemplateHtml(data.orderNumber);
  const orderAr = escapeTemplateHtml(data.orderNumber);
  return contentPair(
    {
      subject: 'Order Preparation Started',
      html: htmlDocument(
        'en',
        `<p>Hello ${firstNameEn},</p><p>Preparation has started for your order ${orderEn}.</p>`
      ),
      text: `Hello ${data.firstName},\n\nPreparation has started for your order ${data.orderNumber}.\n`
    },
    {
      subject: 'بدأ تحضير الطلب',
      html: htmlDocument(
        'ar',
        `<p>مرحباً ${firstNameAr}،</p><p>بدأ تحضير طلبك ${orderAr}.</p>`
      ),
      text: `مرحباً ${data.firstName}،\n\nبدأ تحضير طلبك ${data.orderNumber}.\n`
    }
  );
}

export function renderOrderStatusOutForDelivery(data: OrderStatusData): NotificationEmailContent {
  const firstNameEn = escapeTemplateHtml(data.firstName);
  const firstNameAr = escapeTemplateHtml(data.firstName);
  const orderEn = escapeTemplateHtml(data.orderNumber);
  const orderAr = escapeTemplateHtml(data.orderNumber);
  return contentPair(
    {
      subject: 'Order Out for Delivery',
      html: htmlDocument(
        'en',
        `<p>Hello ${firstNameEn},</p><p>Your order ${orderEn} is out for delivery.</p>`
      ),
      text: `Hello ${data.firstName},\n\nYour order ${data.orderNumber} is out for delivery.\n`
    },
    {
      subject: 'الطلب في الطريق إليك',
      html: htmlDocument(
        'ar',
        `<p>مرحباً ${firstNameAr}،</p><p>طلبك ${orderAr} في الطريق إليك.</p>`
      ),
      text: `مرحباً ${data.firstName}،\n\nطلبك ${data.orderNumber} في الطريق إليك.\n`
    }
  );
}

export function renderLowStockAlert(data: LowStockAlertData): NotificationEmailContent {
  const firstNameEn = escapeTemplateHtml(data.firstName);
  const firstNameAr = escapeTemplateHtml(data.firstName);
  const ingredientEn = escapeTemplateHtml(data.ingredientName.en);
  const ingredientAr = escapeTemplateHtml(data.ingredientName.ar);
  const unitEn = escapeTemplateHtml(data.unit);
  const unitAr = escapeTemplateHtml(data.unit);
  const available = escapeTemplateHtml(data.availableQuantity);
  const threshold = escapeTemplateHtml(data.lowStockThreshold);
  return contentPair(
    {
      subject: `Low stock alert: ${data.ingredientName.en}`,
      html: htmlDocument(
        'en',
        `<p>Hello ${firstNameEn},</p><p>${ingredientEn} is low on stock.</p>` +
          `<p>Available quantity: ${available} ${unitEn}. Low-stock threshold: ${threshold} ${unitEn}.</p>`
      ),
      text:
        `Hello ${data.firstName},\n\n${data.ingredientName.en} is low on stock.\n` +
        `Available quantity: ${data.availableQuantity} ${data.unit}. ` +
        `Low-stock threshold: ${data.lowStockThreshold} ${data.unit}.\n`
    },
    {
      subject: `تنبيه انخفاض المخزون: ${data.ingredientName.ar}`,
      html: htmlDocument(
        'ar',
        `<p>مرحباً ${firstNameAr}،</p><p>مخزون ${ingredientAr} منخفض.</p>` +
          `<p>الكمية المتاحة: ${available} ${unitAr}. حد المخزون المنخفض: ${threshold} ${unitAr}.</p>`
      ),
      text:
        `مرحباً ${data.firstName}،\n\nمخزون ${data.ingredientName.ar} منخفض.\n` +
        `الكمية المتاحة: ${data.availableQuantity} ${data.unit}. ` +
        `حد المخزون المنخفض: ${data.lowStockThreshold} ${data.unit}.\n`
    }
  );
}

export function normalizeNotificationLanguage(language: unknown): NotificationLanguage {
  return language === 'ar' ? 'ar' : 'en';
}

// Rendering is deliberately separate from the persisted payload: handlers build minimal data,
// choose the recipient's persisted language (English fallback), and only then render HTML/text.
export function renderNotificationTemplate(
  templateId: NotificationTemplateId,
  data: NotificationTemplateData,
  language: unknown
): RenderedNotificationEmail {
  const resolvedLanguage = normalizeNotificationLanguage(language);
  let content: NotificationEmailContent;
  switch (templateId) {
    case 'order_confirmation':
      content = renderOrderConfirmation(data as OrderConfirmationData);
      break;
    case 'order_status_in_kitchen':
      content = renderOrderStatusInKitchen(data as OrderStatusData);
      break;
    case 'order_status_sent_to_delivery':
      content = renderOrderStatusOutForDelivery(data as OrderStatusData);
      break;
    case 'low_stock_alert':
      content = renderLowStockAlert(data as LowStockAlertData);
      break;
  }
  return content[resolvedLanguage];
}

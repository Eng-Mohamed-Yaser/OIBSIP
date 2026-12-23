import { describe, expect, it } from 'vitest';
import {
  NOTIFICATION_TEMPLATES,
  normalizeNotificationLanguage,
  renderNotificationTemplate
} from './notification-templates.js';

describe('notification templates', () => {
  it('exposes explicit template IDs and versions for all four required emails', () => {
    expect(NOTIFICATION_TEMPLATES).toEqual({
      orderConfirmation: { id: 'order_confirmation', version: 1 },
      orderStatusInKitchen: { id: 'order_status_in_kitchen', version: 1 },
      orderStatusOutForDelivery: { id: 'order_status_sent_to_delivery', version: 1 },
      lowStockAlert: { id: 'low_stock_alert', version: 1 }
    });
  });

  it('renders English and Arabic HTML/text with LTR and RTL documents', () => {
    const en = renderNotificationTemplate(
      'order_confirmation',
      { firstName: 'Sara', orderNumber: 'ORD-1', totalFormatted: 'EGP 120.00' },
      'en'
    );
    const ar = renderNotificationTemplate(
      'order_confirmation',
      { firstName: 'Sara', orderNumber: 'ORD-1', totalFormatted: 'EGP 120.00' },
      'ar'
    );

    expect(en.html).toContain('lang="en" dir="ltr"');
    expect(en.text).toContain('Your order ORD-1 has been confirmed.');
    expect(ar.html).toContain('lang="ar" dir="rtl"');
    expect(ar.text).toContain('تم تأكيد طلبك ORD-1.');
    expect(en.subject).not.toBe(ar.subject);
  });

  it('uses the exact approved status subjects', () => {
    const inKitchen = renderNotificationTemplate(
      'order_status_in_kitchen',
      { firstName: 'Sara', orderNumber: 'ORD-1' },
      'en'
    );
    const outForDelivery = renderNotificationTemplate(
      'order_status_sent_to_delivery',
      { firstName: 'Sara', orderNumber: 'ORD-1' },
      'en'
    );
    expect(inKitchen.subject).toBe('Order Preparation Started');
    expect(outForDelivery.subject).toBe('Order Out for Delivery');
  });

  it('escapes dynamic content in HTML and keeps plain text unescaped', () => {
    const rendered = renderNotificationTemplate(
      'order_status_in_kitchen',
      { firstName: '<script>alert(1)</script>', orderNumber: 'A&B"1' },
      'en'
    );
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(rendered.html).toContain('A&amp;B&quot;1');
    expect(rendered.text).toContain('<script>alert(1)</script>');
  });

  it('renders the low-stock template in the recipient language', () => {
    const data = {
      firstName: 'Admin',
      ingredientName: { en: 'Mozzarella', ar: 'موزاريلا' },
      availableQuantity: 100,
      unit: 'gram',
      lowStockThreshold: 200
    };
    const en = renderNotificationTemplate('low_stock_alert', data, 'en');
    const ar = renderNotificationTemplate('low_stock_alert', data, 'ar');
    expect(en.subject).toContain('Mozzarella');
    expect(en.html).toContain('Available quantity: 100 gram');
    expect(ar.subject).toContain('موزاريلا');
    expect(ar.html).toContain('الكمية المتاحة: 100 gram');
  });

  it('falls back to English for unknown or missing preferred languages', () => {
    expect(normalizeNotificationLanguage('ar')).toBe('ar');
    expect(normalizeNotificationLanguage('en')).toBe('en');
    expect(normalizeNotificationLanguage('fr')).toBe('en');
    expect(normalizeNotificationLanguage(undefined)).toBe('en');
  });
});

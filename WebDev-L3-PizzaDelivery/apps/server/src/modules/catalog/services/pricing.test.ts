import { describe, expect, it } from 'vitest';
import { computeEffectivePrice, isDiscountEffective, validateDiscountConfig } from './pricing.js';
import type { DiscountConfig } from '../types/catalog.types.js';

const now = new Date('2026-06-15T12:00:00.000Z');

function discount(overrides: Partial<DiscountConfig> = {}): DiscountConfig {
  return {
    type: 'percentage',
    value: 15,
    startsAt: new Date('2026-06-01T00:00:00.000Z'),
    endsAt: new Date('2026-06-30T23:59:59.000Z'),
    isActive: true,
    ...overrides
  };
}

describe('catalog pricing', () => {
  it('returns basePrice when there is no discount or discount is inactive', () => {
    expect(computeEffectivePrice(12000, undefined, now)).toBe(12000);
    expect(computeEffectivePrice(12000, discount({ isActive: false }), now)).toBe(12000);
  });

  it('applies a percentage discount only within its validity window and rounds to minor units', () => {
    expect(computeEffectivePrice(1001, discount({ value: 15 }), now)).toBe(851);
    expect(computeEffectivePrice(12000, discount(), new Date('2026-05-31T23:59:59.000Z'))).toBe(12000);
    expect(computeEffectivePrice(12000, discount(), new Date('2026-07-01T00:00:00.000Z'))).toBe(12000);
    expect(
      computeEffectivePrice(
        12000,
        discount({ startsAt: new Date('2026-06-15T12:00:00.000Z'), endsAt: new Date('2026-06-15T12:00:00.000Z') }),
        now
      )
    ).toBe(10200);
  });

  it('applies a fixed discount as an integer minor-unit subtraction', () => {
    expect(computeEffectivePrice(5000, discount({ type: 'fixed', value: 750 }), now)).toBe(4250);
  });

  it('treats open-ended validity windows correctly', () => {
    expect(isDiscountEffective(discount({ startsAt: undefined, endsAt: undefined }), now)).toBe(true);
    expect(isDiscountEffective(discount({ startsAt: new Date('2026-06-16T00:00:00.000Z') }), now)).toBe(false);
    expect(isDiscountEffective(discount({ endsAt: new Date('2026-06-14T00:00:00.000Z') }), now)).toBe(false);
  });

  it('validates discount configuration against basePrice and dates', () => {
    expect(validateDiscountConfig(discount({ value: 100 }), 5000)).toBeNull();
    expect(validateDiscountConfig(discount({ value: 101 }), 5000)).toContain('between 1 and 100');
    expect(validateDiscountConfig(discount({ value: 0 }), 5000)).toContain('positive integer');
    expect(validateDiscountConfig(discount({ value: 1.5 }), 5000)).toContain('positive integer');
    expect(validateDiscountConfig(discount({ type: 'fixed', value: 5000 }), 5000)).toContain(
      'less than basePrice'
    );
    expect(
      validateDiscountConfig(
        discount({
          startsAt: new Date('2026-06-20T00:00:00.000Z'),
          endsAt: new Date('2026-06-20T00:00:00.000Z')
        }),
        5000
      )
    ).toContain('later than startsAt');
  });
});

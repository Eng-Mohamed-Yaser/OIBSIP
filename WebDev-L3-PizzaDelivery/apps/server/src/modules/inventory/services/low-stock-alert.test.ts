import { describe, expect, it } from 'vitest';
import { isLowStockTransition } from './low-stock-alert.js';

describe('low-stock transition rule', () => {
  const base = {
    isAvailableBefore: true,
    isAvailableAfter: true,
    availableBefore: 500,
    availableAfter: 150,
    lowStockThresholdBefore: 200,
    lowStockThresholdAfter: 200
  };

  it('triggers and equals threshold counts as low stock', () => {
    expect(isLowStockTransition(base)).toBe(true);
    expect(isLowStockTransition({ ...base, availableAfter: 200 })).toBe(true);
  });

  it('does not trigger when staying normal, staying low, or recovering', () => {
    expect(isLowStockTransition({ ...base, availableAfter: 250 })).toBe(false);
    expect(
      isLowStockTransition({ ...base, availableBefore: 150, availableAfter: 120 })
    ).toBe(false);
    expect(
      isLowStockTransition({ ...base, availableBefore: 150, availableAfter: 300 })
    ).toBe(false);
  });

  it('does not trigger for deactivated ingredients', () => {
    expect(isLowStockTransition({ ...base, isAvailableBefore: false })).toBe(false);
    expect(isLowStockTransition({ ...base, isAvailableAfter: false })).toBe(false);
  });

  it('triggers when a threshold update crosses the current available quantity', () => {
    expect(
      isLowStockTransition({
        ...base,
        availableBefore: 300,
        availableAfter: 300,
        lowStockThresholdBefore: 200,
        lowStockThresholdAfter: 300
      })
    ).toBe(true);
  });
});

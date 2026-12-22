import { describe, expect, it } from 'vitest';
import { computeAvailableQuantity, computeStockAfterChange } from './stock-rules.js';

describe('stock rules', () => {
  it('computes available quantity as stock minus reserved', () => {
    expect(computeAvailableQuantity(100, 0)).toBe(100);
    expect(computeAvailableQuantity(100, 35)).toBe(65);
    expect(computeAvailableQuantity(100, 100)).toBe(0);
  });

  it('rejects invalid quantity states', () => {
    expect(() => computeAvailableQuantity(-1, 0)).toThrow(RangeError);
    expect(() => computeAvailableQuantity(10, -1)).toThrow(RangeError);
    expect(() => computeAvailableQuantity(10, 11)).toThrow(RangeError);
    expect(() => computeAvailableQuantity(Number.NaN, 0)).toThrow(RangeError);
  });

  it('computes stock after change within stock and reserved bounds', () => {
    expect(computeStockAfterChange(100, 25, 10)).toBe(125);
    expect(computeStockAfterChange(100, -90, 10)).toBe(10);
    expect(() => computeStockAfterChange(100, -91, 10)).toThrow(RangeError);
    expect(() => computeStockAfterChange(100, -100, 10)).toThrow(RangeError);
    expect(() => computeStockAfterChange(100, 0, 10)).toThrow(RangeError);
    expect(() => computeStockAfterChange(100, 10, 101)).toThrow(RangeError);
    expect(() => computeStockAfterChange(100, Number.POSITIVE_INFINITY, 0)).toThrow(RangeError);
  });
});

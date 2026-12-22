// Pure quantity helpers derived from the approved ingredient schema
// (docs/database/database-schema.md section 6): availableQuantity = stockQuantity - reservedQuantity.
// The approved low-stock comparison (availableQuantity <= lowStockThreshold) is applied by the
// inventory service when mapping ingredient responses (docs/api/api-contract.md section 6.7).

export function computeAvailableQuantity(stockQuantity: number, reservedQuantity: number): number {
  if (!Number.isFinite(stockQuantity) || !Number.isFinite(reservedQuantity)) {
    throw new RangeError('Quantities must be finite numbers');
  }
  if (stockQuantity < 0 || reservedQuantity < 0) {
    throw new RangeError('Quantities must be non-negative');
  }
  if (reservedQuantity > stockQuantity) {
    throw new RangeError('reservedQuantity must not exceed stockQuantity');
  }
  return stockQuantity - reservedQuantity;
}

export function computeStockAfterChange(
  stockQuantity: number,
  quantityChange: number,
  reservedQuantity: number
): number {
  if (!Number.isFinite(stockQuantity) || !Number.isFinite(quantityChange) || !Number.isFinite(reservedQuantity)) {
    throw new RangeError('Quantities must be finite numbers');
  }
  if (quantityChange === 0) {
    throw new RangeError('Quantity change must be non-zero');
  }
  if (stockQuantity < 0 || reservedQuantity < 0 || reservedQuantity > stockQuantity) {
    throw new RangeError('Invalid current stock state');
  }
  const nextStock = stockQuantity + quantityChange;
  if (nextStock < 0 || nextStock < reservedQuantity) {
    throw new RangeError('Stock change would violate stock or reserved-quantity bounds');
  }
  return nextStock;
}

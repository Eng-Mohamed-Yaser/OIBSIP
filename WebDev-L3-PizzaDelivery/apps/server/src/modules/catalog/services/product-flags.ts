import type { ProductFlags, ProductFlagsPatch } from '../types/catalog.types.js';

// Product flags are optional on create/update and merge with existing values on PATCH. Every
// response and persisted document exposes the full four-key object.
export function normalizeFlags(
  partial: ProductFlagsPatch | undefined,
  base?: ProductFlags
): ProductFlags {
  return {
    new: partial?.new ?? base?.new ?? false,
    discount: partial?.discount ?? base?.discount ?? false,
    special: partial?.special ?? base?.special ?? false,
    other: partial?.other ?? base?.other ?? false
  };
}

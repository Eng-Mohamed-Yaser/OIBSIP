function hasNumericCode(error: unknown): error is { code: unknown } {
  return typeof error === 'object' && error !== null && 'code' in error;
}

export function isDuplicateKeyError(error: unknown): boolean {
  return hasNumericCode(error) && error.code === 11000;
}

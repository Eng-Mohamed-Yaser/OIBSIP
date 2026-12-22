const DEFAULT_API_BASE_URL = 'http://localhost:4000/api/v1';

function resolveApiBaseUrl(value: string | undefined): string {
  const candidate = value?.trim() || DEFAULT_API_BASE_URL;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Unsupported protocol');
    }
  } catch {
    throw new Error(`Invalid VITE_API_BASE_URL: "${candidate}"`);
  }

  return candidate.replace(/\/+$/, '');
}

export const env = Object.freeze({
  apiBaseUrl: resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL)
});

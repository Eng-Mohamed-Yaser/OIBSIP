// Shared development defaults for workspace tooling and environment templates.
export const DEFAULT_API_PORT = 4000;
export const DEFAULT_API_PREFIX = '/api/v1';
export const DEFAULT_CUSTOMER_DEV_PORT = 5173;
export const DEFAULT_ADMIN_DEV_PORT = 5174;

export const DEFAULT_CLIENT_ORIGINS = [
  `http://localhost:${DEFAULT_CUSTOMER_DEV_PORT}`,
  `http://localhost:${DEFAULT_ADMIN_DEV_PORT}`
] as const;

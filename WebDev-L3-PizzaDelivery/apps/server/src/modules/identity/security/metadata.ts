export const USER_AGENT_MAX_LENGTH = 512;
export const IP_ADDRESS_MAX_LENGTH = 64;

// Normalizes optional request metadata before persistence. Oversized values are truncated to the
// approved refreshSessions field limits; blank values are treated as absent.
export function truncateMetadata(value: string | undefined, maxLength: number): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim();
  if (normalized.length === 0) return undefined;
  return normalized.slice(0, maxLength);
}

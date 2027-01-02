/**
 * What an API token may do. Each level includes the ones before it.
 *
 * - `read`: look up data.
 * - `propose`: also add entries to /pending, where the user confirms them, and edit those.
 * - `book`: also book transactions directly.
 * - `full`: also change and delete what is booked, rules and budgets (agents), and
 *   everything the public API offers. Tokens from before levels existed are `full`.
 */
export const TOKEN_ACCESS = ["read", "propose", "book", "full"] as const;
export type TokenAccess = (typeof TOKEN_ACCESS)[number];

/** An unknown value allows nothing. */
export function allowsAccess(granted: string, needed: TokenAccess): boolean {
  const have = TOKEN_ACCESS.indexOf(granted as TokenAccess);
  return have >= 0 && have >= TOKEN_ACCESS.indexOf(needed);
}

/** Choices for a new token's lifetime, in days; null never expires. */
export const TOKEN_LIFETIMES = [30, 90, 365, null] as const;

export function isExpired(expiresAt: string | null, now = Date.now()): boolean {
  return expiresAt != null && new Date(expiresAt).getTime() <= now;
}

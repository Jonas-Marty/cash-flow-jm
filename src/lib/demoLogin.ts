/**
 * The demo users (scripts/dev/seed/household.ts) the dev login page signs in
 * without a password, in the order it shows them. `.invalid` can never be a
 * real mail domain, so no real account can have one of these addresses.
 */
export const DEMO_LOGINS = [
  "lea@demo.invalid",
  "max@demo.invalid",
  "admin@demo.invalid",
  "neu@demo.invalid",
] as const;

export type DemoLogin = (typeof DEMO_LOGINS)[number];

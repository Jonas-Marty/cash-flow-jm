/** A Supabase URL whose host has "dev" as a word of its name (dev-cash-flow-supabase.…). */
export function isDevSupabaseUrl(url: string | undefined): boolean {
  try {
    return /(^|[.-])dev([.-]|$)/.test(new URL(url ?? "").hostname);
  } catch {
    return false;
  }
}

/**
 * True when the app talks to the dev database (the dev deployment, or the
 * local app pointed at the dev stack). Baked in at build time.
 */
export const IS_DEV_ENV = isDevSupabaseUrl(import.meta.env.VITE_SUPABASE_URL);

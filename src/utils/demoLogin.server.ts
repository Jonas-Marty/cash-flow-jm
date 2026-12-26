// Signing in to the dev stack as a demo user without a password. Server-only,
// and refused unless this server talks to the dev database: production runs the
// same code, so the check is made on every call, on the server's own URL.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { DEMO_LOGINS, type DemoLogin } from "@/lib/demoLogin";
import { isDevSupabaseUrl } from "@/lib/env";

/** The demo users that exist in this database; none outside dev. */
export async function existingDemoLogins(): Promise<DemoLogin[]> {
  if (!isDevSupabaseUrl(process.env.SUPABASE_URL)) return [];
  const { data, error } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw new Error(error.message);
  const emails = new Set(data.users.map((u) => u.email));
  return DEMO_LOGINS.filter((email) => emails.has(email));
}

/**
 * A one-time token that signs the browser in as `email`. No e-mail is sent.
 * The user must exist: GoTrue would create the one a magic link names.
 */
export async function createDemoLoginToken(email: string): Promise<string> {
  const known = (await existingDemoLogins()).find((e) => e === email);
  if (!known) throw new Error("Demo login is not available");
  const { data, error } = await supabaseAdmin.auth.admin.generateLink({
    type: "magiclink",
    email: known,
  });
  if (error) throw new Error(error.message);
  return data.properties.hashed_token;
}

import { createServerFn } from "@tanstack/react-start";
import * as z from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { attachSupabaseAuth } from "@/integrations/supabase/client-auth-middleware";
import { TOKEN_ACCESS, type TokenAccess } from "@/lib/tokenAccess";
import { generateRawToken, hashToken } from "./api-tokens.server";

export const listApiTokens = createServerFn({ method: "GET" })
  .middleware([attachSupabaseAuth, requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase } = context;
    const { data, error } = await supabase
      .from("api_tokens")
      .select("id, name, access, expires_at, last_used_at, revoked_at, created_at")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return { tokens: data ?? [] };
  });

export const createApiToken = createServerFn({ method: "POST" })
  .middleware([attachSupabaseAuth, requireSupabaseAuth])
  .inputValidator((d: { name: string; access: TokenAccess; expires_in_days: number | null }) =>
    z
      .object({
        name: z.string().trim().min(1).max(100),
        access: z.enum(TOKEN_ACCESS),
        expires_in_days: z.number().int().min(1).max(3650).nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const raw = generateRawToken();
    const token_hash = hashToken(raw);
    const expires_at =
      data.expires_in_days == null
        ? null
        : new Date(Date.now() + data.expires_in_days * 86_400_000).toISOString();
    const { data: row, error } = await supabase
      .from("api_tokens")
      .insert({ name: data.name, access: data.access, expires_at, token_hash, user_id: userId })
      .select("id, name, created_at")
      .single();
    if (error) throw new Error(error.message);
    // raw token is shown ONCE here, never stored
    return { id: row.id, name: row.name, raw_token: raw };
  });

/** Changes what a token may do, from its next call on. Needs a signed-in user: no token can do it. */
export const setApiTokenAccess = createServerFn({ method: "POST" })
  .middleware([attachSupabaseAuth, requireSupabaseAuth])
  .inputValidator((d: { id: string; access: TokenAccess }) =>
    z.object({ id: z.string().uuid(), access: z.enum(TOKEN_ACCESS) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("api_tokens")
      .update({ access: data.access })
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .is("revoked_at", null)
      .select("id");
    if (error) throw new Error(error.message);
    if (!rows?.length) throw new Error("This token can no longer be changed");
    return { ok: true };
  });

export const revokeApiToken = createServerFn({ method: "POST" })
  .middleware([attachSupabaseAuth, requireSupabaseAuth])
  .inputValidator((d: { id: string }) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    const { error } = await supabase
      .from("api_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteApiToken = createServerFn({ method: "POST" })
  .middleware([attachSupabaseAuth, requireSupabaseAuth])
  .inputValidator((d: { id: string }) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    const { error } = await supabase.from("api_tokens").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

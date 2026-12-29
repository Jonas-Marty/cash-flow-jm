import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ACCOUNT_NUMBERS_MAX, accountsForNumbers, cleanAccountNumbers } from "@/lib/accountNumbers";
import { hashToken } from "@/utils/api-tokens.server";
import { loadNumberedAccounts } from "@/utils/statementImports.server";
import { log } from "@/lib/logger";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

const bodySchema = z.object({
  numbers: z.array(z.string().max(100)).max(ACCOUNT_NUMBERS_MAX),
  currency: z.string().length(3).toUpperCase().nullable().optional(),
});

async function authenticate(request: Request): Promise<{ userId: string } | null> {
  const auth = request.headers.get("authorization");
  if (!auth || !auth.startsWith("Bearer ")) return null;
  const raw = auth.slice("Bearer ".length).trim();
  if (!raw) return null;
  const token_hash = hashToken(raw);
  const { data, error } = await supabaseAdmin
    .from("api_tokens")
    .select("id, user_id, revoked_at")
    .eq("token_hash", token_hash)
    .maybeSingle();
  if (error || !data || data.revoked_at) return null;
  // best-effort touch of last_used_at
  void supabaseAdmin
    .from("api_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", data.id);
  return { userId: data.user_id };
}

// POST although it only reads: account numbers do not belong in a URL, which gets logged.
export const Route = createFileRoute("/api/public/account-matches")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: corsHeaders }),
      POST: async ({ request }) => {
        const auth = await authenticate(request);
        if (!auth) return json({ error: "Unauthorized" }, 401);

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return json({ error: "Invalid JSON body" }, 400);
        }
        const parsed = bodySchema.safeParse(body);
        if (!parsed.success) {
          return json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
        }

        try {
          const numbers = cleanAccountNumbers(parsed.data.numbers);
          const accounts = accountsForNumbers(
            await loadNumberedAccounts(auth.userId),
            numbers,
            parsed.data.currency ?? null,
          );
          return json({ numbers, account_ids: accounts.map((a) => a.id) });
        } catch (e) {
          log.error({
            event: "api.public.account_matches.error",
            err: e instanceof Error ? e.message : String(e),
            userId: auth.userId,
          });
          return json({ error: "Internal server error" }, 500);
        }
      },
    },
  },
});

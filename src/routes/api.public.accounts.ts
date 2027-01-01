import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { authorizeApi } from "@/utils/api-auth.server";
import { log } from "@/lib/logger";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

export const Route = createFileRoute("/api/public/accounts")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: corsHeaders }),
      GET: async ({ request }) => {
        const auth = await authorizeApi(request, "read");
        if (auth instanceof Response) return auth;

        const url = new URL(request.url);
        const includeArchived = url.searchParams.get("include_archived") === "true";

        let q = supabaseAdmin
          .from("accounts")
          .select("id, name, type, archived, currency_code, currency_symbol")
          .eq("user_id", auth.userId)
          .order("type")
          .order("name");
        if (!includeArchived) q = q.eq("archived", false);

        const { data, error } = await q;
        if (error) {
          log.error({
            event: "api.public.accounts.db_error",
            err: error.message,
            userId: auth.userId,
          });
          return json({ error: "Internal server error" }, 500);
        }
        return json({ accounts: data ?? [] });
      },
    },
  },
});

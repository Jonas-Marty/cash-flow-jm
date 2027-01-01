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

export const Route = createFileRoute("/api/public/categories")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: corsHeaders }),
      GET: async ({ request }) => {
        const auth = await authorizeApi(request, "read");
        if (auth instanceof Response) return auth;

        const url = new URL(request.url);
        const includeArchived = url.searchParams.get("include_archived") === "true";

        let catQ = supabaseAdmin
          .from("categories")
          .select("id, name, group_id, rolls_over, archived, sort_order")
          .eq("user_id", auth.userId)
          .order("sort_order")
          .order("name");
        if (!includeArchived) catQ = catQ.eq("archived", false);
        const { data: cats, error: catErr } = await catQ;
        if (catErr) {
          log.error({
            event: "api.public.categories.db_error",
            err: catErr.message,
            userId: auth.userId,
            scope: "categories",
          });
          return json({ error: "Internal server error" }, 500);
        }

        const { data: groups, error: gErr } = await supabaseAdmin
          .from("category_groups")
          .select("id, name, kind, sort_order, archived")
          .eq("user_id", auth.userId)
          .order("sort_order")
          .order("name");
        if (gErr) {
          log.error({
            event: "api.public.categories.db_error",
            err: gErr.message,
            userId: auth.userId,
            scope: "groups",
          });
          return json({ error: "Internal server error" }, 500);
        }

        return json({ categories: cats ?? [], groups: groups ?? [] });
      },
    },
  },
});

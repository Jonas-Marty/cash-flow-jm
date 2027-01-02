import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";
import { ACCOUNT_NUMBERS_MAX, accountsForNumbers, cleanAccountNumbers } from "@/lib/accountNumbers";
import { authorizeApi } from "@/utils/api-auth.server";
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

// POST although it only reads: account numbers do not belong in a URL, which gets logged.
export const Route = createFileRoute("/api/public/account-matches")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: corsHeaders }),
      POST: async ({ request }) => {
        const auth = await authorizeApi(request, "read");
        if (auth instanceof Response) return auth;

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

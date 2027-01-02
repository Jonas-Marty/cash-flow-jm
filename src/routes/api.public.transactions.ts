import { createFileRoute } from "@tanstack/react-router";
import { authorizeApi } from "@/utils/api-auth.server";
import { parseSearchParams } from "@/lib/publicTransactionSearch";
import { transactionInputSchema, normalizeTransactionInput } from "@/lib/transactionSchema";
import { bookTransaction, searchTransactions } from "@/utils/transactions.server";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

export const Route = createFileRoute("/api/public/transactions")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: corsHeaders }),
      GET: async ({ request }) => {
        const auth = await authorizeApi(request, "read");
        if (auth instanceof Response) return auth;

        const parsed = parseSearchParams(new URL(request.url).searchParams);
        if (!parsed.ok) return json({ error: parsed.error }, 400);
        const p = parsed.params;

        const found = await searchTransactions(auth.userId, p);
        if (!found.ok) return json({ error: found.error }, found.status);
        return json({ transactions: found.data });
      },
      POST: async ({ request }) => {
        const auth = await authorizeApi(request, "book");
        if (auth instanceof Response) return auth;

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return json({ error: "Invalid JSON body" }, 400);
        }

        const parsed = transactionInputSchema.safeParse(body);
        if (!parsed.success) {
          return json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
        }
        const payload = normalizeTransactionInput(parsed.data);

        const booked = await bookTransaction(auth.userId, payload);
        if (!booked.ok) return json({ error: booked.error }, booked.status);
        return json({ transaction: booked.data }, 201);
      },
    },
  },
});

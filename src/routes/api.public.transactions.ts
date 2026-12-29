import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { hashToken } from "@/utils/api-tokens.server";
import { log } from "@/lib/logger";
import {
  parseSearchParams,
  groupEntries,
  matchesAmountFilters,
  matchesQuery,
  compareEntries,
  type TxRow,
} from "@/lib/publicTransactionSearch";
import { transactionInputSchema, normalizeTransactionInput } from "@/lib/transactionSchema";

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
  void supabaseAdmin
    .from("api_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", data.id);
  return { userId: data.user_id };
}

export const Route = createFileRoute("/api/public/transactions")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: corsHeaders }),
      GET: async ({ request }) => {
        const auth = await authenticate(request);
        if (!auth) return json({ error: "Unauthorized" }, 401);

        const parsed = parseSearchParams(new URL(request.url).searchParams);
        if (!parsed.ok) return json({ error: parsed.error }, 400);
        const p = parsed.params;

        const cols =
          "id, occurred_on, amount, type, source_account_id, destination_account_id, category_id, description, note, split_group_id, created_at";
        let query = supabaseAdmin
          .from("transactions")
          .select(cols)
          .eq("user_id", auth.userId)
          .gte("occurred_on", p.from)
          .lte("occurred_on", p.to);
        if (p.accountIds.length > 0) {
          const list = p.accountIds.join(",");
          query = query.or(`source_account_id.in.(${list}),destination_account_id.in.(${list})`);
        }
        const { data: found, error: findErr } = await query.limit(5000);
        if (findErr) {
          log.error({
            event: "api.public.transactions.search_error",
            err: findErr.message,
            userId: auth.userId,
          });
          return json({ error: "Internal server error" }, 500);
        }

        // q matches a leg; the whole split group then comes along so its legs
        // can be summed.
        let rows = ((found ?? []) as TxRow[]).filter((r) => matchesQuery(r, p.q));
        const groupIds = Array.from(
          new Set(rows.map((r) => r.split_group_id).filter((g): g is string => !!g)),
        );
        if (groupIds.length > 0) {
          const { data: legs, error: legErr } = await supabaseAdmin
            .from("transactions")
            .select(cols)
            .eq("user_id", auth.userId)
            .in("split_group_id", groupIds);
          if (legErr) return json({ error: "Database error" }, 500);
          const have = new Set(rows.map((r) => r.id));
          rows = rows.concat(((legs ?? []) as TxRow[]).filter((l) => !have.has(l.id)));
        }

        const entries = groupEntries(rows)
          .filter((e) => matchesAmountFilters(e.cents, p))
          .sort(compareEntries)
          .slice(0, p.limit);

        const anchorIds = entries.map((e) => e.anchor.id);
        const counts = new Map<string, number>();
        if (anchorIds.length > 0) {
          const { data: atts, error: attErr } = await supabaseAdmin
            .from("transaction_attachments")
            .select("transaction_id")
            .eq("user_id", auth.userId)
            .in("transaction_id", anchorIds);
          if (attErr) return json({ error: "Database error" }, 500);
          for (const a of atts ?? []) {
            if (!a.transaction_id) continue;
            counts.set(a.transaction_id, (counts.get(a.transaction_id) ?? 0) + 1);
          }
        }
        const { data: accs, error: accErr } = await supabaseAdmin
          .from("accounts")
          .select("id, name, currency_code")
          .eq("user_id", auth.userId);
        if (accErr) return json({ error: "Database error" }, 500);
        const accById = new Map((accs ?? []).map((a) => [a.id, a]));
        const catIds = Array.from(
          new Set(
            entries
              .flatMap((e) => [e.anchor, ...e.legs])
              .map((r) => r.category_id)
              .filter((c): c is string => !!c),
          ),
        );
        const catById = new Map<string, string>();
        if (catIds.length > 0) {
          const { data: cats, error: catErr } = await supabaseAdmin
            .from("categories")
            .select("id, name")
            .eq("user_id", auth.userId)
            .in("id", catIds);
          if (catErr) return json({ error: "Database error" }, 500);
          for (const c of cats ?? []) catById.set(c.id, c.name);
        }

        const transactions = entries.map(({ anchor: t, legs, cents }) => {
          const src = t.source_account_id ? accById.get(t.source_account_id) : undefined;
          const dst = t.destination_account_id ? accById.get(t.destination_account_id) : undefined;
          return {
            id: t.id,
            occurred_on: t.occurred_on,
            amount: cents / 100,
            type: t.type,
            source_account_id: t.source_account_id,
            source_account_name: src?.name ?? null,
            destination_account_id: t.destination_account_id,
            destination_account_name: dst?.name ?? null,
            category_id: t.category_id,
            category_name: t.category_id ? (catById.get(t.category_id) ?? null) : null,
            description: t.description,
            note: t.note,
            currency_code: src?.currency_code ?? null,
            split_group_id: t.split_group_id,
            split_parts: legs.map((l) => ({
              id: l.id,
              description: l.description,
              amount: Number(l.amount),
              category_name: l.category_id ? (catById.get(l.category_id) ?? null) : null,
            })),
            attachment_count: counts.get(t.id) ?? 0,
          };
        });
        return json({ transactions });
      },
      POST: async ({ request }) => {
        const auth = await authenticate(request);
        if (!auth) return json({ error: "Unauthorized" }, 401);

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

        // Verify referenced accounts/category belong to this user — RLS would
        // catch cross-tenant access, but supabaseAdmin bypasses RLS, so we
        // enforce ownership explicitly here.
        const accountIds = [payload.source_account_id, payload.destination_account_id].filter(
          (v): v is string => !!v,
        );
        const { data: accs, error: accErr } = await supabaseAdmin
          .from("accounts")
          .select("id, user_id")
          .in("id", accountIds);
        if (accErr) return json({ error: "Database error" }, 500);
        if (
          !accs ||
          accs.length !== accountIds.length ||
          accs.some((a) => a.user_id !== auth.userId)
        ) {
          return json({ error: "Account not found" }, 404);
        }
        if (payload.category_id) {
          const { data: cat, error: catErr } = await supabaseAdmin
            .from("categories")
            .select("id, user_id")
            .eq("id", payload.category_id)
            .maybeSingle();
          if (catErr) return json({ error: "Database error" }, 500);
          if (!cat || cat.user_id !== auth.userId) {
            return json({ error: "Category not found" }, 404);
          }
        }

        const { data: ins, error: insErr } = await supabaseAdmin
          .from("transactions")
          .insert({ ...payload, user_id: auth.userId })
          .select(
            "id, occurred_on, amount, destination_amount, type, source_account_id, destination_account_id, category_id, description, note, created_at",
          )
          .single();
        if (insErr) {
          log.error({
            event: "api.public.transactions.db_error",
            err: insErr.message,
            userId: auth.userId,
          });
          return json({ error: "Internal server error" }, 500);
        }
        // Fire-and-forget webhook dispatch.
        try {
          const { dispatchTransactionCreated } = await import("@/lib/notifiers/dispatch.server");
          void dispatchTransactionCreated(auth.userId, "api", ins.id);
        } catch (e) {
          log.error({
            event: "api.public.transactions.dispatch_failed",
            err: e instanceof Error ? e.message : String(e),
          });
        }
        return json({ transaction: ins }, 201);
      },
    },
  },
});

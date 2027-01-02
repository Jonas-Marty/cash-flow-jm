// Server-only: searching and booking transactions for callers without a session (the public
// API and the MCP server). The admin client sees every user, so each query names the user.

import { pagedRows } from "@/lib/pagedRows";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { log } from "@/lib/logger";
import {
  compareEntries,
  groupEntries,
  matchesAmountFilters,
  matchesQuery,
  type SearchParams,
  type TxRow,
} from "@/lib/publicTransactionSearch";
import type { normalizeTransactionInput } from "@/lib/transactionSchema";

/** The newest entries of the range that a search looks through. */
const MAX_SEARCH_ROWS = 20_000;

const fail = (status: number, error: string) => ({ ok: false as const, status, error });

export async function searchTransactions(
  userId: string,
  p: SearchParams & { categoryId?: string },
) {
  const cols =
    "id, occurred_on, amount, type, source_account_id, destination_account_id, category_id, description, note, split_group_id, created_at";
  let query = supabaseAdmin
    .from("transactions")
    .select(cols)
    .eq("user_id", userId)
    .gte("occurred_on", p.from)
    .lte("occurred_on", p.to);
  if (p.accountIds.length > 0) {
    const list = p.accountIds.join(",");
    query = query.or(`source_account_id.in.(${list}),destination_account_id.in.(${list})`);
  }
  query = query.order("occurred_on", { ascending: false }).order("id");
  const { rows: found, error: findErr } = await pagedRows(
    (first, last) => query.range(first, last),
    MAX_SEARCH_ROWS,
  );
  if (findErr) {
    log.error({
      event: "api.public.transactions.search_error",
      err: findErr.message,
      userId: userId,
    });
    return fail(500, "Internal server error");
  }

  // q matches a leg; the whole split group then comes along so its legs
  // can be summed.
  let rows = (found as TxRow[]).filter(
    (r) => matchesQuery(r, p.q) && (!p.categoryId || r.category_id === p.categoryId),
  );
  const groupIds = Array.from(
    new Set(rows.map((r) => r.split_group_id).filter((g): g is string => !!g)),
  );
  if (groupIds.length > 0) {
    // In parts: the ids travel in the URL, and an answer stops at 1000 rows.
    const have = new Set(rows.map((r) => r.id));
    for (let i = 0; i < groupIds.length; i += 100) {
      const part = groupIds.slice(i, i + 100);
      const { rows: legs, error: legErr } = await pagedRows(
        (first, last) =>
          supabaseAdmin
            .from("transactions")
            .select(cols)
            .eq("user_id", userId)
            .in("split_group_id", part)
            .order("id")
            .range(first, last),
        MAX_SEARCH_ROWS,
      );
      if (legErr) return fail(500, "Database error");
      rows = rows.concat((legs as TxRow[]).filter((l) => !have.has(l.id)));
    }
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
      .eq("user_id", userId)
      .in("transaction_id", anchorIds);
    if (attErr) return fail(500, "Database error");
    for (const a of atts ?? []) {
      if (!a.transaction_id) continue;
      counts.set(a.transaction_id, (counts.get(a.transaction_id) ?? 0) + 1);
    }
  }
  const { data: accs, error: accErr } = await supabaseAdmin
    .from("accounts")
    .select("id, name, currency_code")
    .eq("user_id", userId);
  if (accErr) return fail(500, "Database error");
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
      .eq("user_id", userId)
      .in("id", catIds);
    if (catErr) return fail(500, "Database error");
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
  return { ok: true as const, data: transactions };
}

export async function bookTransaction(
  userId: string,
  payload: ReturnType<typeof normalizeTransactionInput> & {
    is_reimbursable?: boolean;
    reimbursable_counterparty?: string | null;
    id?: string;
    recurring_rule_id?: string;
  },
) {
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
  if (accErr) return fail(500, "Database error");
  if (!accs || accs.length !== accountIds.length || accs.some((a) => a.user_id !== userId)) {
    return fail(404, "Account not found");
  }
  if (payload.category_id) {
    const { data: cat, error: catErr } = await supabaseAdmin
      .from("categories")
      .select("id, user_id")
      .eq("id", payload.category_id)
      .maybeSingle();
    if (catErr) return fail(500, "Database error");
    if (!cat || cat.user_id !== userId) {
      return fail(404, "Category not found");
    }
  }

  const { data: ins, error: insErr } = await supabaseAdmin
    .from("transactions")
    .insert({ ...payload, user_id: userId })
    .select(
      "id, occurred_on, amount, destination_amount, type, source_account_id, destination_account_id, category_id, description, note, created_at",
    )
    .single();
  if (insErr) {
    log.error({
      event: "api.public.transactions.db_error",
      err: insErr.message,
      userId: userId,
    });
    return fail(500, "Internal server error");
  }
  // Fire-and-forget webhook dispatch.
  try {
    const { dispatchTransactionCreated } = await import("@/lib/notifiers/dispatch.server");
    void dispatchTransactionCreated(userId, "api", ins.id);
  } catch (e) {
    log.error({
      event: "api.public.transactions.dispatch_failed",
      err: e instanceof Error ? e.message : String(e),
    });
  }
  return { ok: true as const, data: ins };
}

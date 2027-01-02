// Server-only: notes on incoming payments which open expense they may pay back.
// Writes suggestion columns only; the user links.

import type { SupabaseClient } from "@supabase/supabase-js";

import { loadOpenExpenses, type OpenExpense } from "@/lib/openExpenses";
import {
  buildRepayPrompt,
  parseRepayLinks,
  repaymentsFromBooks,
  REPAY_SYSTEM,
  type IncomingPayment,
  type RepaySuggestion,
} from "@/lib/repaymentSuggest";
import { log } from "@/lib/logger";
import { maskNumbers } from "@/lib/pendingExamples";
import { resolveEndpoint } from "./ai.server";
import { callJsonModel } from "./statements.server";

const ROWS_PER_CALL = 60;

type Table = "statement_import_lines" | "pending_transactions";

interface Payment extends IncomingPayment {
  currency: string;
}

/**
 * Looks at `payments` and stores what was found on their rows. A row the model
 * could not be asked about stays unchecked, so the next run asks again.
 */
async function suggestAndStore(
  sb: SupabaseClient,
  userId: string,
  table: Table,
  action: "statement_classify" | "pending_enrich",
  payments: Payment[],
  expenses: OpenExpense[],
): Promise<number> {
  const store = async (ids: string[], s: RepaySuggestion | null) => {
    for (let i = 0; i < ids.length; i += 50) {
      const { error } = await sb
        .from(table)
        .update({
          suggested_repays_id: s?.expense_id ?? null,
          suggested_repays_reason: s?.reason ?? null,
          repays_checked_at: new Date().toISOString(),
        })
        .eq("user_id", userId)
        .in("id", ids.slice(i, i + 50));
      if (error) throw new Error(error.message);
    }
  };

  let found = 0;
  for (const currency of new Set(payments.map((p) => p.currency))) {
    const own = payments.filter((p) => p.currency === currency);
    const candidates = expenses.filter((e) => e.currency === currency);
    const fromBooks = repaymentsFromBooks(own, candidates);
    for (const [id, s] of fromBooks) await store([id], s);
    found += fromBooks.size;

    const rest = own.filter((p) => !fromBooks.has(p.id));
    if (rest.length === 0) continue;
    if (candidates.length === 0) {
      await store(
        rest.map((p) => p.id),
        null,
      );
      continue;
    }
    try {
      const { creds } = await resolveEndpoint(userId, action, null);
      const taken = own
        .filter((p) => fromBooks.has(p.id))
        .map((p) => ({
          payment: p as IncomingPayment,
          expense_id: fromBooks.get(p.id)!.expense_id,
        }));
      for (let i = 0; i < rest.length; i += ROWS_PER_CALL) {
        const batch = rest.slice(i, i + ROWS_PER_CALL);
        const prompt = buildRepayPrompt(batch, candidates, currency);
        const json = await callJsonModel<"links">(creds, REPAY_SYSTEM, prompt.text, {
          userId,
          fileName: null,
          source: "rows",
          part: `repayments, ${batch.length} rows`,
          kind: action,
          logRequest: true,
        });
        if (!json) continue;
        const links = parseRepayLinks(json, prompt, taken);
        for (const p of batch) {
          const s = links.get(p.id);
          if (!s) continue;
          await store([p.id], s);
          taken.push({ payment: p, expense_id: s.expense_id });
        }
        await store(
          batch.filter((p) => !links.has(p.id)).map((p) => p.id),
          null,
        );
        found += links.size;
      }
    } catch (e) {
      // No connection, or it failed: what the books found stands on its own.
      log.info({
        event: "repayments.suggest_ai_failed",
        userId,
        rows: rest.length,
        err: String(e),
      });
    }
  }
  return found;
}

async function currencies(sb: SupabaseClient, userId: string): Promise<Map<string, string>> {
  const { data, error } = await sb
    .from("accounts")
    .select("id, currency_code")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return new Map((data ?? []).map((a) => [a.id as string, a.currency_code as string]));
}

/**
 * Incoming lines of a statement, missing ones and ones whose booking repays nothing yet.
 * `force` (the Re-analyze button) also looks again at lines checked before.
 */
export async function suggestStatementRepayments(
  sb: SupabaseClient,
  userId: string,
  importId: string,
  force = false,
): Promise<number> {
  const expenses = await loadOpenExpenses(sb, userId);
  if (expenses.length === 0) return 0;
  let q = sb
    .from("statement_import_lines")
    .select(
      "id, booking_date, value_date, description, amount, match_status, matched_transaction_id",
    )
    .eq("user_id", userId)
    .eq("import_id", importId)
    .gt("amount", 0)
    .in("match_status", ["unmatched", "exact", "resolved"])
    .order("line_no")
    .limit(500);
  if (!force) q = q.is("repays_checked_at", null);
  const [{ data: lines, error }, { data: imp, error: impErr }, currency] = await Promise.all([
    q,
    sb
      .from("statement_imports")
      .select("account_id")
      .eq("id", importId)
      .eq("user_id", userId)
      .single(),
    currencies(sb, userId),
  ]);
  if (error || impErr) throw new Error((error ?? impErr)!.message);

  const booked = (lines ?? []).map((l) => l.matched_transaction_id as string | null);
  const linkable = await linkableIncomes(
    sb,
    userId,
    booked.filter((id): id is string => !!id),
  );
  const payments = (lines ?? [])
    .filter((l) => (l.match_status === "unmatched" ? true : linkable.has(l.matched_transaction_id)))
    .filter((l) => l.booking_date || l.value_date)
    .map((l) => ({
      id: l.id as string,
      date: (l.booking_date ?? l.value_date) as string,
      amount: Number(l.amount),
      text: maskNumbers(String(l.description ?? "")) ?? "",
      currency: currency.get(imp!.account_id) ?? "",
    }));
  return suggestAndStore(
    sb,
    userId,
    "statement_import_lines",
    "statement_classify",
    payments,
    expenses,
  );
}

/** Of these bookings, the plain incomes that repay nothing yet. */
async function linkableIncomes(sb: SupabaseClient, userId: string, ids: string[]) {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50);
    const [tx, links] = await Promise.all([
      sb
        .from("transactions")
        .select("id")
        .eq("user_id", userId)
        .eq("type", "income")
        .is("split_group_id", null)
        .in("id", part),
      sb
        .from("transaction_reimbursements")
        .select("settling_transaction_id")
        .eq("user_id", userId)
        .in("settling_transaction_id", part),
    ]);
    if (tx.error || links.error) throw new Error((tx.error ?? links.error)!.message);
    const linked = new Set((links.data ?? []).map((l) => l.settling_transaction_id));
    for (const t of tx.data ?? []) if (!linked.has(t.id)) out.add(t.id as string);
  }
  return out;
}

/** Incoming rows waiting in Pending that do not say yet what they repay. */
export async function suggestPendingRepayments(
  sb: SupabaseClient,
  userId: string,
  force = false,
): Promise<number> {
  const expenses = await loadOpenExpenses(sb, userId);
  if (expenses.length === 0) return 0;
  let q = sb
    .from("pending_transactions")
    .select("id, occurred_on, description, external_info, amount, source_account_id")
    .eq("user_id", userId)
    .eq("status", "pending")
    .eq("type", "income")
    .is("repays_transaction_id", null)
    .is("repays_pending_id", null)
    .order("created_at", { ascending: false })
    .limit(100);
  if (!force) q = q.is("repays_checked_at", null);
  const [{ data: rows, error }, currency] = await Promise.all([q, currencies(sb, userId)]);
  if (error) throw new Error(error.message);
  const payments = (rows ?? []).map((r) => ({
    id: r.id as string,
    date: r.occurred_on as string,
    amount: Number(r.amount),
    text: maskNumbers([r.description, r.external_info].filter(Boolean).join(" · ")) ?? "",
    currency: currency.get(r.source_account_id) ?? "",
  }));
  return suggestAndStore(sb, userId, "pending_transactions", "pending_enrich", payments, expenses);
}

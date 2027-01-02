// Server-only: imported statements for an agent. It sees what /statements shows and can fill
// in the same suggestion fields the built-in classification fills; the user books from there.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { StatementLineMatchStatus } from "@/lib/ai/statementTypes";
import { importState } from "@/lib/statementImportState";
import { statementName } from "@/lib/statementName";
import { buildImportDetail } from "./statements.detail.server";

/** What a line's status means, in words an agent can act on. */
const STATUS: Record<StatementLineMatchStatus, string> = {
  exact: "matched",
  resolved: "matched",
  probable: "probable_match",
  unmatched: "missing",
  ignored: "ignored",
};

export async function listStatements(userId: string, accountNames: ReadonlyMap<string, string>) {
  const { data: imports, error } = await supabaseAdmin
    .from("statement_imports")
    .select(
      "id, account_id, name, file_name, period_from, period_to, status, updated_at, created_at",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  const counts = await Promise.all(
    imports.map(async (imp) => {
      const { count, error: countError } = await supabaseAdmin
        .from("statement_import_lines")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("import_id", imp.id)
        .eq("match_status", "unmatched");
      if (countError) throw new Error(countError.message);
      return count ?? 0;
    }),
  );
  return imports.map((imp, i) => ({
    id: imp.id,
    name: statementName(imp),
    account: accountNames.get(imp.account_id) ?? null,
    from: imp.period_from,
    to: imp.period_to,
    state: importState(imp),
    missing: counts[i],
    imported_on: imp.created_at.slice(0, 10),
  }));
}

/** The import with its lines, or null when this user has no such import. */
export async function loadOwnStatement(userId: string, id: string) {
  const { data, error } = await supabaseAdmin
    .from("statement_imports")
    .select("id")
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? buildImportDetail(supabaseAdmin, data.id) : null;
}

type Detail = NonNullable<Awaited<ReturnType<typeof loadOwnStatement>>>;

export function describeStatement(
  detail: Detail,
  names: ReadonlyMap<string, string>,
  openOnly: boolean,
) {
  const { import: imp, lines, matched, unmatched_app } = detail;
  const shown = openOnly
    ? lines.filter((l) => l.match_status === "unmatched" || l.match_status === "probable")
    : lines;
  return {
    id: imp.id,
    name: statementName(imp),
    account: names.get(imp.account_id) ?? null,
    currency: imp.currency_code,
    from: imp.period_from,
    to: imp.period_to,
    state: importState(imp),
    closing_balance: imp.closing_balance == null ? null : Number(imp.closing_balance),
    line_count: lines.length,
    lines: shown.map((l) => {
      const tx = l.matched_transaction_id ? matched[l.matched_transaction_id] : undefined;
      return {
        line_id: l.id,
        date: l.booking_date ?? l.value_date,
        text: l.description,
        amount: l.amount,
        status: STATUS[l.match_status],
        ...(tx && {
          match: {
            transaction_id: l.matched_transaction_id,
            date: tx.occurred_on,
            amount: tx.amount,
            description: tx.description,
          },
        }),
        suggestion: {
          description: l.suggested_description ?? null,
          category: l.suggested_category_id ? (names.get(l.suggested_category_id) ?? null) : null,
          tags: l.suggested_tags ?? [],
        },
      };
    }),
    not_on_statement: unmatched_app.map((t) => ({
      transaction_id: t.transaction_id,
      date: t.occurred_on,
      amount: t.amount,
      description: t.description,
    })),
  };
}

export interface LineSuggestion {
  line_id: string;
  description?: string;
  category_id?: string;
  tags?: string[];
  transaction_id?: string;
  repays?: string;
}

/**
 * Stores suggestions for lines the user has not dealt with yet. Returns what went wrong per
 * line, so that one bad entry does not cost the others.
 */
export async function suggestForLines(
  userId: string,
  detail: Detail,
  suggestions: LineSuggestion[],
): Promise<{ line_id: string; error?: string }[]> {
  const lines = new Map(detail.lines.map((l) => [l.id, l]));
  const free = new Map(detail.unmatched_app.map((t) => [t.transaction_id, t.amount]));
  const results: { line_id: string; error?: string }[] = [];
  for (const s of suggestions) {
    const line = lines.get(s.line_id);
    const reject = (error: string) => results.push({ line_id: s.line_id, error });
    if (!line) {
      reject("No such line on this statement");
      continue;
    }
    if (line.match_status !== "unmatched" && line.match_status !== "probable") {
      reject("This line is already dealt with");
      continue;
    }
    if (s.transaction_id && !free.has(s.transaction_id)) {
      reject("transaction_id must be one from not_on_statement, and each only once");
      continue;
    }
    if (s.transaction_id && free.get(s.transaction_id)! < 0 !== line.amount < 0) {
      reject("One of the two is money in and the other money out");
      continue;
    }
    if (s.repays && line.amount <= 0) {
      reject("Only money in can repay an expense");
      continue;
    }
    const patch = {
      ...(s.description !== undefined && { suggested_description: s.description }),
      ...(s.category_id !== undefined && { suggested_category_id: s.category_id }),
      ...(s.tags !== undefined && { suggested_tags: s.tags }),
      // Offered with a "Link" button, like what the app finds itself.
      ...(s.repays && {
        suggested_repays_id: s.repays,
        suggested_repays_reason: null,
        repays_checked_at: new Date().toISOString(),
      }),
      // A probable match is one the user still has to confirm.
      ...(s.transaction_id && {
        match_status: "probable",
        matched_transaction_id: s.transaction_id,
        match_score: null,
      }),
    };
    if (Object.keys(patch).length === 0) {
      reject("Nothing to suggest");
      continue;
    }
    const { data, error } = await supabaseAdmin
      .from("statement_import_lines")
      .update(patch)
      .eq("id", line.id)
      .eq("user_id", userId)
      .in("match_status", ["unmatched", "probable"])
      .select("id");
    if (error) throw new Error(error.message);
    if (data.length === 0) {
      reject("This line is already dealt with");
      continue;
    }
    if (s.transaction_id) free.delete(s.transaction_id);
    results.push({ line_id: line.id });
  }
  return results;
}

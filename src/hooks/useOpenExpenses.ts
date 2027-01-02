import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { loadOpenExpenses, type OpenExpense } from "@/lib/openExpenses";

async function currentUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  return data.user.id;
}

/** The expenses somebody still owes the user for, with what is left of each. */
export function useOpenExpenses() {
  return useQuery<OpenExpense[]>({
    queryKey: ["open_expenses"],
    queryFn: async () => loadOpenExpenses(supabase, await currentUserId()),
  });
}

/** What each of these booked incomes repays, by its id. */
export function useRepaidBy(incomeIds: string[]) {
  const ids = [...incomeIds].sort();
  return useQuery({
    queryKey: ["open_expenses", "repaid_by", ids],
    enabled: ids.length > 0,
    queryFn: async () => {
      const out = new Map<string, string>();
      for (let i = 0; i < ids.length; i += 50) {
        const { data: links, error } = await supabase
          .from("transaction_reimbursements")
          .select("original_transaction_id, settling_transaction_id")
          .in("settling_transaction_id", ids.slice(i, i + 50));
        if (error) throw error;
        if (!links?.length) continue;
        const { data: expenses, error: expErr } = await supabase
          .from("transactions")
          .select("id, description")
          .in("id", [...new Set(links.map((l) => l.original_transaction_id))]);
        if (expErr) throw expErr;
        const name = new Map((expenses ?? []).map((e) => [e.id, e.description ?? ""]));
        for (const l of links) {
          out.set(l.settling_transaction_id, name.get(l.original_transaction_id) ?? "");
        }
      }
      return out;
    },
  });
}

/** Links two booked entries; false when nothing could be linked. */
export async function linkRepayment(expenseId: string, incomeId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("link_repayment", {
    p_user_id: await currentUserId(),
    p_original_id: expenseId,
    p_settling_id: incomeId,
  });
  if (error) throw error;
  return Number(data) > 0;
}

/** Forgets a suggestion. Only "Re-analyze" or "Suggest details" looks again. */
export async function dismissRepayment(
  table: "statement_import_lines" | "pending_transactions",
  id: string,
): Promise<void> {
  const { error } = await supabase
    .from(table)
    .update({ suggested_repays_id: null, suggested_repays_reason: null })
    .eq("id", id);
  if (error) throw error;
}

/** Says what a pending income repays; confirming it makes the link. */
export async function setPendingRepays(pendingId: string, expenseId: string): Promise<void> {
  const { error } = await supabase
    .from("pending_transactions")
    .update({ repays_transaction_id: expenseId, repays_pending_id: null })
    .eq("id", pendingId)
    .eq("status", "pending");
  if (error) throw error;
}

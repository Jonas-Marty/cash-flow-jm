import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { dismissRepayment, setPendingRepays, useOpenExpenses } from "@/hooks/useOpenExpenses";
import type { Account, PendingTransaction, TxType } from "@/lib/finance";
import type { OpenExpense } from "@/lib/openExpenses";

/** Whether a pending row can still be told what it repays. */
export function canRepay(p: PendingTransaction, type: TxType): boolean {
  return (
    p.status === "pending" &&
    type === "income" &&
    !p.repays_transaction_id &&
    !p.repays_pending_id &&
    !p.is_reimbursable
  );
}

/** Open expenses as pending rows see them, and the writes that go with them. */
export function usePendingRepay(accounts: Account[]) {
  const qc = useQueryClient();
  const open = useOpenExpenses().data ?? [];
  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["pending_transactions"] }),
      qc.invalidateQueries({ queryKey: ["open_expenses"] }),
    ]);
  const expensesFor = (accountId: string) => {
    const currency = accounts.find((a) => a.id === accountId)?.currency_code;
    return open.filter((e) => e.currency === currency);
  };
  return {
    expensesFor,
    openOf: (expenseId: string) => open.find((e) => e.id === expenseId)?.open ?? 0,
    suggestedFor: (p: PendingTransaction, type: TxType, accountId: string): OpenExpense | null =>
      (canRepay(p, type) && expensesFor(accountId).find((e) => e.id === p.suggested_repays_id)) ||
      null,
    link: async (ids: string[], expense: OpenExpense): Promise<boolean> => {
      try {
        for (const id of ids) await setPendingRepays(id, expense.id);
        return true;
      } catch (e) {
        fail(e);
        return false;
      } finally {
        await refresh();
      }
    },
    dismiss: (id: string) => dismissRepayment("pending_transactions", id).then(refresh).catch(fail),
  };
}

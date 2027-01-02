import { RepaymentSuggestion } from "@/components/repayments/RepaymentLink";
import { canRepay, type usePendingRepay } from "@/hooks/usePendingRepay";
import type { PendingTransaction, TxType } from "@/lib/finance";
import type { OpenExpense } from "@/lib/openExpenses";

/** The suggestion under a pending income; the link itself is made on confirm. */
export function PendingRepaySuggestion({
  p,
  type,
  accountId,
  symbol,
  repay,
  onLinked,
}: {
  p: PendingTransaction;
  type: TxType;
  accountId: string;
  symbol: string;
  repay: ReturnType<typeof usePendingRepay>;
  onLinked: (e: OpenExpense) => void;
}) {
  const expenses = repay.expensesFor(accountId);
  if (!canRepay(p, type) || expenses.length === 0) return null;
  return (
    <RepaymentSuggestion
      suggested={repay.suggestedFor(p, type, accountId)}
      reason={p.suggested_repays_reason}
      expenses={expenses}
      symbol={symbol}
      onLink={async (e) => {
        if (await repay.link([p.id], e)) onLinked(e);
      }}
      onDismiss={() => void repay.dismiss(p.id)}
    />
  );
}

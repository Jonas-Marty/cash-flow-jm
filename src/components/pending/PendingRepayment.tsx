import { useQuery, useQueryClient } from "@tanstack/react-query";
import { HandCoins, X } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/i18n";
import {
  clearPendingRepayment,
  fetchRepaidDescription,
  type PendingTransaction,
} from "@/lib/finance";

/**
 * What a pending entry has to do with money paid back: an expense others will
 * repay, or the expense this income repays. Confirming links the two.
 */
export function PendingRepayment({ p }: { p: PendingTransaction }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const repays = !!(p.repays_transaction_id || p.repays_pending_id);
  const q = useQuery({
    queryKey: [
      "pending_transactions",
      "repaid",
      p.repays_transaction_id ?? null,
      p.repays_pending_id ?? null,
    ],
    queryFn: () => fetchRepaidDescription(p),
    enabled: repays,
  });
  if (!repays && !p.is_reimbursable) return null;

  const label = repays
    ? t(p.status === "pending" ? "repay.will" : "pending.repays", {
        what: q.data || t("pending.row.untitled"),
      })
    : p.reimbursable_counterparty
      ? t("pending.reimbursable.from", { who: p.reimbursable_counterparty })
      : t("pending.reimbursable");
  const clear = async () => {
    try {
      await clearPendingRepayment(p.id);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["pending_transactions"] }),
        qc.invalidateQueries({ queryKey: ["open_expenses"] }),
      ]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Badge variant="secondary" className="mt-1 max-w-full gap-1 text-[10px] font-normal">
      <HandCoins className="h-3 w-3 shrink-0" />
      <span className="min-w-0 truncate" title={label}>
        {label}
      </span>
      {p.status === "pending" && (
        <button
          type="button"
          className="shrink-0 rounded-sm hover:text-destructive"
          aria-label={t("pending.repayment.remove")}
          title={t("pending.repayment.remove")}
          onClick={() => void clear()}
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </Badge>
  );
}

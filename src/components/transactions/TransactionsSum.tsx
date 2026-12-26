import * as React from "react";

import { useI18n } from "@/i18n";
import { fmtMoney, type Account, type Settings, type Transaction } from "@/lib/finance";
import { sumTransactions } from "@/lib/transactionsView";
import { cn } from "@/lib/utils";

/** The sum of a list of bookings; nothing when only transfers are in it. */
export function TransactionsSum({
  txs,
  accountById,
  settings,
  className,
}: {
  txs: Transaction[];
  accountById: Map<string, Account>;
  settings: Settings | null | undefined;
  className?: string;
}) {
  const { t: tr } = useI18n();
  const main = settings?.currency_code ?? "CHF";
  const totals = React.useMemo(
    () => sumTransactions(txs, (id) => accountById.get(id)?.currency_code, main),
    [txs, accountById, main],
  );
  if (totals.length === 0) return null;

  const symbolOf = (code: string) =>
    code === main
      ? (settings?.currency_symbol ?? code)
      : (Array.from(accountById.values()).find((a) => a.currency_code === code)?.currency_symbol ??
        code);
  const signed = (n: number, code: string) => (n > 0 ? "+" : "") + fmtMoney(n, symbolOf(code));
  const join = (pick: (t: (typeof totals)[number]) => number) =>
    totals.map((t) => signed(pick(t), t.code)).join(" / ");

  return (
    <span
      className={cn("text-muted-foreground", className)}
      title={tr("tx.sum.detail", {
        income: join((t) => t.income),
        expense: join((t) => (t.expense === 0 ? 0 : -t.expense)),
      })}
    >
      {tr("tx.sum")}{" "}
      {totals.map((t, i) => (
        <React.Fragment key={t.code}>
          {i > 0 && " · "}
          <span
            className={cn(
              "whitespace-nowrap font-medium tabular-nums",
              t.net < 0 ? "text-destructive" : t.net > 0 ? "text-success" : "text-foreground",
            )}
          >
            {signed(t.net, t.code)}
          </span>
        </React.Fragment>
      ))}
    </span>
  );
}

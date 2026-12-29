import * as React from "react";

import { useI18n } from "@/i18n";
import { fmtMoney, type Account, type Settings, type Transaction } from "@/lib/finance";
import { sumTransactions } from "@/lib/transactionsView";
import { cn } from "@/lib/utils";

interface Props {
  txs: Transaction[];
  accountById: Map<string, Account>;
  settings: Settings | null | undefined;
  className?: string;
}

function useTotals({ txs, accountById, settings }: Props) {
  const main = settings?.currency_code ?? "CHF";
  const totals = React.useMemo(
    () => sumTransactions(txs, (id) => accountById.get(id)?.currency_code, main),
    [txs, accountById, main],
  );
  const symbolOf = (code: string) =>
    code === main
      ? (settings?.currency_symbol ?? code)
      : (Array.from(accountById.values()).find((a) => a.currency_code === code)?.currency_symbol ??
        code);
  const signed = (n: number, code: string) => (n > 0 ? "+" : "") + fmtMoney(n, symbolOf(code));
  return { totals, signed };
}

const toneOf = (n: number) =>
  n < 0 ? "text-destructive" : n > 0 ? "text-success" : "text-foreground";

/** The sum of a list of bookings; nothing when only transfers are in it. */
export function TransactionsSum(props: Props) {
  const { t: tr } = useI18n();
  const { totals, signed } = useTotals(props);
  if (totals.length === 0) return null;

  const join = (pick: (t: (typeof totals)[number]) => number) =>
    totals.map((t) => signed(pick(t), t.code)).join(" / ");

  return (
    <span
      className={cn("text-muted-foreground", props.className)}
      title={tr("tx.sum.detail", {
        income: join((t) => t.income),
        expense: join((t) => (t.expense === 0 ? 0 : -t.expense)),
      })}
    >
      {tr("tx.sum")}{" "}
      {totals.map((t, i) => (
        <React.Fragment key={t.code}>
          {i > 0 && " · "}
          <span className={cn("whitespace-nowrap font-medium tabular-nums", toneOf(t.net))}>
            {signed(t.net, t.code)}
          </span>
        </React.Fragment>
      ))}
    </span>
  );
}

function Figure({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <span className="whitespace-nowrap text-xs text-foreground/70">
      {label} <span className={cn("text-[13px] font-medium tabular-nums", tone)}>{value}</span>
    </span>
  );
}

/**
 * The figures of the ticked bookings, like a spreadsheet's status bar: sum and
 * average, income and expenses when both are ticked, and the transfers that the
 * sum leaves out.
 */
export function SelectionSums(props: Props) {
  const { t: tr } = useI18n();
  const { totals, signed } = useTotals(props);
  const { txs, accountById, settings, className } = props;

  const transfers = txs.filter((t) => t.type === "transfer");
  const transferred = new Map<string, number>();
  for (const t of transfers) {
    const sym =
      accountById.get(t.source_account_id)?.currency_symbol ?? settings?.currency_symbol ?? "CHF";
    transferred.set(sym, (transferred.get(sym) ?? 0) + Number(t.amount));
  }

  return (
    <div className={cn("flex flex-wrap items-baseline gap-x-6 gap-y-1", className)}>
      <div className="space-y-1">
        {totals.map((t) => (
          <div key={t.code} className="flex flex-wrap items-baseline gap-x-5 gap-y-0.5">
            <span className="w-full whitespace-nowrap text-xs text-foreground/70 sm:w-auto">
              {tr("tx.sum")}{" "}
              <span className={cn("text-lg font-semibold leading-6 tabular-nums", toneOf(t.net))}>
                {signed(t.net, t.code)}
              </span>
            </span>
            {t.income > 0 && t.expense > 0 && (
              <>
                <Figure
                  label={tr("tx.sum.expense")}
                  value={signed(-t.expense, t.code)}
                  tone="text-destructive"
                />
                <Figure
                  label={tr("tx.sum.income")}
                  value={signed(t.income, t.code)}
                  tone="text-success"
                />
              </>
            )}
            {t.count > 1 && (
              <Figure
                label={tr("tx.sum.average")}
                value={signed(t.net / t.count, t.code)}
                tone="text-foreground"
              />
            )}
          </div>
        ))}
      </div>
      {transfers.length > 0 && (
        <span className="text-xs text-foreground/70">
          {tr(transfers.length === 1 ? "tx.sum.transfers_one" : "tx.sum.transfers", {
            n: transfers.length,
            amount: Array.from(transferred, ([sym, sum]) => fmtMoney(sum, sym)).join(" / "),
          })}
        </span>
      )}
    </div>
  );
}

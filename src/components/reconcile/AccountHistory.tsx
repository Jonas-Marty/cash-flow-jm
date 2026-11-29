import * as React from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { format, parseISO, subDays } from "date-fns";
import { ChevronRight, Check } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { useDateFormat } from "@/lib/dateFormat";
import { fmtMoney, todayISO, type Account } from "@/lib/finance";
import {
  buildHistoryDays,
  fetchAccountHistory,
  type HistoryDay,
  type HistoryTx,
  type HistoryUnposted,
} from "@/lib/accountHistory";
import { cn } from "@/lib/utils";

/** Days loaded at first and added by each "load older". */
const PAGE_DAYS = 60;

const signed = (n: number) => {
  const abs = Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return n > 0.004 ? `+${abs}` : n < -0.004 ? `−${abs}` : `±${abs}`;
};
const tone = (n: number) =>
  n > 0.004 ? "text-success" : n < -0.004 ? "text-destructive" : "text-muted-foreground";

/**
 * Day-end balances of one account, newest first, for comparing against
 * e-banking. Balances are posted entries only; unposted items get a ⚠ on
 * their day, with the balance including them on hover or tap.
 */
export function AccountHistory({
  account,
  backSearch,
}: {
  account: Account;
  /** The reconcile page's search, so editing an entry returns here. */
  backSearch: Record<string, unknown>;
}) {
  const { t } = useI18n();
  const [pages, setPages] = React.useState(1);
  React.useEffect(() => setPages(1), [account.id]);
  const to = todayISO();
  const from = format(subDays(parseISO(to), PAGE_DAYS * pages - 1), "yyyy-MM-dd");

  const q = useQuery({
    queryKey: ["account_history", account.id, from, to],
    queryFn: () => fetchAccountHistory(account.id, from, to),
    placeholderData: (prev) => prev,
  });
  const days = React.useMemo(() => (q.data ? buildHistoryDays(q.data, from) : []), [q.data, from]);
  const sym = account.currency_symbol;
  const [open, setOpen] = React.useState<Set<string>>(new Set());
  const toggle = (d: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(d)) next.delete(d);
      else next.add(d);
      return next;
    });

  return (
    <Card>
      <CardHeader className="flex-row items-baseline justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="text-sm">{t("reconcile.history.title")}</CardTitle>
        <span className="text-right text-xs text-muted-foreground">
          {t("reconcile.history.range", { days: PAGE_DAYS * pages })}
        </span>
      </CardHeader>
      <CardContent className="p-0">
        <div className="hidden grid-cols-[minmax(0,1fr)_6.5rem_9.5rem_11.5rem] gap-3 border-b px-4 py-1.5 text-[11px] uppercase tracking-wide text-muted-foreground sm:grid">
          <span>{t("reconcile.history.col.day")}</span>
          <span className="text-right">{t("reconcile.history.col.change")}</span>
          <span className="text-right">{t("reconcile.history.col.balance")}</span>
          <span className="text-right">{t("reconcile.history.col.bank")}</span>
        </div>
        {q.isLoading ? (
          <p className="px-6 py-8 text-center text-sm text-muted-foreground">
            {t("common.loading")}
          </p>
        ) : q.isError ? (
          <p className="px-6 py-8 text-center text-sm text-destructive">
            {(q.error as Error).message}
          </p>
        ) : (
          <div className="divide-y">
            {days.length === 0 && (
              <p className="px-6 py-6 text-center text-sm text-muted-foreground">
                {t("reconcile.history.empty")}
              </p>
            )}
            {days.map((d) => (
              <DayRow
                key={d.date}
                day={d}
                sym={sym}
                open={open.has(d.date)}
                onToggle={() => toggle(d.date)}
                backSearch={backSearch}
              />
            ))}
            {q.data && !q.data.has_older && (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm italic text-muted-foreground sm:grid sm:grid-cols-[minmax(0,1fr)_6.5rem_9.5rem_11.5rem]">
                <span>{t("reconcile.history.opening")}</span>
                <span className="hidden sm:block" />
                <span className="text-right tabular-nums">
                  {fmtMoney(q.data.opening_balance, sym)}
                </span>
              </div>
            )}
          </div>
        )}
        {q.data?.has_older && (
          <div className="border-t p-3 text-center">
            <Button
              variant="outline"
              size="sm"
              disabled={q.isFetching}
              onClick={() => setPages((p) => p + 1)}
            >
              {q.isFetching ? t("common.loading") : t("reconcile.history.older")}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function DayRow({
  day,
  sym,
  open,
  onToggle,
  backSearch,
}: {
  day: HistoryDay;
  sym: string;
  open: boolean;
  onToggle: () => void;
  backSearch: Record<string, unknown>;
}) {
  const { t, locale } = useI18n();
  const dateFmt = useDateFormat();
  const dateLabel = `${format(parseISO(day.date), "EEEEEE", { locale })} ${format(parseISO(day.date), dateFmt, { locale })}`;
  const n = day.transactions.length;
  const what = [
    n > 0 ? t(n === 1 ? "reconcile.history.entries_one" : "reconcile.history.entries", { n }) : "",
    day.unposted.length > 0
      ? n > 0
        ? t("reconcile.history.unposted_n", { n: day.unposted.length })
        : t("reconcile.history.only_unposted")
      : "",
    n === 0 && day.unposted.length === 0 ? t("reconcile.history.only_statement") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const differs = day.diff !== null && Math.abs(day.diff) >= 0.005;
  const expandable = n > 0 || day.unposted.length > 0;

  const bank = day.statement ? (
    <span className="inline-flex items-center gap-1.5 tabular-nums">
      <span className="text-xs">{fmtMoney(day.statement.statement_balance, sym)}</span>
      {differs ? (
        <span className="rounded-full bg-destructive/10 px-1.5 text-[11px] font-semibold text-destructive">
          {signed(day.diff ?? 0)}
        </span>
      ) : (
        <span className="inline-flex items-center gap-0.5 rounded-full bg-success/10 px-1.5 text-[11px] text-success">
          <Check className="h-3 w-3" />
          {t("reconcile.status.matches")}
        </span>
      )}
    </span>
  ) : (
    <span className="text-muted-foreground">—</span>
  );

  const balance = (
    <span className="inline-flex items-center justify-end gap-1.5 font-semibold tabular-nums">
      {fmtMoney(day.balance, sym)}
      {day.unposted.length > 0 && <UnpostedMark day={day} sym={sym} />}
    </span>
  );

  return (
    <div
      className={cn(
        differs && "bg-destructive/5",
        day.divergesHere && "shadow-[inset_3px_0_0_var(--destructive)]",
      )}
    >
      <div
        role={expandable ? "button" : undefined}
        tabIndex={expandable ? 0 : undefined}
        aria-expanded={expandable ? open : undefined}
        onClick={expandable ? onToggle : undefined}
        onKeyDown={(e) => {
          if (expandable && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            onToggle();
          }
        }}
        className={cn("px-4 py-2.5 text-sm", expandable && "cursor-pointer hover:bg-muted/40")}
      >
        {/* Desktop */}
        <div className="hidden items-center gap-3 sm:grid sm:grid-cols-[minmax(0,1fr)_6.5rem_9.5rem_11.5rem]">
          <span className="flex min-w-0 items-center gap-1">
            <ChevronRight
              className={cn(
                "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform",
                open && "rotate-90",
                !expandable && "invisible",
              )}
            />
            <span className="whitespace-nowrap">{dateLabel}</span>
            <span className="truncate text-xs text-muted-foreground" title={what}>
              · {what}
            </span>
          </span>
          <span className={cn("text-right tabular-nums", tone(day.net))}>{signed(day.net)}</span>
          <span className="text-right">{balance}</span>
          <span className="text-right">{bank}</span>
        </div>
        {/* Phone */}
        <div className="space-y-0.5 sm:hidden">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{dateLabel}</span>
            {balance}
          </div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">{what}</span>
            <span className={cn("tabular-nums", tone(day.net))}>{signed(day.net)}</span>
          </div>
          {day.statement && (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{t("reconcile.history.col.bank")}</span>
              {bank}
            </div>
          )}
        </div>
      </div>
      {open && expandable && (
        <div className="space-y-0.5 bg-muted/30 py-1.5 pl-6 pr-4 text-sm sm:pl-9">
          {day.transactions.map((tx) => (
            <TxLine key={tx.id} tx={tx} sym={sym} backSearch={backSearch} />
          ))}
          {day.unposted.map((u) => (
            <UnpostedLine key={`${u.kind}:${u.id}`} u={u} />
          ))}
        </div>
      )}
    </div>
  );
}

function txLabel(tx: HistoryTx): { title: string; meta: string | null } {
  const other = tx.other_account ? `${tx.amount < 0 ? "→" : "←"} ${tx.other_account}` : null;
  if (tx.type === "transfer")
    return { title: tx.description || other || "—", meta: tx.description ? other : null };
  return { title: tx.description || tx.category || "—", meta: tx.description ? tx.category : null };
}

function TxLine({
  tx,
  backSearch,
}: {
  tx: HistoryTx;
  sym: string;
  backSearch: Record<string, unknown>;
}) {
  const { title, meta } = txLabel(tx);
  return (
    <div className="flex items-center justify-between gap-3 py-0.5">
      <span className="min-w-0 truncate">
        <Link
          to="/edit/$id"
          params={{ id: tx.id }}
          search={{ back: backSearch, backTo: "reconcile" }}
          className="underline decoration-dotted underline-offset-2 hover:decoration-solid"
        >
          {title}
        </Link>
        {meta && <span className="text-xs text-muted-foreground"> · {meta}</span>}
      </span>
      <span className={cn("shrink-0 tabular-nums", tone(tx.amount))}>{signed(tx.amount)}</span>
    </div>
  );
}

function UnpostedLine({ u }: { u: HistoryUnposted }) {
  const { t } = useI18n();
  const kind = t(
    u.kind === "pending" ? "reconcile.history.kind.pending" : "reconcile.history.kind.recurring",
  );
  const title = u.description || "—";
  return (
    <div className="flex items-center justify-between gap-3 py-0.5 italic text-warning-foreground dark:text-warning">
      <span className="min-w-0 truncate">
        ⚠{" "}
        {u.kind === "pending" ? (
          <Link to="/pending" className="underline decoration-dotted underline-offset-2">
            {title}
          </Link>
        ) : (
          title
        )}
        <span className="text-xs text-muted-foreground">
          {" "}
          · {kind} · {t("reconcile.history.not_posted")}
        </span>
      </span>
      <span className="shrink-0 tabular-nums">{signed(u.amount)}</span>
    </div>
  );
}

/** ⚠ next to the balance: hover (desktop) or tap (phone) for the balance incl. unposted items. */
function UnpostedMark({ day, sym }: { day: HistoryDay; sym: string }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = React.useState(false);
  const hoverOpened = React.useRef(false);
  const shortDate = (iso: string) => format(parseISO(iso), "dd.MM.", { locale });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("reconcile.history.unposted_title", { date: shortDate(day.date) })}
          // Radix toggles on click too; preventDefault keeps it to this one handler.
          // A mouse opens it by hovering, so its click only keeps it open.
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen((o) => (hoverOpened.current ? true : !o));
          }}
          onPointerEnter={(e) => {
            if (e.pointerType !== "mouse") return;
            hoverOpened.current = true;
            setOpen(true);
          }}
          onPointerLeave={(e) => {
            if (e.pointerType !== "mouse") return;
            hoverOpened.current = false;
            setOpen(false);
          }}
          className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-full border border-warning bg-warning/15 text-xs font-bold text-warning-foreground dark:text-warning"
        >
          !
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-72 p-3 text-xs"
        onClick={(e) => e.stopPropagation()}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <div className="mb-1.5 text-sm font-medium">
          {t("reconcile.history.unposted_title", { date: shortDate(day.date) })}
        </div>
        <div className="max-h-48 space-y-0.5 overflow-y-auto">
          {day.unpostedUpTo.map((u) => (
            <div key={`${u.kind}:${u.id}`} className="flex justify-between gap-2">
              <span className="min-w-0">
                {shortDate(u.occurred_on)} {u.description || "—"}
                <span className="text-muted-foreground">
                  {" "}
                  ·{" "}
                  {t(
                    u.kind === "pending"
                      ? "reconcile.history.kind.pending"
                      : "reconcile.history.kind.recurring",
                  )}
                </span>
              </span>
              <span className={cn("shrink-0 tabular-nums", tone(u.amount))}>
                {signed(u.amount)}
              </span>
            </div>
          ))}
        </div>
        <div className="my-2 border-t" />
        <div className="flex justify-between gap-2">
          <span>{t("reconcile.history.balance_posted")}</span>
          <span className="whitespace-nowrap tabular-nums">{fmtMoney(day.balance, sym)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span>{t("reconcile.history.unposted_sum", { n: day.unpostedUpTo.length })}</span>
          <span className={cn("whitespace-nowrap tabular-nums", tone(day.unpostedTotal))}>
            {signed(day.unpostedTotal)}
          </span>
        </div>
        <div className="flex justify-between gap-2 font-semibold">
          <span>{t("reconcile.history.balance_incl")}</span>
          <span className="whitespace-nowrap tabular-nums">
            {fmtMoney(day.balance + day.unpostedTotal, sym)}
          </span>
        </div>
      </PopoverContent>
    </Popover>
  );
}

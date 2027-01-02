import * as React from "react";
import { format, parseISO } from "date-fns";
import { Check, HandCoins, Link2, Sparkles, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { useDateFormat } from "@/lib/dateFormat";
import { fmtMoney } from "@/lib/finance";
import type { OpenExpense } from "@/lib/openExpenses";
import { readReason } from "@/lib/repaymentSuggest";

/** A sentence with the name of the expense in bold. */
function Named({ k, what, vars }: { k: string; what: string; vars?: Record<string, string> }) {
  const { t } = useI18n();
  const [before, after] = t(k, { ...vars, what: "\u0000" }).split("\u0000");
  return (
    <>
      {before}
      <span className="font-medium">{what || t("pending.row.untitled")}</span>
      {after}
    </>
  );
}

/** Lists the open expenses in the payment's currency. */
function ExpensePicker({
  expenses,
  symbol,
  label,
  icon,
  onPick,
}: {
  expenses: OpenExpense[];
  symbol: string;
  label: string;
  icon?: React.ReactNode;
  onPick: (e: OpenExpense) => void;
}) {
  const { t, locale } = useI18n();
  const dateFmt = useDateFormat();
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs">
          {icon}
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[calc(100vw-2rem)] p-0" align="start">
        <Command>
          <CommandInput placeholder={t("repay.search")} />
          <CommandList>
            <CommandEmpty>{t("repay.none_open")}</CommandEmpty>
            {expenses.map((e) => (
              <CommandItem
                key={e.id}
                value={`${e.description} ${e.counterparty ?? ""} ${e.amount.toFixed(2)} ${e.id}`}
                onSelect={() => {
                  setOpen(false);
                  onPick(e);
                }}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate">{e.description || t("pending.row.untitled")}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {[format(parseISO(e.occurred_on), dateFmt, { locale }), e.counterparty]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {t("repay.open", { amount: fmtMoney(e.open, symbol) })}
                </span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** What an incoming payment repays. Without `onRemove` the link exists already. */
export function RepaymentBadge({ what, onRemove }: { what: string; onRemove?: () => void }) {
  const { t } = useI18n();
  const key = onRemove ? "repay.will" : "pending.repays";
  return (
    <Badge variant="secondary" className="max-w-full gap-1 text-xs font-normal">
      <HandCoins className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 truncate" title={what}>
        <Named k={key} what={what} />
      </span>
      {onRemove && (
        <button
          type="button"
          className="shrink-0 rounded-sm hover:text-destructive"
          aria-label={t("pending.repayment.remove")}
          title={t("pending.repayment.remove")}
          onClick={onRemove}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </Badge>
  );
}

/** "Repays: dinner?" with why, or a button to pick the expense when nothing is suggested. */
export function RepaymentSuggestion({
  suggested,
  reason,
  expenses,
  symbol,
  booked,
  onLink,
  onDismiss,
}: {
  suggested: OpenExpense | null;
  reason: unknown;
  /** What the payment could repay, for picking another one. */
  expenses: OpenExpense[];
  symbol: string;
  /** The payment is booked: linking takes effect at once. */
  booked?: boolean;
  onLink: (e: OpenExpense) => void;
  onDismiss: () => void;
}) {
  const { t, locale } = useI18n();
  const dateFmt = useDateFormat();
  if (!suggested) {
    return (
      <ExpensePicker
        expenses={expenses}
        symbol={symbol}
        label={t("repay.link_to")}
        icon={<Link2 className="mr-1 h-3.5 w-3.5" />}
        onPick={onLink}
      />
    );
  }
  const r = readReason(reason);
  const why =
    r?.kind === "person"
      ? t("repay.why.person", { who: r.who })
      : r?.kind === "amount"
        ? t("repay.why.amount", { n: String(r.n) })
        : r?.text;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-dashed border-primary/40 bg-primary/5 px-2.5 py-1.5 text-xs">
      <div className="flex min-w-0 flex-1 basis-56 items-start gap-1.5">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
        <div className="min-w-0 break-words">
          <div>
            <Named k="repay.suggest" what={suggested.description} />
          </div>
          <div className="text-muted-foreground">
            {[
              why,
              format(parseISO(suggested.occurred_on), dateFmt, { locale }),
              t("repay.open_of", {
                open: fmtMoney(suggested.open, symbol),
                amount: fmtMoney(suggested.amount, symbol),
              }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          onClick={() => onLink(suggested)}
        >
          <Check className="mr-1 h-3.5 w-3.5" />
          {t(booked ? "repay.link_now" : "repay.link")}
        </Button>
        <ExpensePicker
          expenses={expenses}
          symbol={symbol}
          label={t("repay.other")}
          onPick={onLink}
        />
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 w-7 p-0"
          aria-label={t("repay.dismiss")}
          title={t("repay.dismiss")}
          onClick={onDismiss}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

/** One tap for several payments that repay the same expense. */
export function RepaymentBanner({
  n,
  more,
  what,
  open,
  after,
  symbol,
  onLinkAll,
}: {
  n: number;
  /** Some payments are linked to it already. */
  more: boolean;
  what: string;
  open: number;
  after: number;
  symbol: string;
  onLinkAll: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
      <HandCoins className="h-4 w-4 shrink-0 text-primary" />
      <div className="min-w-0 flex-1 basis-56 break-words">
        <div>
          <Named
            k={more ? "repay.group_more" : "repay.group"}
            what={what}
            vars={{ n: String(n) }}
          />
        </div>
        <div className="text-xs text-muted-foreground">
          {t("repay.group_open", {
            open: fmtMoney(open, symbol),
            after: fmtMoney(after, symbol),
          })}
        </div>
      </div>
      <Button type="button" size="sm" onClick={onLinkAll}>
        {t("repay.link_all", { n: String(n) })}
      </Button>
    </div>
  );
}

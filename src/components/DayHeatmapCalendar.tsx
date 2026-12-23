import * as React from "react";
import { DayPicker, type DayButtonProps } from "react-day-picker";
import type { Locale } from "date-fns";
import { addMonths, endOfMonth, endOfWeek, format, startOfMonth, startOfWeek } from "date-fns";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { DayPreview } from "@/components/DayPreview";
import {
  fetchTransactionsRange,
  type Transaction,
  type Account,
  type Category,
} from "@/lib/finance";
import { baseAmount } from "@/lib/baseValues";

const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

type Bucket = "expHi" | "expLo" | "incHi" | "incLo" | "neutral" | null;

function bucketFor(net: number, count: number, threshold: number): Bucket {
  if (count === 0) return null;
  if (net === 0) return "neutral";
  if (net < 0) return Math.abs(net) > threshold ? "expHi" : "expLo";
  return net > threshold ? "incHi" : "incLo";
}

const bucketClass: Record<Exclude<Bucket, null>, string> = {
  expHi: "bg-destructive/35 hover:bg-destructive/40",
  expLo: "bg-destructive/15 hover:bg-destructive/20",
  incHi: "bg-success/35 hover:bg-success/40",
  incLo: "bg-success/15 hover:bg-success/20",
  neutral: "bg-muted/60 hover:bg-muted/70",
};

const LONG_PRESS_MS = 500;
const TWO_MONTH_MIN_WIDTH = 440;
const THREE_MONTH_MIN_WIDTH = 680;

function monthCountForWidth(width: number): 1 | 2 | 3 {
  if (width >= THREE_MONTH_MIN_WIDTH) return 3;
  if (width >= TWO_MONTH_MIN_WIDTH) return 2;
  return 1;
}

/** The selected month is centered whenever more than one month fits. */
function initialVisibleMonth(selectedMonth: Date, monthCount: number): Date {
  return monthCount === 1 ? selectedMonth : addMonths(selectedMonth, -1);
}

interface Props {
  selected: Date;
  onSelect: (d: Date) => void;
  accounts: Account[];
  categories: Category[];
  threshold: number;
  symbol: string;
  locale?: Locale;
  labels: { title: string; empty: string; net: string };
  className?: string;
}

interface HeatmapDays {
  byDay: Map<string, { net: number; count: number; txs: Transaction[] }>;
  threshold: number;
  accounts: Account[];
  categories: Category[];
  symbol: string;
  locale?: Locale;
  labels: Props["labels"];
}

/** What the day buttons read; DayPicker renders them, so they can't take props. */
const HeatmapContext = React.createContext<HeatmapDays | null>(null);

function HeatmapDayButton({ day, modifiers, className: btnCls, ...rest }: DayButtonProps) {
  const { byDay, threshold, accounts, categories, symbol, locale, labels } =
    React.useContext(HeatmapContext)!;
  const date = day.date;
  const k = dayKey(date);
  const entry = byDay.get(k);
  const bucket = bucketFor(entry?.net ?? 0, entry?.count ?? 0, threshold);
  const tint = bucket ? bucketClass[bucket] : "";

  const [open, setOpen] = React.useState(false);
  const timer = React.useRef<number | null>(null);
  const longPressed = React.useRef(false);

  const startPress = () => {
    longPressed.current = false;
    timer.current = window.setTimeout(() => {
      longPressed.current = true;
      setOpen(true);
    }, LONG_PRESS_MS);
  };
  const cancelPress = () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };

  return (
    <HoverCard open={open} onOpenChange={setOpen} openDelay={250} closeDelay={100}>
      <HoverCardTrigger asChild>
        <button
          {...rest}
          type="button"
          data-selected-single={modifiers.selected || undefined}
          data-today={modifiers.today || undefined}
          onPointerDown={(e) => {
            rest.onPointerDown?.(e);
            startPress();
          }}
          onPointerUp={(e) => {
            rest.onPointerUp?.(e);
            cancelPress();
          }}
          onPointerLeave={(e) => {
            rest.onPointerLeave?.(e as never);
            cancelPress();
          }}
          onPointerCancel={(e) => {
            rest.onPointerCancel?.(e as never);
            cancelPress();
          }}
          onPointerMove={(e) => {
            rest.onPointerMove?.(e as never);
            cancelPress();
          }}
          onClick={(e) => {
            if (longPressed.current) {
              e.preventDefault();
              e.stopPropagation();
              longPressed.current = false;
              return;
            }
            rest.onClick?.(e);
          }}
          className={cn(
            "relative flex aspect-square w-full items-center justify-center rounded-md text-sm transition-colors",
            "hover:ring-1 hover:ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            "data-[selected-single=true]:bg-primary data-[selected-single=true]:text-primary-foreground data-[selected-single=true]:font-semibold",
            "data-[today=true]:ring-1 data-[today=true]:ring-primary/40",
            modifiers.outside && "text-muted-foreground/60",
            modifiers.disabled && "opacity-40",
            !modifiers.selected && tint,
            btnCls as string,
          )}
        >
          {format(date, "d")}
          {entry && entry.count > 0 && !modifiers.selected && (
            <span className="pointer-events-none absolute bottom-0.5 right-1 text-[9px] font-medium tabular-nums opacity-70">
              {entry.count}
            </span>
          )}
        </button>
      </HoverCardTrigger>
      <HoverCardContent side="top" align="center" className="w-72 p-3">
        <DayPreview
          date={date}
          txs={entry?.txs ?? []}
          accounts={accounts}
          categories={categories}
          symbol={symbol}
          locale={locale}
          labels={labels}
        />
      </HoverCardContent>
    </HoverCard>
  );
}

export function DayHeatmapCalendar({
  selected,
  onSelect,
  accounts,
  categories,
  threshold,
  symbol,
  locale,
  labels,
  className,
}: Props) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const selectedMonth = React.useMemo(() => startOfMonth(selected), [selected]);
  const [month, setMonth] = React.useState<Date>(() => selectedMonth);
  const [monthCount, setMonthCount] = React.useState<1 | 2 | 3>(1);

  // Measure the available parent width rather than the calendar itself: the
  // calendar grows with the number of months, which would make the measurement
  // circular. This keeps one month on phones and adds neighbors on wide layouts.
  React.useEffect(() => {
    const parent = rootRef.current?.parentElement;
    if (!parent) return;
    const update = () => setMonthCount(monthCountForWidth(parent.clientWidth));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  // When space opens/closes, restore the requested previous/current/next order.
  React.useEffect(() => {
    setMonth(initialVisibleMonth(selectedMonth, monthCount));
    // selectedMonth is intentionally read at the time the layout changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthCount]);

  // Date changes keep the current viewport while the new date is visible; if
  // it is outside the rendered months, re-center around the transaction month.
  React.useEffect(() => {
    setMonth((current) => {
      const first = startOfMonth(current);
      const last = addMonths(first, monthCount - 1);
      if (selectedMonth >= first && selectedMonth <= last) return first;
      return initialVisibleMonth(selectedMonth, monthCount);
    });
  }, [selectedMonth, monthCount]);

  // Load the months on screen, whole weeks included, so an older date (editing
  // a past booking, paging back) shows its days like the current ones do.
  const from = dayKey(startOfWeek(startOfMonth(month), { weekStartsOn: 1 }));
  const to = dayKey(endOfWeek(endOfMonth(addMonths(month, monthCount - 1)), { weekStartsOn: 1 }));
  const txQ = useQuery({
    queryKey: ["transactions", "range", from, to],
    queryFn: () => fetchTransactionsRange(from, to),
    placeholderData: keepPreviousData,
  });
  const transactions = txQ.data;

  const byDay = React.useMemo(() => {
    const m = new Map<string, { net: number; count: number; txs: Transaction[] }>();
    for (const t of transactions ?? []) {
      const k = t.occurred_on; // YYYY-MM-DD already
      const entry = m.get(k) ?? { net: 0, count: 0, txs: [] };
      entry.txs.push(t);
      entry.count += 1;
      if (t.type === "income") entry.net += baseAmount(t);
      else if (t.type === "expense") entry.net -= baseAmount(t);
      m.set(k, entry);
    }
    return m;
  }, [transactions]);

  const heatmap = React.useMemo<HeatmapDays>(
    () => ({ byDay, threshold, accounts, categories, symbol, locale, labels }),
    [byDay, threshold, accounts, categories, symbol, locale, labels],
  );

  return (
    <HeatmapContext.Provider value={heatmap}>
      <div
        ref={rootRef}
        className={cn("w-full rounded-lg border bg-card p-2 md:mx-auto", className)}
        style={{ maxWidth: monthCount === 1 ? "24rem" : monthCount === 2 ? "44rem" : "100%" }}
      >
        <DayPicker
          mode="single"
          selected={selected}
          onSelect={(d) => d && onSelect(d)}
          month={month}
          onMonthChange={setMonth}
          numberOfMonths={monthCount}
          locale={locale}
          // Side by side, a neighbour's days would show twice (as last month's
          // tail and in its own grid); alone they still mark the week's edge.
          showOutsideDays={monthCount === 1}
          weekStartsOn={1}
          className="pointer-events-auto w-full"
          classNames={{
            months: "relative flex flex-col gap-3 sm:flex-row",
            month: "min-w-52 flex-1 space-y-2",
            month_caption: "flex h-8 items-center justify-center px-8 text-sm font-medium",
            caption_label: "select-none",
            nav: "absolute inset-x-0 top-0 flex w-full items-center justify-between gap-1 px-2",
            button_previous:
              "h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground",
            button_next:
              "h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground",
            month_grid: "w-full border-collapse",
            weekdays: "flex",
            weekday:
              "flex-1 text-center text-[10px] font-medium uppercase text-muted-foreground py-1",
            week: "flex gap-0.5 mt-0.5",
            day: "flex-1 p-0",
          }}
          components={{
            DayButton: HeatmapDayButton,
            Chevron: ({ className, orientation, ...props }) => {
              if (orientation === "left") {
                return <ChevronLeftIcon className={cn("size-4", className)} {...props} />;
              }
              if (orientation === "right") {
                return <ChevronRightIcon className={cn("size-4", className)} {...props} />;
              }
              return <ChevronDownIcon className={cn("size-4", className)} {...props} />;
            },
          }}
        />
      </div>
    </HeatmapContext.Provider>
  );
}

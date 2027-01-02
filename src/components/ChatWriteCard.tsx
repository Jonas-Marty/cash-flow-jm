import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { format, parseISO } from "date-fns";
import { Check, Link2, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { supabase } from "@/integrations/supabase/client";
import type { AssistantAction } from "@/lib/ai/types";
import { useDateFormat } from "@/lib/dateFormat";
import { bookChatEntries, linkChatRepayments } from "@/utils/ai.functions";

type WriteAction = Extract<AssistantAction, { kind: "book_entries" | "link_booked" }>;

interface Row {
  id: string;
  title: string;
  amount: string;
  details: string[];
}

/** Which rows the user dealt with already, so that a reopened chat does not offer them again. */
async function fetchDone(action: WriteAction): Promise<string[]> {
  if (action.kind === "book_entries") {
    const { data, error } = await supabase
      .from("transactions")
      .select("id")
      .in(
        "id",
        action.entries.map((e) => e.id),
      );
    if (error) throw error;
    return data.map((r) => r.id);
  }
  const { data, error } = await supabase
    .from("transaction_reimbursements")
    .select("settling_transaction_id")
    .eq("original_transaction_id", action.expense_id)
    .in(
      "settling_transaction_id",
      action.incomes.map((i) => i.id),
    );
  if (error) throw error;
  return data.map((r) => r.settling_transaction_id);
}

/**
 * What the chat prepared, and the button that carries it out. The assistant
 * itself never books: nothing is written before this button is pressed.
 */
export function ChatWriteCard({ action }: { action: WriteAction }) {
  const { t, locale } = useI18n();
  const dateFmt = useDateFormat();
  const qc = useQueryClient();
  const bookFn = useServerFn(bookChatEntries);
  const linkFn = useServerFn(linkChatRepayments);
  const booking = action.kind === "book_entries";

  const rows: Row[] = booking
    ? action.entries.map((e) => ({
        id: e.id,
        title: e.description || t("pending.row.untitled"),
        amount: `${e.type === "expense" ? "−" : e.type === "income" ? "+" : ""}${e.currency} ${e.amount.toFixed(2)}`,
        details: [
          format(parseISO(e.date), dateFmt, { locale }),
          e.to_account ? `${e.account} → ${e.to_account}` : e.account,
          e.received,
          e.category,
          e.note,
          e.person && t("pending.reimbursable.from", { who: e.person }),
          e.repays !== null && t("repay.will", { what: e.repays || t("pending.row.untitled") }),
        ].filter((x): x is string => !!x),
      }))
    : action.incomes.map((i) => ({
        id: i.id,
        title: i.description || t("pending.row.untitled"),
        amount: i.amount.toFixed(2),
        details: [format(parseISO(i.date), dateFmt, { locale })],
      }));

  const key = ["chat_card", rows.map((r) => r.id)];
  const doneQ = useQuery({ queryKey: key, queryFn: () => fetchDone(action) });
  const done = new Set(doneQ.data ?? []);
  const open = rows.filter((r) => !done.has(r.id));
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const run = useMutation({
    mutationFn: async () => {
      const ids = new Set(open.map((r) => r.id));
      return booking
        ? bookFn({
            data: {
              entries: action.entries
                .filter((e) => ids.has(e.id))
                .map(({ id, args }) => ({ id, args })),
            },
          })
        : linkFn({ data: { expense_id: action.expense_id, income_ids: [...ids] } });
    },
    onSuccess: async ({ results }) => {
      setErrors(
        Object.fromEntries(results.filter((r) => !r.ok).map((r) => [r.id, r.error ?? "error"])),
      );
      const unlinked = results.filter((r) => r.unlinked).length;
      if (unlinked) toast.warning(t("repay.toast.unlinked", { n: String(unlinked) }));
      // Balances, budgets and lists all change.
      await qc.invalidateQueries();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });

  const Icon = booking ? Check : Link2;
  return (
    <div className="mt-2 rounded-md border bg-background p-2 text-foreground">
      <div className="text-xs text-muted-foreground">
        {booking
          ? t("ai.card.book.title")
          : t("ai.card.link.title", { what: action.expense || t("pending.row.untitled") })}
      </div>
      <ul className="my-1.5 max-h-72 divide-y overflow-y-auto">
        {rows.map((r) => (
          <li key={r.id} className="py-1.5">
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0 break-words font-medium">{r.title}</span>
              <span className="shrink-0 tabular-nums">{r.amount}</span>
            </div>
            <div className="break-words text-xs text-muted-foreground">{r.details.join(" · ")}</div>
            {done.has(r.id) && (
              <div className="flex items-center gap-1 text-xs text-emerald-600">
                <Check className="h-3 w-3" />
                {t(booking ? "ai.card.booked" : "repay.toast.linked")}
              </div>
            )}
            {errors[r.id] && !done.has(r.id) && (
              <div className="break-words text-xs text-destructive">{errors[r.id]}</div>
            )}
          </li>
        ))}
      </ul>
      {open.length > 0 && (
        <Button size="sm" disabled={run.isPending || !doneQ.isSuccess} onClick={() => run.mutate()}>
          {run.isPending ? (
            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Icon className="mr-1 h-3.5 w-3.5" />
          )}
          {t(booking ? "ai.card.book" : "ai.card.link", { n: String(open.length) })}
        </Button>
      )}
    </div>
  );
}

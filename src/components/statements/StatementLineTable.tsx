import { amountToInput, formatAmountInput } from "@/lib/amountInput";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, MapPin, Check } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  RepaymentBadge,
  RepaymentBanner,
  RepaymentSuggestion,
} from "@/components/repayments/RepaymentLink";
import { StatementPlaceDialog } from "@/components/statements/StatementPlaceDialog";
import { DescriptionAutocomplete } from "@/components/DescriptionAutocomplete";
import { TagAutocompleteInput } from "@/components/TagAutocomplete";
import { dismissRepayment } from "@/hooks/useOpenExpenses";
import { useRecentLocations } from "@/hooks/useRecentLocations";
import { useRecentTransactions } from "@/hooks/useRecentTransactions";
import { formatTags } from "@/lib/tagAutocomplete";
import { useI18n } from "@/i18n";
import { fetchCategories, fmtMoney } from "@/lib/finance";
import type { TxLocation } from "@/lib/location";
import type { OpenExpense } from "@/lib/openExpenses";
import { groupByExpense } from "@/lib/repaymentSuggest";
import { commitStatementLines } from "@/utils/statements.functions";
import type { StatementLine } from "@/lib/ai/statementTypes";
import type { SuggestionContext } from "@/lib/usageScoring";

type Draft = {
  description: string;
  category_id: string;
  tags: string;
  note: string;
  amount: string;
  location: TxLocation | null;
  /** The expense this payment repays; linked when the row is booked. */
  repays: OpenExpense | null;
  /** The user waved the suggested expense away. */
  repaysDismissed?: boolean;
  checked: boolean;
  error?: string | null;
};

function seed(line: StatementLine): Draft {
  return {
    description: line.suggested_description || line.description || "",
    category_id: line.suggested_category_id || "",
    // "#coop", like the placeholder and every other screen; the bare names
    // read as plain words ("coop") next to "#migros #coop".
    tags: formatTags(line.suggested_tags ?? []),
    note: "",
    amount: amountToInput(Math.abs(line.amount)),
    location: null,
    repays: null,
    checked: false,
  };
}

function buildNote(note: string, tags: string): string | null {
  const cleaned = tags
    .split(/[\s,]+/)
    .map((x) => x.replace(/^#/, "").trim())
    .filter(Boolean)
    .map((x) => `#${x}`);
  const parts = [note.trim(), cleaned.join(" ")].filter(Boolean);
  return parts.length ? parts.join("\n") : null;
}

/** What a row's tag suggestions are ranked by: its direction, category and description. */
function ctxFor(line: StatementLine, d: Draft): SuggestionContext {
  return {
    type: line.amount < 0 ? "expense" : "income",
    categoryId: d.category_id || undefined,
    description: d.description || undefined,
  };
}

export function StatementLineTable({
  importId,
  lines,
  symbol,
  openExpenses,
  renderRowActions,
}: {
  importId: string;
  lines: StatementLine[];
  symbol: string;
  /** What an incoming line can repay, in this account's currency. */
  openExpenses: OpenExpense[];
  renderRowActions?: (line: StatementLine, repays: OpenExpense | null) => React.ReactNode;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const commitFn = useServerFn(commitStatementLines);

  const categoriesQ = useQuery({ queryKey: ["categories"], queryFn: fetchCategories });
  const categories = (categoriesQ.data ?? []).filter((c) => !c.archived);

  const recentLocationsQ = useRecentLocations();
  const history = useRecentTransactions().data ?? [];

  const [drafts, setDrafts] = React.useState<Record<string, Draft>>({});
  const [placeFor, setPlaceFor] = React.useState<string | null>(null);

  // Seed drafts for lines we have not seen yet; keep edits for known lines.
  React.useEffect(() => {
    setDrafts((prev) => {
      const next: Record<string, Draft> = {};
      let changed = false;
      for (const l of lines) {
        next[l.id] = prev[l.id] ?? seed(l);
        if (!prev[l.id]) changed = true;
      }
      if (!changed && Object.keys(prev).length === lines.length) return prev;
      return next;
    });
  }, [lines]);

  const patch = (id: string, p: Partial<Draft>) =>
    setDrafts((prev) => ({ ...prev, [id]: { ...(prev[id] ?? {}), ...p } as Draft }));

  const selected = lines.filter((l) => drafts[l.id]?.checked);
  const allChecked = lines.length > 0 && selected.length === lines.length;

  const commitMut = useMutation({
    mutationFn: async () => {
      const rows = selected.map((l) => {
        const d = drafts[l.id];
        const amt = Number(String(d.amount).replace(",", "."));
        return {
          line_id: l.id,
          occurred_on: l.booking_date || l.value_date || new Date().toISOString().slice(0, 10),
          amount: Math.abs(amt),
          type: (l.amount < 0 ? "expense" : "income") as "expense" | "income",
          description: d.description.trim() || null,
          note: buildNote(d.note, d.tags),
          category_id: d.category_id || null,
          latitude: d.location?.latitude ?? null,
          longitude: d.location?.longitude ?? null,
          location_label: d.location?.label ?? null,
          location_source: d.location?.source ?? null,
          repays_transaction_id: l.amount > 0 ? (d.repays?.id ?? null) : null,
        };
      });
      const bad = rows.find((r) => !Number.isFinite(r.amount) || r.amount <= 0);
      if (bad) throw new Error(t("statements.table.err.amount"));
      return commitFn({ data: { import_id: importId, rows } });
    },
    onSuccess: (res) => {
      const ok = res.results.filter((r) => r.ok).length;
      setDrafts((prev) => {
        const next = { ...prev };
        for (const r of res.results) {
          if (r.ok) delete next[r.line_id];
          else if (next[r.line_id])
            next[r.line_id] = { ...next[r.line_id], error: r.error ?? "error" };
        }
        return next;
      });
      qc.invalidateQueries({ queryKey: ["statement_import", importId] });
      qc.invalidateQueries({ queryKey: ["statement_imports"] });
      for (const key of ["transactions", "open_expenses", "reimbursables", "reimbursement_links"])
        qc.invalidateQueries({ queryKey: [key] });
      if (ok > 0)
        toast.success(
          t("statements.toast.committed", { ok: String(ok), total: String(res.results.length) }),
        );
      const failed = res.results.length - ok;
      const unlinked = res.results.filter((r) => r.unlinked).length;
      if (unlinked > 0) toast.warning(t("repay.toast.unlinked", { n: String(unlinked) }));
      if (failed > 0) toast.error(t("statements.table.err.partial", { n: String(failed) }));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });

  if (lines.length === 0) return null;

  const draftAmount = (l: StatementLine) =>
    Number(String(drafts[l.id]?.amount ?? "").replace(",", ".")) || 0;
  /** What is left of an expense after the rows linked to it here, apart from `except`. */
  const openLeft = (expenseId: string, except?: string) => {
    const open = openExpenses.find((e) => e.id === expenseId)?.open ?? 0;
    const here = lines
      .filter((l) => l.id !== except && drafts[l.id]?.repays?.id === expenseId)
      .reduce((sum, l) => sum + draftAmount(l), 0);
    return Math.max(0, Math.round((open - here) * 100) / 100);
  };
  const suggestedFor = (l: StatementLine): OpenExpense | null => {
    const d = drafts[l.id];
    if (!d || d.repays || d.repaysDismissed || l.amount <= 0) return null;
    const e = openExpenses.find((x) => x.id === l.suggested_repays_id);
    const open = e ? openLeft(e.id) : 0;
    return e && open > 0 ? { ...e, open } : null;
  };
  /** Also takes the expense's budget, unless the user picked one, and ticks the row. */
  const link = (l: StatementLine, e: OpenExpense) =>
    setDrafts((prev) => {
      const d = prev[l.id] ?? seed(l);
      const untouched = d.category_id === (l.suggested_category_id || "");
      const own = categories.some((c) => c.id === e.category_id) ? e.category_id! : d.category_id;
      return {
        ...prev,
        [l.id]: { ...d, repays: e, checked: true, category_id: untouched ? own : d.category_id },
      };
    });
  const dismiss = (l: StatementLine) => {
    patch(l.id, { repaysDismissed: true });
    dismissRepayment("statement_import_lines", l.id).catch((e: unknown) =>
      toast.error(e instanceof Error ? e.message : String(e)),
    );
  };
  const groups = groupByExpense(
    lines.flatMap((line) => {
      const e = suggestedFor(line);
      return e ? [{ line, expense: e, expense_id: e.id, amount: draftAmount(line) }] : [];
    }),
    (id) => openLeft(id),
  );

  const repayment = (l: StatementLine, d: Draft) =>
    d.repays ? (
      <RepaymentBadge what={d.repays.description} onRemove={() => patch(l.id, { repays: null })} />
    ) : (
      <RepaymentSuggestion
        suggested={suggestedFor(l)}
        reason={l.suggested_repays_reason}
        expenses={openExpenses
          .map((e) => ({ ...e, open: openLeft(e.id) }))
          .filter((e) => e.open > 0)}
        symbol={symbol}
        onLink={(e) => link(l, e)}
        onDismiss={() => dismiss(l)}
      />
    );

  const catSelect = (l: StatementLine) => (
    <Select
      value={drafts[l.id]?.category_id || ""}
      onValueChange={(v) => patch(l.id, { category_id: v })}
    >
      <SelectTrigger className="h-8 w-full">
        <SelectValue placeholder={t("statements.table.col.category")} />
      </SelectTrigger>
      <SelectContent>
        {categories.map((c) => (
          <SelectItem key={c.id} value={c.id}>
            {c.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  const placeButton = (l: StatementLine) => (
    <Button
      type="button"
      size="sm"
      variant={drafts[l.id]?.location ? "secondary" : "outline"}
      className="h-8 w-full justify-start truncate"
      onClick={() => setPlaceFor(l.id)}
    >
      <MapPin className="mr-1 h-3.5 w-3.5 shrink-0" />
      <span className="truncate">
        {drafts[l.id]?.location?.label ?? t("statements.table.place_pick")}
      </span>
    </Button>
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
        <Checkbox
          checked={allChecked}
          onCheckedChange={(v) =>
            setDrafts((prev) => {
              const next = { ...prev };
              for (const l of lines) next[l.id] = { ...(next[l.id] ?? seed(l)), checked: !!v };
              return next;
            })
          }
          aria-label={t("statements.table.select_all")}
        />
        <span>{t("statements.table.hint")}</span>
        <Button
          size="sm"
          className="ml-auto"
          disabled={selected.length === 0 || commitMut.isPending}
          onClick={() => commitMut.mutate()}
        >
          {commitMut.isPending ? (
            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Check className="mr-1 h-3.5 w-3.5" />
          )}
          {t("statements.table.commit", { n: String(selected.length) })}
        </Button>
      </div>

      {groups.map((g) => (
        <RepaymentBanner
          key={g.expense_id}
          n={g.rows.length}
          more={lines.some((l) => drafts[l.id]?.repays?.id === g.expense_id)}
          what={g.rows[0].expense.description}
          open={g.open}
          after={g.after}
          symbol={symbol}
          onLinkAll={() => g.rows.forEach((r) => link(r.line, r.expense))}
        />
      ))}

      {/* Desktop header */}
      <div className="hidden gap-2 px-3 text-[11px] uppercase tracking-wide text-muted-foreground lg:grid lg:grid-cols-[28px_88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,0.9fr)_110px_auto]">
        <span />
        <span>{t("statements.table.col.date")}</span>
        <span>{t("statements.table.col.description")}</span>
        <span>{t("statements.table.col.category")}</span>
        <span>{t("statements.table.col.tags")}</span>
        <span>{t("statements.table.col.note")}</span>
        <span>{t("statements.table.place")}</span>
        <span className="text-right">{t("statements.table.col.amount")}</span>
        <span />
      </div>

      <ul className="space-y-2">
        {lines.map((l) => {
          const d = drafts[l.id];
          if (!d) return null;
          return (
            <li
              key={l.id}
              className="rounded-md border bg-card p-2 lg:grid lg:grid-cols-[28px_88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,0.9fr)_110px_auto] lg:items-center lg:gap-2 lg:p-2"
            >
              <div className="mb-2 flex items-center gap-2 lg:mb-0">
                <Checkbox
                  checked={d.checked}
                  onCheckedChange={(v) => patch(l.id, { checked: !!v })}
                />
                <span className="text-xs text-muted-foreground lg:hidden">
                  {l.booking_date ?? l.value_date ?? "—"} · {fmtMoney(l.amount, symbol)}
                </span>
              </div>
              <div className="hidden text-xs text-muted-foreground lg:block">
                {l.booking_date ?? l.value_date ?? "—"}
              </div>
              <div className="mb-1 lg:mb-0">
                <DescriptionAutocomplete
                  id={`stmt-desc-${l.id}`}
                  inputClassName="h-8"
                  value={d.description}
                  placeholder={l.description}
                  transactions={history}
                  ctx={{ categoryId: d.category_id || undefined }}
                  onChange={(v) => patch(l.id, { description: v })}
                />
                <div className="truncate text-[11px] text-muted-foreground lg:hidden">
                  {l.description}
                </div>
              </div>
              {/* Under the bank text on a phone, a line of its own in the table.
                  Nothing open and nothing linked: no button that leads nowhere. */}
              {l.amount > 0 && (openExpenses.length > 0 || d.repays) && (
                <div className="my-2 min-w-0 lg:order-last lg:col-start-3 lg:col-end-[-1] lg:my-0">
                  {repayment(l, d)}
                </div>
              )}
              <div className="mb-1 lg:mb-0">{catSelect(l)}</div>
              <div className="mb-1 lg:mb-0">
                <TagAutocompleteInput
                  mode="tags"
                  inputClassName="h-8"
                  aria-label={t("statements.table.col.tags")}
                  value={d.tags}
                  placeholder={t("statements.table.tags_placeholder")}
                  transactions={history}
                  ctx={ctxFor(l, d)}
                  onChange={(v) => patch(l.id, { tags: v })}
                />
              </div>
              <div className="mb-1 lg:mb-0">
                <TagAutocompleteInput
                  inputClassName="h-8"
                  aria-label={t("statements.table.col.note")}
                  value={d.note}
                  placeholder={t("statements.table.col.note")}
                  transactions={history}
                  ctx={ctxFor(l, d)}
                  onChange={(v) => patch(l.id, { note: v })}
                />
              </div>
              <div className="mb-1 lg:mb-0">{placeButton(l)}</div>
              <div className="mb-1 lg:mb-0">
                <Input
                  className="h-8 text-right"
                  inputMode="decimal"
                  value={d.amount}
                  onChange={(e) => patch(l.id, { amount: e.target.value })}
                  onBlur={() => patch(l.id, { amount: formatAmountInput(d.amount) })}
                />
              </div>
              <div className="flex items-center justify-end gap-1">
                {renderRowActions?.(l, d.repays)}
              </div>
              {d.error && (
                <p className="col-span-full text-xs lg:order-last text-destructive">{d.error}</p>
              )}
            </li>
          );
        })}
      </ul>

      <StatementPlaceDialog
        open={!!placeFor}
        onOpenChange={(v) => setPlaceFor(v ? placeFor : null)}
        value={placeFor ? (drafts[placeFor]?.location ?? null) : null}
        onChange={(loc) => placeFor && patch(placeFor, { location: loc })}
        recent={recentLocationsQ.data ?? []}
      />
    </div>
  );
}

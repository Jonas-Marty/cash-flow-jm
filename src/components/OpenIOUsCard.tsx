import * as React from "react";
import { useDateFormat } from "@/lib/dateFormat";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import {
  fetchOpenReimbursables,
  fetchOverfulfilledReimbursables,
  fetchReimbursementLinks,
  fetchTransactionsByIds,
  fetchAccounts,
  fetchCategories,
  setReimbursableStatus,
  writeOffReimbursable,
  fmtMoney,
  type Category,
  type Transaction,
  type ReimbursementLink,
} from "@/lib/finance";
import { useI18n } from "@/i18n";
import { helpUrl } from "@/lib/helpUrl";
import { Plus, Ban, ChevronDown, Pencil, MinusCircle, HelpCircle } from "lucide-react";
import { format, parseISO } from "date-fns";
import { PrivacyValue } from "@/components/DashboardPrivacy";

type Direction = "owed_to_me" | "i_owe";

function directionOf(tx: Transaction): Direction {
  return tx.type === "income" ? "i_owe" : "owed_to_me";
}

export function OpenIOUsCard({ symbol, headless = false }: { symbol: string; headless?: boolean }) {
  const { t: tr, locale } = useI18n();
  const dateFmt = useDateFormat();
  const qc = useQueryClient();
  const openQ = useQuery({ queryKey: ["reimbursables", "open"], queryFn: fetchOpenReimbursables });
  const surplusQ = useQuery({
    queryKey: ["reimbursables", "overfulfilled"],
    queryFn: fetchOverfulfilledReimbursables,
  });
  const linksQ = useQuery({ queryKey: ["reimbursement_links"], queryFn: fetchReimbursementLinks });
  const accountsQ = useQuery({ queryKey: ["accounts"], queryFn: fetchAccounts });
  const categoriesQ = useQuery({ queryKey: ["categories"], queryFn: fetchCategories });

  const [cancelTx, setCancelTx] = React.useState<Transaction | null>(null);
  const [cancelReason, setCancelReason] = React.useState("");
  const [writeOffTx, setWriteOffTx] = React.useState<Transaction | null>(null);
  const [writeOffCategoryId, setWriteOffCategoryId] = React.useState("");
  const [writeOffNote, setWriteOffNote] = React.useState("");
  const [writeOffBusy, setWriteOffBusy] = React.useState(false);

  const accountById = React.useMemo(
    () => new Map((accountsQ.data ?? []).map((a) => [a.id, a])),
    [accountsQ.data],
  );
  const linkedSumByOrig = React.useMemo(() => {
    const m = new Map<string, number>();
    (linksQ.data ?? []).forEach((l: ReimbursementLink) => {
      m.set(l.original_transaction_id, (m.get(l.original_transaction_id) ?? 0) + Number(l.amount));
    });
    return m;
  }, [linksQ.data]);

  const items = openQ.data ?? [];
  const surplusItems = surplusQ.data ?? [];
  const isEmpty = !openQ.isLoading && items.length === 0 && surplusItems.length === 0;
  if (!headless && (openQ.isLoading || isEmpty)) return null;

  const owedToMe = items.filter((t) => directionOf(t) === "owed_to_me");
  const iOwe = items.filter((t) => directionOf(t) === "i_owe");

  const fmtAmt = (tx: Transaction) => {
    const acc = accountById.get(tx.source_account_id);
    return fmtMoney(Number(tx.amount), acc?.currency_symbol ?? symbol);
  };
  const remaining = (tx: Transaction) =>
    Math.max(0, Number(tx.amount) - (linkedSumByOrig.get(tx.id) ?? 0));

  // What the write-off dialog is about to do, in numbers. Null while the
  // repayments load: without them the whole amount would look open.
  const writeOffSummary = (() => {
    if (!writeOffTx || !linksQ.data) return null;
    const sym = accountById.get(writeOffTx.source_account_id)?.currency_symbol ?? symbol;
    const surplus = surplusItems.find((x) => x.original.id === writeOffTx.id)?.surplus;
    const links = linksQ.data.filter((l) => l.original_transaction_id === writeOffTx.id);
    const settlers = new Set(links.map((l) => l.settling_transaction_id));
    const shared = new Set(
      linksQ.data
        .filter(
          (l) =>
            l.original_transaction_id !== writeOffTx.id && settlers.has(l.settling_transaction_id),
        )
        .map((l) => l.settling_transaction_id),
    );
    return {
      symbol: sym,
      total: fmtMoney(Number(writeOffTx.amount), sym),
      links,
      repaid: fmtMoney(linkedSumByOrig.get(writeOffTx.id) ?? 0, sym),
      result: fmtMoney(surplus ?? remaining(writeOffTx), sym),
      // A surplus is not "amount minus links", so it is shown without the sum.
      isSurplus: surplus !== undefined,
      showSum: surplus === undefined && links.length > 0,
      sharedCount: shared.size,
    };
  })();

  // A closed scope keeps its result, so nothing is written off to it. The entry's
  // own category is preselected, unless it is one of those.
  const writeOffCategories = (categoriesQ.data ?? []).filter((c) => !c.archived && !c.closed_at);
  const writeOffCategory = writeOffCategories.find((c) => c.id === writeOffCategoryId);
  const closedScope = (categoriesQ.data ?? []).find(
    (c) => c.id === writeOffTx?.category_id && c.is_scope && c.closed_at,
  );

  const invalidateReimbursables = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["reimbursables"] }),
      qc.invalidateQueries({ queryKey: ["categories"] }),
      qc.invalidateQueries({ queryKey: ["reimbursement_links"] }),
      qc.invalidateQueries({ queryKey: ["transactions"] }),
    ]);
  };
  const onCancelConfirm = async () => {
    if (!cancelTx) return;
    try {
      await setReimbursableStatus(cancelTx.id, "cancelled", cancelReason.trim() || null);
      toast.success(tr("toast.saved"));
      await invalidateReimbursables();
      setCancelTx(null);
      setCancelReason("");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const onWriteOffConfirm = async () => {
    if (!writeOffTx || !writeOffCategory) return;
    setWriteOffBusy(true);
    try {
      const { skippedSettlingIds } = await writeOffReimbursable(writeOffTx.id, {
        categoryId: writeOffCategory.id,
        note: writeOffNote.trim() || null,
      });
      if (skippedSettlingIds.length > 0) {
        toast.warning(
          tr("iou.writeoff.toast.shared_skipped", { n: String(skippedSettlingIds.length) }),
        );
      } else {
        toast.success(tr("iou.writeoff.toast"));
      }
      const closedBefore = (categoriesQ.data ?? []).filter((c) => c.is_scope && c.closed_at);
      await invalidateReimbursables();
      // Moving a booking out of a closed scope reopens it in the database.
      const now = qc.getQueryData<Category[]>(["categories"]) ?? [];
      for (const scope of closedBefore) {
        if (now.some((c) => c.id === scope.id && !c.closed_at)) {
          toast.info(tr("toast.scope_reopened", { name: scope.name }));
        }
      }
      setWriteOffTx(null);
      setWriteOffCategoryId("");
      setWriteOffNote("");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setWriteOffBusy(false);
    }
  };

  const repaymentLink = (tx: Transaction) => {
    const rem = remaining(tx);
    const dir = directionOf(tx);
    const origName = (tx.description || tx.reimbursable_counterparty || tr("add.expense")).trim();
    // Note: localized "Reimbursement for: X" line, keeping any original note below it.
    const noteLead = tr("iou.repayment.prefill_note", { name: origName });
    const note = tx.note?.trim() ? `${noteLead}\n${tx.note.trim()}` : noteLead;
    const params = new URLSearchParams({
      reimburse_for: tx.id,
      // owed_to_me: original was expense → repayment is income.
      // i_owe:      original was income  → repayment is expense.
      type: dir === "owed_to_me" ? "income" : "expense",
      amount: rem.toFixed(2),
      description: tr("iou.repayment.prefill_description", { name: origName }),
      note,
    });
    if (tx.reimbursable_counterparty) params.set("counterparty", tx.reimbursable_counterparty);
    // Carry the original's envelope over. A refund landing on a different
    // envelope (or none) leaves the original over-stating its cost and the
    // difference stranded outside the budget.
    if (tx.category_id) params.set("category", tx.category_id);
    return `/add?${params.toString()}`;
  };

  // One repayment for everything a person still owes (or is owed): linked to
  // every entry with its open rest. The budget is carried over when they share
  // one, as the single repayment does.
  const groupRepaymentLink = (name: string, rows: Transaction[]) => {
    const dir = directionOf(rows[0]);
    const total = rows.reduce((s, x) => s + remaining(x), 0);
    const lines = rows.map((x) => `- ${(x.description || tr("add.expense")).trim()}`);
    const params = new URLSearchParams({
      reimburse_for: rows.map((x) => x.id).join(","),
      type: dir === "owed_to_me" ? "income" : "expense",
      amount: total.toFixed(2),
      description: tr(
        dir === "owed_to_me" ? "iou.repayment.group_from" : "iou.repayment.group_to",
        { name },
      ),
      note: `${tr("iou.repayment.group_note")}\n${lines.join("\n")}`,
      counterparty: name,
    });
    const cats = new Set(rows.map((x) => x.category_id));
    const [only] = [...cats];
    if (cats.size === 1 && only) params.set("category", only);
    return `/add?${params.toString()}`;
  };

  const renderRow = (tx: Transaction) => {
    const linked = linkedSumByOrig.get(tx.id) ?? 0;
    const partial = linked > 0 && linked < Number(tx.amount);
    const sampleAcc = accountById.get(tx.source_account_id);
    const groupSym = sampleAcc?.currency_symbol ?? symbol;
    return (
      <li key={tx.id} className="flex flex-wrap items-start gap-2 px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">
              {tx.description || tr("add.expense")}
            </span>
          </div>
          <div className="mt-0.5 truncate text-xs text-muted-foreground">
            {format(parseISO(tx.occurred_on), dateFmt, { locale })}
            {" · "}
            {sampleAcc?.name ?? "?"}
            {tx.reimbursable_reason && ` · ${tx.reimbursable_reason}`}
          </div>
          {partial && (
            <div className="mt-0.5 text-xs text-muted-foreground">
              {tr("dash.reimb.partial", {
                paid: fmtMoney(linked, groupSym),
                total: fmtMoney(Number(tx.amount), groupSym),
              })}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1">
          <span className="tabular-nums text-sm font-semibold">{fmtAmt(tx)}</span>
        </div>
        <div className="flex w-full items-center justify-end gap-1 sm:w-auto">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button asChild size="sm" variant="default" className="h-7 px-2 text-xs">
                <a href={repaymentLink(tx)} aria-label={tr("iou.add_repayment")}>
                  <Plus className="mr-1 h-3 w-3" /> {tr("iou.add_repayment")}
                </a>
              </Button>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              <p>{tr("iou.help.add_repayment")}</p>
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-muted-foreground"
                onClick={() => {
                  setWriteOffTx(tx);
                  setWriteOffCategoryId(tx.category_id ?? "");
                  setWriteOffNote("");
                }}
                aria-label={tr("iou.writeoff.action")}
              >
                <MinusCircle className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              <p>{tr("iou.help.writeoff")}</p>
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-muted-foreground"
                onClick={() => {
                  setCancelTx(tx);
                  setCancelReason("");
                }}
                aria-label={tr("dash.reimb.mark_cancelled")}
              >
                <Ban className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              <p>{tr("iou.help.cancel")}</p>
            </TooltipContent>
          </Tooltip>
          <Button
            asChild
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            aria-label={tr("common.edit")}
          >
            <Link to="/edit/$id" params={{ id: tx.id }}>
              <Pencil className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </li>
    );
  };

  const symOf = (rows: Transaction[]) =>
    accountById.get(rows[0].source_account_id)?.currency_symbol ?? symbol;

  // One group per person, so it is clear at a glance who owes what in total.
  // The biggest amount comes first; entries without a name go last.
  const byCounterparty = (rows: Transaction[]) => {
    const groups = new Map<string, { name: string | null; rows: Transaction[]; total: number }>();
    for (const tx of rows) {
      const name = tx.reimbursable_counterparty?.trim() || null;
      const key = name?.toLocaleLowerCase() ?? "";
      const g = groups.get(key) ?? { name, rows: [], total: 0 };
      g.rows.push(tx);
      g.total += remaining(tx);
      groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) =>
      a.name === null
        ? 1
        : b.name === null
          ? -1
          : b.total - a.total || a.name.localeCompare(b.name),
    );
  };

  const renderSection = (title: string, rows: Transaction[]) => {
    if (rows.length === 0) return null;
    const total = rows.reduce((s, x) => s + remaining(x), 0);
    return (
      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <div className="text-sm font-medium">{title}</div>
          <PrivacyValue className="tabular-nums text-sm font-semibold text-warning">
            {fmtMoney(total, symOf(rows))}
          </PrivacyValue>
        </div>
        {byCounterparty(rows).map((g) => (
          <div key={g.name ?? ""} className="overflow-hidden rounded-md border border-border/60">
            <div className="flex items-baseline justify-between gap-2 bg-muted/40 px-3 py-1.5">
              <div className="min-w-0 truncate text-sm font-medium">
                {g.name ?? (
                  <span className="text-muted-foreground">{tr("iou.no_counterparty")}</span>
                )}
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  {tr("iou.group.count", { n: String(g.rows.length) })}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <PrivacyValue className="tabular-nums text-sm font-semibold">
                  {fmtMoney(g.total, symOf(g.rows))}
                </PrivacyValue>
                {g.name && g.rows.length > 1 && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button asChild size="sm" variant="outline" className="h-7 px-2 text-xs">
                        <a href={groupRepaymentLink(g.name, g.rows)}>
                          <Plus className="mr-1 h-3 w-3" /> {tr("iou.add_repayment_all")}
                        </a>
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-xs">
                      <p>{tr("iou.help.add_repayment_all", { name: g.name })}</p>
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>
            </div>
            <ul className="divide-y border-t border-border/60">{g.rows.map(renderRow)}</ul>
          </div>
        ))}
      </div>
    );
  };

  // Repaid in full, but the repayment handed back more than was owed. The
  // episode reads "settled", so it would otherwise vanish with the surplus
  // attached to no envelope.
  const renderSurplusSection = () => {
    if (surplusItems.length === 0) return null;
    const total = surplusItems.reduce((s2, x) => s2 + x.surplus, 0);
    return (
      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <div className="text-sm font-medium">{tr("iou.surplus.title")}</div>
          <PrivacyValue className="tabular-nums text-sm font-semibold text-warning">
            {fmtMoney(total, symbol)}
          </PrivacyValue>
        </div>
        <p className="text-xs text-muted-foreground">{tr("iou.surplus.hint")}</p>
        <ul className="divide-y rounded-md border border-border/60">
          {surplusItems.map(({ original: tx, surplus }) => (
            <li key={tx.id} className="flex flex-wrap items-start gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">
                  {tx.description || tr("add.expense")}
                </div>
                <div className="mt-0.5 truncate text-xs text-muted-foreground">
                  {format(parseISO(tx.occurred_on), dateFmt, { locale })}
                  {" · "}
                  {tr("iou.surplus.amount", { amount: fmtMoney(surplus, symbol) })}
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  setWriteOffTx(tx);
                  setWriteOffCategoryId(tx.category_id ?? "");
                  setWriteOffNote("");
                }}
              >
                <MinusCircle className="mr-1 h-3 w-3" /> {tr("iou.surplus.assign")}
              </Button>
            </li>
          ))}
        </ul>
      </div>
    );
  };

  const body = (
    <>
      {isEmpty ? (
        <p className="py-2 text-center text-sm text-muted-foreground">{tr("iou.empty.both")}</p>
      ) : (
        <TooltipProvider delayDuration={200}>
          {renderSection(tr("iou.owed_to_me"), owedToMe)}
          {renderSection(tr("iou.i_owe"), iOwe)}
          {renderSurplusSection()}
        </TooltipProvider>
      )}

      <Dialog
        open={!!cancelTx}
        onOpenChange={(v) => {
          if (!v) setCancelTx(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr("dash.reimb.mark_cancelled")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">{tr("iou.help.cancel")}</p>
            <p className="text-sm text-muted-foreground">{tr("dash.reimb.cancel.prompt")}</p>
            <Textarea
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelTx(null)}>
              {tr("common.cancel")}
            </Button>
            <Button onClick={onCancelConfirm}>{tr("common.save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!writeOffTx}
        onOpenChange={(v) => {
          if (!v) setWriteOffTx(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr("iou.writeoff.dialog.title")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {writeOffTx && writeOffSummary && (
              <div className="rounded-md border border-border/60 bg-muted/40 px-3 py-2 text-sm">
                <div className="truncate font-medium">
                  {writeOffTx.description || tr("add.expense")}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {format(parseISO(writeOffTx.occurred_on), dateFmt, { locale })}
                  {writeOffTx.reimbursable_counterparty &&
                    ` · ${writeOffTx.reimbursable_counterparty}`}
                </div>
                <dl className="mt-2 space-y-1 tabular-nums">
                  {writeOffSummary.showSum && (
                    <>
                      <div className="flex justify-between gap-2 text-muted-foreground">
                        <dt>{tr("iou.writeoff.sum.total")}</dt>
                        <dd>{writeOffSummary.total}</dd>
                      </div>
                      <WriteOffRepayments
                        key={writeOffTx.id}
                        links={writeOffSummary.links}
                        total={writeOffSummary.repaid}
                        symbol={writeOffSummary.symbol}
                      />
                    </>
                  )}
                  <div
                    className={`flex items-baseline justify-between gap-2 font-semibold ${
                      writeOffSummary.showSum ? "border-t border-border/60 pt-1.5" : ""
                    }`}
                  >
                    <dt>
                      {tr(
                        writeOffSummary.isSurplus
                          ? "iou.writeoff.sum.surplus"
                          : "iou.writeoff.sum.result",
                      )}
                    </dt>
                    <dd className="text-base">{writeOffSummary.result}</dd>
                  </div>
                </dl>
                {writeOffSummary.sharedCount > 0 && (
                  <p className="mt-2 text-xs text-warning">
                    {tr("iou.writeoff.sum.shared", { n: String(writeOffSummary.sharedCount) })}
                  </p>
                )}
              </div>
            )}
            <p className="text-sm text-muted-foreground">
              {writeOffTx?.type === "income"
                ? tr("iou.writeoff.dialog.body.income")
                : tr("iou.writeoff.dialog.body.expense")}
            </p>
            <div className="space-y-1">
              <Label>{tr("iou.writeoff.category")}</Label>
              <Select value={writeOffCategory?.id ?? ""} onValueChange={setWriteOffCategoryId}>
                <SelectTrigger>
                  <SelectValue placeholder="…" />
                </SelectTrigger>
                <SelectContent>
                  {writeOffCategories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {closedScope && (
                <p className="text-xs text-warning">
                  {tr("iou.writeoff.closed_scope", { name: closedScope.name })}{" "}
                  <Link to="/scopes" className="underline underline-offset-2">
                    {tr("iou.writeoff.closed_scope.link")}
                  </Link>
                </p>
              )}
            </div>
            <div className="space-y-1">
              <Label>{tr("iou.writeoff.note")}</Label>
              <Textarea
                rows={2}
                value={writeOffNote}
                onChange={(e) => setWriteOffNote(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWriteOffTx(null)} disabled={writeOffBusy}>
              {tr("common.cancel")}
            </Button>
            <Button
              onClick={onWriteOffConfirm}
              disabled={!writeOffCategory || writeOffBusy || linksQ.isLoading}
            >
              {writeOffSummary && !writeOffSummary.isSurplus
                ? tr("iou.writeoff.submit_amount", { amount: writeOffSummary.result })
                : tr("iou.writeoff.submit")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );

  if (headless) {
    return (
      <div className="space-y-4">
        <IouHelpPopover />
        {body}
      </div>
    );
  }
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-baseline justify-between gap-2">
          <CardTitle className="flex items-center gap-1 text-base">
            {tr("iou.title")}
            <IouHelpPopover />
          </CardTitle>
          <span className="text-xs text-muted-foreground">{tr("dash.reimb.subtitle")}</span>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">{body}</CardContent>
    </Card>
  );
}

/** The "already repaid" line; opens into the single repayments, newest first. */
function WriteOffRepayments({
  links,
  total,
  symbol,
}: {
  links: ReimbursementLink[];
  total: string;
  symbol: string;
}) {
  const { t: tr, locale } = useI18n();
  const dateFmt = useDateFormat();
  const [open, setOpen] = React.useState(false);
  const ids = links.map((l) => l.settling_transaction_id).sort();
  const settlersQ = useQuery({
    queryKey: ["transactions_by_ids", ids],
    queryFn: () => fetchTransactionsByIds(ids),
    enabled: open && ids.length > 0,
  });
  const byId = new Map((settlersQ.data ?? []).map((s) => [s.id, s]));
  const dateOf = (l: ReimbursementLink) => byId.get(l.settling_transaction_id)?.occurred_on ?? "";
  const rows = [...links].sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
  return (
    <div className="text-muted-foreground">
      <dt className="sr-only">{tr("iou.writeoff.sum.repaid")}</dt>
      <dd>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex w-full items-center justify-between gap-2 rounded-sm text-left hover:text-foreground"
        >
          <span className="flex items-center gap-1">
            {tr("iou.writeoff.sum.repaid")}
            <span className="text-xs">({links.length})</span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`}
            />
          </span>
          <span>− {total}</span>
        </button>
        {open && (
          <ul className="my-1.5 max-h-[9.4rem] space-y-1 overflow-y-auto border-l-2 border-border pl-2.5 pr-2 text-xs">
            {rows.map((l) => {
              const s = byId.get(l.settling_transaction_id);
              return (
                <li key={l.id} className="flex items-baseline gap-2">
                  <span className="shrink-0">
                    {s ? format(parseISO(s.occurred_on), dateFmt, { locale }) : "…"}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{s?.description}</span>
                  <span className="shrink-0">{fmtMoney(Number(l.amount), symbol)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </dd>
    </div>
  );
}

function IouHelpPopover() {
  const { t: tr, lang } = useI18n();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-6 w-6 text-muted-foreground"
          aria-label={tr("iou.help.title")}
        >
          <HelpCircle className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 text-sm">
        <p className="mb-2 font-medium">{tr("iou.help.title")}</p>
        <ul className="space-y-2 text-xs text-muted-foreground">
          <li>{tr("iou.help.add_repayment")}</li>
          <li>{tr("iou.help.writeoff")}</li>
          <li>{tr("iou.help.cancel")}</li>
        </ul>
        <div className="mt-3 border-t pt-2 text-xs">
          <a
            href={helpUrl(lang, "iou-actions")}
            target="_blank"
            rel="noreferrer"
            className="text-primary hover:underline"
          >
            {tr("iou.help.full_guide")} →
          </a>
        </div>
      </PopoverContent>
    </Popover>
  );
}

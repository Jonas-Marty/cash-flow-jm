import { formatAmountInput } from "@/lib/amountInput";
import { useDateFormat } from "@/lib/dateFormat";
import { IsoDateInput } from "@/components/DateInput";
import * as React from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { format, parseISO } from "date-fns";
import {
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  History,
  LayoutList,
  Loader2,
  Pencil,
  RotateCcw,
  Sparkles,
  Table2,
} from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { LocationSection, type RecentLocation } from "@/components/LocationSection";
import { PendingLineTable } from "@/components/pending/PendingLineTable";
import { PendingRepaySuggestion } from "@/components/pending/PendingRepaySuggestion";
import { PendingRepayment } from "@/components/pending/PendingRepayment";
import { PendingOriginalPopover } from "@/components/pending/PendingOriginalPopover";
import {
  flushPendingSaves,
  pendingEditSearch,
  savePendingValues,
  usePendingSaveError,
  type PendingValues,
} from "@/lib/pendingEdits";
import { usePendingRepay } from "@/hooks/usePendingRepay";
import { useRecentLocations } from "@/hooks/useRecentLocations";
import { useRecentTransactions } from "@/hooks/useRecentTransactions";
import { DescriptionAutocomplete } from "@/components/DescriptionAutocomplete";
import { TagAutocompleteTextarea } from "@/components/TagAutocomplete";
import { TagChips } from "@/components/TagChips";
import { OpenIOUsCard } from "@/components/OpenIOUsCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/i18n";
import { isToday, locationFromRow, type TxLocation } from "@/lib/location";
import { rankLocationCandidates } from "@/lib/locationSuggest";
import { hasSuggestion, withSuggestion, type SuggestionDraft } from "@/lib/pendingSuggestView";
import { enrichPendingTransactions } from "@/utils/pending.functions";
import {
  addTagsToNote,
  removeTagsFromNote,
  fetchPendingTransactions,
  fetchAccounts,
  fetchCategories,
  confirmPendingTransaction,
  rejectPendingTransaction,
  restorePendingTransaction,
  fmtMoney,
  type PendingTransaction,
  type TxType,
  type Account,
  type Category,
} from "@/lib/finance";

export const Route = createFileRoute("/pending")({
  component: PendingRoute,
});

const VIEW_KEY = "pending.view";

function PendingRoute() {
  const { t } = useI18n();
  const [tab, setTab] = React.useState<"pending" | "rejected" | "confirmed" | "ious">("pending");
  // Read after mount: the server has no way to know the stored preference and
  // rendering a different view there would be a hydration mismatch.
  const [view, setView] = React.useState<"table" | "cards">("table");
  React.useEffect(() => {
    const stored = window.localStorage.getItem(VIEW_KEY);
    if (stored === "cards" || stored === "table") setView(stored);
  }, []);
  const chooseView = (next: "table" | "cards") => {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      /* private mode: the choice just does not outlive the visit */
    }
  };
  const pendingQ = useQuery({
    queryKey: ["pending_transactions", tab],
    queryFn: () => fetchPendingTransactions(tab === "ious" ? "pending" : tab),
    enabled: tab !== "ious",
  });
  const accountsQ = useQuery({ queryKey: ["accounts"], queryFn: fetchAccounts });
  const categoriesQ = useQuery({ queryKey: ["categories"], queryFn: fetchCategories });
  const sym = accountsQ.data?.[0]?.currency_symbol ?? "CHF";

  const items = pendingQ.data ?? [];
  const qc = useQueryClient();

  // "Suggest" re-examines every uncategorised row, including ones already
  // looked at, and says what it found.
  const suggestMut = useMutation({
    mutationFn: () => enrichPendingTransactions({ data: { force: true } }),
    onSuccess: (s) => {
      if (s.rows > 0 || s.repayments > 0)
        qc.invalidateQueries({ queryKey: ["pending_transactions"] });
      if (s.repayments > 0) toast.success(t("repay.toast.found", { n: String(s.repayments) }));
      if (s.rows > 0 && s.history + s.ai > 0)
        toast.success(
          t("pending.suggest.toast", {
            rows: String(s.rows),
            history: String(s.history),
            ai: String(s.ai),
          }),
        );
      else if (s.repayments === 0) toast.info(t("pending.suggest.toast.none"));
      if (s.ai_status === "unavailable") toast.warning(t("pending.suggest.ai_unavailable"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });

  // Catching up silently: rows nobody could place when they arrived (no AI
  // connection online at the time) get another look whenever the tab opens.
  React.useEffect(() => {
    if (tab !== "pending") return;
    let cancelled = false;
    enrichPendingTransactions({ data: {} })
      .then((s) => {
        if (!cancelled && s.history + s.ai + s.repayments > 0)
          qc.invalidateQueries({ queryKey: ["pending_transactions"] });
      })
      .catch(() => {
        /* best effort; the page is not waiting on it */
      });
    return () => {
      cancelled = true;
    };
  }, [tab, qc]);

  // The table needs the room the cards do not, exactly as /transactions does.
  const tableView = tab === "pending" && view === "table";

  return (
    <AppShell wide={tableView}>
      <div className="space-y-4">
        <header>
          <h1 className="text-2xl font-semibold">{t("pending.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("pending.subtitle")}</p>
        </header>

        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList>
            <TabsTrigger value="pending">{t("pending.tab.pending")}</TabsTrigger>
            <TabsTrigger value="ious">{t("iou.title")}</TabsTrigger>
            <TabsTrigger value="rejected">{t("pending.tab.rejected")}</TabsTrigger>
            <TabsTrigger value="confirmed">{t("pending.tab.confirmed")}</TabsTrigger>
          </TabsList>
          <div className="mt-2 flex items-start justify-between gap-3">
            <p className="min-w-0 text-xs text-muted-foreground">{t(`pending.tab.help.${tab}`)}</p>
            {tab === "pending" ? (
              <div className="flex shrink-0 gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  className="mr-2"
                  onClick={() => suggestMut.mutate()}
                  disabled={suggestMut.isPending}
                >
                  {suggestMut.isPending ? (
                    <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="mr-1 h-4 w-4" />
                  )}
                  {suggestMut.isPending ? t("pending.suggest.running") : t("pending.suggest.run")}
                </Button>
                <Button
                  size="sm"
                  variant={view === "table" ? "secondary" : "ghost"}
                  onClick={() => chooseView("table")}
                  aria-label={t("pending.view.table")}
                  title={t("pending.view.table")}
                >
                  <Table2 className="h-4 w-4" />
                </Button>
                <Button
                  size="sm"
                  variant={view === "cards" ? "secondary" : "ghost"}
                  onClick={() => chooseView("cards")}
                  aria-label={t("pending.view.cards")}
                  title={t("pending.view.cards")}
                >
                  <LayoutList className="h-4 w-4" />
                </Button>
              </div>
            ) : null}
          </div>
          <TabsContent value={tab} className="mt-4 space-y-3">
            {tab === "ious" ? (
              <OpenIOUsCard symbol={sym} headless />
            ) : pendingQ.isLoading ? (
              <Card>
                <CardContent className="py-6 text-center text-sm text-muted-foreground">
                  {t("common.loading")}
                </CardContent>
              </Card>
            ) : items.length === 0 ? (
              <Card>
                <CardContent className="py-6 text-center text-sm text-muted-foreground">
                  {t("pending.empty")}
                </CardContent>
              </Card>
            ) : tableView ? (
              <PendingLineTable
                items={items}
                accounts={accountsQ.data ?? []}
                categories={categoriesQ.data ?? []}
                symbol={sym}
              />
            ) : (
              items.map((p) => (
                <PendingRow
                  key={p.id}
                  pending={p}
                  accounts={accountsQ.data ?? []}
                  categories={categoriesQ.data ?? []}
                />
              ))
            )}
          </TabsContent>
        </Tabs>
      </div>
    </AppShell>
  );
}

function PendingRow({
  pending,
  accounts,
  categories,
}: {
  pending: PendingTransaction;
  accounts: Account[];
  categories: Category[];
}) {
  const { t, locale } = useI18n();
  const dateFmt = useDateFormat();
  const qc = useQueryClient();
  const isPending = pending.status === "pending";
  const isRejected = pending.status === "rejected";
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const [rejectReason, setRejectReason] = React.useState("");

  // Editable fields, seeded from the pending row
  const [type, setType] = React.useState<TxType>(pending.type);
  const [amount, setAmount] = React.useState<string>(Number(pending.amount).toFixed(2));
  const [occurredOn, setOccurredOn] = React.useState<string>(pending.occurred_on);
  const [sourceId, setSourceId] = React.useState<string>(pending.source_account_id);
  const [destId, setDestId] = React.useState<string>(pending.destination_account_id ?? "");
  const [destAmount, setDestAmount] = React.useState<string>(
    pending.destination_amount != null ? Number(pending.destination_amount).toFixed(2) : "",
  );
  const [categoryId, setCategoryId] = React.useState<string>(pending.category_id ?? "");
  const [description, setDescription] = React.useState<string>(pending.description ?? "");
  const [note, setNote] = React.useState<string>(pending.note ?? "");
  const [location, setLocation] = React.useState<TxLocation | null>(() => locationFromRow(pending));
  const recentQ = useRecentLocations();
  const history = useRecentTransactions().data ?? [];
  // What tag suggestions are ranked by, as in the Add form.
  const tagCtx = {
    type,
    sourceAccountId: sourceId || undefined,
    destAccountId: destId || undefined,
    categoryId: categoryId || undefined,
    description: description || undefined,
  };
  const candidates = React.useMemo<RecentLocation[]>(
    () =>
      rankLocationCandidates(recentQ.data ?? [], {
        description,
        near: location,
        limit: 8,
      }),
    [recentQ.data, description, location],
  );

  const repay = usePendingRepay(accounts);
  const acc = accounts.find((a) => a.id === pending.source_account_id);
  const sym = acc?.currency_symbol ?? "CHF";

  const suggestedCat = categories.find((c) => c.id === pending.suggested_category_id);
  // Same predicates the table line uses — see lib/pendingSuggestView.ts. The two
  // views held separate copies until they disagreed about what counts as taken.
  const draft: SuggestionDraft = { category_id: categoryId, description, note, location };
  const suggestionOpen = isPending && hasSuggestion(pending, draft);
  const current: PendingValues = {
    type,
    amount,
    occurred_on: occurredOn,
    description,
    note,
    category_id: categoryId,
    source_account_id: sourceId,
    destination_account_id: destId,
    destination_amount: destAmount,
    location,
  };

  /**
   * Change fields and save them onto the pending row, the same store the
   * table view reads: after a pause while typing (`debounce`), at once for
   * anything picked.
   */
  const edit = (v: Partial<PendingValues>, opts: { debounce?: boolean } = {}) => {
    if (v.type !== undefined) setType(v.type);
    if (v.destination_account_id !== undefined) setDestId(v.destination_account_id);
    if (v.destination_amount !== undefined) setDestAmount(v.destination_amount);
    if (v.amount !== undefined) setAmount(v.amount);
    if (v.occurred_on !== undefined) setOccurredOn(v.occurred_on);
    if (v.description !== undefined) setDescription(v.description);
    if (v.note !== undefined) setNote(v.note);
    if (v.category_id !== undefined) setCategoryId(v.category_id);
    if (v.source_account_id !== undefined) setSourceId(v.source_account_id);
    if (v.location !== undefined) setLocation(v.location);
    if (isPending) savePendingValues(qc, pending.id, v, { immediate: !opts.debounce });
  };
  const saveError = usePendingSaveError(pending.id);
  // Closing the card list (switching view, leaving the page) writes what waits.
  React.useEffect(() => () => void flushPendingSaves(pending.id), [pending.id]);

  const useSuggestion = () => {
    const next = withSuggestion(pending, draft);
    const v: Partial<PendingValues> = {};
    if (next.category_id !== categoryId) v.category_id = next.category_id;
    if (next.description !== description) v.description = next.description;
    if (next.note !== note) v.note = next.note;
    if (next.location !== location) v.location = next.location;
    edit(v);
  };

  const onConfirm = async () => {
    const n = Number(amount.replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) return toast.error(t("toast.amount_required"));
    if (!sourceId) return toast.error(t("toast.account_required"));
    if (type === "transfer") {
      if (!destId) return toast.error(t("toast.dest_required"));
      if (destId === sourceId) return toast.error(t("toast.dest_must_differ"));
    }
    setBusy(true);
    try {
      await confirmPendingTransaction(pending.id, {
        source_account_id: sourceId,
        amount: Math.round(n * 100) / 100,
        type,
        occurred_on: occurredOn,
        destination_account_id: type === "transfer" ? destId : null,
        destination_amount:
          type === "transfer" && destAmount.trim()
            ? Math.round(Number(destAmount.replace(",", ".")) * 100) / 100
            : null,
        category_id: type === "transfer" ? null : categoryId || null,
        description: description.trim() || null,
        note: note.trim() || null,
        location,
      });
      toast.success(t("pending.toast.confirmed"));
      qc.invalidateQueries();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onReject = async () => {
    setBusy(true);
    try {
      await rejectPendingTransaction(pending.id, rejectReason);
      toast.success(t("pending.toast.rejected"));
      setRejectOpen(false);
      setRejectReason("");
      qc.invalidateQueries();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onRestore = async () => {
    setBusy(true);
    try {
      await restorePendingTransaction(pending.id);
      toast.success(t("toast.saved"));
      qc.invalidateQueries();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-start gap-1">
          <button
            type="button"
            className="flex min-w-0 flex-1 items-start justify-between gap-3 text-left"
            onClick={() => setOpen((o) => !o)}
          >
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                {open ? (
                  <ChevronDown className="h-4 w-4 shrink-0" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0" />
                )}
                <CardTitle className="min-w-0 truncate text-base">
                  {pending.description || t("pending.row.untitled")}
                </CardTitle>
                {pending.external_source && (
                  <Badge variant="outline" className="shrink-0 text-[10px]">
                    {pending.external_source}
                  </Badge>
                )}
                {pending.status === "rejected" && (
                  <Badge variant="secondary" className="shrink-0">
                    {t("pending.tab.rejected")}
                  </Badge>
                )}
                {pending.status === "confirmed" && (
                  <Badge variant="secondary" className="shrink-0">
                    {t("pending.tab.confirmed")}
                  </Badge>
                )}
              </div>
              {/* Account names and the raw type can be long: let the line wrap
                and break rather than push the amount off a phone screen. */}
              <div className="mt-0.5 break-words text-xs text-muted-foreground">
                {format(parseISO(pending.occurred_on), dateFmt, { locale })}
                {" · "}
                {acc?.name ?? "?"}
                {" · "}
                {t(`add.${pending.type}`)}
              </div>
            </div>
            <span className="shrink-0 tabular-nums text-sm font-semibold">
              {fmtMoney(Number(pending.amount), sym)}
            </span>
          </button>
          {isPending && (
            <PendingOriginalPopover
              p={pending}
              current={current}
              accounts={accounts}
              categories={categories}
              symbol={sym}
              onRestore={(orig) => edit(orig)}
              className="mt-0.5"
            />
          )}
        </div>
      </CardHeader>
      {(pending.is_reimbursable || pending.repays_transaction_id || pending.repays_pending_id) && (
        <div className="px-6 pb-3">
          <PendingRepayment p={pending} />
        </div>
      )}
      {/* A closed card shows a suggestion, not the bare button to pick an expense. */}
      {(open || repay.suggestedFor(pending, type, sourceId)) && (
        <div className="px-6 pb-3 empty:hidden">
          <PendingRepaySuggestion
            p={pending}
            type={type}
            accountId={sourceId}
            symbol={sym}
            repay={repay}
            onLinked={(e) => {
              if (!categoryId && categories.some((c) => c.id === e.category_id && !c.archived))
                edit({ category_id: e.category_id! });
            }}
          />
        </div>
      )}
      {open && (
        <CardContent className="space-y-3" onBlur={() => void flushPendingSaves(pending.id)}>
          {(pending.external_info || pending.external_ref || pending.external_source) && (
            <div className="break-words rounded-md border bg-muted/30 p-3 text-xs">
              <div className="mb-1 font-medium">{t("pending.external.title")}</div>
              {pending.external_source && (
                <div>
                  <span className="text-muted-foreground">{t("pending.external.source")}: </span>
                  {pending.external_source}
                </div>
              )}
              {pending.external_ref && (
                <div>
                  <span className="text-muted-foreground">{t("pending.external.ref")}: </span>
                  {pending.external_ref}
                </div>
              )}
              {pending.external_info && (
                <div className="mt-1 whitespace-pre-wrap break-words">{pending.external_info}</div>
              )}
            </div>
          )}

          {suggestionOpen && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-primary/40 bg-primary/5 p-2 text-xs">
              {pending.suggestion_source === "history" ? (
                <History className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="font-medium">{t("pending.suggest.label")}:</span>
              <span className="min-w-0 basis-full break-words sm:flex-1 sm:basis-0">
                {[
                  suggestedCat?.name,
                  pending.suggested_description,
                  pending.suggested_note,
                  pending.suggested_location?.label ?? null,
                  pending.suggested_tags.map((x) => `#${x}`).join(" ") || null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <span className="text-muted-foreground">
                {pending.suggestion_source === "history"
                  ? t("pending.suggest.source.history")
                  : t("pending.suggest.source.ai", {
                      pct: String(Math.round((pending.suggestion_confidence ?? 0) * 100)),
                    })}
              </span>
              <Button size="sm" variant="secondary" className="h-7" onClick={useSuggestion}>
                {t("pending.suggest.use")}
              </Button>
            </div>
          )}

          {saveError && <p className="text-xs text-destructive">{saveError}</p>}

          {pending.status === "rejected" && pending.reject_reason && (
            <div className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs">
              <span className="font-medium">{t("pending.reject.reason_label")}: </span>
              {pending.reject_reason}
            </div>
          )}

          {isPending && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>{t("common.type")}</Label>
                <Select value={type} onValueChange={(v) => edit({ type: v as TxType })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="expense">{t("add.expense")}</SelectItem>
                    <SelectItem value="income">{t("add.income")}</SelectItem>
                    <SelectItem value="transfer">{t("add.transfer")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>{t("add.split.amount")}</Label>
                <Input
                  value={amount}
                  onChange={(e) => edit({ amount: e.target.value }, { debounce: true })}
                  onBlur={() => edit({ amount: formatAmountInput(amount) })}
                  inputMode="decimal"
                />
              </div>
              <div className="space-y-1">
                <Label>{t("add.date")}</Label>
                <IsoDateInput value={occurredOn} onChange={(iso) => edit({ occurred_on: iso })} />
              </div>
              <div className="space-y-1">
                <Label>{t("add.account")}</Label>
                <Select value={sourceId} onValueChange={(v) => edit({ source_account_id: v })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {accounts
                      .filter((a) => !a.archived)
                      .map((a) => (
                        <SelectItem key={a.id} value={a.id}>
                          {a.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              {type === "transfer" && (
                <>
                  <div className="space-y-1">
                    <Label>{t("add.account")}</Label>
                    <Select
                      value={destId}
                      onValueChange={(v) => edit({ destination_account_id: v })}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {accounts
                          .filter((a) => !a.archived && a.id !== sourceId)
                          .map((a) => (
                            <SelectItem key={a.id} value={a.id}>
                              {a.name}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label>
                      {t("add.dest_amount.label", { sym: acc?.currency_symbol ?? "" })}{" "}
                      {t("common.optional")}
                    </Label>
                    <Input
                      value={destAmount}
                      onChange={(e) =>
                        edit({ destination_amount: e.target.value }, { debounce: true })
                      }
                      onBlur={() => edit({ destination_amount: formatAmountInput(destAmount) })}
                      inputMode="decimal"
                    />
                  </div>
                </>
              )}
              {type !== "transfer" && (
                <div className="space-y-1 sm:col-span-2">
                  <Label>{t("add.category")}</Label>
                  <Select
                    value={categoryId || "__none__"}
                    onValueChange={(v) => edit({ category_id: v === "__none__" ? "" : v })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">{t("common.none")}</SelectItem>
                      {categories
                        .filter((c) => !c.archived)
                        .map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor={`pending-card-desc-${pending.id}`}>{t("add.description")}</Label>
                <DescriptionAutocomplete
                  id={`pending-card-desc-${pending.id}`}
                  value={description}
                  onChange={(v) => edit({ description: v }, { debounce: true })}
                  transactions={history}
                  ctx={tagCtx}
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor={`pending-card-note-${pending.id}`}>{t("add.note")}</Label>
                <TagAutocompleteTextarea
                  id={`pending-card-note-${pending.id}`}
                  rows={2}
                  value={note}
                  onChange={(v) => edit({ note: v }, { debounce: true })}
                  transactions={history}
                  ctx={tagCtx}
                />
                <TagChips
                  className="mt-2"
                  transactions={history}
                  currentNote={note}
                  ctx={tagCtx}
                  onAppend={(tag) => edit({ note: addTagsToNote(note, [tag]) })}
                  onRemove={(tag) => edit({ note: removeTagsFromNote(note, [tag]) })}
                />
              </div>
              <div className="sm:col-span-2">
                <LocationSection
                  value={location}
                  onChange={(loc) => edit({ location: loc })}
                  dateIsToday={isToday(parseISO(occurredOn))}
                  recent={candidates}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            {isPending && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setRejectOpen(true)}
                  disabled={busy}
                >
                  <Ban className="mr-1 h-3.5 w-3.5" /> {t("pending.action.reject")}
                </Button>
                <Button asChild variant="outline" size="sm" disabled={busy}>
                  <Link
                    to="/add"
                    search={pendingEditSearch(pending, current) as never}
                    onClick={() => void flushPendingSaves(pending.id)}
                  >
                    <Pencil className="mr-1 h-3.5 w-3.5" /> {t("pending.table.edit")}
                  </Link>
                </Button>
                <Button size="sm" onClick={onConfirm} disabled={busy}>
                  <Check className="mr-1 h-3.5 w-3.5" /> {t("pending.action.confirm")}
                </Button>
              </>
            )}
            {isRejected && (
              <Button variant="outline" size="sm" onClick={onRestore} disabled={busy}>
                <RotateCcw className="mr-1 h-3.5 w-3.5" /> {t("pending.action.restore")}
              </Button>
            )}
          </div>
        </CardContent>
      )}

      <Dialog
        open={rejectOpen}
        onOpenChange={(v) => {
          if (!v) setRejectOpen(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("pending.action.reject")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label>
              {t("pending.reject.reason_label")} {t("common.optional")}
            </Label>
            <Textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button onClick={onReject} disabled={busy}>
              {t("pending.action.reject")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

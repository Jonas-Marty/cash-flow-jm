import { amountToInput } from "@/lib/amountInput";
import * as React from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Loader2,
  Trash2,
  Upload,
  CheckCircle2,
  AlertTriangle,
  HelpCircle,
  EyeOff,
  RefreshCw,
  Cloud,
  X,
} from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DatePicker } from "@/components/DatePicker";
import { StatementDocButton } from "@/components/StatementDocLink";
import { StatementNameEditor } from "@/components/statements/StatementNameEditor";
import { RepaymentBadge, RepaymentSuggestion } from "@/components/repayments/RepaymentLink";
import { StatementLineTable } from "@/components/statements/StatementLineTable";
import { NextcloudFilePicker, type PickedFile } from "@/components/NextcloudFilePicker";
import {
  dismissRepayment,
  linkRepayment,
  useOpenExpenses,
  useRepaidBy,
} from "@/hooks/useOpenExpenses";
import { useNextcloudNames } from "@/hooks/useNextcloudNames";
import { getNextcloudStatus } from "@/utils/nextcloud.functions";

import { useI18n } from "@/i18n";
import { fetchAccounts, fmtMoney } from "@/lib/finance";
import { importState } from "@/lib/statementImportState";
import type { OpenExpense } from "@/lib/openExpenses";
import { STATEMENT_NAME_MAX, statementName } from "@/lib/statementName";
import {
  deleteStatementImport,
  extractStatement,
  extractStatementFromNextcloud,
  getStatementImport,
  listStatementImports,
  rematchStatementImport,
  resolveStatementLine,
  retryStatementImport,
} from "@/utils/statements.functions";
import type { StatementLine } from "@/lib/ai/statementTypes";

export const Route = createFileRoute("/statements")({
  component: StatementsPage,
  validateSearch: (search: Record<string, unknown>): { import?: string } => ({
    import: typeof search.import === "string" ? search.import : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Statement import · Cashflow" },
      {
        name: "description",
        content:
          "Import a bank or credit-card statement PDF, let the assistant read the rows and compare them with your recorded transactions.",
      },
      { property: "og:title", content: "Statement import · Cashflow" },
      {
        property: "og:description",
        content: "Compare a statement PDF against your ledger and fix what is missing.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

function readFileAsBase64(file: File): Promise<string> {
  return readFileAsBase64Impl(file);
}

function toDate(iso: string | null): Date | null {
  return iso ? new Date(iso + "T00:00:00") : null;
}

function toIso(d: Date | null): string | null {
  if (!d) return null;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function readFileAsBase64Impl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error("Could not read the file"));
    fr.onload = () => {
      const res = String(fr.result || "");
      resolve(res.slice(res.indexOf(",") + 1));
    };
    fr.readAsDataURL(file);
  });
}

function StatusBadge({ line, t }: { line: StatementLine; t: (k: string) => string }) {
  const map: Record<string, { label: string; cls: string }> = {
    exact: {
      label: t("statements.status.exact"),
      cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600",
    },
    probable: {
      label: t("statements.status.probable"),
      cls: "border-amber-500/50 bg-amber-500/10 text-amber-600",
    },
    unmatched: {
      label: t("statements.status.missing"),
      cls: "border-destructive/40 bg-destructive/10 text-destructive",
    },
    ignored: {
      label: t("statements.status.ignored"),
      cls: "border-muted-foreground/30 text-muted-foreground",
    },
    resolved: {
      label: t("statements.status.resolved"),
      cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600",
    },
  };
  const s = map[line.match_status] ?? map.unmatched;
  return (
    <Badge variant="outline" className={s.cls}>
      {s.label}
    </Badge>
  );
}

function StatementsPage() {
  const { t } = useI18n();
  const qc = useQueryClient();

  const listFn = useServerFn(listStatementImports);
  const getFn = useServerFn(getStatementImport);
  const extractFn = useServerFn(extractStatement);
  const extractNcFn = useServerFn(extractStatementFromNextcloud);
  const ncStatusFn = useServerFn(getNextcloudStatus);
  const ncStatusQ = useQuery({ queryKey: ["nextcloud_status"], queryFn: () => ncStatusFn() });
  const rematchFn = useServerFn(rematchStatementImport);
  const resolveFn = useServerFn(resolveStatementLine);
  const deleteFn = useServerFn(deleteStatementImport);

  const accountsQ = useQuery({ queryKey: ["accounts"], queryFn: fetchAccounts });
  const accounts = (accountsQ.data ?? []).filter((a) => !a.archived);
  // Files sent through the API are read in the background: look again until they are done.
  const importsQ = useQuery({
    queryKey: ["statement_imports"],
    queryFn: () => listFn(),
    refetchInterval: (q) =>
      q.state.data?.imports.some((i) => importState(i) === "processing") ? 4000 : false,
  });

  const [accountId, setAccountId] = React.useState<string>("");
  const [name, setName] = React.useState("");
  const [invert, setInvert] = React.useState(false);
  const [windowDays, setWindowDays] = React.useState(3);
  const [file, setFile] = React.useState<File | null>(null);
  // A statement can come from the device or from Nextcloud, never both.
  const [ncFile, setNcFile] = React.useState<PickedFile | null>(null);
  const [ncOpen, setNcOpen] = React.useState(false);
  const [fileInputKey, setFileInputKey] = React.useState(0);
  const navigate = useNavigate();
  // The open import lives in the URL, so the browser's back button returns to it
  // from a transaction opened here.
  const activeId = Route.useSearch().import ?? null;
  const setActiveId = (id: string | null) =>
    navigate({
      to: "/statements",
      search: id ? { import: id } : {},
      replace: true,
      resetScroll: false,
    });

  React.useEffect(() => {
    if (!accountId && accounts.length > 0) setAccountId(accounts[0].id);
  }, [accounts, accountId]);

  const detailQ = useQuery({
    queryKey: ["statement_import", activeId],
    queryFn: () => getFn({ data: { id: activeId as string } }),
    enabled: !!activeId,
    refetchInterval: (q) =>
      q.state.data && importState(q.state.data.import) === "processing" ? 4000 : false,
  });

  const importMut = useMutation({
    mutationFn: async () => {
      if (!accountId) throw new Error(t("statements.err.no_account"));
      if (ncFile) {
        return extractNcFn({
          data: {
            account_id: accountId,
            name,
            path: ncFile.path,
            file_id: ncFile.file_id,
            invert_amounts: invert,
            window_days: windowDays,
          },
        });
      }
      if (!file) throw new Error(t("statements.err.no_file"));
      const file_base64 = await readFileAsBase64(file);
      return extractFn({
        data: {
          account_id: accountId,
          name,
          file_name: file.name,
          file_base64,
          file_type: file.type || null,
          invert_amounts: invert,
          window_days: windowDays,
        },
      });
    },
    onSuccess: (res) => {
      setName("");
      setFile(null);
      setNcFile(null);
      setFileInputKey((k) => k + 1);
      setActiveId(res.import_id);
      qc.invalidateQueries({ queryKey: ["statement_imports"] });
      toast.success(t("statements.toast.imported"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });

  const retryFn = useServerFn(retryStatementImport);
  const retryMut = useMutation({
    mutationFn: (id: string) => retryFn({ data: { id } }),
    onSettled: (_res, _err, id) => {
      qc.invalidateQueries({ queryKey: ["statement_imports"] });
      qc.invalidateQueries({ queryKey: ["statement_import", id] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });

  const detail = detailQ.data;
  const detailState = detail ? importState(detail.import) : null;
  useNextcloudNames(
    "imports",
    [...(importsQ.data?.imports ?? []), ...(detail ? [detail.import] : [])]
      .filter((i) => i.file_source === "nextcloud")
      .map((i) => i.id),
  );
  const account = accountsQ.data?.find((a) => a.id === detail?.import.account_id);
  const symbol = account?.currency_symbol ?? "CHF";

  const openExpenses = (useOpenExpenses().data ?? []).filter(
    (e) => e.currency === account?.currency_code,
  );
  const repaidBy = useRepaidBy(
    (detail?.lines ?? []).flatMap((l) =>
      l.amount > 0 && l.matched_transaction_id ? [l.matched_transaction_id] : [],
    ),
  ).data;

  const groups = React.useMemo(() => {
    const lines = detail?.lines ?? [];
    return {
      missing: lines.filter((l) => l.match_status === "unmatched"),
      probable: lines.filter((l) => l.match_status === "probable"),
      matched: lines.filter((l) => l.match_status === "exact" || l.match_status === "resolved"),
      ignored: lines.filter((l) => l.match_status === "ignored"),
    };
  }, [detail]);

  const [rematching, setRematching] = React.useState(false);
  // "Open" = still needs a decision: missing rows and unconfirmed probable rows.
  const openCount = groups.missing.length + groups.probable.length;

  async function decide(lineId: string, decision: "ignore" | "confirm" | "reset") {
    try {
      await resolveFn({ data: { line_id: lineId, decision } });
      qc.invalidateQueries({ queryKey: ["statement_import", activeId] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }

  /** The payment is booked already, so the link is made at once. */
  async function linkNow(incomeId: string, expense: OpenExpense) {
    try {
      if (await linkRepayment(expense.id, incomeId)) toast.success(t("repay.toast.linked"));
      else toast.error(t("repay.toast.failed"));
      // Budgets, balances owed and the lists all show the link.
      await qc.invalidateQueries();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }

  async function dismiss(lineId: string) {
    try {
      await dismissRepayment("statement_import_lines", lineId);
      await qc.invalidateQueries({ queryKey: ["statement_import", activeId] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }

  /** What a booked payment repays, or what it could repay. */
  function bookedRepayment(l: StatementLine) {
    const incomeId = l.matched_transaction_id;
    if (!incomeId || l.amount <= 0 || !repaidBy) return null;
    if (l.match_status !== "exact" && l.match_status !== "resolved") return null;
    const what = repaidBy.get(incomeId);
    const suggested = openExpenses.find((e) => e.id === l.suggested_repays_id);
    if (what === undefined && !suggested) return null;
    return (
      <div className="mt-1.5">
        {what !== undefined ? (
          <RepaymentBadge what={what} />
        ) : (
          <RepaymentSuggestion
            suggested={suggested!}
            reason={l.suggested_repays_reason}
            expenses={openExpenses}
            symbol={symbol}
            booked
            onLink={(e) => void linkNow(incomeId, e)}
            onDismiss={() => void dismiss(l.id)}
          />
        )}
      </div>
    );
  }

  function addLink(line: StatementLine, repays: OpenExpense | null = null) {
    const tags = (line.suggested_tags ?? []).map((x) => `#${x}`).join(" ");
    const search: Record<string, string> = {
      amount: amountToInput(Math.abs(line.amount)),
      type: line.amount < 0 ? "expense" : "income",
      description: line.suggested_description || line.description,
      source: detail?.import.account_id ?? "",
      statement_line: line.id,
      statement_import: detail?.import.id ?? "",
    };
    if (line.suggested_category_id) search.category = line.suggested_category_id;
    if (tags) search.note = tags;
    if (repays) {
      search.reimburse_for = repays.id;
      if (repays.category_id) search.category = repays.category_id;
    }
    if (line.booking_date) search.occurred_on = line.booking_date;
    return search;
  }

  /** Title that opens a booking for editing; saving or cancelling returns to this import. */
  function txTitle(txId: string, title: string) {
    return (
      <Link
        to="/edit/$id"
        params={{ id: txId }}
        search={{ back: { import: activeId }, backTo: "statements" }}
        className="underline decoration-dotted underline-offset-2 hover:decoration-solid"
      >
        {title}
      </Link>
    );
  }

  function renderLine(l: StatementLine) {
    const m = l.matched_transaction_id ? detail?.matched[l.matched_transaction_id] : null;
    return (
      <li
        key={l.id}
        className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {l.booking_date ?? l.value_date ?? "—"}
            </span>
            <StatusBadge line={l} t={t} />
          </div>
          <div className="break-words text-sm font-medium">
            {l.matched_transaction_id
              ? txTitle(l.matched_transaction_id, l.description || "—")
              : l.description || "—"}
          </div>
          {l.match_status === "unmatched" &&
            (l.suggested_description ||
              l.suggested_category_id ||
              (l.suggested_tags?.length ?? 0) > 0) && (
              <div className="text-xs text-muted-foreground">
                {t("statements.suggested")}:{" "}
                {[l.suggested_description, (l.suggested_tags ?? []).map((x) => `#${x}`).join(" ")]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            )}
          {m && (
            <div className="truncate text-xs text-muted-foreground">
              ↔ {m.occurred_on} · {m.description || "—"} · {fmtMoney(m.amount, symbol)}
            </div>
          )}
          {bookedRepayment(l)}
        </div>
        <div className="flex items-center gap-2">
          <span
            className={
              l.amount < 0 ? "text-sm font-semibold" : "text-sm font-semibold text-emerald-600"
            }
          >
            {fmtMoney(l.amount, symbol)}
          </span>
          {l.match_status === "unmatched" && (
            <Button asChild size="sm" variant="outline">
              <Link to="/add" search={addLink(l) as never}>
                {t("statements.action.create")}
              </Link>
            </Button>
          )}
          {l.match_status === "probable" && (
            <Button size="sm" variant="outline" onClick={() => decide(l.id, "confirm")}>
              {t("statements.action.confirm")}
            </Button>
          )}
          {l.match_status === "ignored" || l.match_status === "resolved" ? (
            <Button size="sm" variant="ghost" onClick={() => decide(l.id, "reset")}>
              {t("statements.action.reset")}
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => decide(l.id, "ignore")}>
              <EyeOff className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </li>
    );
  }

  function section(title: string, icon: React.ReactNode, lines: StatementLine[]) {
    if (lines.length === 0) return null;
    return (
      <div className="rounded-md border">
        <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-2 text-sm font-medium">
          {icon}
          {title}
          <Badge variant="secondary">{lines.length}</Badge>
        </div>
        <ul className="divide-y">{lines.map(renderLine)}</ul>
      </div>
    );
  }

  return (
    <AppShell wide>
      <div className="space-y-4">
        <div>
          <h1 className="text-xl font-semibold">{t("statements.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("statements.subtitle")}</p>
        </div>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">{t("statements.import.title")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs">{t("statements.field.account")}</Label>
              <Select value={accountId} onValueChange={setAccountId}>
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{t("statements.field.file")}</Label>
              {ncFile ? (
                <div className="flex h-9 items-center gap-2 rounded-md border px-3 text-sm">
                  <Cloud className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate" title={ncFile.path}>
                    {ncFile.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setNcFile(null)}
                    className="text-muted-foreground hover:text-foreground"
                    aria-label={t("common.cancel")}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <Input
                  key={fileInputKey}
                  type="file"
                  accept="application/pdf,text/csv,text/plain,.csv,.tsv,image/png,image/jpeg,image/webp,image/gif"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  className="h-9"
                />
              )}
              {ncStatusQ.data?.connected && !ncFile && (
                <button
                  type="button"
                  onClick={() => setNcOpen(true)}
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
                >
                  <Cloud className="h-3.5 w-3.5" /> {t("statements.nextcloud.pick")}
                </button>
              )}
              <NextcloudFilePicker
                open={ncOpen}
                onOpenChange={setNcOpen}
                kind="statement"
                onPick={(f) => {
                  setNcFile(f);
                  setFile(null);
                  setFileInputKey((k) => k + 1);
                }}
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs" htmlFor="statement-name">
                {t("statements.field.name")}{" "}
                <span className="text-muted-foreground">{t("common.optional")}</span>
              </Label>
              <Input
                id="statement-name"
                value={name}
                maxLength={STATEMENT_NAME_MAX}
                placeholder={ncFile?.name ?? file?.name ?? t("statements.field.name_placeholder")}
                onChange={(e) => setName(e.target.value)}
                className="h-9"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{t("statements.field.window")}</Label>
              <Input
                type="number"
                min={0}
                max={30}
                value={windowDays}
                onChange={(e) =>
                  setWindowDays(Math.max(0, Math.min(30, Number(e.target.value) || 0)))
                }
                className="h-9"
              />
            </div>
            <div className="flex items-center justify-between rounded-md border px-3 py-2">
              <div>
                <div className="text-sm">{t("statements.field.invert")}</div>
                <div className="text-xs text-muted-foreground">
                  {t("statements.field.invert_hint")}
                </div>
              </div>
              <Switch checked={invert} onCheckedChange={setInvert} />
            </div>
            <div className="sm:col-span-2 flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">{t("statements.import.hint")}</p>
              <Button
                onClick={() => importMut.mutate()}
                disabled={importMut.isPending || (!file && !ncFile)}
              >
                {importMut.isPending ? (
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="mr-1 h-4 w-4" />
                )}
                {t("statements.import.run")}
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[260px_minmax(0,1fr)]">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{t("statements.list.title")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 px-2">
              {(importsQ.data?.imports ?? []).map((imp) => (
                <div
                  key={imp.id}
                  className={`flex items-center gap-1 rounded-md px-2 py-1.5 text-sm ${
                    activeId === imp.id ? "bg-accent" : "hover:bg-muted"
                  }`}
                >
                  <button className="min-w-0 flex-1 text-left" onClick={() => setActiveId(imp.id)}>
                    <div className="truncate font-medium">{statementName(imp)}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {importState(imp) === "ready"
                        ? `${imp.period_from ?? "?"} – ${imp.period_to ?? "?"}`
                        : t(`statements.state.${importState(imp)}`)}
                    </div>
                  </button>
                  <StatementDocButton
                    importId={imp.id}
                    hasDocument={imp.file_source !== "none"}
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                  />
                  <button
                    className="text-muted-foreground hover:text-destructive"
                    onClick={async () => {
                      await deleteFn({ data: { id: imp.id } });
                      if (activeId === imp.id) setActiveId(null);
                      qc.invalidateQueries({ queryKey: ["statement_imports"] });
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {(importsQ.data?.imports ?? []).length === 0 && (
                <p className="px-2 py-2 text-xs text-muted-foreground">
                  {t("statements.list.empty")}
                </p>
              )}
            </CardContent>
          </Card>

          <div className="space-y-3">
            {!activeId && (
              <p className="text-sm text-muted-foreground">{t("statements.detail.pick")}</p>
            )}
            {activeId && detailQ.isLoading && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> {t("common.loading")}
              </p>
            )}
            {detail && detailState !== "ready" && (
              <>
                <StatementNameEditor key={detail.import.id} imp={detail.import} />
                {detailState === "processing" ? (
                  <p
                    role="status"
                    className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground"
                  >
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    {t("statements.state.processing_hint")}
                  </p>
                ) : (
                  <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
                    <p className="flex items-center gap-2 font-medium">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
                      {t("statements.state.failed")}
                    </p>
                    <p className="break-words text-muted-foreground">
                      {detail.import.error_message || t("statements.state.interrupted")}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={retryMut.isPending}
                        onClick={() => retryMut.mutate(detail.import.id)}
                      >
                        <RefreshCw className="mr-1 h-3.5 w-3.5" />
                        {t("statements.action.retry")}
                      </Button>
                      <StatementDocButton importId={detail.import.id} hasDocument size="sm" />
                    </div>
                  </div>
                )}
              </>
            )}
            {detail && detailState === "ready" && (
              <>
                <StatementNameEditor key={detail.import.id} imp={detail.import} />
                <div className="flex flex-wrap items-center gap-3 rounded-md border bg-card p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Label className="text-xs">{t("statements.detail.period")}</Label>
                    <DatePicker
                      className="w-[190px]"
                      placeholder={t("common.set")}
                      clearLabel={t("common.clear")}
                      value={toDate(detail.import.period_from)}
                      onChange={async (v) => {
                        await rematchFn({
                          data: {
                            id: detail.import.id,
                            window_days: detail.import.match_window_days,
                            period_from: toIso(v),
                          },
                        });
                        qc.invalidateQueries({ queryKey: ["statement_import", detail.import.id] });
                        qc.invalidateQueries({ queryKey: ["statement_imports"] });
                      }}
                    />
                    <span className="text-muted-foreground">–</span>
                    <DatePicker
                      className="w-[190px]"
                      placeholder={t("common.set")}
                      clearLabel={t("common.clear")}
                      value={toDate(detail.import.period_to)}
                      onChange={async (v) => {
                        await rematchFn({
                          data: {
                            id: detail.import.id,
                            window_days: detail.import.match_window_days,
                            period_to: toIso(v),
                          },
                        });
                        qc.invalidateQueries({ queryKey: ["statement_import", detail.import.id] });
                        qc.invalidateQueries({ queryKey: ["statement_imports"] });
                      }}
                    />
                  </div>
                  {detail.import.closing_balance !== null && (
                    <span className="text-muted-foreground">
                      {t("statements.detail.closing")}:{" "}
                      {fmtMoney(detail.import.closing_balance, symbol)}
                    </span>
                  )}
                  <span className="text-muted-foreground">
                    {t("statements.detail.lines")}: {detail.lines.length}
                  </span>
                  {detail.import.file_source !== "none" ? (
                    <StatementDocButton importId={detail.import.id} hasDocument size="sm" />
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {t("statements.doc.not_kept")}
                    </span>
                  )}
                  <div className="ml-auto flex items-center gap-2">
                    <Label className="text-xs">{t("statements.field.window")}</Label>
                    <Input
                      type="number"
                      min={0}
                      max={30}
                      className="h-8 w-16"
                      value={detail.import.match_window_days}
                      onChange={async (e) => {
                        const v = Math.max(0, Math.min(30, Number(e.target.value) || 0));
                        await rematchFn({ data: { id: detail.import.id, window_days: v } });
                        qc.invalidateQueries({ queryKey: ["statement_import", detail.import.id] });
                      }}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={rematching}
                      onClick={async () => {
                        setRematching(true);
                        try {
                          await rematchFn({
                            data: {
                              id: detail.import.id,
                              window_days: detail.import.match_window_days,
                              recheck: true,
                            },
                          });
                          await qc.invalidateQueries({
                            queryKey: ["statement_import", detail.import.id],
                          });
                          toast.success(t("statements.toast.rematched"));
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : String(err));
                        } finally {
                          setRematching(false);
                        }
                      }}
                    >
                      {rematching ? (
                        <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="mr-1 h-3.5 w-3.5" />
                      )}
                      {t("statements.action.reanalyze")}
                    </Button>
                  </div>
                </div>

                <div
                  className={
                    openCount === 0
                      ? "rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700"
                      : "rounded-md border bg-muted/30 px-3 py-2 text-sm text-muted-foreground"
                  }
                >
                  {openCount === 0
                    ? t("statements.progress.done", { total: String(detail.lines.length) })
                    : t("statements.progress", {
                        open: String(openCount),
                        total: String(detail.lines.length),
                      })}
                </div>

                {groups.missing.length > 0 && (
                  <div className="rounded-md border">
                    <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-2 text-sm font-medium">
                      <AlertTriangle className="h-4 w-4 text-destructive" />
                      {t("statements.group.missing")}
                      <Badge variant="secondary">{groups.missing.length}</Badge>
                    </div>
                    <div className="p-2">
                      <StatementLineTable
                        importId={detail.import.id}
                        lines={groups.missing}
                        symbol={symbol}
                        openExpenses={openExpenses}
                        renderRowActions={(l, repays) => (
                          <>
                            <Button asChild size="sm" variant="outline">
                              <Link to="/add" search={addLink(l, repays) as never}>
                                {t("statements.action.create")}
                              </Link>
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => decide(l.id, "ignore")}
                            >
                              <EyeOff className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}
                      />
                    </div>
                  </div>
                )}

                {section(
                  t("statements.group.probable"),
                  <HelpCircle className="h-4 w-4 text-amber-600" />,
                  groups.probable,
                )}
                {section(
                  t("statements.group.matched"),
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />,
                  groups.matched,
                )}
                {section(
                  t("statements.group.ignored"),
                  <EyeOff className="h-4 w-4" />,
                  groups.ignored,
                )}

                <div className="rounded-md border">
                  <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-2 text-sm font-medium">
                    {t("statements.group.not_on_statement")}
                    <Badge variant="secondary">{detail.unmatched_app.length}</Badge>
                  </div>
                  {detail.unmatched_app.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-muted-foreground">
                      {t("statements.group.none")}
                    </p>
                  ) : (
                    <ul className="divide-y">
                      {detail.unmatched_app.map((e) => (
                        <li
                          key={e.key}
                          className="flex items-center justify-between gap-2 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs text-muted-foreground">{e.occurred_on}</div>
                            <div className="break-words text-sm">
                              {txTitle(e.transaction_id, e.description || "—")}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold">
                              {fmtMoney(e.amount, symbol)}
                            </span>
                            <Button asChild size="sm" variant="outline">
                              <Link
                                to="/edit/$id"
                                params={{ id: e.transaction_id }}
                                search={{ back: { import: activeId }, backTo: "statements" }}
                              >
                                {t("statements.action.open")}
                              </Link>
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}

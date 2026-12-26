import * as React from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { ArrowRight, Coins } from "lucide-react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "@/i18n";
import { formatAmountInput } from "@/lib/amountInput";
import {
  applyBaseValues,
  changesValue,
  fetchBasePreview,
  fetchBaseProposals,
  fetchForeignAccounts,
  type BaseOverrides,
  type BaseProposal,
} from "@/lib/baseValues";
import { convert, useFxRates } from "@/lib/fx";
import { useDateFormat } from "@/lib/dateFormat";
import {
  fetchAccounts,
  fetchCategories,
  fetchScopes,
  fetchSettings,
  fetchTransactionsByIds,
  fmtMoney,
} from "@/lib/finance";

export const Route = createFileRoute("/currencies")({
  component: CurrenciesPage,
  head: () => ({
    meta: [
      { title: "Fremdwährungen" },
      {
        name: "description",
        content: "What foreign bookings count for in budgets and scopes, and at which rate.",
      },
    ],
  }),
});

function CurrenciesPage() {
  const { t, locale } = useI18n();
  const dateFmt = useDateFormat();
  const qc = useQueryClient();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const main = settingsQ.data?.currency_code ?? "CHF";
  const mainSym = settingsQ.data?.currency_symbol ?? "CHF";
  const accountsQ = useQuery({ queryKey: ["accounts"], queryFn: fetchAccounts });
  const foreignQ = useQuery({ queryKey: ["foreign_accounts"], queryFn: fetchForeignAccounts });
  const categoriesQ = useQuery({ queryKey: ["categories"], queryFn: fetchCategories });
  const scopesQ = useQuery({ queryKey: ["scopes"], queryFn: fetchScopes });

  // Today's rate, only to show what the money is worth now next to what it cost.
  const fxQ = useFxRates(settingsQ.data?.currency_code, (foreignQ.data ?? []).length > 0);

  // Typed values, by booking or account. Every one can shift later averages, so
  // the whole proposal is worked out again when a field is left.
  const [overrides, setOverrides] = React.useState<BaseOverrides>({});
  const proposalsQ = useQuery({
    queryKey: ["base_proposals", main, overrides],
    queryFn: () => fetchBaseProposals(overrides, main),
    enabled: !!settingsQ.data,
    placeholderData: keepPreviousData,
  });
  // Always asked after the proposal, which fetches the day rates it needs.
  const previewQ = useQuery({
    queryKey: ["base_preview", main, overrides, proposalsQ.dataUpdatedAt],
    queryFn: () => fetchBasePreview(overrides),
    enabled: proposalsQ.isSuccess && !proposalsQ.isPlaceholderData,
    placeholderData: keepPreviousData,
  });

  const accountById = React.useMemo(
    () => new Map((accountsQ.data ?? []).map((a) => [a.id, a])),
    [accountsQ.data],
  );
  const nameById = React.useMemo(
    () => new Map([...(categoriesQ.data ?? []), ...(scopesQ.data ?? [])].map((c) => [c.id, c])),
    [categoriesQ.data, scopesQ.data],
  );
  // Opening balances sit with their account and can be corrected at any time.
  // A booking stays on the page once typed in, even when the value is the old one,
  // and as long as its rate is a guess.
  const rows = React.useMemo(
    () =>
      (proposalsQ.data ?? []).filter(
        (p) =>
          p.transaction_id != null &&
          (changesValue(p) || p.source === "missing" || p.transaction_id in overrides),
      ),
    [proposalsQ.data, overrides],
  );
  const openings = new Map(
    (proposalsQ.data ?? []).filter((p) => !p.transaction_id).map((p) => [p.account_id, p]),
  );
  // Confirming a guess as it is changes no value, but it is no longer a guess.
  const changed = (proposalsQ.data ?? []).filter(
    (p) => changesValue(p) || (p.current_source === "missing" && p.source !== "missing"),
  ).length;
  const ids = rows.flatMap((p) => (p.transaction_id ? [p.transaction_id] : []));
  const txQ = useQuery({
    queryKey: ["transactions", "by_ids", ids],
    queryFn: () => fetchTransactionsByIds(ids),
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
  });
  const txById = new Map((txQ.data ?? []).map((x) => [x.id, x]));

  const apply = useMutation({
    mutationFn: () => applyBaseValues(overrides),
    onSuccess: async (n) => {
      setOverrides({});
      await qc.invalidateQueries();
      toast.success(t("base.toast.applied", { n }));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const settled =
    !proposalsQ.isFetching && !previewQ.isFetching && previewQ.isSuccess && !previewQ.isError;
  const firstTime = (foreignQ.data ?? []).some((a) => !a.converted);
  const listTexts = firstTime ? "confirm" : rows.some(changesValue) ? "recalc" : "guess";
  const preview = (previewQ.data ?? []).filter(
    (r) =>
      r.kind !== "account" && !(r.kind === "envelope" && nameById.get(r.ref_id ?? "")?.is_scope),
  );
  const previewLabel = (r: (typeof preview)[number]) => {
    if (r.kind === "unallocated") return t("env.moves.unassigned");
    const name = nameById.get(r.ref_id ?? "")?.name ?? "—";
    if (r.kind === "month" && r.month)
      return `${name} · ${format(parseISO(r.month), "MMMM yyyy", { locale })}`;
    if (r.kind === "scope") return `${name} · ${t("base.preview.cost")}`;
    return name;
  };

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Coins className="h-6 w-6 text-primary" />
            {t("base.title")}
          </h1>
          <Button asChild variant="ghost" size="sm">
            <Link to="/settings">{t("common.back")}</Link>
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">{t("base.subtitle", { main })}</p>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("base.accounts")}</CardTitle>
          </CardHeader>
          <CardContent>
            {foreignQ.isLoading ? (
              <Skeleton className="h-12 w-full" />
            ) : (foreignQ.data ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("base.none", { main })}</p>
            ) : (
              <ul className="divide-y">
                {(foreignQ.data ?? []).map((a) => {
                  const acc = accountById.get(a.account_id);
                  const opening = openings.get(a.account_id);
                  const today = convert(a.units, a.currency_code, main, fxQ.data);
                  const gain = today == null ? 0 : Math.round((today - a.base_value) * 100) / 100;
                  return (
                    <li key={a.account_id} className="py-2 text-sm">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate font-medium">{acc?.name ?? "—"}</div>
                          <div className="text-xs text-muted-foreground">
                            {!a.converted
                              ? t("base.account.unconverted")
                              : a.units > 0
                                ? t("base.account.rate", {
                                    cur: a.currency_code,
                                    rate: (a.base_value / a.units).toFixed(4),
                                    main,
                                  })
                                : t("base.account.empty")}
                          </div>
                        </div>
                        <div className="text-right tabular-nums">
                          <div className="font-medium">
                            {fmtMoney(a.units, acc?.currency_symbol ?? a.currency_code)}
                          </div>
                          {a.converted && (
                            <div className="text-xs text-muted-foreground">
                              <div className="whitespace-nowrap">
                                {t("base.account.cost", { v: fmtMoney(a.base_value, mainSym) })}
                              </div>
                              {today != null && a.units !== 0 && (
                                <div className="whitespace-nowrap">
                                  {t("base.account.today", { v: fmtMoney(today, mainSym) })} (
                                  {gain > 0 ? "+" : ""}
                                  {gain.toFixed(2)})
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                      {opening && (
                        <ul className="mt-1 border-l-2 pl-3">
                          <ProposalRow
                            p={opening}
                            main={main}
                            mainSym={mainSym}
                            label={t("settings.opening_balance")}
                            symbol={acc?.currency_symbol ?? a.currency_code}
                            editable
                            onType={(v) => setOverrides((cur) => ({ ...cur, [a.account_id]: v }))}
                          />
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {(foreignQ.data ?? []).some((a) => a.converted) && (
              <p className="mt-3 text-xs text-muted-foreground">{t("base.rate_change")}</p>
            )}
          </CardContent>
        </Card>

        {proposalsQ.isError ? (
          <p className="text-sm text-destructive">{(proposalsQ.error as Error).message}</p>
        ) : proposalsQ.isLoading || !proposalsQ.data ? (
          <Skeleton className="h-40 w-full" />
        ) : rows.length === 0 && changed === 0 ? (
          (foreignQ.data ?? []).length > 0 && (
            <p className="text-sm text-muted-foreground">{t("base.up_to_date")}</p>
          )
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{t("base.preview.title")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {previewQ.isError ? (
                  <p className="text-sm text-destructive">{(previewQ.error as Error).message}</p>
                ) : previewQ.isLoading ? (
                  <Skeleton className="h-16 w-full" />
                ) : preview.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("base.preview.none")}</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {preview.map((r) => (
                      <li
                        key={`${r.kind}:${r.ref_id}:${r.month}`}
                        className="flex flex-wrap items-center justify-between gap-x-3 py-2"
                      >
                        <span className="min-w-0 truncate">{previewLabel(r)}</span>
                        <span className="flex items-center gap-1.5 tabular-nums">
                          <span className="text-muted-foreground">
                            {fmtMoney(r.before, mainSym)}
                          </span>
                          <ArrowRight className="h-3 w-3 text-muted-foreground" aria-hidden />
                          <span className="font-medium">{fmtMoney(r.after, mainSym)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-xs text-muted-foreground">{t("base.preview.closed_hint")}</p>
                <Button
                  onClick={() => apply.mutate()}
                  disabled={!settled || changed === 0 || apply.isPending}
                >
                  {t("base.apply", { n: changed })}
                </Button>
              </CardContent>
            </Card>

            {rows.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">{t(`base.${listTexts}.title`)}</CardTitle>
                  <p className="text-sm text-muted-foreground">
                    {t(`base.${listTexts}.text`, { main })}
                  </p>
                </CardHeader>
                <CardContent>
                  <ul className="divide-y">
                    {rows.map((p) => {
                      const key = p.transaction_id!;
                      const tx = txById.get(key);
                      return (
                        <ProposalRow
                          key={key}
                          p={p}
                          main={main}
                          mainSym={mainSym}
                          label={
                            tx?.description ||
                            (tx?.category_id ? nameById.get(tx.category_id)?.name : null) ||
                            t("base.row.booking")
                          }
                          sub={`${format(parseISO(p.occurred_on), dateFmt)} · ${accountById.get(p.account_id)?.name ?? ""}`}
                          symbol={accountById.get(p.account_id)?.currency_symbol ?? p.currency_code}
                          editable={!!tx && tx.type !== "transfer"}
                          onType={(v) => setOverrides((cur) => ({ ...cur, [key]: v }))}
                        />
                      );
                    })}
                  </ul>
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

function ProposalRow({
  p,
  main,
  mainSym,
  label,
  sub,
  symbol,
  editable,
  onType,
}: {
  p: BaseProposal;
  main: string;
  mainSym: string;
  label: string;
  sub?: string;
  symbol: string;
  editable: boolean;
  onType: (v: number | null) => void;
}) {
  const { t } = useI18n();
  const value = Number(p.base ?? p.dest_base ?? 0);
  const before = Number((p.base == null ? p.current_dest_base : p.current_base) ?? p.amount);
  const [text, setText] = React.useState(value.toFixed(2));
  React.useEffect(() => setText(value.toFixed(2)), [value]);
  const commit = () => {
    const n = Number(text.replace(",", "."));
    if (text.trim() === "") return onType(null);
    if (!Number.isFinite(n) || n < 0) return setText(value.toFixed(2));
    setText(formatAmountInput(text));
    // Leaving the field of a guess confirms it, even with the same value.
    if (Math.abs(n - value) >= 0.005 || p.source === "missing") onType(n);
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm">
      <div className="min-w-0 flex-1 basis-48">
        <div className="truncate font-medium">{label}</div>
        {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
        <div
          className={
            p.source === "missing"
              ? "text-xs font-medium text-warning"
              : "text-xs text-muted-foreground"
          }
        >
          {t(`base.hint.${p.source}`, { main })}
        </div>
      </div>
      <div className="flex items-center gap-2 tabular-nums">
        <span className="font-medium">{fmtMoney(Number(p.amount), symbol)}</span>
        {changesValue(p) && (
          <span className="text-xs text-muted-foreground line-through">
            {fmtMoney(before, mainSym)}
          </span>
        )}
        <span className="text-xs text-muted-foreground">{mainSym}</span>
        {editable ? (
          <Input
            aria-label={`${label}: ${t("base.label", { main })}`}
            inputMode="decimal"
            className="h-8 w-24 text-right"
            value={text}
            onChange={(e) => setText(e.target.value.replace(/[^0-9.,]/g, ""))}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        ) : (
          <span className="w-24 pr-3 text-right font-medium">{value.toFixed(2)}</span>
        )}
      </div>
    </li>
  );
}

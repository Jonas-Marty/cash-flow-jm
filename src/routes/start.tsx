import * as React from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, ChevronDown, Loader2, Plus, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { LANGUAGES, useI18n } from "@/i18n";
import { formatAmountInput } from "@/lib/amountInput";
import { celebrate } from "@/lib/confetti";
import { CURRENCIES } from "@/lib/currencies";
import {
  fetchAccountBalances,
  fetchCategories,
  fetchCategoryGroups,
  fetchSettings,
  fmtMoney,
  setDefaultSweepTarget,
  type AccountType,
  type Category,
  type Settings,
} from "@/lib/finance";
import {
  createAccount,
  createMonthlyBudget,
  parseMoney,
  setMainCurrency,
  startIncomeNextMonth,
  type BudgetKind,
} from "@/lib/onboarding";
import { useOnboarding } from "@/lib/useOnboarding";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/start")({
  component: StartPage,
});

/**
 * The first two steps of the walkthrough, on a page of their own: Settings has
 * the same forms, but among twenty other sections.
 */
function StartPage() {
  const { t, lang, setLang } = useI18n();
  const { step, neverAsked, setStep } = useOnboarding();
  const navigate = useNavigate();

  // From the first account on "has no account" is no longer true, so the start
  // is written down before anything else.
  React.useEffect(() => {
    if (step === "accounts" && neverAsked) void setStep("accounts");
  }, [step, neverAsked, setStep]);

  const { ask: askCurrency, chosen: currencyChosen, choose: chooseCurrency } = useMainCurrency();

  const elsewhere = step !== null && step !== "accounts" && step !== "budgets";
  React.useEffect(() => {
    if (elsewhere) navigate({ to: "/", replace: true });
  }, [elsewhere, navigate]);

  if (step !== "accounts" && step !== "budgets") {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" aria-hidden="true" />
      </div>
    );
  }

  const n = step === "accounts" ? 1 : 2;
  const mainCurrency = { ask: askCurrency, chosen: currencyChosen, choose: chooseCurrency };
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-4">
        <div className="flex items-center gap-2 font-semibold">
          <Wallet className="h-5 w-5" /> {t("app.name")}
        </div>
        <div className="flex items-center gap-1">
          {LANGUAGES.map((l) => (
            <Button
              key={l.code}
              type="button"
              size="sm"
              variant={l.code === lang ? "secondary" : "ghost"}
              aria-pressed={l.code === lang}
              aria-label={l.label}
              onClick={() => setLang(l.code)}
            >
              {l.code.toUpperCase()}
            </Button>
          ))}
          <Button type="button" size="sm" variant="ghost" onClick={() => void setStep("done")}>
            {t("start.end")}
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-2xl space-y-5 px-4 pb-16 pt-4 md:pt-10">
        <div className="space-y-2">
          <div className="text-sm text-muted-foreground">{t("start.step", { n })}</div>
          <div className="flex gap-1.5" aria-hidden>
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className={cn("h-1.5 flex-1 rounded-full", i <= n ? "bg-primary" : "bg-muted")}
              />
            ))}
          </div>
        </div>
        {step === "accounts" ? (
          <AccountsStep mainCurrency={mainCurrency} onDone={() => void setStep("budgets")} />
        ) : (
          <BudgetsStep mainCurrency={mainCurrency} onDone={() => void setStep("expense")} />
        )}
      </main>
    </div>
  );
}

interface MainCurrency {
  /** True while the user has nothing yet that is kept in some currency. */
  ask: boolean;
  chosen: string | null;
  choose: (currency: { code: string; symbol: string }) => Promise<void>;
}

/**
 * A new user picks the main currency before the first amount exists. Later it
 * is not offered here: changing it does not convert budgets that are there.
 */
function useMainCurrency(): MainCurrency {
  const qc = useQueryClient();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const balancesQ = useQuery({ queryKey: ["account_balances"], queryFn: fetchAccountBalances });
  const categoriesQ = useQuery({ queryKey: ["categories"], queryFn: fetchCategories });
  const [chosen, setChosen] = React.useState<string | null>(null);
  const settingsId = settingsQ.data?.id;

  const choose: MainCurrency["choose"] = async (currency) => {
    if (!settingsId) return;
    try {
      await setMainCurrency(settingsId, currency);
      await qc.cancelQueries({ queryKey: ["settings"] });
      qc.setQueryData<Settings>(["settings"], (s) =>
        s ? { ...s, currency_code: currency.code, currency_symbol: currency.symbol } : s,
      );
      // Only now: "Next" waits for it, so the first account is saved after it.
      setChosen(currency.code);
      void qc.invalidateQueries({ queryKey: ["settings"] });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return {
    ask: balancesQ.data?.length === 0 && categoriesQ.data?.length === 0,
    chosen,
    choose,
  };
}

function MainCurrencyCard({ ask, chosen, choose }: MainCurrency) {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  if (!ask) return null;
  return (
    <Card>
      <CardContent className="space-y-3 py-5">
        <h2 id="start-currency" className="font-medium">
          {t("start.currency.title")}
        </h2>
        <div role="group" aria-labelledby="start-currency" className="flex flex-wrap gap-2">
          {CURRENCIES.map((c) => (
            <Button
              key={c.code}
              type="button"
              size="sm"
              variant={c.code === chosen ? "default" : "outline"}
              aria-pressed={c.code === chosen}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await choose(c);
                setBusy(false);
              }}
            >
              {c.code}
            </Button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">{t("start.currency.hint")}</p>
      </CardContent>
    </Card>
  );
}

function StepFooter({
  busy,
  canContinue,
  onSkip,
  children,
}: {
  busy: boolean;
  canContinue: boolean;
  onSkip: () => void;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button type="button" variant="ghost" disabled={busy} onClick={onSkip}>
        {t("start.skip")}
      </Button>
      <div className="flex flex-wrap gap-2">
        {children}
        <Button type="submit" disabled={busy || !canContinue}>
          {t("start.next")} <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

interface StepProps {
  mainCurrency: MainCurrency;
  onDone: () => void;
}

function AccountsStep({ mainCurrency, onDone }: StepProps) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const balancesQ = useQuery({ queryKey: ["account_balances"], queryFn: fetchAccountBalances });
  const accounts = (balancesQ.data ?? []).filter((a) => !a.archived);

  const [name, setName] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [type, setType] = React.useState<AccountType>("asset");
  const [currency, setCurrency] = React.useState<string | null>(null);
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const nameRef = React.useRef<HTMLInputElement>(null);

  const needsCurrency = mainCurrency.ask && !mainCurrency.chosen;
  const code = currency ?? settingsQ.data?.currency_code ?? "CHF";
  const symbol = CURRENCIES.find((c) => c.code === code)?.symbol ?? code;
  const filled = name.trim() !== "" || amount.trim() !== "";

  /** Saves the form. False when something in it still needs fixing. */
  const saveForm = async () => {
    if (needsCurrency) {
      toast.error(t("start.error.currency"));
      return false;
    }
    if (!name.trim()) {
      toast.error(t("start.error.name"));
      return false;
    }
    const value = parseMoney(amount);
    if (value === null) {
      toast.error(t("start.error.amount"));
      return false;
    }
    setBusy(true);
    try {
      await createAccount({ name: name.trim(), type, amount: value, currency: { code, symbol } });
      setName("");
      setAmount("");
      setType("asset");
      // Everything, because the overview was already loaded once, empty. Only the
      // list on this page is waited for: a slow query elsewhere must not block.
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "account_balances" });
      await qc.invalidateQueries({ queryKey: ["account_balances"] });
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (filled && !(await saveForm())) return;
    celebrate("small");
    onDone();
  };

  return (
    <form className="space-y-5" onSubmit={submit}>
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t("start.accounts.title")}</h1>
        <p className="text-muted-foreground">{t("start.accounts.intro")}</p>
      </div>
      <MainCurrencyCard {...mainCurrency} />
      {accounts.length > 0 && (
        <Card>
          <CardContent className="py-4">
            <h2 className="mb-1 text-sm font-medium text-muted-foreground">
              {t("start.accounts.existing")}
            </h2>
            <ul className="divide-y">
              {accounts.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <Check className="h-4 w-4 shrink-0 text-success" />
                    <span className="truncate">{a.name}</span>
                  </span>
                  <span className="shrink-0 font-medium tabular-nums">
                    {fmtMoney(Number(a.balance), a.currency_symbol ?? symbol)}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardContent className="space-y-4 py-5">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
            <div>
              <Label htmlFor="start-account-name" className="mb-1.5 block">
                {t("start.accounts.name")}
              </Label>
              <Input
                id="start-account-name"
                ref={nameRef}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("start.accounts.name_placeholder")}
              />
            </div>
            <MoneyField
              id="start-account-amount"
              label={t(type === "liability" ? "start.accounts.debt" : "start.accounts.balance")}
              symbol={needsCurrency && !currency ? "" : symbol}
              value={amount}
              onChange={setAmount}
            />
          </div>
          <button
            type="button"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((o) => !o)}
            className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ChevronDown
              className={cn("h-4 w-4 transition-transform", !moreOpen && "-rotate-90")}
            />
            {t("start.accounts.more")}
          </button>
          {moreOpen && (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
              <div>
                <Label htmlFor="start-account-kind" className="mb-1.5 block">
                  {t("start.accounts.kind")}
                </Label>
                <Select value={type} onValueChange={(v) => setType(v as AccountType)}>
                  <SelectTrigger id="start-account-kind">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="asset">{t("start.accounts.kind_bank")}</SelectItem>
                    <SelectItem value="liability">{t("start.accounts.kind_card")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="start-account-currency" className="mb-1.5 block">
                  {t("start.accounts.currency")}
                </Label>
                <Select value={code} onValueChange={setCurrency}>
                  <SelectTrigger id="start-account-currency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CURRENCIES.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.code}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
      <StepFooter busy={busy} canContinue={filled || accounts.length > 0} onSkip={onDone}>
        <Button
          type="button"
          variant="outline"
          disabled={busy || !filled}
          onClick={async () => {
            if (await saveForm()) nameRef.current?.focus();
          }}
        >
          <Plus className="h-4 w-4" /> {t("start.accounts.add_another")}
        </Button>
      </StepFooter>
    </form>
  );
}

interface ExpenseRow {
  id: number;
  /** Null until the user types, so a language change still changes the suggestion. */
  name: string | null;
  amount: string;
}

function BudgetsStep({ mainCurrency, onDone }: StepProps) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const groupsQ = useQuery({ queryKey: ["category_groups"], queryFn: fetchCategoryGroups });
  const categoriesQ = useQuery({ queryKey: ["categories"], queryFn: fetchCategories });
  const needsCurrency = mainCurrency.ask && !mainCurrency.chosen;
  const symbol = needsCurrency ? "" : (settingsQ.data?.currency_symbol ?? "CHF");

  const [incomeName, setIncomeName] = React.useState<string | null>(null);
  const [incomeAmount, setIncomeAmount] = React.useState("");
  const [incomeReceived, setIncomeReceived] = React.useState(true);
  // Null until the user adds or changes a row.
  const [typedRows, setTypedRows] = React.useState<ExpenseRow[] | null>(null);
  const nextRowId = React.useRef(1);
  const [savingsName, setSavingsName] = React.useState<string | null>(null);
  const [savingsAmount, setSavingsAmount] = React.useState("");
  const [savingsWanted, setSavingsWanted] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  // Budgets that exist but whose second write is still missing. Kept until it
  // went through, so "Next" after an error completes them.
  const started = React.useRef<{
    income?: { id: string; amount: number };
    sweepTarget?: string;
  }>({});

  // On a second run the budgets are there already: show them, create nothing twice.
  const existing = React.useMemo(() => {
    const kindOf = new Map((groupsQ.data ?? []).map((g) => [g.id, g.kind]));
    const open = (categoriesQ.data ?? []).filter((c) => !c.archived && !c.is_scope);
    const isIncome = (c: Category) => !!c.group_id && kindOf.get(c.group_id) === "income";
    return {
      income: open.filter((c) => !c.rolls_over && isIncome(c)),
      expense: open.filter((c) => !c.rolls_over && !isIncome(c)),
      savings: open.filter((c) => c.rolls_over),
    };
  }, [groupsQ.data, categoriesQ.data]);

  if (!settingsQ.data || !groupsQ.data || !categoriesQ.data) {
    return <Loader2 className="mx-auto h-6 w-6 animate-spin text-primary" aria-hidden="true" />;
  }

  const anyExisting =
    existing.income.length + existing.expense.length + existing.savings.length > 0;
  const rows: ExpenseRow[] =
    typedRows ?? (existing.expense.length > 0 ? [] : [{ id: 0, name: null, amount: "" }]);
  // Only the first row of a new user comes with a name; the others start empty.
  const rowName = (r: ExpenseRow) =>
    r.name ?? (r.id === 0 ? t("start.budgets.expense_default") : "");
  const changeRow = (id: number, change: Partial<ExpenseRow>) =>
    setTypedRows(rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const isFilled = (name: string | null, amount: string) => !!name?.trim() || amount.trim() !== "";

  const incomeFilled = existing.income.length === 0 && isFilled(incomeName, incomeAmount);
  const filledRows = rows.filter((r) => isFilled(r.name, r.amount));
  // A target changes how past months were closed as well, so someone who already
  // has budgets has to ask for it. A new user gets it unless they switch it off.
  const targetId = settingsQ.data.default_sweep_category_id;
  const offerSavings = !targetId && existing.savings.length === 0;
  const withSavings = offerSavings && (savingsWanted ?? !anyExisting);

  const planned = (list: Category[]) => list.reduce((s, c) => s + Number(c.allocated_budget), 0);
  const income = planned(existing.income) + (incomeFilled ? (parseMoney(incomeAmount) ?? 0) : 0);
  const unplanned =
    income -
    planned(existing.expense) -
    planned(existing.savings) -
    filledRows.reduce((s, r) => s + (parseMoney(r.amount) ?? 0), 0) -
    (withSavings ? (parseMoney(savingsAmount) ?? 0) : 0);
  const canContinue =
    anyExisting ||
    incomeFilled ||
    filledRows.length > 0 ||
    (withSavings && isFilled(savingsName, savingsAmount));

  const finishStarted = async () => {
    const { income: salary, sweepTarget } = started.current;
    if (salary) {
      await startIncomeNextMonth(salary.id, salary.amount);
      delete started.current.income;
    }
    if (sweepTarget) {
      await setDefaultSweepTarget(sweepTarget);
      delete started.current.sweepTarget;
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (needsCurrency) return void toast.error(t("start.error.currency"));
    const entries = [
      ...(incomeFilled
        ? [{ name: incomeName ?? t("start.budgets.income_default"), amount: incomeAmount }]
        : []),
      ...filledRows.map((r) => ({ name: rowName(r), amount: r.amount })),
      // Without a monthly amount the savings budget still collects what is left over.
      ...(withSavings
        ? [
            {
              name: savingsName ?? t("start.budgets.savings_default"),
              amount: savingsAmount.trim() || "0",
            },
          ]
        : []),
    ];
    for (const entry of entries) {
      if (!entry.name.trim()) return void toast.error(t("start.error.name"));
      const value = parseMoney(entry.amount);
      if (value === null || value < 0) return void toast.error(t("start.error.amount"));
    }
    const create = (kind: BudgetKind, name: string, amount: string) =>
      createMonthlyBudget({
        kind,
        name: name.trim(),
        amount: parseMoney(amount) ?? 0,
        groupName: t(`start.budgets.group_${kind}`),
      });
    // Each budget leaves the form as soon as it is saved: after an error the rest
    // is sent again, and nothing may be created twice.
    setBusy(true);
    setSavingsWanted(withSavings);
    try {
      await finishStarted();
      if (incomeFilled) {
        const amount = parseMoney(incomeAmount) ?? 0;
        const id = await create(
          "income",
          incomeName ?? t("start.budgets.income_default"),
          incomeAmount,
        );
        if (incomeReceived) started.current.income = { id, amount };
        setIncomeName(null);
        setIncomeAmount("");
        await finishStarted();
      }
      for (const r of filledRows) {
        await create("expense", rowName(r), r.amount);
        setTypedRows((left) => (left ?? rows).filter((x) => x.id !== r.id));
      }
      if (withSavings) {
        started.current.sweepTarget = await create(
          "savings",
          savingsName ?? t("start.budgets.savings_default"),
          savingsAmount,
        );
        setSavingsWanted(false);
        await finishStarted();
      }
      celebrate("small");
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      // Also after an error: some of them may have been created. The settings
      // are left out, because moving on has just written the step there.
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "settings" });
      setBusy(false);
    }
  };

  return (
    <form className="space-y-5" onSubmit={submit}>
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t("start.budgets.title")}</h1>
        <p className="text-muted-foreground">{t("start.budgets.intro")}</p>
      </div>
      <MainCurrencyCard {...mainCurrency} />

      <Card>
        <CardContent className="space-y-3 py-5">
          <h2 className="font-medium">{t("start.budgets.income")}</h2>
          {existing.income.length > 0 ? (
            <ExistingBudgets budgets={existing.income} symbol={symbol} />
          ) : (
            <>
              <BudgetFields
                id="start-income"
                name={incomeName ?? t("start.budgets.income_default")}
                onName={setIncomeName}
                amount={incomeAmount}
                onAmount={setIncomeAmount}
                symbol={symbol}
              />
              <div className="flex items-start gap-2">
                <Checkbox
                  id="start-income-received"
                  className="mt-0.5"
                  checked={incomeReceived}
                  onCheckedChange={(v) => setIncomeReceived(v === true)}
                />
                <Label htmlFor="start-income-received" className="font-normal leading-5">
                  {t("start.budgets.income_received")}
                </Label>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 py-5">
          <h2 className="font-medium">{t("start.budgets.expense")}</h2>
          {existing.expense.length > 0 && (
            <ExistingBudgets budgets={existing.expense} symbol={symbol} />
          )}
          {rows.map((r, i) => (
            <BudgetFields
              key={r.id}
              id={i === 0 ? "start-expense" : `start-expense-${i + 1}`}
              autoFocus={r.id > 0}
              name={rowName(r)}
              onName={(name) => changeRow(r.id, { name })}
              placeholder={t("start.budgets.expense_placeholder")}
              amount={r.amount}
              onAmount={(amount) => changeRow(r.id, { amount })}
              symbol={symbol}
              onRemove={
                rows.length + existing.expense.length > 1
                  ? () => setTypedRows(rows.filter((x) => x.id !== r.id))
                  : undefined
              }
            />
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              setTypedRows([...rows, { id: nextRowId.current++, name: null, amount: "" }])
            }
          >
            <Plus className="h-4 w-4" /> {t("start.budgets.add_another")}
          </Button>
          <p className="text-sm text-muted-foreground">{t("start.budgets.later")}</p>
        </CardContent>
      </Card>

      {(offerSavings || existing.savings.length > 0) && (
        <Card>
          <CardContent className="space-y-3 py-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-medium">{t("start.budgets.savings")}</h2>
              {offerSavings && (
                <Switch
                  checked={withSavings}
                  onCheckedChange={setSavingsWanted}
                  aria-label={t("start.budgets.savings_switch")}
                />
              )}
            </div>
            {offerSavings && (
              <p className="text-sm text-muted-foreground">{t("start.budgets.savings_hint")}</p>
            )}
            {existing.savings.length > 0 && (
              <ExistingBudgets budgets={existing.savings} symbol={symbol} />
            )}
            {withSavings && (
              <BudgetFields
                id="start-savings"
                name={savingsName ?? t("start.budgets.savings_default")}
                onName={setSavingsName}
                amountLabel={t("start.budgets.savings_amount")}
                amount={savingsAmount}
                onAmount={setSavingsAmount}
                symbol={symbol}
              />
            )}
          </CardContent>
        </Card>
      )}

      {income > 0 && (
        <p
          className={cn("text-sm font-medium", unplanned < 0 && "text-destructive")}
          aria-live="polite"
        >
          {unplanned < 0
            ? t("start.budgets.over", { x: fmtMoney(-unplanned, symbol) })
            : t("start.budgets.unplanned", { x: fmtMoney(unplanned, symbol) })}
        </p>
      )}
      <p className="text-sm text-muted-foreground">{t("start.budgets.from_today")}</p>
      <StepFooter busy={busy} canContinue={canContinue} onSkip={onDone} />
    </form>
  );
}

function ExistingBudgets({ budgets, symbol }: { budgets: Category[]; symbol: string }) {
  const { t } = useI18n();
  return (
    <div>
      <p className="text-sm text-muted-foreground">{t("start.budgets.exists")}</p>
      <ul className="divide-y">
        {budgets.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-3 py-2">
            <span className="flex min-w-0 items-center gap-2">
              <Check className="h-4 w-4 shrink-0 text-success" />
              <span className="truncate">{c.name}</span>
            </span>
            <span className="shrink-0 font-medium tabular-nums">
              {fmtMoney(Number(c.allocated_budget), symbol)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Name and monthly amount of one budget, side by side from tablet size on. */
function BudgetFields({
  id,
  name,
  onName,
  placeholder,
  autoFocus,
  amountLabel,
  amount,
  onAmount,
  symbol,
  onRemove,
}: {
  id: string;
  name: string;
  onName: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  amountLabel?: string;
  amount: string;
  onAmount: (v: string) => void;
  symbol: string;
  onRemove?: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex items-end gap-2">
      <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
        <div>
          <Label htmlFor={`${id}-name`} className="mb-1.5 block">
            {t("start.budgets.name")}
          </Label>
          <Input
            id={`${id}-name`}
            autoFocus={autoFocus}
            value={name}
            placeholder={placeholder}
            onChange={(e) => onName(e.target.value)}
          />
        </div>
        <MoneyField
          id={`${id}-amount`}
          label={amountLabel ?? t("start.budgets.amount")}
          symbol={symbol}
          value={amount}
          onChange={onAmount}
        />
      </div>
      {onRemove && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("start.budgets.remove", { name: name || t("start.budgets.name") })}
          onClick={onRemove}
        >
          <X className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}

function MoneyField({
  id,
  label,
  symbol,
  value,
  onChange,
}: {
  id: string;
  label: string;
  symbol: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <Label htmlFor={id} className="mb-1.5 block">
        {label}
      </Label>
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
          {symbol}
        </span>
        <Input
          id={id}
          inputMode="decimal"
          placeholder="0.00"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => {
            const n = parseMoney(value);
            if (n !== null) onChange(formatAmountInput(String(n)));
          }}
          className="pl-12 text-right tabular-nums"
        />
      </div>
    </div>
  );
}

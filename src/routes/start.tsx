import * as React from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, ChevronDown, Loader2, Plus, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
  type AccountType,
} from "@/lib/finance";
import { createAccount, createMonthlyBudget, parseMoney } from "@/lib/onboarding";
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
          <AccountsStep onDone={() => void setStep("budgets")} />
        ) : (
          <BudgetsStep onDone={() => void setStep("expense")} />
        )}
      </main>
    </div>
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

function AccountsStep({ onDone }: { onDone: () => void }) {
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

  const code = currency ?? settingsQ.data?.currency_code ?? "CHF";
  const symbol = CURRENCIES.find((c) => c.code === code)?.symbol ?? code;
  const filled = name.trim() !== "" || amount.trim() !== "";

  /** Saves the form. False when something in it still needs fixing. */
  const saveForm = async () => {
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
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("start.accounts.name_placeholder")}
              />
            </div>
            <MoneyField
              id="start-account-amount"
              label={t(type === "liability" ? "start.accounts.debt" : "start.accounts.balance")}
              symbol={symbol}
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

function BudgetsStep({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const groupsQ = useQuery({ queryKey: ["category_groups"], queryFn: fetchCategoryGroups });
  const categoriesQ = useQuery({ queryKey: ["categories"], queryFn: fetchCategories });
  const symbol = settingsQ.data?.currency_symbol ?? "CHF";

  // Null until the user types, so a language change still changes the suggestion.
  const [incomeName, setIncomeName] = React.useState<string | null>(null);
  const [incomeAmount, setIncomeAmount] = React.useState("");
  const [expenseName, setExpenseName] = React.useState<string | null>(null);
  const [expenseAmount, setExpenseAmount] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  // On a second run the budgets are there already: show them, create nothing twice.
  const existing = React.useMemo(() => {
    const kindOf = new Map((groupsQ.data ?? []).map((g) => [g.id, g.kind]));
    const open = (categoriesQ.data ?? []).filter((c) => !c.archived && !c.is_scope);
    const kind = (c: (typeof open)[number]) => (c.group_id ? kindOf.get(c.group_id) : undefined);
    return {
      income: open.filter((c) => !c.rolls_over && kind(c) === "income"),
      expense: open.filter((c) => c.rolls_over || kind(c) !== "income"),
    };
  }, [groupsQ.data, categoriesQ.data]);

  if (!groupsQ.data || !categoriesQ.data) {
    return <Loader2 className="mx-auto h-6 w-6 animate-spin text-primary" aria-hidden="true" />;
  }

  const rows = [
    {
      kind: "income" as const,
      name: incomeName ?? t("start.budgets.income_default"),
      setName: setIncomeName,
      amount: incomeAmount,
      setAmount: setIncomeAmount,
    },
    {
      kind: "expense" as const,
      name: expenseName ?? t("start.budgets.expense_default"),
      setName: setExpenseName,
      amount: expenseAmount,
      setAmount: setExpenseAmount,
    },
  ];
  const total = (kind: "income" | "expense", typed: string) =>
    existing[kind].length > 0
      ? existing[kind].reduce((s, c) => s + Number(c.allocated_budget), 0)
      : (parseMoney(typed) ?? 0);
  const income = total("income", incomeAmount);
  const unplanned = income - total("expense", expenseAmount);
  const toCreate = rows.filter((r) => existing[r.kind].length === 0 && r.amount.trim() !== "");
  const canContinue = toCreate.length > 0 || existing.income.length + existing.expense.length > 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    for (const r of toCreate) {
      if (!r.name.trim()) return void toast.error(t("start.error.name"));
      const value = parseMoney(r.amount);
      if (value === null || value < 0) return void toast.error(t("start.error.amount"));
    }
    setBusy(true);
    try {
      for (const r of toCreate) {
        await createMonthlyBudget({
          kind: r.kind,
          name: r.name.trim(),
          amount: parseMoney(r.amount)!,
          groupName: t(`start.budgets.group_${r.kind}`),
        });
      }
      celebrate("small");
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      // Also after an error: the first of the two may have been created.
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
      {rows.map((r) => (
        <Card key={r.kind}>
          <CardContent className="space-y-3 py-5">
            <h2 className="font-medium">{t(`start.budgets.${r.kind}`)}</h2>
            {existing[r.kind].length > 0 ? (
              <>
                <p className="text-sm text-muted-foreground">{t("start.budgets.exists")}</p>
                <ul className="divide-y">
                  {existing[r.kind].map((c) => (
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
              </>
            ) : (
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
                <div>
                  <Label htmlFor={`start-${r.kind}-name`} className="mb-1.5 block">
                    {t("start.budgets.name")}
                  </Label>
                  <Input
                    id={`start-${r.kind}-name`}
                    value={r.name}
                    onChange={(e) => r.setName(e.target.value)}
                  />
                </div>
                <MoneyField
                  id={`start-${r.kind}-amount`}
                  label={t("start.budgets.amount")}
                  symbol={symbol}
                  value={r.amount}
                  onChange={r.setAmount}
                />
              </div>
            )}
          </CardContent>
        </Card>
      ))}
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

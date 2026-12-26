import { supabase } from "@/integrations/supabase/client";
import {
  fetchCategories,
  fetchCategoryMonthRows,
  fetchCategoryGroups,
  monthKey,
  setCategoryBudget,
  type AccountType,
  type Category,
} from "@/lib/finance";

/**
 * The first-start walkthrough.
 *
 * `accounts` and `budgets` run on /start; `expense` and `review` are hints on
 * top of the real screens (WalkthroughTour). The step lives in
 * `settings.onboarding_step`, so it follows the user across devices.
 */
export const ONBOARDING_STEPS = ["accounts", "budgets", "expense", "review", "done"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/**
 * The step to show, or null while that is not known yet. A user who was never
 * asked starts only when they have no account: everyone else already knows the app.
 */
export function resolveStep(
  stored: string | null | undefined,
  accountCount: number | undefined,
): OnboardingStep | null {
  if (stored === null) {
    if (accountCount === undefined) return null;
    return accountCount === 0 ? "accounts" : "done";
  }
  // Undefined is a database without the column: behave as if there were no walkthrough.
  return ONBOARDING_STEPS.find((s) => s === stored) ?? "done";
}

export interface Hint {
  /** `data-tour` value of the element it points at; null for a card in the middle. */
  target: string | null;
  /** Its texts are `<group>.<key>.title` and `.body`; the walkthrough's group is `tour`. */
  key: string;
  /** The field inside the target has to be filled in before "Next" works. */
  required?: boolean;
}

export interface TourHint extends Hint {
  /** The page the hint belongs to. */
  path: "/" | "/add" | "/envelopes";
}

export const TOUR_HINTS: Record<"expense" | "review", TourHint[]> = {
  expense: [
    { path: "/", target: "add", key: "open_add" },
    { path: "/add", target: "amount", key: "amount", required: true },
    { path: "/add", target: "account", key: "account" },
    { path: "/add", target: "category", key: "category" },
    { path: "/add", target: "description", key: "description", required: true },
    { path: "/add", target: "note", key: "note" },
    { path: "/add", target: "date", key: "date" },
    { path: "/add", target: "impact", key: "impact" },
    { path: "/add", target: "save", key: "save" },
  ],
  review: [
    { path: "/envelopes", target: "budget-row", key: "left" },
    { path: "/envelopes", target: "unallocated", key: "plan" },
    { path: "/envelopes", target: "savings-row", key: "sweep" },
    { path: "/", target: "balances", key: "balances" },
    { path: "/", target: "add", key: "add" },
    { path: "/", target: "help", key: "help" },
    { path: "/", target: null, key: "finish" },
  ],
};

/**
 * The hint to show after a page change: the current one if it belongs there,
 * otherwise the first of that page. -1 when the page has no hint.
 */
export function hintIndexFor(hints: TourHint[], current: number, path: string): number {
  if (hints[current]?.path === path) return current;
  return hints.findIndex((h) => h.path === path);
}

/** Reads an amount as people type it here: 1'234.50, 1 234,50, 1.234,50, -20. */
export function parseMoney(raw: string): number | null {
  let s = raw.replace(/['’\s]/g, "");
  const comma = s.lastIndexOf(",");
  const dot = s.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    // The later of the two is the decimal sign, the other one groups thousands.
    s = comma > dot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else {
    s = s.replace(",", ".");
  }
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  return Math.round(Number(s) * 100) / 100;
}

/** What is stored for "today's balance". A card's debt is typed as a plain number. */
export function openingFor(type: AccountType, amount: number): number {
  return type === "liability" ? 0 - Math.abs(amount) : amount;
}

/**
 * Sets the currency budgets and totals are kept in. Only for someone who has
 * nothing yet: amounts that exist already are not converted.
 */
export async function setMainCurrency(
  settingsId: string,
  currency: { code: string; symbol: string },
): Promise<void> {
  const { error } = await supabase
    .from("settings")
    .update({ currency_code: currency.code, currency_symbol: currency.symbol })
    .eq("id", settingsId);
  if (error) throw error;
}

export async function createAccount(input: {
  name: string;
  type: AccountType;
  amount: number;
  currency: { code: string; symbol: string };
}): Promise<void> {
  const { error } = await supabase.from("accounts").insert({
    name: input.name,
    type: input.type,
    opening_balance: openingFor(input.type, input.amount),
    currency_code: input.currency.code,
    currency_symbol: input.currency.symbol,
  });
  if (error) throw error;
}

export type BudgetKind = "income" | "expense" | "savings";

/**
 * Creates a monthly budget of the given kind and returns its id. Only a budget
 * inside an income group counts as income, so the group is created along with
 * it when missing. A savings budget keeps its balance from month to month.
 */
export async function createMonthlyBudget(input: {
  kind: BudgetKind;
  name: string;
  amount: number;
  groupName: string;
}): Promise<string> {
  const [groups, categories] = await Promise.all([fetchCategoryGroups(), fetchCategories()]);
  let groupId = groups.find((g) => g.kind === input.kind && !g.archived)?.id;
  if (!groupId) {
    const { data, error } = await supabase
      .from("category_groups")
      .insert({ name: input.groupName, kind: input.kind, sort_order: groups.length })
      .select("id")
      .single();
    if (error) throw error;
    groupId = data.id;
  }
  const { data, error } = await supabase
    .from("categories")
    .insert({
      name: input.name,
      allocated_budget: input.amount,
      sort_order: categories.length,
      group_id: groupId,
      rolls_over: input.kind === "savings",
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

/**
 * Plans an income from next month on. This month's salary is already part of
 * the opening balance: left in the plan it would count as missing, and at
 * month-end the sweep would take the whole salary out of the savings budget.
 */
export async function startIncomeNextMonth(
  categoryId: string,
  amount: number,
  today = new Date(),
): Promise<void> {
  const month = (offset: number) =>
    monthKey(new Date(today.getFullYear(), today.getMonth() + offset, 1));
  // Next month first: it would otherwise inherit this month's zero.
  await setCategoryBudget(categoryId, month(1), amount, "month");
  await setCategoryBudget(categoryId, month(0), 0, "month");
}

/**
 * The salary guide found out that this month's salary is still to come: the
 * plan starts this month after all. Leaves a plan someone made alone.
 */
export async function startIncomeThisMonth(
  category: Pick<Category, "id" | "allocated_budget">,
  today = new Date(),
): Promise<void> {
  const month = monthKey(new Date(today.getFullYear(), today.getMonth(), 1));
  const row = (await fetchCategoryMonthRows(month)).find((r) => r.category_id === category.id);
  if (!row || Number(row.allocated) !== 0) return;
  await setCategoryBudget(category.id, month, Number(category.allocated_budget), "month");
}

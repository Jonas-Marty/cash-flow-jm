import type { Category, CategoryGroup, RecurringRule } from "@/lib/finance";
import { amountToInput } from "@/lib/amountInput";
import { emptyDraft, type Draft } from "@/lib/recurringDraft";
import { parseISODate, seriesStep } from "@/lib/recurrence";
import type { Hint } from "@/lib/onboarding";

/**
 * Guides that come after the first-start walkthrough. Each one can be started
 * whenever the user likes, from the list on the overview (GuidesCard).
 *
 * A guide is done when its result exists, so nothing has to be stored for it
 * and setting it up without the guide counts as well. A new guide needs an
 * entry here, its texts `guides.<id>.title/body`, and a component that runs it
 * on the page named here.
 */
export const GUIDES = [
  {
    id: "salary",
    to: "/settings",
    hash: "recurring",
    isDone: (d: GuideData) => d.rules.some((r) => r.type === "income" && !r.archived),
  },
  {
    id: "subscription",
    to: "/settings",
    hash: "recurring",
    isDone: (d: GuideData) => d.rules.some((r) => r.type === "expense" && !r.archived),
  },
  {
    id: "scope",
    to: "/scopes",
    hash: undefined,
    isDone: (d: GuideData) => d.categories.some((c) => c.is_scope),
  },
] as const satisfies readonly {
  id: string;
  to: string;
  hash: string | undefined;
  isDone: (d: GuideData) => boolean;
}[];

export type GuideId = (typeof GUIDES)[number]["id"];
/** The guides that run on the card for recurring bookings. */
export const RULE_GUIDES = ["salary", "subscription"] as const satisfies readonly GuideId[];
export type RuleGuideId = (typeof RULE_GUIDES)[number];

export interface GuideData {
  rules: Pick<RecurringRule, "type" | "archived">[];
  categories: Pick<Category, "is_scope">[];
}

/** The list shows up by itself after the walkthrough, until everything is done. */
export function showGuides(o: {
  hidden: boolean | null | undefined;
  /** `settings.onboarding_step` as stored: null for everyone who knew the app before. */
  storedStep: string | null | undefined;
  anyOpen: boolean;
}): boolean {
  // The walkthrough itself comes first.
  if (o.storedStep && o.storedStep !== "done") return false;
  if (o.hidden != null) return !o.hidden;
  return o.storedStep === "done" && o.anyOpen;
}

/** The guides through the rule dialog, in the order of its fields. */
export const RULE_HINTS: Record<RuleGuideId, Hint[]> = {
  salary: [
    { target: "rule-add", key: "open" },
    { target: "rule-name", key: "name", required: true },
    { target: "rule-amount", key: "amount", required: true },
    { target: "rule-variable", key: "variable" },
    { target: "rule-account", key: "account" },
    { target: "rule-category", key: "category" },
    { target: "rule-description", key: "description" },
    { target: "rule-note", key: "note" },
    { target: "rule-interval", key: "interval" },
    { target: "rule-day", key: "day" },
    { target: "rule-period", key: "period" },
    { target: "rule-start", key: "start" },
    { target: "rule-auto", key: "auto" },
    { target: "rule-preview", key: "preview" },
    { target: "rule-save", key: "save" },
  ],
  // Shorter: its point is the difference between payment day and period.
  subscription: [
    { target: "rule-add", key: "open" },
    { target: "rule-name", key: "name", required: true },
    { target: "rule-amount", key: "amount", required: true },
    { target: "rule-account", key: "account" },
    { target: "rule-category", key: "category" },
    { target: "rule-description", key: "description" },
    { target: "rule-interval", key: "interval" },
    { target: "rule-day", key: "day" },
    { target: "rule-period", key: "period" },
    { target: "rule-preview", key: "preview" },
    { target: "rule-save", key: "save" },
  ],
};

/** The scope guide: the form first, then the row of the scope it created. */
export const SCOPE_HINTS: Hint[] = [
  { target: null, key: "intro" },
  { target: "scope-name", key: "name", required: true },
  { target: "scope-funding", key: "funding" },
  { target: "scope-planned", key: "planned" },
  { target: "scope-create", key: "create" },
  { target: "scope-row", key: "row" },
  { target: "scope-switch", key: "activate" },
  { target: "scope-close", key: "close" },
  { target: null, key: "done" },
];
/** Where the guide goes on once the scope exists. */
export const SCOPE_CREATED_AT = SCOPE_HINTS.findIndex((h) => h.key === "row");

/**
 * Keeps the period in step with the payment while a guide is running. Without
 * it, a rule that starts after this month's payment day would report the first
 * payment, which is next month's, for this month.
 */
export function withPeriodOfPayment(guide: RuleGuideId, draft: Draft): Draft {
  const starts = parseISODate(draft.starts_on);
  const day = Number(draft.execution_day_of_month) || 1;
  const first = seriesStep(starts, draft.execution_day_rule, day, 1, 0);
  const next = {
    ...draft,
    period_offset_months: first < starts ? draft.recurrence_interval : 0,
  };
  // A salary is for a whole month, a subscription runs from one payment to the next.
  if (guide === "salary") return next;
  return {
    ...next,
    period_day_rule: draft.execution_day_rule,
    period_day_of_month: draft.execution_day_of_month,
  };
}

/** Renames the rule, also at the start of the description that repeats the name. */
export function renameDraft(draft: Draft, name: string): Draft {
  // With the name cleared, a text that began with it now begins with a space or is empty.
  const repeatsName = draft.name
    ? draft.description.startsWith(draft.name)
    : /^( |$)/.test(draft.description);
  const description = repeatsName
    ? name + draft.description.slice(draft.name.length)
    : draft.description;
  return { ...draft, name, description };
}

/** A subscription that is paid in the middle of the month, to show what the period is for. */
export function subscriptionDraft(
  accounts: { id: string; type: string; archived: boolean }[],
): Draft {
  return withPeriodOfPayment("subscription", {
    ...emptyDraft(),
    name: "Netflix",
    description: "Netflix ${periodFrom:dd.MM.} – ${periodTo:dd.MM.yyyy}",
    amount: "",
    source_account_id: accounts.find((a) => !a.archived && a.type === "asset")?.id ?? "",
    execution_day_of_month: "15",
  });
}

/** A new rule filled in with what the first-start walkthrough already knows. */
export function salaryDraft(o: {
  categories: Category[];
  groups: CategoryGroup[];
  accounts: { id: string; type: string; archived: boolean }[];
  /** Used when there is no income budget to take the name from. */
  fallbackName: string;
}): Draft {
  const incomeGroups = new Set(o.groups.filter((g) => g.kind === "income").map((g) => g.id));
  const income = o.categories.find(
    (c) => !c.archived && !c.is_scope && !c.rolls_over && incomeGroups.has(c.group_id ?? ""),
  );
  const account = o.accounts.find((a) => !a.archived && a.type === "asset");
  const name = income?.name ?? o.fallbackName;
  return withPeriodOfPayment("salary", {
    ...emptyDraft(),
    name,
    // Filled in per booking, e.g. "Lohn Dezember 2026".
    description: `${name} \${date:MMMM yyyy}`,
    type: "income",
    amount: Number(income?.allocated_budget) > 0 ? amountToInput(income!.allocated_budget) : "",
    source_account_id: account?.id ?? "",
    category_id: income?.id ?? "",
    execution_day_of_month: "25",
    execution_weekend_adjustment: "PreviousBusinessDay",
  });
}

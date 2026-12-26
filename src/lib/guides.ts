import type { Category, CategoryGroup, RecurringRule } from "@/lib/finance";
import { amountToInput } from "@/lib/amountInput";
import { emptyDraft, type Draft } from "@/lib/recurringDraft";
import type { Hint } from "@/lib/onboarding";

/**
 * Guides that come after the first-start walkthrough. Each one can be started
 * whenever the user likes, from the list on the overview (GuidesCard).
 *
 * A guide is done when its result exists, so nothing has to be stored for it
 * and setting it up without the guide counts as well. A new guide needs an
 * entry here, its texts `guides.<id>.title/body`, and a place that runs it.
 */
export const GUIDES = [
  {
    id: "salary",
    isDone: (d: GuideData) => d.rules.some((r) => r.type === "income" && !r.archived),
  },
] as const satisfies readonly { id: string; isDone: (d: GuideData) => boolean }[];

export type GuideId = (typeof GUIDES)[number]["id"];

export interface GuideData {
  rules: Pick<RecurringRule, "type" | "archived">[];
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

/** The salary guide, in the order of the fields in the rule dialog. */
export const SALARY_HINTS: Hint[] = [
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
];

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
  return {
    ...emptyDraft(),
    name,
    description: name,
    type: "income",
    amount: Number(income?.allocated_budget) > 0 ? amountToInput(income!.allocated_budget) : "",
    source_account_id: account?.id ?? "",
    category_id: income?.id ?? "",
    execution_day_of_month: "25",
    execution_weekend_adjustment: "PreviousBusinessDay",
  };
}

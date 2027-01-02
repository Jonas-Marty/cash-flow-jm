import { pagedRows } from "@/lib/pagedRows";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { baseAmount, type BaseSource } from "@/lib/baseValues";
import { locationFromRow, locationToColumns, type TxLocation } from "@/lib/location";

export type AccountType = "asset" | "liability";
export type TxType = "expense" | "income" | "transfer";
export type GroupKind = "income" | "expense" | "savings";

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  opening_balance: number;
  /** The opening balance in the main currency; null when that is the account's own. */
  opening_base_amount?: number | null;
  archived: boolean;
  icon?: string | null;
  emoji?: string | null;
  image_url?: string | null;
  color?: string | null;
  pinned?: boolean;
  pin_order?: number | null;
  currency_code: string;
  currency_symbol: string;
  /** Numbers its statements print (IBAN, account, masked card): see lib/accountNumbers. */
  statement_numbers?: string[];
}
export interface AccountBalance {
  id: string;
  name: string;
  type: AccountType;
  archived: boolean;
  opening_balance: number;
  balance: number;
  currency_code?: string;
  currency_symbol?: string;
}
export interface Category {
  id: string;
  name: string;
  allocated_budget: number;
  sort_order: number;
  archived: boolean;
  group_id: string | null;
  rolls_over: boolean;
  icon?: string | null;
  emoji?: string | null;
  image_url?: string | null;
  color?: string | null;
  pinned?: boolean;
  pin_order?: number | null;
  sweep_target_category_id?: string | null;
  /** What this envelope already held before the app tracked anything. Stored,
   *  not derived — it is a statement about the past. Rolling envelopes only. */
  opening_balance?: number;
  is_scope?: boolean;
  funding_category_id?: string | null;
  closed_at?: string | null;
}
export interface CategoryGroup {
  id: string;
  name: string;
  kind: GroupKind;
  sort_order: number;
  archived: boolean;
  sweep_target_category_id?: string | null;
}
export interface CategoryMonthRow {
  category_id: string;
  name: string;
  group_id: string | null;
  group_name: string | null;
  kind: GroupKind;
  rolls_over: boolean;
  /** Scope envelopes sit outside the monthly budget — see budgetSummary. */
  is_scope: boolean;
  sort_order: number;
  group_sort_order: number;
  allocated: number;
  spent_or_received: number;
  variance: number;
}
export interface CategorySavingsBalance {
  category_id: string;
  name: string;
  archived: boolean;
  cumulative_balance: number;
  month_activity: number;
  from_transactions: number;
  from_reallocations: number;
  from_sweeps: number;
  /** Monthly allocations credited to this envelope. Provenance only — the same
   *  money as every other component, not a separate pot. */
  from_allocations: number;
}

/**
 * Every term of "each franc in an account sits in exactly one envelope":
 *
 *   accounts_total = rollover_total + expense_open + income_open
 *                  + outstanding_reimbursements + unallocated + residual
 *
 * `residual` is what the model cannot yet account for and is the number to
 * watch — it only reaches zero once opening balances are assigned and income
 * variance is swept.
 */
export interface EnvelopeReconciliation {
  accounts_total: number;
  /** Envelopes that carry forward, scopes included. */
  rollover_total: number;
  /** Current month's remainder on envelopes that reset; earlier months are swept. */
  expense_open: number;
  /** Income received this month minus income planned. Negative until payday. */
  income_open: number;
  /** Laid out for someone else and not back yet — an asset in transit. */
  outstanding_reimbursements: number;
  /** Money no envelope holds: the sum of the five parts below. */
  unallocated: number;
  residual: number;
  /** Account opening balances not given to an envelope. */
  unallocated_openings: number;
  /** Transactions without a category, open reimbursements aside. */
  unallocated_uncategorized: number;
  /** Transfers that received more or less than they sent. */
  unallocated_transfers: number;
  /** Planned income the plan did not hand out. */
  unallocated_plan_gap: number;
  /** Minus what was assigned to envelopes from here by hand. */
  unallocated_assigned: number;
  /** Leftovers of monthly envelopes with no sweep target anywhere. */
  unallocated_unswept: number;
}

export interface CategoryReallocation {
  id: string;
  /** null: from "Nicht zugeordnet" (money no envelope held yet). */
  from_category_id: string | null;
  /** null: back to "Nicht zugeordnet". Never both null. */
  to_category_id: string | null;
  /** The transfer this came from, when it was created by one. */
  transaction_id?: string | null;
  /** Made by closing a scope; it goes away when the scope is reopened. */
  closes_scope?: boolean;
  amount: number;
  occurred_on: string;
  note: string | null;
  created_at: string;
}
export interface PendingCategoryImpact {
  category_id: string;
  type: "expense" | "income";
  amount: number; // positive value of the rule's impact (sign decoded by type)
  count: number;
}
export interface CategoryBudget {
  category_id: string;
  month: string; // YYYY-MM-01
  amount: number;
}
export interface Transaction {
  id: string;
  occurred_on: string;
  amount: number;
  description: string | null;
  note: string | null;
  type: TxType;
  source_account_id: string;
  destination_account_id: string | null;
  category_id: string | null;
  created_at: string;
  recurring_rule_id?: string | null;
  split_group_id?: string | null;
  destination_amount?: number | null;
  /** What it is worth in the main currency; null on main-currency accounts
   *  and on bookings not converted yet. See @/lib/baseValues. */
  base_amount?: number | null;
  destination_base_amount?: number | null;
  base_source?: BaseSource | null;
  /** Transfer that received more than it sent (same currency): the budget the
   *  difference goes to. A database trigger keeps the linked reallocation. */
  difference_category_id?: string | null;
  is_reimbursable?: boolean;
  reimbursable_status?: "open" | "settled" | "cancelled" | "written_off" | null;
  reimbursable_counterparty?: string | null;
  reimbursable_reason?: string | null;
  reimbursable_cancel_reason?: string | null;
  reimbursable_writeoff_category_id?: string | null;
  reimbursable_writeoff_transaction_id?: string | null;
  /** Marked reimbursable by an income that repays it; unmarked when unlinked. */
  reimbursable_flagged_by_link?: boolean;
  reimbursable_prior_category_id?: string | null;
  fee_amount?: number | null;
  fee_transaction_id?: string | null;
  fee_category_id?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  location_accuracy_m?: number | null;
  location_label?: string | null;
  location_source?: string | null;
}

export type PendingTransactionStatus = "pending" | "confirmed" | "rejected";
export interface PendingTransaction {
  id: string;
  status: PendingTransactionStatus;
  source_account_id: string;
  amount: number;
  type: TxType;
  occurred_on: string;
  destination_account_id: string | null;
  destination_amount: number | null;
  category_id: string | null;
  description: string | null;
  note: string | null;
  external_source: string | null;
  external_ref: string | null;
  external_info: string | null;
  /** Where the capturing device thought it was; see @/lib/location. */
  latitude: number | null;
  longitude: number | null;
  location_accuracy_m: number | null;
  location_label: string | null;
  location_source: string | null;
  /**
   * Proposed by the user's history or the AI pass, promoted only by the
   * user's tap. See docs/pending-suggestions-feedback-loop.md.
   */
  suggested_description: string | null;
  suggested_category_id: string | null;
  suggested_note: string | null;
  /**
   * Always the user's own coordinates, copied from one of their located
   * transactions — by description match, by proximity, or by the model
   * choosing among a server-built shortlist. The model never supplies a
   * coordinate or a name.
   */
  suggested_location: TxLocation | null;
  suggested_tags: string[];
  suggestion_source: "history" | "ai" | null;
  suggestion_confidence: number | null;
  suggested_at: string | null;
  /**
   * The row as it arrived, written once by the database on insert. Edits on
   * /pending are saved onto the row itself; see @/lib/pendingEdits.
   */
  original: import("@/lib/pendingEdits").PendingOriginal | null;
  /** An expense others will pay back, and who. */
  is_reimbursable: boolean;
  reimbursable_counterparty: string | null;
  /** The expense this income repays, booked or still pending. Linked on confirm. */
  repays_transaction_id: string | null;
  repays_pending_id: string | null;
  /** An open expense this income looks like repaying, and why; see lib/repaymentSuggest. */
  suggested_repays_id: string | null;
  suggested_repays_reason: unknown;
  confirmed_transaction_id: string | null;
  confirmed_at: string | null;
  rejected_at: string | null;
  reject_reason: string | null;
  created_at: string;
  updated_at: string;
}

export async function fetchPendingTransactions(
  status?: PendingTransactionStatus,
): Promise<PendingTransaction[]> {
  let q = supabase
    .from("pending_transactions")
    .select("*")
    .order("created_at", { ascending: false });
  if (status) q = q.eq("status", status);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []) as PendingTransaction[];
}

export async function confirmPendingTransaction(
  pendingId: string,
  overrides: {
    source_account_id: string;
    amount: number;
    type: TxType;
    occurred_on: string;
    destination_account_id?: string | null;
    destination_amount?: number | null;
    category_id?: string | null;
    description?: string | null;
    note?: string | null;
    /**
     * Overrides the location captured on the pending row. Omit to keep what
     * the capturing device recorded; pass null to drop it deliberately.
     */
    location?: TxLocation | null;
  },
): Promise<string> {
  const { data: u } = await supabase.auth.getUser();
  const userId = u.user?.id;
  if (!userId) throw new Error("Not authenticated");

  // Carried here rather than at the call site so a caller cannot silently lose
  // the location the phone captured, or that an expense will be paid back.
  const { data: pending, error: pendingErr } = await supabase
    .from("pending_transactions")
    .select(
      "latitude, longitude, location_accuracy_m, location_label, location_source, is_reimbursable, reimbursable_counterparty",
    )
    .eq("id", pendingId)
    .maybeSingle();
  if (pendingErr) throw pendingErr;
  const location =
    overrides.location === undefined
      ? pending
        ? locationFromRow(pending)
        : null
      : overrides.location;
  const reimbursable = overrides.type === "expense" && !!pending?.is_reimbursable;

  const insertPayload = {
    user_id: userId,
    source_account_id: overrides.source_account_id,
    amount: overrides.amount,
    type: overrides.type,
    occurred_on: overrides.occurred_on,
    destination_account_id:
      overrides.type === "transfer" ? (overrides.destination_account_id ?? null) : null,
    destination_amount:
      overrides.type === "transfer" ? (overrides.destination_amount ?? null) : null,
    category_id: overrides.type === "transfer" ? null : (overrides.category_id ?? null),
    description: overrides.description ?? null,
    note: overrides.note ?? null,
    is_reimbursable: reimbursable,
    reimbursable_counterparty: reimbursable ? (pending?.reimbursable_counterparty ?? null) : null,
    ...locationToColumns(location),
  };
  const { data: tx, error: txErr } = await supabase
    .from("transactions")
    .insert(insertPayload)
    .select("id")
    .single();
  if (txErr) throw txErr;
  await markPendingConfirmed(pendingId, tx.id);
  return tx.id;
}

/**
 * Retires a pending row against the transaction it became.
 *
 * Shared with the /add hand-off: a row sent there to be split is resolved the
 * same way a Confirm resolves one, so it leaves the Pending tab either way
 * rather than lingering as a duplicate of what was just booked.
 */
export async function markPendingConfirmed(
  pendingId: string,
  transactionId: string,
): Promise<void> {
  const { error } = await supabase
    .from("pending_transactions")
    .update({
      status: "confirmed",
      confirmed_transaction_id: transactionId,
      confirmed_at: new Date().toISOString(),
    })
    .eq("id", pendingId);
  if (error) throw error;
}

/** Description of the expense a pending income repays. */
export async function fetchRepaidDescription(
  p: Pick<PendingTransaction, "repays_transaction_id" | "repays_pending_id">,
): Promise<string | null> {
  const { data, error } = p.repays_transaction_id
    ? await supabase
        .from("transactions")
        .select("description")
        .eq("id", p.repays_transaction_id)
        .maybeSingle()
    : await supabase
        .from("pending_transactions")
        .select("description")
        .eq("id", p.repays_pending_id!)
        .maybeSingle();
  if (error) throw error;
  return data?.description ?? null;
}

/** Makes it an ordinary entry again: nothing to pay back, nothing repaid. */
export async function clearPendingRepayment(pendingId: string): Promise<void> {
  const { error } = await supabase
    .from("pending_transactions")
    .update({ repays_pending_id: null })
    .eq("repays_pending_id", pendingId);
  if (error) throw error;
  const { error: ownErr } = await supabase
    .from("pending_transactions")
    .update({
      is_reimbursable: false,
      reimbursable_counterparty: null,
      repays_transaction_id: null,
      repays_pending_id: null,
    })
    .eq("id", pendingId);
  if (ownErr) throw ownErr;
}

export async function rejectPendingTransaction(
  pendingId: string,
  reason?: string | null,
): Promise<void> {
  const { error } = await supabase
    .from("pending_transactions")
    .update({
      status: "rejected",
      rejected_at: new Date().toISOString(),
      reject_reason: (reason ?? "").trim() || null,
    })
    .eq("id", pendingId);
  if (error) throw error;
}

export async function restorePendingTransaction(pendingId: string): Promise<void> {
  const { error } = await supabase
    .from("pending_transactions")
    .update({ status: "pending", rejected_at: null, reject_reason: null })
    .eq("id", pendingId);
  if (error) throw error;
}
export type DayRule = "FixedDay" | "LastDay" | "FirstDay";
export type WeekendAdjust = "None" | "PreviousBusinessDay" | "NextBusinessDay";
export type OccurrenceStatus = "pending" | "posted" | "skipped";

export interface RecurringRule {
  id: string;
  name: string;
  type: TxType;
  amount: number | null;
  is_variable_amount: boolean;
  estimated_amount: number | null;
  source_account_id: string;
  destination_account_id: string | null;
  category_id: string | null;
  description: string | null;
  note: string | null;
  // Recurrence engine v2 fields
  recurrence_interval: number; // 1..12 (months)
  execution_day_rule: DayRule;
  execution_day_of_month: number | null;
  execution_weekend_adjustment: WeekendAdjust;
  period_day_rule: DayRule;
  period_day_of_month: number | null;
  /** Months from starts_on's month to the first occurrence's period start (-36..36). */
  period_offset_months: number;
  /** Deprecated, kept in sync by the database: period_offset_months / interval. */
  period_offset?: number;
  starts_on: string;
  ends_on: string | null;
  auto_post: boolean;
  archived: boolean;
  is_split?: boolean;
  is_variable_date?: boolean;
  slices?: RecurringRuleSlice[];
  /** The earliest entry not booked yet, zero or one row (fetchRecurringRules only). */
  open_entry?: { effective_on: string }[];
  /** The entry with the newest due date, whatever its status, zero or one row. */
  last_entry?: { due_on: string }[];
}

export interface RecurringRuleSlice {
  id: string;
  rule_id: string;
  sort_order: number;
  amount: number | null;
  amount_ratio: number | null;
  category_id: string | null;
  description: string | null;
  note: string | null;
  is_reimbursable: boolean;
  reimbursable_counterparty: string | null;
  reimbursable_reason: string | null;
}
export interface RecurringOccurrence {
  id: string;
  rule_id: string;
  due_on: string;
  effective_on: string;
  status: OccurrenceStatus;
  transaction_id: string | null;
  posted_at: string | null;
  /** Bill proposal from an outside system, see lib/recurringProposal. */
  proposed_amount?: number | null;
  proposed_occurred_on?: string | null;
  proposal_source?: string | null;
  proposal_ref?: string | null;
  proposal_info?: string | null;
  proposed_at?: string | null;
}

export interface Settings {
  id: string;
  active_scope_id: string | null;
  currency_code: string;
  currency_symbol: string;
  language: string;
  day_heatmap_threshold: number;
  date_format: string;
  net_worth_show_converted: boolean;
  theme: "light" | "dark" | "system";
  format_locale: "de" | "en";
  default_sweep_category_id?: string | null;
  capture_location?: boolean;
  /** Progress of the first-start walkthrough; see lib/onboarding.ts. */
  onboarding_step?: string | null;
  /** The list of guides on the overview; null decides by itself, see lib/guides.ts. */
  guides_hidden?: boolean | null;
}

export const fmtMoney = (n: number, symbol = "CHF") => {
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  return `${sign}${symbol} ${abs.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

/**
 * Group amounts by currency code. Each entry is the signed sum in that
 * currency. Used by transaction lists and net-worth widgets to avoid
 * incorrectly summing across currencies.
 */
export function groupSumByCurrency<T>(
  items: T[],
  getCurrency: (item: T) => string,
  getAmount: (item: T) => number,
): Map<string, number> {
  const m = new Map<string, number>();
  for (const it of items) {
    const cur = getCurrency(it) || "CHF";
    m.set(cur, (m.get(cur) ?? 0) + getAmount(it));
  }
  return m;
}

/**
 * Format a per-currency total map as e.g. `-CHF 120.00 · -EUR 40.00`.
 * Currencies with a zero balance are omitted unless `keepZero` is true.
 * `symbolByCode` lets the caller render the user's preferred symbol per code.
 */
export function formatPerCurrency(
  totals: Map<string, number>,
  symbolByCode: (code: string) => string,
  opts: { sign?: "auto" | "expense" | "income" | "transfer"; keepZero?: boolean } = {},
): string {
  const entries = Array.from(totals.entries()).filter(([, v]) =>
    opts.keepZero ? true : Math.abs(v) > 0.005,
  );
  if (entries.length === 0) return fmtMoney(0, symbolByCode("CHF"));
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  return entries
    .map(([code, v]) => {
      const sym = symbolByCode(code);
      if (opts.sign === "expense") return "-" + fmtMoney(Math.abs(v), sym).replace("-", "");
      if (opts.sign === "income") return "+" + fmtMoney(Math.abs(v), sym).replace("-", "");
      return fmtMoney(v, sym);
    })
    .join(" · ");
}

export const extractTags = (note: string | null | undefined): string[] => {
  if (!note) return [];
  // Allow unicode letters (umlauts, accents, etc.), digits, underscore and hyphen.
  // First char must be a letter/digit/underscore so `#-foo` isn't treated as a tag.
  const matches = note.match(/#([\p{L}\p{N}_][\p{L}\p{N}_-]*)/gu) || [];
  return Array.from(new Set(matches.map((m) => m.slice(1).toLowerCase())));
};

export async function fetchSettings(): Promise<Settings> {
  const { data, error } = await supabase
    .from("settings")
    .select("*")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    const { data: created, error: cErr } = await supabase
      .from("settings")
      .insert({
        currency_code: "CHF",
        currency_symbol: "CHF",
        day_heatmap_threshold: 100,
        date_format: "dd.MM.yyyy",
        net_worth_show_converted: false,
        format_locale: "de",
      })
      .select()
      .single();
    if (cErr) {
      // Another tab may have created the row concurrently (unique on user_id).
      const { data: existing, error: rErr } = await supabase
        .from("settings")
        .select("*")
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (rErr || !existing) throw cErr;
      return existing as Settings;
    }
    return created as Settings;
  }
  return data as Settings;
}

export async function updateActiveScope(activeScopeId: string | null): Promise<void> {
  const settings = await fetchSettings();
  const { error } = await supabase
    .from("settings")
    .update({ active_scope_id: activeScopeId })
    .eq("id", settings.id);
  if (error) throw error;
}

export async function fetchAccounts(): Promise<Account[]> {
  const { data, error } = await supabase.from("accounts").select("*").order("type").order("name");
  if (error) throw error;
  return (data || []) as Account[];
}

export async function fetchAccountBalances(): Promise<AccountBalance[]> {
  const { data, error } = await supabase
    .from("account_balances")
    .select("*")
    .order("type")
    .order("name");
  if (error) throw error;
  return (data || []) as AccountBalance[];
}

export async function fetchAccountBalancesAsOf(date: string): Promise<AccountBalance[]> {
  const { data, error } = await supabase.rpc("account_balances_as_of", { p_date: date });
  if (error) throw error;
  return (data || []) as AccountBalance[];
}

export const todayISO = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const endOfMonthISO = (ref: Date = new Date()): string => {
  const d = new Date(ref.getFullYear(), ref.getMonth() + 1, 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const endOfYearISO = (ref: Date = new Date()): string => {
  return `${ref.getFullYear()}-12-31`;
};

export async function fetchCategories(): Promise<Category[]> {
  const { data, error } = await supabase
    .from("categories")
    .select("*")
    .order("sort_order")
    .order("name");
  if (error) throw error;
  return (data || []) as Category[];
}

export async function fetchCategoryGroups(): Promise<CategoryGroup[]> {
  const { data, error } = await supabase
    .from("category_groups")
    .select("*")
    .order("sort_order")
    .order("name");
  if (error) throw error;
  return (data || []) as CategoryGroup[];
}

export const monthKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;

/**
 * Brings budgets up to the current month, filling any gap by copy-forward.
 *
 * Away from 22 July until 3 December, this materialises August through November as
 * well as December, each inheriting from the month before it. Gaps are not cosmetic:
 * a month with no row contributes no allocation and no sweep, which understates every
 * rolling envelope's balance.
 *
 * Never materialises beyond the current month — a future month is undecided until the
 * user says otherwise.
 */
export async function ensureMonthBudgets(month: string): Promise<void> {
  const { error } = await supabase.rpc("ensure_month_budgets", { p_month: month });
  if (error) throw error;
}

export async function fetchCategoryMonthRows(month: string): Promise<CategoryMonthRow[]> {
  // Always safe to call: `ensure_month_budgets` caps itself at the current month, so
  // viewing a future one materialises nothing, and it backfills any gap up to today.
  // The cap lives in the database rather than here so there is one rule, not two.
  await ensureMonthBudgets(month);
  const { data, error } = await supabase.rpc("category_month_spending", { p_month: month });
  if (error) throw error;
  return (data || []) as CategoryMonthRow[];
}

export interface CategoryBudgetCell {
  category_id: string;
  /** `YYYY-MM-01`. */
  month: string;
  amount: number;
}

/**
 * Stored budgets across a window of months.
 *
 * Reads the table directly and deliberately never calls `ensure_month_budgets`: the
 * grid shows what has been decided, and merely opening it must not decide anything.
 * A month with no row is genuinely undecided — the caller renders what it *would*
 * inherit, greyed, rather than a zero.
 */
export async function fetchCategoryBudgetRange(
  from: string,
  to: string,
): Promise<CategoryBudgetCell[]> {
  const { data, error } = await supabase
    .from("category_budgets")
    .select("category_id, month, amount")
    .gte("month", from)
    .lte("month", to)
    .order("month", { ascending: true });
  if (error) throw error;
  return (data || []).map((r) => ({
    category_id: r.category_id as string,
    month: String(r.month).slice(0, 10),
    amount: Number(r.amount),
  }));
}

/** One cell's worth of change, as sent to `set_category_budgets_bulk`. */
export interface BudgetEdit {
  categoryId: string;
  /** `YYYY-MM-01`. */
  month: string;
  /**
   * `null` *clears* the cell rather than writing zero.
   *
   * Undo needs this: a month with no row was undecided, and restoring it by writing
   * back the value it happened to inherit would quietly decide it.
   */
  amount: number | null;
}

/**
 * Applies many budget cells at once, as a single transaction and a single audit entry.
 *
 * Fill-right and copy-column are one user action each; sending them as N separate
 * calls would make a partial failure leave the grid half-changed, and would bury the
 * audit log under one row per cell.
 */
export async function setCategoryBudgetsBulk(edits: BudgetEdit[]): Promise<void> {
  if (!edits.length) return;
  const { error } = await supabase.rpc("set_category_budgets_bulk", {
    p_edits: edits.map((e) => ({ category_id: e.categoryId, month: e.month, amount: e.amount })),
  });
  if (error) throw error;
}

/**
 * Several budgets of one month in one transaction, each saved like
 * `setCategoryBudget` with the same scope.
 */
export async function setMonthBudgets(
  month: string,
  scope: BudgetScope,
  amounts: { categoryId: string; amount: number }[],
): Promise<void> {
  if (!amounts.length) return;
  const { error } = await supabase.rpc("set_month_budgets", {
    p_month: month,
    p_scope: scope,
    p_amounts: amounts.map((a) => ({ category_id: a.categoryId, amount: a.amount })),
  });
  if (error) throw error;
}

export async function fetchPendingImpactsForMonth(month: string): Promise<PendingCategoryImpact[]> {
  // month is 'YYYY-MM-01'
  const start = month;
  const d = new Date(month);
  const next = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  const end = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`;
  const { data, error } = await supabase
    .from("recurring_occurrences")
    .select(
      "effective_on, status, rule:recurring_rules!inner(category_id, type, amount, estimated_amount, is_variable_amount)",
    )
    .eq("status", "pending")
    .gte("effective_on", start)
    .lt("effective_on", end);
  if (error) throw error;
  const map = new Map<string, PendingCategoryImpact>();
  for (const row of (data || []) as Array<{
    rule: {
      category_id: string | null;
      type: "expense" | "income" | "transfer";
      amount: number | null;
      estimated_amount: number | null;
      is_variable_amount: boolean;
    };
  }>) {
    const r = row.rule;
    if (!r || !r.category_id) continue;
    if (r.type === "transfer") continue;
    const v = Number((r.is_variable_amount ? r.estimated_amount : r.amount) ?? 0);
    if (!Number.isFinite(v) || v <= 0) continue;
    const key = `${r.category_id}:${r.type}`;
    const existing = map.get(key);
    if (existing) {
      existing.amount += v;
      existing.count += 1;
    } else {
      map.set(key, { category_id: r.category_id, type: r.type, amount: v, count: 1 });
    }
  }
  return Array.from(map.values());
}

/** One not yet booked occurrence of a recurring rule, as the Budgets list shows it. */
export interface PendingOccurrence {
  id: string;
  effective_on: string;
  category_id: string;
  type: "expense" | "income";
  amount: number;
  label: string;
}

/** The month's pending recurring occurrences one by one, for the "offen" rows in a budget. */
export async function fetchPendingOccurrencesForMonth(month: string): Promise<PendingOccurrence[]> {
  const d = new Date(month);
  const next = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  const end = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`;
  const { data, error } = await supabase
    .from("recurring_occurrences")
    .select(
      "id, effective_on, rule:recurring_rules!inner(name, description, category_id, type, amount, estimated_amount, is_variable_amount)",
    )
    .eq("status", "pending")
    .gte("effective_on", month)
    .lt("effective_on", end)
    .order("effective_on", { ascending: false });
  if (error) throw error;
  const out: PendingOccurrence[] = [];
  for (const row of (data || []) as unknown as Array<{
    id: string;
    effective_on: string;
    rule: {
      name: string;
      description: string | null;
      category_id: string | null;
      type: TxType;
      amount: number | null;
      estimated_amount: number | null;
      is_variable_amount: boolean;
    };
  }>) {
    const r = row.rule;
    if (!r?.category_id || r.type === "transfer") continue;
    const v = Number((r.is_variable_amount ? r.estimated_amount : r.amount) ?? 0);
    if (!Number.isFinite(v) || v <= 0) continue;
    out.push({
      id: row.id,
      effective_on: row.effective_on,
      category_id: r.category_id,
      type: r.type,
      amount: v,
      // The rule's name, not its description: descriptions are templates
      // (${date:MMMM}) that only resolve when the occurrence is posted.
      label: r.name,
    });
  }
  return out;
}

/**
 * Every categorised booking between two dates, reduced to what the budget history
 * needs. Amounts are in the main currency.
 */
export async function fetchCategoryTxRange(
  from: string,
  to: string,
): Promise<
  Array<{
    category_id: string;
    type: TxType;
    amount: number;
    occurred_on: string;
  }>
> {
  const { data, error } = await supabase
    .from("transactions")
    .select("category_id, type, amount, base_amount, occurred_on")
    .gte("occurred_on", from)
    .lt("occurred_on", to)
    .not("category_id", "is", null)
    .limit(10000);
  if (error) throw error;
  return (data || []).map((r) => ({
    category_id: r.category_id as string,
    type: r.type as TxType,
    amount: baseAmount(r),
    occurred_on: String(r.occurred_on),
  }));
}

/** Aggregated pending impact for a single category, signed like `category_month_spending.spent_or_received`. */
export interface PendingCategorySigned {
  expense: number; // positive sum of pending expenses
  income: number; // positive sum of pending incomes
}
export function buildPendingMap(
  impacts: PendingCategoryImpact[],
): Map<string, PendingCategorySigned> {
  const m = new Map<string, PendingCategorySigned>();
  for (const i of impacts) {
    const cur = m.get(i.category_id) ?? { expense: 0, income: 0 };
    if (i.type === "expense") cur.expense += i.amount;
    else cur.income += i.amount;
    m.set(i.category_id, cur);
  }
  return m;
}
/**
 * Compute the pending delta to add to `spent_or_received` for a category row,
 * matching the sign convention from `category_month_spending`.
 * - For income groups: pending = pending_income (positive received).
 * - For expense/savings: pending = pending_expense - pending_income (refunds reduce spend).
 */
export function pendingDeltaForRow(
  pending: PendingCategorySigned | undefined,
  kind: "income" | "expense" | "savings",
): number {
  if (!pending) return 0;
  if (kind === "income") return pending.income;
  return pending.expense - pending.income;
}

export async function fetchCategoryBudgets(categoryId: string): Promise<CategoryBudget[]> {
  const { data, error } = await supabase
    .from("category_budgets")
    .select("*")
    .eq("category_id", categoryId)
    .order("month", { ascending: false });
  if (error) throw error;
  return (data || []) as CategoryBudget[];
}

/**
 * What a budget edit applies to.
 *
 * `month`   — that month alone. A correction to history, or a one-off.
 * `forward` — that month and every later one. The new normal, and what Settings
 *             used to do implicitly for the current month.
 */
export type BudgetScope = "month" | "forward";

/**
 * Writes one envelope's budget for one month.
 *
 * Goes through the `set_category_budget` RPC rather than touching the table: the
 * `forward` scope has to update later rows and the template in the same transaction,
 * and an edit to an already-elapsed month is audited server-side, where the decision
 * about what counts as elapsed can be made against the database's own clock.
 */
export async function setCategoryBudget(
  categoryId: string,
  month: string,
  amount: number,
  scope: BudgetScope,
): Promise<void> {
  const { error } = await supabase.rpc("set_category_budget", {
    p_category_id: categoryId,
    p_month: month,
    p_amount: amount,
    p_scope: scope,
  });
  if (error) throw error;
}

export async function fetchTransactions(limit?: number): Promise<Transaction[]> {
  let q = supabase
    .from("transactions")
    .select("*")
    .order("occurred_on", { ascending: false })
    .order("created_at", { ascending: false });
  if (limit) q = q.limit(limit);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []) as Transaction[];
}

/**
 * Fetch transactions within an inclusive date range. Returns up to `limit`
 * (default 5000) rows ordered by occurrence (asc — useful for time series).
 */
export async function fetchTransactionsRange(
  fromISO: string,
  toISO: string,
  limit = 5000,
): Promise<Transaction[]> {
  const { data, error } = await supabase
    .from("transactions")
    .select("*")
    .gte("occurred_on", fromISO)
    .lte("occurred_on", toISO)
    .order("occurred_on", { ascending: true })
    .limit(limit);
  if (error) throw error;
  return (data || []) as Transaction[];
}

export async function fetchTransactionTags(): Promise<{ transaction_id: string; tag: string }[]> {
  const { data, error } = await supabase.from("transaction_tags").select("*");
  if (error) throw error;
  return (data || []) as { transaction_id: string; tag: string }[];
}

export async function processRecurringRules(today?: string): Promise<void> {
  const t = today ?? new Date().toISOString().slice(0, 10);
  const { error } = await supabase.rpc("process_recurring_rules", { p_today: t });
  if (error) throw error;
}

/**
 * Catch-up sweep (fallback for when no external scheduler runs).
 *
 * Server-side claim: the RPC only processes when `settings.last_recurring_sweep_on`
 * is older than today, so multiple tabs/devices can call it freely — exactly one
 * per day does the work. Returns true when this call performed the sweep.
 */
export async function processRecurringRulesIfStale(today?: string): Promise<boolean> {
  const t = today ?? new Date().toISOString().slice(0, 10);
  const { data, error } = await supabase.rpc("process_recurring_rules_if_stale", { p_today: t });
  if (error) throw error;
  return data === true;
}

export async function fetchRecurringRules(): Promise<RecurringRule[]> {
  const { data, error } = await supabase
    .from("recurring_rules")
    .select(
      "*, slices:recurring_rule_slices(*), open_entry:recurring_occurrences(effective_on), last_entry:recurring_occurrences(due_on)",
    )
    .eq("open_entry.status", "pending")
    .order("effective_on", { referencedTable: "open_entry" })
    .limit(1, { referencedTable: "open_entry" })
    .order("due_on", { referencedTable: "last_entry", ascending: false })
    .limit(1, { referencedTable: "last_entry" })
    .order("archived")
    .order("name");
  if (error) throw error;
  const rules = (data || []) as RecurringRule[];
  for (const r of rules) {
    if (r.slices) r.slices.sort((a, b) => a.sort_order - b.sort_order);
  }
  return rules;
}

export async function fetchPendingOccurrences(): Promise<
  (RecurringOccurrence & { rule: RecurringRule })[]
> {
  const { data, error } = await supabase
    .from("recurring_occurrences")
    .select("*, rule:recurring_rules(*, slices:recurring_rule_slices(*))")
    .eq("status", "pending")
    .order("effective_on", { ascending: true });
  if (error) throw error;
  const rows = (data || []) as (RecurringOccurrence & { rule: RecurringRule })[];
  for (const o of rows) {
    if (o.rule?.slices) o.rule.slices.sort((a, b) => a.sort_order - b.sort_order);
  }
  return rows;
}

/** All occurrences of one rule (any status), with the rule + slices joined. */
export async function fetchOccurrencesForRule(
  ruleId: string,
): Promise<(RecurringOccurrence & { rule: RecurringRule })[]> {
  const { data, error } = await supabase
    .from("recurring_occurrences")
    .select("*, rule:recurring_rules(*, slices:recurring_rule_slices(*))")
    .eq("rule_id", ruleId)
    .order("effective_on", { ascending: true });
  if (error) throw error;
  const rows = (data || []) as (RecurringOccurrence & { rule: RecurringRule })[];
  for (const o of rows) {
    if (o.rule?.slices) o.rule.slices.sort((a, b) => a.sort_order - b.sort_order);
  }
  return rows;
}

/**
 * Create a single pending occurrence for a rule/date pair (used by the "create
 * this missing entry" action in the rule preview) and return it with the rule
 * joined so it can be fed straight into PostOccurrenceDialog.
 */
export async function createPendingOccurrence(
  ruleId: string,
  dueOn: string,
  effectiveOn: string,
): Promise<RecurringOccurrence & { rule: RecurringRule }> {
  const { data, error } = await supabase
    .from("recurring_occurrences")
    .insert({ rule_id: ruleId, due_on: dueOn, effective_on: effectiveOn, status: "pending" })
    .select("*, rule:recurring_rules(*, slices:recurring_rule_slices(*))")
    .single();
  if (error) throw error;
  const row = data as RecurringOccurrence & { rule: RecurringRule };
  if (row.rule?.slices) row.rule.slices.sort((a, b) => a.sort_order - b.sort_order);
  return row;
}

/** Delete a still-pending occurrence (e.g. a placeholder the user cancelled). */
export async function deletePendingOccurrence(id: string): Promise<void> {
  const { error } = await supabase
    .from("recurring_occurrences")
    .delete()
    .eq("id", id)
    .eq("status", "pending");
  if (error) throw error;
}

export async function postOccurrence(
  occ: RecurringOccurrence & { rule: RecurringRule },
  overrides?: {
    amount?: number;
    description?: string | null;
    note?: string | null;
    occurred_on?: string;
    slices?: Array<{ description?: string | null; note?: string | null }>;
  },
): Promise<void> {
  const r = occ.rule;
  // Determine final amount
  let finalAmount: number;
  if (overrides?.amount !== undefined) {
    finalAmount = overrides.amount;
  } else if (r.is_variable_amount) {
    throw new Error("Amount is required for variable-amount rules");
  } else {
    finalAmount = Number(r.amount ?? 0);
  }
  if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
    throw new Error("Amount must be greater than zero");
  }
  const occurredOn = overrides?.occurred_on ?? occ.effective_on;

  // ───── Split path: fan out into N transactions sharing a split_group_id ─────
  if (r.is_split && r.slices && r.slices.length >= 2 && r.type !== "transfer") {
    const { computeSliceAmounts } = await import("./recurringSlices");
    const { interpolate, resolveFormatLocale } = await import("./placeholders");
    const slices = [...r.slices].sort((a, b) => a.sort_order - b.sort_order);
    const sliceAmounts = computeSliceAmounts(
      slices.map((s) => ({ amount: s.amount, amount_ratio: s.amount_ratio })),
      finalAmount,
    );
    const { data: u } = await supabase.auth.getUser();
    const userId = u.user?.id;
    if (!userId) throw new Error("Not authenticated");
    const groupId = crypto.randomUUID();
    // Build interpolation context for slice description/note using sibling
    // occurrences of this rule (mirrors the SQL auto-post path).
    const { data: sib } = await supabase
      .from("recurring_occurrences")
      .select("effective_on")
      .eq("rule_id", r.id)
      .order("effective_on", { ascending: true });
    const siblings = (sib ?? []).map((x) => x.effective_on as string);
    const prevStr = siblings.filter((d) => d < occ.effective_on).pop() ?? r.starts_on;
    const nextStr = siblings.find((d) => d > occ.effective_on) ?? null;
    const runNumber = siblings.filter((d) => d <= occ.effective_on).length || 1;
    const settingsRow = await supabase.from("settings").select("format_locale").maybeSingle();
    const fmtLocale = resolveFormatLocale(settingsRow.data?.format_locale);
    const { periodBoundsForDue, parseISODate } = await import("./recurrence");
    const { from: periodFrom, to: periodTo } = periodBoundsForDue(
      { ...r } as unknown as import("./recurrence").RuleShape,
      parseISODate(occ.due_on),
    );
    const ctx = {
      date: new Date(occurredOn),
      dueDate: new Date(occ.due_on),
      periodFrom,
      periodTo,
      runNumber,
      locale: fmtLocale,
    };
    // siblings used only for run-number below; keep dead-simple markers to
    // avoid unused-var lint when the block above is inlined.
    void prevStr;
    void nextStr;
    const rows = slices.map((s, i) => {
      const ov = overrides?.slices?.[i];
      const descTpl = ov?.description !== undefined ? ov.description : s.description;
      const noteTpl = ov?.note !== undefined ? ov.note : s.note;
      return {
        user_id: userId,
        occurred_on: occurredOn,
        amount: sliceAmounts[i],
        type: r.type,
        source_account_id: r.source_account_id,
        destination_account_id: null,
        category_id: s.category_id ?? null,
        description: descTpl ? interpolate(descTpl, ctx) : null,
        note: noteTpl ? interpolate(noteTpl, ctx) : null,
        recurring_rule_id: r.id,
        split_group_id: groupId,
        is_reimbursable: !!s.is_reimbursable,
        reimbursable_status: s.is_reimbursable ? "open" : null,
        reimbursable_counterparty: s.is_reimbursable ? (s.reimbursable_counterparty ?? null) : null,
        reimbursable_reason: s.is_reimbursable ? (s.reimbursable_reason ?? null) : null,
      };
    });
    const { data: inserted, error: insErr } = await supabase
      .from("transactions")
      .insert(rows)
      .select("id");
    if (insErr) throw insErr;
    const firstId = inserted?.[0]?.id;
    const { error } = await supabase
      .from("recurring_occurrences")
      .update({
        status: "posted",
        transaction_id: firstId ?? null,
        posted_at: new Date().toISOString(),
      })
      .eq("id", occ.id);
    if (error) throw error;
    return;
  }

  const { data: tx, error: txErr } = await supabase
    .from("transactions")
    .insert({
      occurred_on: occurredOn,
      amount: finalAmount,
      type: r.type,
      source_account_id: r.source_account_id,
      destination_account_id: r.destination_account_id,
      category_id: r.category_id,
      description: overrides?.description ?? r.description,
      note: overrides?.note ?? r.note,
      recurring_rule_id: r.id,
    })
    .select()
    .single();
  if (txErr) throw txErr;
  const { error } = await supabase
    .from("recurring_occurrences")
    .update({ status: "posted", transaction_id: tx.id, posted_at: new Date().toISOString() })
    .eq("id", occ.id);
  if (error) throw error;
}

/** Drop a bill proposal; the occurrence falls back to the rule's estimate. */
export async function discardOccurrenceProposal(id: string): Promise<void> {
  const { CLEARED_PROPOSAL } = await import("./recurringProposal");
  const { error } = await supabase
    .from("recurring_occurrences")
    .update(CLEARED_PROPOSAL)
    .eq("id", id)
    .eq("status", "pending");
  if (error) throw error;
}

type ProposalFields = Pick<
  RecurringOccurrence,
  | "proposed_amount"
  | "proposed_occurred_on"
  | "proposal_source"
  | "proposal_ref"
  | "proposal_info"
  | "proposed_at"
>;

/** Bill proposals sitting on a rule's pending occurrences. */
export async function fetchPendingProposals(ruleId: string): Promise<ProposalFields[]> {
  const { PROPOSAL_COLUMNS } = await import("./recurringProposal");
  const { data, error } = await supabase
    .from("recurring_occurrences")
    .select(PROPOSAL_COLUMNS)
    .eq("rule_id", ruleId)
    .eq("status", "pending")
    .not("proposed_at", "is", null);
  if (error) throw error;
  return (data ?? []) as ProposalFields[];
}

/**
 * Saving a rule regenerates its pending occurrences, which would silently drop
 * a bill proposal the phone already delivered. Put each one back on the
 * occurrence it now belongs to — unless that one is no longer pending, or the
 * rule stopped taking proposals by getting a fixed amount.
 */
export async function reattachProposals(
  rule: { id: string; is_variable_amount: boolean; recurrence_interval: number },
  proposals: ProposalFields[],
): Promise<void> {
  if (proposals.length === 0 || !rule.is_variable_amount) return;
  const { pickOccurrenceForBill } = await import("./recurringProposal");
  const { data, error } = await supabase
    .from("recurring_occurrences")
    .select("id, effective_on, status, proposed_at")
    .eq("rule_id", rule.id);
  if (error) throw error;
  const occs = data ?? [];
  for (const p of proposals) {
    if (!p.proposed_occurred_on) continue;
    const target = pickOccurrenceForBill(occs, p.proposed_occurred_on, rule.recurrence_interval);
    if (!target || target.status !== "pending") continue;
    const { error: updErr } = await supabase
      .from("recurring_occurrences")
      .update(p)
      .eq("id", target.id)
      .eq("status", "pending");
    if (updErr) throw updErr;
  }
}

export async function skipOccurrence(id: string): Promise<void> {
  const { error } = await supabase
    .from("recurring_occurrences")
    .update({ status: "skipped" })
    .eq("id", id);
  if (error) throw error;
}

export interface RecurringPreviewRow {
  due_on: string;
  effective_on: string;
  period_from: string;
  period_to: string;
  in_past: boolean;
}

export async function previewRecurringRule(input: {
  recurrence_interval: number;
  execution_day_rule: DayRule;
  execution_day_of_month: number | null;
  execution_weekend_adjustment: WeekendAdjust;
  period_day_rule: DayRule;
  period_day_of_month: number | null;
  period_offset_months: number;
  starts_on: string;
  ends_on: string | null;
  from: string;
  to: string;
}): Promise<RecurringPreviewRow[]> {
  const { data, error } = await supabase.rpc("preview_recurring_rule", {
    p_recurrence_interval: input.recurrence_interval,
    p_execution_day_rule: input.execution_day_rule,
    p_execution_day_of_month: input.execution_day_of_month as number,
    p_execution_weekend_adjustment: input.execution_weekend_adjustment,
    p_period_day_rule: input.period_day_rule,
    p_period_day_of_month: input.period_day_of_month as number,
    p_period_offset_months: input.period_offset_months,
    p_starts_on: input.starts_on,
    p_ends_on: input.ends_on as string,
    p_from: input.from,
    p_to: input.to,
  });
  if (error) throw error;
  return (data || []) as RecurringPreviewRow[];
}

export async function archiveRecurringRule(id: string, deletePending = true): Promise<void> {
  const { error } = await supabase.rpc("archive_recurring_rule", {
    p_id: id,
    p_delete_pending: deletePending,
  });
  if (error) throw error;
}

export async function applyRecurringRuleBackfill(
  ruleId: string,
  mode: "none" | "post" | "pending",
): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const { error } = await supabase.rpc("apply_recurring_rule_backfill", {
    p_rule_id: ruleId,
    p_mode: mode,
    p_today: today,
  });
  if (error) throw error;
}

export function describeSchedule(
  r: RecurringRule,
  t: (k: string, v?: Record<string, string | number>) => string,
): string {
  const parts: string[] = [];
  parts.push(t("recurring.sched.every_n_months", { n: r.recurrence_interval }));
  if (r.execution_day_rule === "FirstDay") parts.push(t("recurring.sched.first"));
  else if (r.execution_day_rule === "LastDay") parts.push(t("recurring.sched.end"));
  else parts.push(t("recurring.sched.day", { d: r.execution_day_of_month ?? 1 }));
  if (r.execution_weekend_adjustment === "PreviousBusinessDay")
    parts.push(t("recurring.sched.weekend_before"));
  else if (r.execution_weekend_adjustment === "NextBusinessDay")
    parts.push(t("recurring.sched.weekend_after"));
  return parts.join(" · ");
}

// --- Savings reallocations & sweeps ---

export async function fetchSavingsBalances(asOf?: string): Promise<CategorySavingsBalance[]> {
  const date = asOf ?? todayISO();
  const { data, error } = await supabase.rpc("category_savings_balance", { p_as_of: date });
  if (error) throw error;
  return (data || []) as CategorySavingsBalance[];
}

export type LedgerKind =
  | "opening"
  | "allocation"
  | "sweep_in"
  | "sweep_out"
  | "reallocation"
  | "transaction";

/** One movement of an envelope, from `category_ledger`, with the balance after it. */
export interface LedgerRow {
  entry_key: string;
  /** null for the opening balance, which has no date. */
  occurred_on: string | null;
  kind: LedgerKind;
  amount: number;
  running_balance: number;
  transaction_id: string | null;
  reallocation_id: string | null;
  /** The other envelope: sweep source, sweep target or reallocation partner. */
  counterpart_category_id: string | null;
  account_id: string | null;
  description: string | null;
  /** allocation: { month }; sweeps: { month, allocated, actual, income };
   *  bookings on a foreign account: { paid }, in that account's currency */
  meta: {
    month?: string;
    allocated?: number;
    actual?: number;
    income?: boolean;
    paid?: number;
  } | null;
}

/**
 * Every movement of one envelope up to `to`, oldest first. `from` null returns the
 * whole history including the opening balance.
 */
export async function fetchCategoryLedger(
  categoryId: string,
  from: string | null,
  to: string,
): Promise<LedgerRow[]> {
  const { data, error } = await supabase.rpc("category_ledger", {
    p_category_id: categoryId,
    p_from: from,
    p_to: to,
  });
  if (error) throw error;
  return ((data || []) as unknown as LedgerRow[]).map((r) => ({
    ...r,
    amount: Number(r.amount),
    running_balance: Number(r.running_balance),
  }));
}

/**
 * The month's ledger rows for every envelope, keyed by category: what is dated in
 * the month, plus a monthly envelope's own leftover for it (dated the 1st after).
 */
export async function fetchCategoryLedgerMonth(month: string): Promise<Map<string, LedgerRow[]>> {
  const { data, error } = await supabase.rpc("category_ledger_month", { p_month: month });
  if (error) throw error;
  const out = new Map<string, LedgerRow[]>();
  for (const r of (data || []) as unknown as (LedgerRow & { category_id: string })[]) {
    const { category_id, ...row } = r;
    const list = out.get(category_id) ?? [];
    list.push({ ...row, amount: Number(row.amount), running_balance: Number(row.running_balance) });
    out.set(category_id, list);
  }
  return out;
}

/** One operation of a change the form would save, for preview_transaction_impact. */
export type PreviewOp =
  | ({ op: "insert"; row: Record<string, unknown> } & PreviewLinks)
  | ({ op: "update"; id: string; row: Record<string, unknown> } & PreviewLinks)
  | { op: "delete"; id: string };

/** What the row repays, as applyRefundLinks() gets it on save. Left out: unchanged. */
export interface PreviewLinks {
  links?: Array<Record<string, unknown>>;
  counterparty?: string | null;
}

/** One figure the change moves, as the database computes it, in three states. */
export interface PreviewImpactRow {
  kind: "account" | "envelope" | "month" | "unallocated" | "person" | "error";
  ref_id: string | null;
  /** month rows: the first of the month. */
  month: string | null;
  /** person rows: the counterparty as written ("" when none). */
  label: string | null;
  /** As the books are now. */
  now: number;
  /** Without the entry being edited (equals now for a new entry). */
  without: number;
  /** With the change saved. */
  after: number;
  /** month rows: the budget's allocation that month. */
  allocated: number | null;
  /** month rows: an income budget (the value is received, not left). person rows: you owe them. */
  income: boolean | null;
  /** month rows: the month is over. */
  closed: boolean | null;
  /** month rows: where a closed month's leftover is swept to. */
  sweep_target: string | null;
  /** kind "error": why the database would refuse the change. */
  error: string | null;
}

/**
 * Apply the change in the database inside steps that are always undone and
 * return every figure it moves, now / without the entry / after saving:
 * accounts, budgets, the months' budgets, unassigned money, people owed.
 * `entryIds` are the rows of the entry being edited (none for a new one).
 */
export async function fetchPreviewImpact(
  ops: PreviewOp[],
  entryIds: string[],
): Promise<PreviewImpactRow[]> {
  const { data, error } = await supabase.rpc("preview_transaction_impact", {
    p_ops: ops as unknown as Json,
    p_entry_ids: entryIds,
  });
  if (error) throw error;
  const num = (v: unknown) => Number(v ?? 0);
  return ((data || []) as unknown as PreviewImpactRow[]).map((r) => ({
    ...r,
    now: num(r.now),
    without: num(r.without),
    after: num(r.after),
    allocated: r.allocated == null ? null : Number(r.allocated),
  }));
}

export interface SavingsBalancePoint {
  category_id: string;
  name: string;
  archived: boolean;
  as_of: string;
  cumulative_balance: number;
}

/**
 * Month-end cumulative balances for every savings envelope between two dates.
 * One round trip; the last point is clamped to `toISO` when it is not a month end.
 */
export async function fetchSavingsBalanceSeries(
  fromISO: string,
  toISO: string,
): Promise<SavingsBalancePoint[]> {
  const { data, error } = await supabase.rpc("category_savings_balance_series", {
    p_from: fromISO,
    p_to: toISO,
  });
  if (error) throw error;
  return (data || []) as SavingsBalancePoint[];
}

export async function fetchEnvelopeReconciliation(
  asOf?: string,
): Promise<EnvelopeReconciliation | null> {
  const date = asOf ?? todayISO();
  const { data, error } = await supabase.rpc("envelope_reconciliation", { p_as_of: date });
  if (error) throw error;
  const rows = (data || []) as EnvelopeReconciliation[];
  return rows[0] ?? null;
}

export async function fetchReallocations(): Promise<CategoryReallocation[]> {
  const { data, error } = await supabase
    .from("category_reallocations")
    .select(
      "id, from_category_id, to_category_id, transaction_id, closes_scope, amount, occurred_on, note, created_at",
    )
    .order("occurred_on", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data || []) as CategoryReallocation[];
}

export async function createReallocation(input: {
  from_category_id: string | null;
  to_category_id: string | null;
  amount: number;
  occurred_on?: string;
  note?: string | null;
}): Promise<void> {
  const { error } = await supabase.from("category_reallocations").insert({
    from_category_id: input.from_category_id,
    to_category_id: input.to_category_id,
    amount: input.amount,
    occurred_on: input.occurred_on ?? todayISO(),
    note: input.note ?? null,
  });
  if (error) throw error;
}

export async function updateReallocation(
  id: string,
  patch: Partial<{
    from_category_id: string;
    to_category_id: string;
    amount: number;
    occurred_on: string;
    note: string | null;
  }>,
): Promise<void> {
  const { error } = await supabase.from("category_reallocations").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteReallocation(id: string): Promise<void> {
  const { error } = await supabase.from("category_reallocations").delete().eq("id", id);
  if (error) throw error;
}

export async function archiveSavingsEnvelope(
  id: string,
  moveRemainingTo: string | null,
): Promise<void> {
  const { error } = await supabase.rpc("archive_savings_envelope", {
    p_id: id,
    p_move_remaining_to: moveRemainingTo,
  } as never);
  if (error) throw error;
}

export async function setCategorySweepTarget(
  categoryId: string,
  targetId: string | null,
): Promise<void> {
  const { error } = await supabase
    .from("categories")
    .update({ sweep_target_category_id: targetId })
    .eq("id", categoryId);
  if (error) throw error;
}

/**
 * Saves the opening balances of several budgets at once; the database checks
 * the total against the accounts. Returns the archived budgets it reopened.
 */
export async function setOpeningBalances(
  balances: { category_id: string; amount: number }[],
): Promise<string[]> {
  const { data, error } = await supabase.rpc(
    "set_opening_balances" as never,
    {
      p_balances: balances,
    } as never,
  );
  if (error) throw error;
  return ((data ?? []) as { reopened_id: string }[]).map((r) => r.reopened_id);
}

export async function setGroupSweepTarget(groupId: string, targetId: string | null): Promise<void> {
  const { error } = await supabase
    .from("category_groups")
    .update({ sweep_target_category_id: targetId })
    .eq("id", groupId);
  if (error) throw error;
}

export async function setDefaultSweepTarget(targetId: string | null): Promise<void> {
  // Settings has only one row per user
  const { data: existing, error: selErr } = await supabase
    .from("settings")
    .select("id")
    .limit(1)
    .maybeSingle();
  if (selErr) throw selErr;
  if (!existing) throw new Error("Settings row not found");
  const { error } = await supabase
    .from("settings")
    .update({ default_sweep_category_id: targetId })
    .eq("id", existing.id);
  if (error) throw error;
}

// ───────── Reimbursements (transactions you'll get paid back for) ─────────

export interface ReimbursementLink {
  id: string;
  user_id: string;
  original_transaction_id: string;
  settling_transaction_id: string;
  amount: number;
  created_at: string;
}

export async function fetchOpenReimbursables(): Promise<Transaction[]> {
  const { data, error } = await supabase
    .from("transactions")
    .select("*")
    .eq("is_reimbursable", true)
    .eq("reimbursable_status", "open")
    .order("occurred_on", { ascending: true });
  if (error) throw error;
  return (data ?? []) as Transaction[];
}

/**
 * Reimbursables that were repaid in full but where the repayment handed back
 * *more* than was owed, leaving a surplus attached to no envelope — you lend
 * 19.50 and get 20.00 back. The episode reads "settled", so it drops off the
 * open list while 0.50 is still floating. Writing it off attributes both sides.
 */
export async function fetchOverfulfilledReimbursables(): Promise<
  Array<{ original: Transaction; surplus: number }>
> {
  const { data: settled, error: sErr } = await supabase
    .from("transactions")
    .select("*")
    .eq("is_reimbursable", true)
    .eq("reimbursable_status", "settled")
    .order("occurred_on", { ascending: true });
  if (sErr) throw sErr;
  const originals = (settled ?? []) as Transaction[];
  if (originals.length === 0) return [];

  const { data: links, error: lErr } = await supabase
    .from("transaction_reimbursements")
    .select("original_transaction_id, settling_transaction_id, amount")
    .in(
      "original_transaction_id",
      originals.map((o) => o.id),
    );
  if (lErr) throw lErr;
  const rows = (links ?? []) as Array<{
    original_transaction_id: string;
    settling_transaction_id: string;
    amount: number;
  }>;
  const settlingIds = [...new Set(rows.map((r) => r.settling_transaction_id))];
  if (settlingIds.length === 0) return [];

  const { data: setts, error: tErr } = await supabase
    .from("transactions")
    .select("id, amount, category_id")
    .in("id", settlingIds);
  if (tErr) throw tErr;
  const settling = new Map(
    ((setts ?? []) as Array<{ id: string; amount: number; category_id: string | null }>).map(
      (t) => [t.id, t],
    ),
  );

  const surplus = reimbursableSurplus(originals, rows, settling);
  return originals
    .filter((o) => surplus.has(o.id))
    .map((o) => ({ original: o, surplus: surplus.get(o.id)! }));
}

/**
 * How much more came back than each reimbursable laid out, counting only
 * repayments not booked to a category (a categorised one is in an envelope
 * already). Two ways it happens: a repayment hands back more than all its
 * links claim (lent 19.50, got 20.00), or the links exceed the amount because
 * the amount was lowered afterwards (booked 150 by mistake, 20 repaid, then
 * corrected to 15). Only originals with a surplus are in the result.
 */
export function reimbursableSurplus(
  originals: Array<{ id: string; amount: number | string }>,
  links: Array<{
    original_transaction_id: string;
    settling_transaction_id: string;
    amount: number | string;
  }>,
  settling: Map<string, { amount: number | string; category_id: string | null }>,
): Map<string, number> {
  // How much of each repayment is spoken for by *any* reimbursable.
  const claimed = new Map<string, number>();
  for (const r of links) {
    claimed.set(
      r.settling_transaction_id,
      (claimed.get(r.settling_transaction_id) ?? 0) + Number(r.amount),
    );
  }
  const out = new Map<string, number>();
  for (const o of originals) {
    let unclaimed = 0;
    let linked = 0;
    for (const r of links.filter((x) => x.original_transaction_id === o.id)) {
      const t = settling.get(r.settling_transaction_id);
      if (!t || t.category_id) continue; // already attributed to an envelope
      unclaimed += Number(t.amount) - (claimed.get(r.settling_transaction_id) ?? 0);
      linked += Number(r.amount);
    }
    const surplus = unclaimed + Math.max(0, linked - Number(o.amount));
    if (surplus > 0.005) out.set(o.id, Math.round(surplus * 100) / 100);
  }
  return out;
}

export async function fetchReimbursementLinks(): Promise<ReimbursementLink[]> {
  // All of them: a missing link would make a repaid amount look open.
  const { rows, error } = await pagedRows<ReimbursementLink>(
    (from, to) =>
      supabase.from("transaction_reimbursements").select("*").order("id").range(from, to),
    Infinity,
  );
  if (error) throw error;
  return rows;
}

/** The latest 500 uses of a name on a reimbursable; rank with rankCounterparties(). */
export async function fetchReimbursementCounterpartyUses(): Promise<
  Array<{ reimbursable_counterparty: string | null; occurred_on: string }>
> {
  const { data, error } = await supabase
    .from("transactions")
    .select("reimbursable_counterparty, occurred_on")
    .eq("is_reimbursable", true)
    .not("reimbursable_counterparty", "is", null)
    .order("occurred_on", { ascending: false })
    .limit(500);
  if (error) throw error;
  return (data ?? []) as Array<{ reimbursable_counterparty: string | null; occurred_on: string }>;
}

export async function linkReimbursement(
  originalId: string,
  settlingId: string,
  amount: number,
): Promise<void> {
  const { error } = await supabase
    .from("transaction_reimbursements")
    .insert({ original_transaction_id: originalId, settling_transaction_id: settlingId, amount });
  if (error) throw error;
}

/**
 * Replace every reimbursable an income covers with `links`, in one step. The
 * database refuses more than the income in total and leaves written-off or
 * cancelled ones as they are; reimbursables no longer covered become open.
 */
export async function setReimbursementLinks(
  settlingId: string,
  links: { original_id: string; amount: number }[],
): Promise<void> {
  const { error } = await supabase.rpc("set_reimbursement_links", {
    p_settling_id: settlingId,
    p_links: links as unknown as Json,
  });
  if (error) throw error;
}

/**
 * Apply what one income row repays: links for expenses it already had, and for
 * ones picked just now with the user's choices (mark reimbursable, remove the
 * category, write off or split off your share). One database call; see
 * apply_refund_links() and src/lib/refundPlan.ts.
 */
export async function applyRefundLinks(
  settlingId: string,
  links: Array<Record<string, unknown>>,
  counterparty: string | null,
): Promise<void> {
  const { error } = await supabase.rpc("apply_refund_links", {
    p_settling_id: settlingId,
    p_links: links as unknown as Json,
    p_counterparty: counterparty ?? undefined,
  });
  if (error) throw error;
}

/** Characters that would break a PostgREST or() filter. */
const orFilterSafe = (s: string) => s.replace(/[,()*\\%]/g, " ").trim();

/**
 * Expenses an income could repay: any expense, reimbursable or not, on the
 * given accounts (the income's currency), except ones already settled, written
 * off or cancelled. Without a search the newest 300; with one, matches in
 * description, note, person or amount. `otherCurrency` counts matches on the
 * remaining accounts, which the list leaves out.
 */
export async function fetchRefundCandidates(opts: {
  accountIds: string[];
  otherAccountIds: string[];
  query: string;
}): Promise<{ rows: Transaction[]; otherCurrency: number }> {
  if (opts.accountIds.length === 0) return { rows: [], otherCurrency: 0 };
  const q = orFilterSafe(opts.query);
  const amountQ = Number(q.replace(/['’\s]/g, "").replace(",", "."));
  const textFilter = q
    ? [
        `description.ilike.*${q}*`,
        `note.ilike.*${q}*`,
        `reimbursable_counterparty.ilike.*${q}*`,
        ...(Number.isFinite(amountQ) && amountQ > 0 && /^[\d'’.,\s]+$/.test(q)
          ? [`amount.eq.${amountQ}`]
          : []),
      ].join(",")
    : null;
  const base = (accountIds: string[], head: boolean) => {
    let b = supabase
      .from("transactions")
      .select("*", head ? { count: "exact", head: true } : undefined)
      .eq("type", "expense")
      .in("source_account_id", accountIds)
      .or("is_reimbursable.eq.false,reimbursable_status.eq.open");
    if (textFilter) b = b.or(textFilter);
    return b;
  };
  const [rowsRes, otherRes] = await Promise.all([
    base(opts.accountIds, false)
      .order("occurred_on", { ascending: false })
      .limit(q ? 200 : 300),
    q && opts.otherAccountIds.length > 0
      ? base(opts.otherAccountIds, true)
      : Promise.resolve({ count: 0, error: null }),
  ]);
  if (rowsRes.error) throw rowsRes.error;
  if (otherRes.error) throw otherRes.error;
  return { rows: (rowsRes.data ?? []) as Transaction[], otherCurrency: otherRes.count ?? 0 };
}

/** Whether there is any booking yet; from the first one on the main currency is fixed. */
export async function fetchHasTransactions(): Promise<boolean> {
  const { data, error } = await supabase.from("transactions").select("id").limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Transactions by id, for the other side of reimbursement links. */
export async function fetchTransactionsByIds(ids: string[]): Promise<Transaction[]> {
  if (ids.length === 0) return [];
  // In parts: the ids travel in the address, which has a length limit.
  const parts = await Promise.all(
    chunk(ids, 100).map((part) => supabase.from("transactions").select("*").in("id", part)),
  );
  const error = parts.find((p) => p.error)?.error;
  const data = parts.flatMap((p) => p.data ?? []);
  if (error) throw error;
  return (data ?? []) as Transaction[];
}

export async function unlinkReimbursement(linkId: string): Promise<void> {
  const { error } = await supabase.from("transaction_reimbursements").delete().eq("id", linkId);
  if (error) throw error;
}

export async function setReimbursableStatus(
  txId: string,
  status: "open" | "cancelled" | "written_off",
  cancelReason?: string | null,
): Promise<void> {
  const { data, error } = await supabase
    .from("transactions")
    .update({
      reimbursable_status: status,
      reimbursable_cancel_reason: status === "cancelled" ? (cancelReason ?? null) : null,
    })
    .eq("id", txId)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error(
      "Update affected no rows — check permissions or that the transaction still exists.",
    );
  }
}

/**
 * Write off a reimbursable: attribute whatever you are not getting back (or the
 * surplus you were overpaid) to an envelope.
 *
 * The cash already moved when the original was booked, so this creates **no
 * transaction** — it re-categorises the original and the transactions that
 * settled it, which is what the dialog has always promised. Charging the
 * envelope with `original − refunds` is the same reimbursement rule used for
 * shared costs (architecture §3.7), so it lands the true net cost and works in
 * both directions: 132.60 spent with 17.40 refunded charges 115.20, while 19.50
 * lent and 20.00 returned credits 0.50.
 *
 * Returns the ids of settling transactions that were left alone because they
 * also settle other reimbursables, where a single category would be a guess.
 */
export async function writeOffReimbursable(
  originalTxId: string,
  opts: { categoryId: string; note?: string | null },
): Promise<{ skippedSettlingIds: string[] }> {
  const { data: orig, error: loadErr } = await supabase
    .from("transactions")
    .select("*")
    .eq("id", originalTxId)
    .single();
  if (loadErr) throw loadErr;
  if (!orig) throw new Error("Original transaction not found");
  const o = orig as Transaction;
  if (!o.is_reimbursable) throw new Error("Transaction is not reimbursable");
  if (o.type === "transfer") throw new Error("Transfers cannot be written off");

  const { data: myLinks, error: linksErr } = await supabase
    .from("transaction_reimbursements")
    .select("settling_transaction_id")
    .eq("original_transaction_id", originalTxId);
  if (linksErr) throw linksErr;
  const settlingIds = [
    ...new Set(
      (myLinks ?? []).map(
        (l) => (l as { settling_transaction_id: string }).settling_transaction_id,
      ),
    ),
  ];

  // A refund that also settles someone else's reimbursable cannot be moved to
  // this envelope without guessing on their behalf; leave it and say so.
  const skippedSettlingIds: string[] = [];
  const movableSettlingIds: string[] = [];
  if (settlingIds.length > 0) {
    const { data: shared, error: sharedErr } = await supabase
      .from("transaction_reimbursements")
      .select("settling_transaction_id, original_transaction_id")
      .in("settling_transaction_id", settlingIds);
    if (sharedErr) throw sharedErr;
    const originalsBySettling = new Map<string, Set<string>>();
    for (const r of (shared ?? []) as Array<{
      settling_transaction_id: string;
      original_transaction_id: string;
    }>) {
      const set = originalsBySettling.get(r.settling_transaction_id) ?? new Set<string>();
      set.add(r.original_transaction_id);
      originalsBySettling.set(r.settling_transaction_id, set);
    }
    for (const id of settlingIds) {
      if ((originalsBySettling.get(id)?.size ?? 1) > 1) skippedSettlingIds.push(id);
      else movableSettlingIds.push(id);
    }
  }

  const baseNote = (opts.note ?? "").trim();
  const noteParts = [o.note?.trim(), "#writeoff", baseNote].filter(Boolean);

  const { error: updErr } = await supabase
    .from("transactions")
    .update({
      category_id: opts.categoryId,
      reimbursable_status: "written_off",
      reimbursable_writeoff_category_id: opts.categoryId,
      note: noteParts.join(" ") || null,
    })
    .eq("id", originalTxId);
  if (updErr) throw updErr;

  if (movableSettlingIds.length > 0) {
    const { error: settErr } = await supabase
      .from("transactions")
      .update({ category_id: opts.categoryId })
      .in("id", movableSettlingIds);
    if (settErr) throw settErr;
  }

  return { skippedSettlingIds };
}

// =====================================================================
// Account reconciliation: statement balances + optional compensation tx
// =====================================================================

export type StatementStatus = "open" | "matched" | "compensated";

export interface AccountStatement {
  id: string;
  account_id: string;
  as_of: string; // YYYY-MM-DD
  statement_balance: number;
  source: string;
  external_ref: string | null;
  note: string | null;
  status: StatementStatus;
  compensation_transaction_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface AccountStatementWithDiff extends AccountStatement {
  computed_balance: number;
  diff: number; // statement - computed
}

export const RECONCILE_CATEGORY_NAME = "Reconciliation adjustment";

export async function fetchAccountStatements(accountId?: string): Promise<AccountStatement[]> {
  let q = supabase
    .from("account_statements")
    .select("*")
    .order("as_of", { ascending: false })
    .order("created_at", { ascending: false });
  if (accountId) q = q.eq("account_id", accountId);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []) as AccountStatement[];
}

export async function fetchAccountBalanceAsOf(accountId: string, date: string): Promise<number> {
  const balances = await fetchAccountBalancesAsOf(date);
  const row = balances.find((b) => b.id === accountId);
  return row ? Number(row.balance) : 0;
}

export async function upsertAccountStatement(input: {
  account_id: string;
  as_of: string;
  statement_balance: number;
  source?: string;
  external_ref?: string | null;
  note?: string | null;
}): Promise<AccountStatement> {
  const row = {
    account_id: input.account_id,
    as_of: input.as_of,
    statement_balance: input.statement_balance,
    source: input.source ?? "manual",
    external_ref: input.external_ref ?? null,
    note: input.note ?? null,
  };
  const { data, error } = await supabase
    .from("account_statements")
    .upsert(row, { onConflict: "account_id,as_of,source" })
    .select("*")
    .single();
  if (error) throw error;
  return data as AccountStatement;
}

export async function updateAccountStatement(
  id: string,
  patch: Partial<Pick<AccountStatement, "as_of" | "statement_balance" | "note" | "external_ref">>,
): Promise<void> {
  const { error } = await supabase.from("account_statements").update(patch).eq("id", id);
  if (error) throw error;
}

export async function matchStatement(id: string): Promise<void> {
  const { data: s, error } = await supabase
    .from("account_statements")
    .select("*")
    .eq("id", id)
    .single();
  if (error) throw error;
  const stmt = s as AccountStatement;
  const computed = await fetchAccountBalanceAsOf(stmt.account_id, stmt.as_of);
  const diff = Number(stmt.statement_balance) - computed;
  if (Math.abs(diff) > 0.005) {
    throw new Error("Cannot mark as matched: balance still differs");
  }
  const { error: uErr } = await supabase
    .from("account_statements")
    .update({ status: "matched", compensation_transaction_id: null })
    .eq("id", id);
  if (uErr) throw uErr;
}

async function ensureReconcileCategory(userId: string): Promise<string> {
  const { data: existing, error: selErr } = await supabase
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("name", RECONCILE_CATEGORY_NAME)
    .maybeSingle();
  if (selErr) throw selErr;
  if (existing?.id) return existing.id;
  const { data: ins, error: insErr } = await supabase
    .from("categories")
    .insert({ name: RECONCILE_CATEGORY_NAME, user_id: userId })
    .select("id")
    .single();
  if (insErr) throw insErr;
  return ins.id as string;
}

type CompensationTx = Pick<
  Transaction,
  | "occurred_on"
  | "amount"
  | "type"
  | "category_id"
  | "source_account_id"
  | "destination_account_id"
  | "destination_amount"
>;

/** How much a posted compensation moves the statement's computed balance. */
export function compensationEffect(
  tx: Omit<CompensationTx, "category_id">,
  stmt: Pick<AccountStatement, "account_id" | "as_of">,
): number {
  if (tx.occurred_on > stmt.as_of) return 0;
  let effect = 0;
  if (tx.source_account_id === stmt.account_id) {
    effect += tx.type === "income" ? Number(tx.amount) : -Number(tx.amount);
  }
  if (tx.type === "transfer" && tx.destination_account_id === stmt.account_id) {
    effect += Number(tx.destination_amount ?? tx.amount);
  }
  return effect;
}

/** The compensation a statement already has, if any. */
export async function fetchCompensation(txId: string): Promise<CompensationTx | null> {
  const { data, error } = await supabase
    .from("transactions")
    .select(
      "occurred_on, amount, type, category_id, source_account_id, destination_account_id, destination_amount",
    )
    .eq("id", txId)
    .maybeSingle();
  if (error) throw error;
  return data as CompensationTx | null;
}

/**
 * Books a statement's difference, into `categoryId` (a category or an open
 * scope) or, without one, into "Reconciliation adjustment". A compensation the
 * statement already has is replaced, so the new one covers its amount as well.
 */
export async function postCompensationForStatement(
  id: string,
  opts: { categoryId?: string | null } = {},
): Promise<{
  transaction_id: string | null;
  diff: number;
}> {
  const { data: s, error } = await supabase
    .from("account_statements")
    .select("*")
    .eq("id", id)
    .single();
  if (error) throw error;
  const stmt = s as AccountStatement;

  const { data: userRes } = await supabase.auth.getUser();
  const userId = userRes.user?.id;
  if (!userId) throw new Error("Not authenticated");

  const computed = await fetchAccountBalanceAsOf(stmt.account_id, stmt.as_of);
  const openDiff = Math.round((Number(stmt.statement_balance) - computed) * 100) / 100;
  if (Math.abs(openDiff) < 0.005) {
    // Nothing to compensate — mark matched instead.
    await supabase
      .from("account_statements")
      .update({ status: "matched", compensation_transaction_id: null })
      .eq("id", id);
    throw new Error("Balance already matches; marked as matched.");
  }

  const categoryId = opts.categoryId || (await ensureReconcileCategory(userId));

  // If there's an existing comp tx, delete it first (trigger will reopen, but
  // we're about to overwrite the row anyway). The computed balance still
  // included it, so what it covered is missing again once it is gone.
  let diff = openDiff;
  if (stmt.compensation_transaction_id) {
    const previous = await fetchCompensation(stmt.compensation_transaction_id);
    if (previous) diff = Math.round((openDiff + compensationEffect(previous, stmt)) * 100) / 100;
    const { error: dErr } = await supabase
      .from("transactions")
      .delete()
      .eq("id", stmt.compensation_transaction_id);
    if (dErr) throw dErr;
  }
  if (Math.abs(diff) < 0.005) {
    // Without the old compensation the balance is right: nothing left to book.
    const { error: mErr } = await supabase
      .from("account_statements")
      .update({ status: "matched", compensation_transaction_id: null })
      .eq("id", id);
    if (mErr) throw mErr;
    return { transaction_id: null, diff: 0 };
  }

  const type: TxType = diff > 0 ? "income" : "expense";
  const amount = Math.abs(diff);

  const { data: tx, error: txErr } = await supabase
    .from("transactions")
    .insert({
      occurred_on: stmt.as_of,
      amount,
      type,
      source_account_id: stmt.account_id,
      category_id: categoryId,
      description: "Reconciliation adjustment",
      user_id: userId,
    })
    .select("id")
    .single();
  if (txErr) throw txErr;

  const { error: uErr } = await supabase
    .from("account_statements")
    .update({
      status: "compensated",
      compensation_transaction_id: tx.id,
    })
    .eq("id", id);
  if (uErr) throw uErr;

  return { transaction_id: tx.id as string, diff };
}

export async function deleteAccountStatement(
  id: string,
  opts: { deleteCompensation?: boolean } = {},
): Promise<void> {
  if (opts.deleteCompensation) {
    const { data: s } = await supabase
      .from("account_statements")
      .select("compensation_transaction_id")
      .eq("id", id)
      .maybeSingle();
    const compId = (s as { compensation_transaction_id: string | null } | null)
      ?.compensation_transaction_id;
    if (compId) {
      await supabase.from("transactions").delete().eq("id", compId);
    }
  }
  const { error } = await supabase.from("account_statements").delete().eq("id", id);
  if (error) throw error;
}

// ───────── Scopes ─────────
// A "scope" is a normal category row with `is_scope = true`. The active scope
// is persisted in settings and auto-fills the category in /add.
// On close, the total of all transactions on this scope category is
// reallocated from the chosen funding category in one entry.

export interface Scope extends Category {
  is_scope: true;
}

export async function fetchScopes(): Promise<Category[]> {
  const { data, error } = await supabase
    .from("categories")
    .select("*")
    .eq("is_scope", true)
    .order("closed_at", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data || []) as Category[];
}

export async function fetchScopeTotal(scopeId: string): Promise<{ spent: number; count: number }> {
  const { data, error } = await supabase
    .from("transactions")
    .select("amount,base_amount,type")
    .eq("category_id", scopeId);
  if (error) throw error;
  const rows = (data || []) as { amount: number; base_amount: number | null; type: TxType }[];
  let spent = 0;
  for (const r of rows) {
    const a = baseAmount(r);
    spent += r.type === "income" ? -a : a;
  }
  return { spent: Math.round(spent * 100) / 100, count: rows.length };
}

export async function createScope(input: {
  name: string;
  funding_category_id: string | null;
  allocated_budget?: number;
  emoji?: string | null;
  color?: string | null;
}): Promise<Category> {
  const { data, error } = await supabase
    .from("categories")
    .insert({
      name: input.name,
      is_scope: true,
      // Scopes are savings envelopes: closing one books a reallocation
      // from the funding envelope, and both endpoints must be savings.
      rolls_over: true,
      funding_category_id: input.funding_category_id,
      allocated_budget: input.allocated_budget ?? 0,
      emoji: input.emoji ?? "🎯",
      color: input.color ?? null,
      sort_order: 9000,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data as Category;
}

export async function updateScope(
  id: string,
  patch: Partial<{
    name: string;
    funding_category_id: string | null;
    allocated_budget: number;
    emoji: string | null;
    color: string | null;
  }>,
): Promise<void> {
  const { error } = await supabase.from("categories").update(patch).eq("id", id);
  if (error) throw error;
}

/**
 * Close a scope: insert one reallocation from funding -> scope for the total
 * spent, then mark closed_at. Returns the reallocation id (for undo) and total.
 * If funding_category_id is null, only marks closed_at.
 */
/**
 * Close a scope: the database brings its balance to exactly 0 against its
 * funding envelope (one reallocation marked closes_scope) and sets closed_at.
 * Returns the reallocation id (for undo) and the amount it moved.
 */
export async function closeScope(
  scopeId: string,
  note?: string,
): Promise<{ reallocationId: string | null; total: number }> {
  const { data, error } = await supabase.rpc("close_scope", {
    p_scope_id: scopeId,
    p_note: note ?? null,
  });
  if (error) throw error;
  const row = (data ?? [])[0] as { reallocation_id: string | null; amount: number } | undefined;
  return { reallocationId: row?.reallocation_id ?? null, total: Number(row?.amount ?? 0) };
}

/**
 * Reopen a scope: clears closed_at and removes every reallocation that closed
 * it, so the next close settles once at the new total. The second argument is
 * kept for callers of the old undo; the database finds the reallocations itself.
 */
export async function reopenScope(scopeId: string, _reallocationId?: string | null): Promise<void> {
  const { error } = await supabase.rpc("reopen_scope", { p_scope_id: scopeId });
  if (error) throw error;
}

export async function deleteScope(scopeId: string): Promise<void> {
  const { error } = await supabase.from("categories").delete().eq("id", scopeId);
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Bulk operations (transactions list)
// ---------------------------------------------------------------------------

export type BulkResult = { updated: number; skipped: number; errors: string[] };

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Normalize a user-entered tag into the canonical form stored in notes. */
export function normalizeTagInput(raw: string): string {
  return raw.trim().replace(/^#+/, "").replace(/\s+/g, "-").toLowerCase();
}

/** Parse a free-text tag input ("#a, b c") into a list of canonical tags. */
export function parseTagInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,\s]+/)
        .map(normalizeTagInput)
        .filter((t) => t.length > 0 && /^[\p{L}\p{N}_-]+$/u.test(t)),
    ),
  );
}

export function noteHasTag(note: string, tag: string): boolean {
  const re = new RegExp(
    `(^|\\s)#${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_-])`,
    "iu",
  );
  return re.test(note);
}

/** Append `#tag` tokens that are not already present in the note text. */
export function addTagsToNote(note: string | null, tags: string[]): string {
  let out = (note ?? "").trimEnd();
  for (const tag of tags) {
    if (noteHasTag(out, tag)) continue;
    out = out.length > 0 ? `${out} #${tag}` : `#${tag}`;
  }
  return out;
}

/** Strip `#tag` tokens from note text, normalizing leftover whitespace. */
export function removeTagsFromNote(note: string | null, tags: string[]): string {
  let out = note ?? "";
  for (const tag of tags) {
    const re = new RegExp(
      `#${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_-])`,
      "giu",
    );
    out = out.replace(re, " ");
  }
  return out
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +\n/g, "\n")
    .trim();
}

/** Assign one category to many transactions. Transfers are skipped. */
export async function bulkSetCategory(
  txs: Transaction[],
  categoryId: string | null,
): Promise<BulkResult> {
  const targets = txs.filter((t) => t.type !== "transfer");
  const skipped = txs.length - targets.length;
  const errors: string[] = [];
  let updated = 0;
  for (const part of chunk(
    targets.map((t) => t.id),
    200,
  )) {
    const { error } = await supabase
      .from("transactions")
      .update({ category_id: categoryId })
      .in("id", part);
    if (error) errors.push(error.message);
    else updated += part.length;
  }
  return { updated, skipped, errors };
}

/**
 * Add tags to many transactions. Tags live as `#token`s inside the note text,
 * a database trigger re-indexes `transaction_tags` on write.
 */
export async function bulkAddTags(txs: Transaction[], tags: string[]): Promise<BulkResult> {
  const errors: string[] = [];
  let updated = 0;
  let skipped = 0;
  for (const t of txs) {
    const next = addTagsToNote(t.note ?? null, tags);
    if (next === (t.note ?? "")) {
      skipped++;
      continue;
    }
    const { error } = await supabase.from("transactions").update({ note: next }).eq("id", t.id);
    if (error) errors.push(`${t.description ?? t.id}: ${error.message}`);
    else updated++;
  }
  return { updated, skipped, errors };
}

/** Remove tags from many transactions by rewriting note text. */
export async function bulkRemoveTags(txs: Transaction[], tags: string[]): Promise<BulkResult> {
  const errors: string[] = [];
  let updated = 0;
  let skipped = 0;
  for (const t of txs) {
    const next = removeTagsFromNote(t.note ?? null, tags);
    if (next === (t.note ?? "")) {
      skipped++;
      continue;
    }
    const { error } = await supabase
      .from("transactions")
      .update({ note: next || null })
      .eq("id", t.id);
    if (error) errors.push(`${t.description ?? t.id}: ${error.message}`);
    else updated++;
  }
  return { updated, skipped, errors };
}

/** Delete many transactions (existing cascade triggers still apply). */
export async function bulkDeleteTransactions(ids: string[]): Promise<BulkResult> {
  const errors: string[] = [];
  let updated = 0;
  for (const part of chunk(ids, 200)) {
    const { error } = await supabase.from("transactions").delete().in("id", part);
    if (error) errors.push(error.message);
    else updated += part.length;
  }
  return { updated, skipped: 0, errors };
}

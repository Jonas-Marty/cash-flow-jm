import type { QueryClient } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

/**
 * Bookings on a foreign account carry a value in the main currency, stored when
 * they are saved (architecture §3.14). The rules live in the database; this file
 * fetches the day rates it cannot fetch itself, and wraps its functions.
 */

export type BaseSource = "exchange" | "average" | "linked" | "day" | "manual" | "missing";

/** What a booking counts for in budgets, scopes and statistics. */
export function baseAmount(t: { amount: number | string; base_amount?: number | string | null }) {
  return Number(t.base_amount ?? t.amount) || 0;
}

export interface BaseSuggestion {
  base: number | null;
  source: BaseSource | null;
  /** False while the account's older bookings still count 1:1. */
  converted: boolean;
}

/** One booking, or an account's opening balance (`transaction_id` null). */
export interface BaseProposal {
  transaction_id: string | null;
  account_id: string;
  occurred_on: string;
  currency_code: string;
  /** In the foreign currency. */
  amount: number;
  current_base: number | null;
  current_dest_base: number | null;
  current_source: BaseSource | null;
  /** Null for money bought with the main currency: what it cost is `dest_base`. */
  base: number | null;
  dest_base: number | null;
  source: BaseSource;
}

export interface BasePreviewRow {
  kind: "envelope" | "month" | "unallocated" | "scope" | "account";
  ref_id: string | null;
  month: string | null;
  before: number;
  after: number;
}

export interface ForeignAccount {
  account_id: string;
  currency_code: string;
  units: number;
  base_value: number;
  converted: boolean;
  missing: number;
}

/** Values typed on the review page, by transaction or account id. */
export type BaseOverrides = Record<string, number | null>;

/**
 * Splits a typed value over the lines of a split booking, by their amounts. The
 * last line takes what rounding leaves, so the lines add up to the value.
 */
export function splitBase(total: number, amounts: number[]): number[] {
  const sum = amounts.reduce((s, a) => s + a, 0);
  let doneAmount = 0;
  let doneValue = 0;
  return amounts.map((a) => {
    doneAmount += a;
    const upTo = Math.round((sum > 0 ? (total * doneAmount) / sum : 0) * 100) / 100;
    const own = Math.round((upTo - doneValue) * 100) / 100;
    doneValue = upTo;
    return own;
  });
}

// ------------------------------------------------------------------ day rates --

export interface RateNeed {
  currency: string;
  date: string;
}

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * The date ranges to ask for, per currency. Each starts nine days before the
 * first date, because weekends and holidays have no rate of their own, and spans
 * at most `maxDays`. Dates further apart than that get separate ranges.
 */
export function rateRanges(needs: RateNeed[], maxDays = 360) {
  const byCurrency = new Map<string, string[]>();
  for (const n of needs) {
    const list = byCurrency.get(n.currency) ?? [];
    list.push(n.date);
    byCurrency.set(n.currency, list);
  }
  const out: { currency: string; from: string; to: string }[] = [];
  for (const [currency, dates] of byCurrency) {
    dates.sort();
    let from: number | null = null;
    let to = 0;
    for (const d of dates) {
      const at = Date.parse(d);
      if (from != null && at - from <= maxDays * DAY) {
        to = at;
        continue;
      }
      if (from != null) out.push({ currency, from: iso(from), to: iso(to) });
      from = at - 9 * DAY;
      to = at;
    }
    if (from != null) out.push({ currency, from: iso(from), to: iso(to) });
  }
  return out;
}

/**
 * Fetches day rates (ECB, via Frankfurter) and stores them for the database.
 * Returns whether any arrived. A currency the ECB does not publish, or no
 * network, leaves the value a marked guess the user can overwrite.
 */
export async function loadDayRates(needs: RateNeed[], main: string): Promise<boolean> {
  const today = iso(Date.now());
  const rows = new Map<string, { currency_code: string; on_date: string; rate: number }>();
  for (const r of rateRanges(needs.map((n) => (n.date > today ? { ...n, date: today } : n)))) {
    try {
      const res = await fetch(
        `https://api.frankfurter.dev/v1/${r.from}..${r.to}?base=${encodeURIComponent(r.currency)}&symbols=${encodeURIComponent(main)}`,
      );
      if (!res.ok) continue;
      const json = (await res.json()) as {
        base?: string;
        rates?: Record<string, Record<string, number>>;
      };
      if (json.base !== r.currency) continue;
      for (const [on_date, rates] of Object.entries(json.rates ?? {})) {
        const rate = rates[main];
        if (rate > 0)
          rows.set(`${r.currency}:${on_date}`, { currency_code: r.currency, on_date, rate });
      }
    } catch {
      /* offline: the guess stays */
    }
  }
  if (rows.size === 0) return false;
  const { error } = await supabase
    .from("fx_day_rates")
    .upsert([...rows.values()], { onConflict: "user_id,currency_code,on_date" });
  if (error) throw error;
  return true;
}

// ------------------------------------------------------------------- database --

export async function fetchBaseSuggestion(a: {
  accountId: string;
  type: string;
  on: string;
  amount: number;
  currency: string;
  main: string;
  skipId?: string | null;
}): Promise<BaseSuggestion | null> {
  const ask = async () => {
    const { data, error } = await supabase.rpc("suggest_base_amount", {
      p_account_id: a.accountId,
      p_type: a.type,
      p_on: a.on,
      p_amount: a.amount,
      ...(a.skipId ? { p_skip: a.skipId } : {}),
    });
    if (error) throw error;
    return ((data ?? [])[0] as BaseSuggestion | undefined) ?? null;
  };
  const first = await ask();
  if (first?.source !== "missing") return first;
  return (await loadDayRates([{ currency: a.currency, date: a.on }], a.main)) ? ask() : first;
}

export async function fetchForeignAccounts(): Promise<ForeignAccount[]> {
  const { data, error } = await supabase.rpc("foreign_account_overview");
  if (error) throw error;
  return ((data ?? []) as ForeignAccount[]).map((r) => ({
    ...r,
    units: Number(r.units),
    base_value: Number(r.base_value),
  }));
}

async function propose(overrides: BaseOverrides): Promise<BaseProposal[]> {
  // PostgREST caps an answer at 1000 rows.
  const out: BaseProposal[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .rpc("propose_base_values", { p_overrides: overrides })
      .range(from, from + 999);
    if (error) throw error;
    const page = (data ?? []) as BaseProposal[];
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

const missingRates = (rows: BaseProposal[]): RateNeed[] =>
  rows
    .filter((p) => p.source === "missing")
    .map((p) => ({ currency: p.currency_code, date: p.occurred_on }));

/** The proposal, after fetching the day rates it lacks. */
export async function fetchBaseProposals(
  overrides: BaseOverrides,
  main: string,
): Promise<BaseProposal[]> {
  const rows = await propose(overrides);
  const needs = missingRates(rows);
  if (needs.length === 0 || !(await loadDayRates(needs, main))) return rows;
  return propose(overrides);
}

export async function fetchBasePreview(overrides: BaseOverrides): Promise<BasePreviewRow[]> {
  const { data, error } = await supabase.rpc("preview_base_values", { p_overrides: overrides });
  if (error) throw error;
  return ((data ?? []) as BasePreviewRow[]).map((r) => ({
    ...r,
    before: Number(r.before),
    after: Number(r.after),
  }));
}

export async function applyBaseValues(overrides: BaseOverrides): Promise<number> {
  const { data, error } = await supabase.rpc("apply_base_values", { p_overrides: overrides });
  if (error) throw error;
  return Number(data ?? 0);
}

/** Whether a proposal would change what is stored. */
export function changesValue(p: BaseProposal): boolean {
  const differs = (a: number | null, b: number | null) =>
    (a == null) !== (b == null) || Math.abs(Number(a ?? 0) - Number(b ?? 0)) >= 0.005;
  return differs(p.current_base, p.base) || differs(p.current_dest_base, p.dest_base);
}

const tried = new Set<string>();

/**
 * Bookings saved where no day rate was at hand (recurring entries, the API)
 * carry a guess. Fetches the rates and fills them in; each date is tried once
 * per page load. Bookings that already have a value are not touched.
 */
export async function fillMissingValues(accounts: ForeignAccount[], main: string, qc: QueryClient) {
  if (!accounts.some((a) => a.converted && a.missing > 0)) return;
  const needs = missingRates(await propose({})).filter(
    (n) => !tried.has(`${n.currency}:${n.date}`),
  );
  if (needs.length === 0) return;
  for (const n of needs) tried.add(`${n.currency}:${n.date}`);
  if (!(await loadDayRates(needs, main))) return;
  const { data, error } = await supabase.rpc("apply_base_values", {
    p_overrides: {},
    p_only_missing: true,
  });
  if (!error && Number(data ?? 0) > 0) await qc.invalidateQueries();
}

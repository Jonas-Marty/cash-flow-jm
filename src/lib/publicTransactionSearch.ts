/**
 * Pure helpers behind `GET /api/public/transactions` (search). Kept free of
 * database access so parameter parsing, split-group summing and amount
 * filtering can be unit-tested.
 */

export const MAX_RANGE_DAYS = 400;
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SearchParams = {
  from: string;
  to: string;
  /** Cents. */
  amount: number | null;
  amountMin: number | null;
  amountMax: number | null;
  q: string | null;
  accountIds: string[];
  limit: number;
};

export type ParseResult = { ok: true; params: SearchParams } | { ok: false; error: string };

function dayNumber(iso: string): number | null {
  if (!DATE_RE.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  const t = Date.UTC(y, m - 1, d);
  const dt = new Date(t);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return t / 86_400_000;
}

/** Amount in euros/francs → integer cents, or null when not a positive number. */
function parseAmount(raw: string | null, name: string): { cents: number | null; error?: string } {
  if (raw == null || raw.trim() === "") return { cents: null };
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0)
    return { cents: null, error: `${name} must be a positive number` };
  return { cents: Math.round(n * 100) };
}

export function parseSearchParams(sp: URLSearchParams): ParseResult {
  const from = sp.get("from");
  const to = sp.get("to");
  if (!from || !to) return { ok: false, error: "from and to are required (YYYY-MM-DD)" };
  const f = dayNumber(from);
  const t = dayNumber(to);
  if (f == null || t == null)
    return { ok: false, error: "from and to must be valid YYYY-MM-DD dates" };
  if (t < f) return { ok: false, error: "to must not be before from" };
  if (t - f + 1 > MAX_RANGE_DAYS) {
    return { ok: false, error: `Date range must not exceed ${MAX_RANGE_DAYS} days` };
  }

  const amount = parseAmount(sp.get("amount"), "amount");
  if (amount.error) return { ok: false, error: amount.error };
  const min = parseAmount(sp.get("amount_min"), "amount_min");
  if (min.error) return { ok: false, error: min.error };
  const max = parseAmount(sp.get("amount_max"), "amount_max");
  if (max.error) return { ok: false, error: max.error };
  if (min.cents != null && max.cents != null && min.cents > max.cents) {
    return { ok: false, error: "amount_min must not exceed amount_max" };
  }

  const accountIds: string[] = [];
  const rawAcc = sp.get("account_id");
  if (rawAcc) {
    for (const part of rawAcc.split(",")) {
      const id = part.trim();
      if (!id) continue;
      if (!UUID_RE.test(id))
        return { ok: false, error: "account_id must be comma-separated UUIDs" };
      accountIds.push(id);
    }
  }

  let limit = DEFAULT_LIMIT;
  const rawLimit = sp.get("limit");
  if (rawLimit != null && rawLimit !== "") {
    const l = Number(rawLimit);
    if (!Number.isInteger(l) || l < 1)
      return { ok: false, error: "limit must be a positive integer" };
    limit = Math.min(l, MAX_LIMIT);
  }

  const qRaw = sp.get("q")?.trim();
  return {
    ok: true,
    params: {
      from,
      to,
      amount: amount.cents,
      amountMin: min.cents,
      amountMax: max.cents,
      q: qRaw ? qRaw : null,
      accountIds,
      limit,
    },
  };
}

export type TxRow = {
  id: string;
  occurred_on: string;
  amount: number | string;
  type: string;
  source_account_id: string | null;
  destination_account_id: string | null;
  category_id: string | null;
  description: string | null;
  note: string | null;
  split_group_id: string | null;
  created_at: string;
};

export type Entry = {
  /** The leg that attachments of the whole group belong to. */
  anchor: TxRow;
  /** Every leg of a split group in a stable order; empty for a plain transaction. */
  legs: TxRow[];
  /** Sum of all legs, in cents. */
  cents: number;
};

/** Case-insensitive substring over description and note. */
export function matchesQuery(row: Pick<TxRow, "description" | "note">, q: string | null): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  return (
    (row.description ?? "").toLowerCase().includes(needle) ||
    (row.note ?? "").toLowerCase().includes(needle)
  );
}

/**
 * The leg attachments of a split group belong to: the first leg created (the
 * one the transaction form attaches draft files to), ties broken by id so the
 * choice is stable.
 */
export function pickAnchor(legs: TxRow[]): TxRow {
  return legs.reduce((best, r) => {
    if (r.created_at !== best.created_at) return r.created_at < best.created_at ? r : best;
    return r.id < best.id ? r : best;
  });
}

/**
 * Oldest leg first. Legs saved together share `created_at`, so ties go to the
 * larger amount, then the id: the order must not change between two calls.
 */
function compareLegs(a: TxRow, b: TxRow): number {
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
  const byAmount = Number(b.amount) - Number(a.amount);
  if (byAmount !== 0) return byAmount;
  return a.id < b.id ? -1 : 1;
}

/** One entry per split group (legs summed), one per plain transaction. */
export function groupEntries(rows: TxRow[]): Entry[] {
  const groups = new Map<string, TxRow[]>();
  const out: Entry[] = [];
  for (const r of rows) {
    if (!r.split_group_id) {
      out.push({ anchor: r, legs: [], cents: Math.round(Number(r.amount) * 100) });
      continue;
    }
    const g = groups.get(r.split_group_id);
    if (g) g.push(r);
    else groups.set(r.split_group_id, [r]);
  }
  for (const legs of groups.values()) {
    out.push({
      anchor: pickAnchor(legs),
      legs: [...legs].sort(compareLegs),
      cents: legs.reduce((s, l) => s + Math.round(Number(l.amount) * 100), 0),
    });
  }
  return out;
}

export function matchesAmountFilters(
  cents: number,
  p: Pick<SearchParams, "amount" | "amountMin" | "amountMax">,
): boolean {
  if (p.amount != null && cents !== p.amount) return false;
  if (p.amountMin != null && cents < p.amountMin) return false;
  if (p.amountMax != null && cents > p.amountMax) return false;
  return true;
}

/** Newest first. */
export function compareEntries(a: Entry, b: Entry): number {
  if (a.anchor.occurred_on !== b.anchor.occurred_on) {
    return a.anchor.occurred_on < b.anchor.occurred_on ? 1 : -1;
  }
  if (a.anchor.created_at !== b.anchor.created_at) {
    return a.anchor.created_at < b.anchor.created_at ? 1 : -1;
  }
  return a.anchor.id < b.anchor.id ? 1 : -1;
}

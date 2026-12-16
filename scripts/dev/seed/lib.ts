// Small, dependency-free helpers for the demo seed: a seeded random source,
// stable ids, calendar arithmetic on plain `yyyy-mm-dd` strings, and SQL literals.
import { createHash } from "node:crypto";

// ------------------------------------------------------------------ random --

/** mulberry32: tiny, fast, and identical on every platform for the same seed. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    /** Uniform in [min, max). */
    float: (min: number, max: number) => min + next() * (max - min),
    /** Uniform integer in [min, max]. */
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)],
    chance: (p: number) => next() < p,
  };
}
export type Rng = ReturnType<typeof rng>;

// --------------------------------------------------------------------- ids --

const NAMESPACE = Buffer.from("5f0b7a3e9c2d4e1fa8b6c3d2e1f0a9b8", "hex");

/**
 * RFC 4122 version 5 UUID of `name`. The same name always gives the same id, so
 * a reseed keeps `/edit/<id>` links in the docs working.
 */
export function uuid(name: string): string {
  const h = createHash("sha1").update(NAMESPACE).update(name).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

// ------------------------------------------------------------------- dates --

const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (d: Date) => d.toISOString().slice(0, 10);

export const isIsoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && toIso(toDate(s)) === s;

export function addDays(iso: string, n: number): string {
  const d = toDate(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return toIso(d);
}

/** First day of the month `offset` months from the month containing `iso`. */
export function monthStart(iso: string, offset = 0): string {
  const d = toDate(iso);
  return toIso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1)));
}

export function daysInMonth(iso: string): number {
  const d = toDate(iso);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
}

/** The given day of the month of `month`, clamped to the month's length. */
export function dayOf(month: string, day: number): string {
  return `${month.slice(0, 8)}${String(Math.min(day, daysInMonth(month))).padStart(2, "0")}`;
}

/** 0 = Sunday … 6 = Saturday. */
export const weekday = (iso: string) => toDate(iso).getUTCDay();
export const dayOfMonth = (iso: string) => toDate(iso).getUTCDate();
export const monthOfYear = (iso: string) => toDate(iso).getUTCMonth() + 1;

// --------------------------------------------------------------------- sql --

/** A value written verbatim, e.g. a function call. */
export class Raw {
  constructor(readonly sql: string) {}
}
export const raw = (sql: string) => new Raw(sql);

export type SqlValue = string | number | boolean | null | undefined | Raw;

export function lit(v: SqlValue): string {
  if (v === null || v === undefined) return "NULL";
  if (v instanceof Raw) return v.sql;
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error(`not a finite number: ${v}`);
    return String(v);
  }
  return `'${v.replace(/'/g, "''")}'`;
}

/** Money rounded to cents, as a number. */
export const r2 = (n: number) => Math.round(n * 100) / 100;

/** Multi-row INSERT. Columns are the union of the rows' keys; a row without one gets its DEFAULT. */
export function insert(table: string, rows: Record<string, SqlValue>[], chunk = 500): string {
  if (rows.length === 0) return "";
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += chunk) {
    const values = rows
      .slice(i, i + chunk)
      .map((r) => `  (${cols.map((c) => (c in r ? lit(r[c]) : "DEFAULT")).join(", ")})`)
      .join(",\n");
    out.push(`INSERT INTO ${table} (${cols.join(", ")}) VALUES\n${values};`);
  }
  return out.join("\n");
}

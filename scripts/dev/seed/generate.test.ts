import { describe, expect, it } from "vitest";
import { generate } from "./generate";
import { DEMO_USERS } from "./household";
import { addDays, dayOf, monthStart, uuid } from "./lib";

const TODAY = "2026-11-20";

describe("demo seed", () => {
  const { sql, counts } = generate({ today: TODAY });

  it("is deterministic for the same options", () => {
    expect(generate({ today: TODAY }).sql).toBe(sql);
  });

  it("changes with the seed and with the anchor day", () => {
    expect(generate({ today: TODAY, seed: 2 }).sql).not.toBe(sql);
    expect(generate({ today: "2026-11-21" }).sql).not.toBe(sql);
  });

  it("checks the environment before it writes anything", () => {
    const guard = sql.indexOf("app.environment");
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(sql.indexOf("DELETE"));
    expect(guard).toBeLessThan(sql.indexOf("INSERT"));
  });

  it("runs in one transaction and verifies the books before committing", () => {
    expect(sql.indexOf("BEGIN;")).toBeLessThan(sql.indexOf("app.environment"));
    expect(sql.lastIndexOf("envelope_reconciliation")).toBeLessThan(sql.lastIndexOf("COMMIT;"));
  });

  it("only ever deletes demo users", () => {
    expect(sql).toContain("WHERE email LIKE '%@demo.invalid'");
    expect(DEMO_USERS.every((u) => u.email.endsWith("@demo.invalid"))).toBe(true);
  });

  it("has a new user who owns nothing, for the walkthrough", () => {
    const id = uuid("user:new");
    const inserts = sql.split(/;\n/).filter((s) => s.includes(id) && /INSERT INTO/.test(s));
    expect(inserts.length).toBeGreaterThan(0);
    for (const s of inserts) expect(s).toMatch(/INSERT INTO auth\.(users|identities)/);
  });

  it("places no booked date after the anchor day", () => {
    const dates = [...sql.matchAll(/'(\d{4}-\d{2}-\d{2})'/g)].map((m) => m[1]);
    // Future dates on purpose: next month's decided budgets, the end of an
    // instalment plan that runs two more months, and two planned link dates.
    const allowed = new Set([
      monthStart(TODAY, 1),
      dayOf(monthStart(TODAY, 2), Number(addDays(TODAY, 4).slice(8))),
      addDays(TODAY, 12),
      addDays(TODAY, 42),
    ]);
    expect(dates.filter((d) => d > TODAY && !allowed.has(d))).toEqual([]);
    expect(dates.filter((d) => d < monthStart(TODAY, -18))).toEqual([]);
  });

  it("has realistic volume", () => {
    expect(counts.transactions).toBeGreaterThan(700);
    expect(counts.recurring_rules).toBeGreaterThanOrEqual(14);
    expect(counts.category_budgets).toBeGreaterThan(400);
    expect(generate({ today: TODAY, scale: 3 }).counts.transactions).toBeGreaterThan(
      counts.transactions * 2,
    );
  });

  it("covers every group kind × rolls_over combination", () => {
    // income/expense/savings group, each with and without rolls_over, plus ungrouped.
    for (const name of [
      "Lohn",
      "Bonus-Rücklage",
      "Miete",
      "Versicherungen",
      "Neues Velo",
      "Notreserve",
      "Diverses",
      "Steuern",
    ]) {
      expect(sql).toContain(`'${name}'`);
    }
  });

  it("drives the stateful features through the app's own functions", () => {
    for (const fn of [
      "public.set_reimbursement_links(",
      "public.apply_refund_links(",
      "public.apply_recurring_rule_backfill(",
      "pg_temp.seed_close_scope(",
      "public.process_recurring_rules(",
    ]) {
      expect(sql).toContain(fn);
    }
    expect(counts.pending_transactions).toBeGreaterThanOrEqual(20);
    expect(counts.ai_audit_logs).toBeGreaterThan(50);
  });

  it("has an open trip paid by franc cards and euro cash", () => {
    const scope = uuid("lea:scope:tuscany");
    const cash = uuid("lea:account:eurCash");
    const booked = sql
      .split("\n")
      .filter((l) => l.includes(`'${scope}'`) && l.includes("#toskana"));
    expect(booked).toHaveLength(8);
    expect(booked.filter((l) => l.includes(`'${cash}'`))).toHaveLength(4);
    expect(sql).not.toContain(`seed_close_scope('${scope}'`);
  });

  it("keeps ids stable across seeds", () => {
    expect(uuid("lea:account:ubs")).toBe(uuid("lea:account:ubs"));
    expect(generate({ today: TODAY, seed: 5 }).sql).toContain(uuid("lea:account:ubs"));
  });

  it("rejects bad options", () => {
    expect(() => generate({ today: "2026-02-30" })).toThrow();
    expect(() => generate({ today: TODAY, scale: 0 })).toThrow();
    expect(() => generate({ today: TODAY, months: 6 })).toThrow();
  });
});

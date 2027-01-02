import { beforeEach, describe, expect, it, vi } from "vitest";

/** Just enough of the client: reads answer from `tables`, updates are recorded. */
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  updates: [] as Record<string, unknown>[],
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      let rows = db.tables[table] ?? [];
      const q: Record<string, unknown> = {};
      for (const m of ["select", "gte", "order", "range", "not", "in", "limit"]) q[m] = () => q;
      q.eq = (col: string, v: unknown) => {
        if (col === "status") rows = rows.filter((r) => r.status === v);
        return q;
      };
      q.is = (col: string) => {
        rows = rows.filter((r) => r[col] == null);
        return q;
      };
      q.update = (v: Record<string, unknown>) => {
        db.updates.push(v);
        return q;
      };
      q.then = (ok: (v: unknown) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(ok);
      return q;
    },
  },
}));
const resolveEndpoint = vi.hoisted(() => vi.fn());
const callJsonModel = vi.hoisted(() => vi.fn());
vi.mock("./ai.server", () => ({ resolveEndpoint }));
vi.mock("./statements.server", () => ({ callJsonModel }));
vi.mock("./repaymentSuggest.server", () => ({ suggestPendingRepayments: async () => 0 }));

import { enrichPending } from "./pending.enrich.server";

const OUT = "22222222-2222-4222-8222-222222222222";
const TEXT = "CHF 7.20 BAECKEREI HUG AG LUZERN";

const booked = (id: string, description: string) => ({
  id,
  description,
  occurred_on: "2026-12-01",
  amount: 7.2,
  type: "expense",
  source_account_id: "acc",
  category_id: OUT,
  note: null,
});
const arrived = (id: string, tx: string) => ({
  id,
  status: "confirmed",
  description: "Znüni",
  external_info: TEXT,
  original: { description: "Kartenzahlung" },
  confirmed_transaction_id: tx,
});
const pending = (over: Record<string, unknown> = {}) => ({
  id: "new",
  status: "pending",
  description: "Kartenzahlung",
  external_info: "CHF 6.80 BAECKEREI HUG AG LUZERN",
  original: { description: "Kartenzahlung" },
  location_label: null,
  latitude: null,
  longitude: null,
  location_accuracy_m: null,
  type: "expense",
  amount: "6.80",
  occurred_on: "2026-12-29",
  source_account_id: "acc",
  suggested_at: null,
  ...over,
});

beforeEach(() => {
  db.updates = [];
  db.tables = {
    categories: [{ id: OUT, name: "Auswärts", group_id: null, rolls_over: false, archived: false }],
    accounts: [{ id: "acc", name: "Privatkonto", currency_code: "CHF", archived: false }],
  };
  resolveEndpoint
    .mockReset()
    .mockResolvedValue({ creds: {}, endpoint: { context_level: "compact" } });
  callJsonModel.mockReset();
});

describe("enrichPending", () => {
  it("answers from two confirmed rows with the same text, without the model", async () => {
    db.tables.transactions = [booked("t1", "Znüni"), booked("t2", "Znüni")];
    db.tables.pending_transactions = [pending(), arrived("a1", "t1"), arrived("a2", "t2")];
    const s = await enrichPending("u");
    expect(s).toMatchObject({ rows: 1, history: 1, ai: 0 });
    expect(callJsonModel).not.toHaveBeenCalled();
    expect(db.updates).toEqual([
      expect.objectContaining({ suggested_description: "Znüni", suggested_category_id: OUT }),
    ]);
  });

  it("shows the model one earlier booking of the same text, and stores its answer", async () => {
    db.tables.transactions = [booked("t1", "Znüni")];
    db.tables.pending_transactions = [pending(), arrived("a1", "t1")];
    callJsonModel.mockResolvedValue({
      suggestions: [{ pending_id: "r1", description: "ZNUENI", category: "c1", confidence: 0.9 }],
    });
    const s = await enrichPending("u");
    expect(callJsonModel.mock.calls[0][2]).toContain("- Znüni | 1 | c1 Auswärts");
    expect(callJsonModel.mock.calls[0][3]).toMatchObject({ logRequest: true });
    expect(s.ai).toBe(1);
    expect(db.updates.at(-1)).toMatchObject({
      suggested_description: "Znüni",
      suggested_category_id: OUT,
      suggestion_source: "ai",
    });
  });

  it("asks per account, and shows each only its own bookings", async () => {
    db.tables.transactions = [
      booked("t1", "Znüni"),
      { ...booked("t2", "Firmenessen"), source_account_id: "biz" },
    ];
    db.tables.pending_transactions = [
      pending(),
      pending({ id: "new2", source_account_id: "biz", external_info: "CHF 30.00 HIRSCHEN" }),
    ];
    callJsonModel.mockResolvedValue({ suggestions: [] });
    await enrichPending("u");
    const prompts = callJsonModel.mock.calls.map((c) => c[2] as string);
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain("Znüni");
    expect(prompts[0]).not.toContain("Firmenessen");
    expect(prompts[1]).toContain("Firmenessen");
    expect(prompts[1]).not.toContain("Znüni");
  });

  // One booking whose title is in the text: a hint, not an answer.
  const hinted = () => {
    db.tables.transactions = [booked("t1", "Baeckerei Hug")];
    resolveEndpoint.mockRejectedValue(new Error("offline"));
  };

  it("still offers the hint while the model is off, and leaves the row due", async () => {
    hinted();
    db.tables.pending_transactions = [pending()];
    const s = await enrichPending("u");
    expect(s).toMatchObject({ history: 1, ai_status: "unavailable" });
    expect(db.updates).toHaveLength(1);
    expect(db.updates[0]).toMatchObject({ suggested_description: "Baeckerei Hug" });
    expect(db.updates[0]).not.toHaveProperty("suggested_at");
  });

  it("does not replace an earlier answer with a hint when the model is off", async () => {
    hinted();
    db.tables.pending_transactions = [pending({ suggested_at: "2026-12-29T10:00:00Z" })];
    await enrichPending("u", { force: true });
    expect(db.updates).toEqual([]);
  });
});

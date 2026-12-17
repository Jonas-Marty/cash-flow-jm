import { describe, it, expect } from "vitest";
import { scoreDescriptions } from "./descriptionScoring";
import type { Transaction } from "./finance";

const NOW = new Date("2024-06-01T00:00:00Z").getTime();

function tx(over: Partial<Transaction>): Transaction {
  return {
    id: "t",
    type: "expense",
    amount: 0,
    occurred_on: "2024-06-01",
    source_account_id: null,
    destination_account_id: null,
    category_id: null,
    description: null,
    note: null,
    ...over,
  } as unknown as Transaction;
}

const names = (xs: { description: string }[]) => xs.map((x) => x.description);

describe("scoreDescriptions", () => {
  it("matches anywhere in the text, case ignored", () => {
    const rows = [tx({ description: "Migros Bern" }), tx({ description: "Coop" })];
    expect(names(scoreDescriptions(rows, "bern", {}, NOW))).toEqual(["Migros Bern"]);
  });

  it("puts a prefix match before a match in the middle", () => {
    const rows = [tx({ description: "Bäckerei Migros" }), tx({ description: "Migros" })];
    expect(names(scoreDescriptions(rows, "mig", {}, NOW))).toEqual(["Migros", "Bäckerei Migros"]);
  });

  it("ranks a description used with the form's account higher", () => {
    const rows = [
      tx({ description: "Coop", source_account_id: "cash" }),
      tx({ description: "Migros", source_account_id: "card" }),
    ];
    expect(names(scoreDescriptions(rows, "", { sourceAccountId: "card" }, NOW))[0]).toBe("Migros");
    expect(names(scoreDescriptions(rows, "", { sourceAccountId: "cash" }, NOW))[0]).toBe("Coop");
  });

  it("ranks a description used with the form's category higher", () => {
    const rows = [
      tx({ description: "Coop", category_id: "food" }),
      tx({ description: "Coop City", category_id: "household" }),
    ];
    expect(names(scoreDescriptions(rows, "coop", { categoryId: "household" }, NOW))[0]).toBe(
      "Coop City",
    );
  });

  it("does not hide descriptions used with another account or category", () => {
    const rows = [
      tx({ description: "Coop", source_account_id: "cash", category_id: "food" }),
      tx({ description: "Migros", source_account_id: "card", category_id: "fun" }),
    ];
    const out = scoreDescriptions(rows, "", { sourceAccountId: "card", categoryId: "fun" }, NOW);
    expect(names(out)).toEqual(["Migros", "Coop"]);
    expect(out[1].score).toBeCloseTo(1);
  });

  it("lets a match on both fields outweigh a slightly more frequent description", () => {
    const rows = [
      tx({ description: "Coop" }),
      tx({ description: "Coop" }),
      tx({ description: "Migros", source_account_id: "card", category_id: "food" }),
    ];
    expect(
      names(scoreDescriptions(rows, "", { sourceAccountId: "card", categoryId: "food" }, NOW))[0],
    ).toBe("Migros");
  });
});

describe("scoreDescriptions word search", () => {
  it("treats words as AND and quotes as a phrase", () => {
    const rows = [tx({ description: "Coop Bern" }), tx({ description: "Bern Coop" })];
    expect(names(scoreDescriptions(rows, "bern coop", {}, NOW)).sort()).toEqual([
      "Bern Coop",
      "Coop Bern",
    ]);
    expect(names(scoreDescriptions(rows, '"coop bern"', {}, NOW))).toEqual(["Coop Bern"]);
  });
});

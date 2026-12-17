import { describe, it, expect } from "vitest";
import { searchPastPlaces } from "./placeSearch";
import type { Transaction } from "./finance";

const NOW = new Date("2024-06-01T00:00:00Z").getTime();

function tx(over: Partial<Transaction>): Transaction {
  return {
    id: "t",
    type: "expense",
    amount: 0,
    occurred_on: "2024-06-01",
    description: null,
    latitude: null,
    longitude: null,
    location_label: null,
    ...over,
  } as unknown as Transaction;
}

const at = (lat: number, label: string | null, over: Partial<Transaction> = {}) =>
  tx({ latitude: lat, longitude: 8.5, location_label: label, ...over });

describe("searchPastPlaces", () => {
  it("needs two characters", () => {
    expect(searchPastPlaces([at(47, "Coop Bern")], "c", 4, NOW)).toEqual([]);
  });

  it("matches the label anywhere, case ignored, and skips rows without a place", () => {
    const rows = [at(47, "Bahnhof Bern"), at(46, "Zürich HB"), tx({ description: "Bern" })];
    const out = searchPastPlaces(rows, "BERN", 4, NOW);
    expect(out.map((p) => p.label)).toEqual(["Bahnhof Bern"]);
  });

  it("matches the transaction description when the label does not", () => {
    const out = searchPastPlaces([at(47, "Marktgasse 1", { description: "Coop" })], "coop", 4, NOW);
    expect(out).toHaveLength(1);
    expect(out[0].description).toBe("Coop");
  });

  it("merges pins of one place and counts them", () => {
    const rows = [at(47.00001, "Coop"), at(47.00002, "Coop"), at(46, "Coop City")];
    const out = searchPastPlaces(rows, "coop", 4, NOW);
    expect(out[0]).toMatchObject({ label: "Coop", count: 2 });
    expect(out[1]).toMatchObject({ label: "Coop City", count: 1 });
  });

  it("ranks prefix before middle matches and recent before old", () => {
    const rows = [
      at(45, "Bäckerei Coop"),
      at(46, "Coop Old", { occurred_on: "2023-01-01" }),
      at(47, "Coop New"),
    ];
    expect(searchPastPlaces(rows, "coop", 4, NOW).map((p) => p.label)).toEqual([
      "Coop New",
      "Bäckerei Coop",
      "Coop Old",
    ]);
  });

  it("returns at most the limit", () => {
    const rows = [1, 2, 3, 4, 5, 6].map((i) => at(40 + i, `Coop ${i}`));
    expect(searchPastPlaces(rows, "coop", 4, NOW)).toHaveLength(4);
  });
});

describe("searchPastPlaces word search", () => {
  it("matches words in any order, a quoted phrase only as written", () => {
    const rows = [at(47, "Bahnhofplatz, Bern", { description: "Coop" })];
    expect(searchPastPlaces(rows, "bern bahnhof", 4, NOW)).toHaveLength(1);
    expect(searchPastPlaces(rows, '"bern bahnhof"', 4, NOW)).toHaveLength(0);
  });
});

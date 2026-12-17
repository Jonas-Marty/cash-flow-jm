import { describe, it, expect } from "vitest";
import { matchQuality, searchTokens, tokenize } from "./searchQuery";

describe("tokenize", () => {
  it("splits words on spaces and drops a leading #", () => {
    expect(tokenize("  coop  #bern ")).toEqual(["coop", "bern"]);
  });

  it("keeps a quoted phrase as one token", () => {
    expect(tokenize('"Coop  Bern" bahnhof')).toEqual(["Coop Bern", "bahnhof"]);
  });

  it("runs a quote still open while typing to the end", () => {
    expect(tokenize('"coop be')).toEqual(["coop be"]);
  });

  it("ignores empty quotes", () => {
    expect(tokenize('"" coop')).toEqual(["coop"]);
  });
});

describe("matchQuality", () => {
  it("needs every word, in any order", () => {
    expect(matchQuality("Bern Coop", searchTokens("coop bern"))).toBe(1);
    expect(matchQuality("Coop Zürich", searchTokens("coop bern"))).toBe(0);
  });

  it("needs a quoted phrase as written", () => {
    expect(matchQuality("Coop Bern Bahnhof", searchTokens('"coop bern"'))).toBe(1.8);
    expect(matchQuality("Bern Coop", searchTokens('"coop bern"'))).toBe(0);
  });

  it("ignores extra spaces in the text for a phrase", () => {
    expect(matchQuality("Coop  Bern", searchTokens('"coop bern"'))).toBe(2.5);
  });

  it("ignores case and accents", () => {
    expect(matchQuality("Zürich HB", searchTokens("zurich"))).toBe(1.8);
  });

  it("rates exact over prefix over middle", () => {
    expect(matchQuality("Coop", searchTokens("coop"))).toBe(2.5);
    expect(matchQuality("Coop City", searchTokens("coop"))).toBe(1.8);
    expect(matchQuality("Mein Coop", searchTokens("coop"))).toBe(1);
  });
});

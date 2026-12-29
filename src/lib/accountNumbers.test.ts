import { describe, expect, it } from "vitest";
import {
  accountsForNumbers,
  cleanAccountNumber,
  cleanAccountNumbers,
  learnNumbers,
  numberHolder,
  sameAccountNumber,
} from "./accountNumbers";

// The IBAN is the published Swiss example, the card a test number.
const IBAN = "CH93 0076 2011 6238 5295 7";
const CARD = "4111 1111 1111 1111";

describe("cleanAccountNumber", () => {
  it("keeps only the first six and last four digits of a card", () => {
    expect(cleanAccountNumber(CARD)).toBe("4111 11XX XXXX 1111");
    expect(cleanAccountNumber("4111-1111-1111-1111")).toBe("4111 11XX XXXX 1111");
    // A misread digit breaks the check, but it is still printed like a card.
    expect(cleanAccountNumber("4111 1111 1111 1112")).toBe("4111 11XX XXXX 1112");
    expect(cleanAccountNumber("Karte 9111-1111-1111-1111")).toBe("9111 11XX XXXX 1111");
    for (const printed of [
      "4111\u00a01111\u00a01111\u00a01112",
      "4111  1111  1111  1112",
      "4111 1111 1111 1112 (Visa)",
      "4111 1111 1111 1112 / Karte 2",
    ]) {
      expect(cleanAccountNumber(printed)).toBe("4111 11XX XXXX 1112");
    }
    expect(cleanAccountNumber("4111 1111 XXXX 1111")).toBe("4111 11XX XXXX 1111");
  });

  it.each([
    ["1234 56XX XXXX 1234", "1234 56XX XXXX 1234"],
    ["1234 56xx xxxx 1234", "1234 56XX XXXX 1234"],
    ["123456******1234", "1234 56XX XXXX 1234"],
    ["endet auf XXXX XXXX XXXX 1234", "XXXX XXXX XXXX 1234"],
    ["**** 1234", "XXXX 1234"],
    ["ch9300762011623852957", IBAN],
    ["IBAN CH93 0076 2011 6238 5295 7", IBAN],
    ["  6090  000000 ", "6090 000000"],
  ])("writes %s as %s", (raw, clean) => {
    expect(cleanAccountNumber(raw)).toBe(clean);
  });

  it.each(["", "1234", "XXXX XXXX", "Visa"])("refuses %j, which identifies nothing", (raw) => {
    expect(cleanAccountNumber(raw)).toBeNull();
  });
});

describe("sameAccountNumber", () => {
  it.each([
    [IBAN, "CH9300762011623852957"],
    [IBAN, "1162.3852.957"],
    [IBAN, "011623852957"],
    ["1234 56XX XXXX 1234", "XXXX XXXX XXXX 1234"],
    ["1234 56XX XXXX 1234", "**** 1234"],
    ["6090000000", "6090 000 000"],
    ["6090000000", "Konto 6090000000"],
  ])("%s is %s", (a, b) => {
    expect(sameAccountNumber(a, b)).toBe(true);
    expect(sameAccountNumber(b, a)).toBe(true);
  });

  it.each([
    // Every card of one type starts with the same six digits.
    ["1234 56XX XXXX 1234", "1234 56XX XXXX 9876"],
    ["1234 56XX XXXX 1234", "6543 21XX XXXX 1234"],
    [IBAN, "XXXX XXXX XXXX 2957"],
    [IBAN, "76201"],
    ["6090000000", "6090000001"],
  ])("%s is not %s", (a, b) => {
    expect(sameAccountNumber(a, b)).toBe(false);
    expect(sameAccountNumber(b, a)).toBe(false);
  });
});

const account = (id: string, statement_numbers: string[], currency_code = "CHF") => ({
  id,
  statement_numbers,
  currency_code,
  archived: false,
});

describe("accountsForNumbers", () => {
  const chf = account("chf", [IBAN]);
  const eur = account("eur", [IBAN], "EUR");

  it("lets the currency decide between accounts sharing a number", () => {
    expect(accountsForNumbers([chf, eur], [IBAN], "EUR")).toEqual([eur]);
    expect(accountsForNumbers([chf, eur], [IBAN], null)).toEqual([chf, eur]);
  });

  it("does not offer an account in another currency, or an archived one", () => {
    expect(accountsForNumbers([chf], [IBAN], "EUR")).toEqual([]);
    expect(accountsForNumbers([{ ...chf, archived: true }], [IBAN], "CHF")).toEqual([]);
  });
});

describe("learnNumbers", () => {
  it("adds new numbers and leaves known ones alone", () => {
    const visa = account("visa", ["1234 56XX XXXX 1234"]);
    expect(learnNumbers([visa], "visa", ["XXXX 1234", "XXXX 5678"])).toEqual([
      { id: "visa", statement_numbers: ["1234 56XX XXXX 1234", "XXXX 5678"] },
    ]);
    expect(learnNumbers([visa], "visa", ["XXXX 1234"])).toEqual([]);
  });

  it("moves a number within a currency, but not from another currency", () => {
    const all = [account("a", [IBAN, "XXXX 1234"]), account("b", []), account("e", [IBAN], "EUR")];
    expect(learnNumbers(all, "b", [IBAN])).toEqual([
      { id: "a", statement_numbers: ["XXXX 1234"] },
      { id: "b", statement_numbers: [IBAN] },
    ]);
  });
});

it("numberHolder names the account a number is taken by", () => {
  const all = [account("a", [IBAN]), account("e", [IBAN], "EUR")];
  expect(numberHolder(all, { id: "b", currency_code: "CHF" }, IBAN)?.id).toBe("a");
  expect(numberHolder(all, { id: "a", currency_code: "CHF" }, IBAN)).toBeNull();
});

it("cleanAccountNumbers drops repeats and empty entries", () => {
  expect(cleanAccountNumbers([IBAN, "CH9300762011623852957", "", CARD])).toEqual([
    IBAN,
    "4111 11XX XXXX 1111",
  ]);
});

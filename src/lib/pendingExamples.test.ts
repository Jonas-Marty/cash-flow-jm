import { describe, expect, it } from "vitest";
import {
  arrivalText,
  buildPendingPrompt,
  inOwnSpelling,
  resolvePromptRefs,
  similarBookings,
  suggestFromArrivals,
  type ArrivedRow,
  type PastBooking,
} from "./pendingExamples";
import { parseModelSuggestions } from "./pendingSuggest";

const FOOD = "11111111-1111-4111-8111-111111111111";
const OUT = "22222222-2222-4222-8222-222222222222";
const TRAVEL = "33333333-3333-4333-8333-333333333333";

function past(description: string, over: Partial<PastBooking> = {}): PastBooking {
  return {
    description,
    category_id: FOOD,
    type: "expense",
    occurred_on: "2026-10-01",
    note: null,
    amount: 20,
    source_account_id: "acc",
    arrived: null,
    ...over,
  };
}

function row(external_info: string, over: Partial<ArrivedRow> = {}): ArrivedRow {
  const description = over.description ?? "Kartenzahlung";
  return {
    id: "row-1",
    arrived: arrivalText({ description, external_info }),
    description,
    external_info,
    location_label: null,
    latitude: null,
    longitude: null,
    location_accuracy_m: null,
    type: "expense",
    amount: 12.5,
    occurred_on: "2026-12-29",
    source_account_id: "acc",
    ...over,
  };
}

const card = (shop: string, amount: string, date = "28.12.2026") =>
  `Kartenzahlung\nCHF ${amount} ${date} ${shop} Karte XXXX4821`;

describe("arrivalText", () => {
  it("uses the title the row arrived with, not the one the user gave it", () => {
    expect(
      arrivalText({
        description: "Znüni",
        external_info: "x",
        original: { description: "Kartenzahlung" },
      }),
    ).toBe("Kartenzahlung\nx");
    // Arrived without a title: the user's own must not pass as the bank's.
    expect(
      arrivalText({ description: "Znüni", external_info: "x", original: { description: null } }),
    ).toBe("x");
  });
});

describe("suggestFromArrivals", () => {
  const hug = (amount: string, date: string, over: Partial<PastBooking> = {}) =>
    past("Znüni", {
      category_id: OUT,
      arrived: card("BAECKEREI HUG AG LUZERN", amount, date),
      note: "#büro",
      ...over,
    });

  it("gives the title the same text was booked under, whatever the amount and date", () => {
    const s = suggestFromArrivals(row(card("BAECKEREI HUG AG LUZERN", "6.80")), [
      hug("7.20", "01.12.2026"),
      hug("4.50", "02.11.2026", { note: "Gipfeli für alle #büro" }),
    ]);
    expect(s).toMatchObject({
      description: "Znüni",
      category_id: OUT,
      tags: ["büro"],
      note: null,
      matches: 2,
    });
  });

  it("stays silent when the same text was booked as different things", () => {
    const bare = (title: string) => past(title, { arrived: "Kartenzahlung\nCHF 9.90 bezahlt" });
    expect(
      suggestFromArrivals(row("CHF 12.50 bezahlt"), [
        bare("Migros"),
        bare("Migros"),
        bare("Kiosk"),
        bare("Coiffeur"),
      ]),
    ).toBeNull();
  });

  it("does not answer from a single booking, or with a category in dispute", () => {
    const r = row(card("BAECKEREI HUG AG LUZERN", "6.80"));
    expect(suggestFromArrivals(r, [hug("7.20", "01.12.2026")])).toBeNull();
    expect(
      suggestFromArrivals(r, [
        hug("7.20", "01.12.2026"),
        hug("7.20", "02.12.2026", { category_id: FOOD }),
      ]),
    ).toBeNull();
  });
});

describe("similarBookings", () => {
  const books = [
    ...Array.from({ length: 30 }, (_, i) =>
      past("Wocheneinkauf", {
        amount: 60 + i,
        arrived: card("MIGROS LUZERN BAHNHOF", `${60 + i}.00`),
      }),
    ),
    past("Znüni", {
      category_id: OUT,
      amount: 7.2,
      // Long outside the 30 days the model used to see.
      occurred_on: "2026-03-02",
      arrived: card("BAECKEREI HUG AG LUZERN", "7.20"),
    }),
    past("Halbtax", { category_id: TRAVEL, amount: 190 }),
    past("Bäckerei Schmid", { category_id: OUT, amount: 5 }),
  ];
  const titles = (r: ArrivedRow) =>
    similarBookings([r], books)
      .get(r.id)!
      .map((s) => s.booking.description);

  it("finds a booking from months ago by the text it arrived with", () => {
    expect(titles(row(card("BAECKEREI HUG AG ZUERICH", "6.80")))[0]).toBe("Znüni");
  });

  it("matches umlauts to the bank's spelling, for bookings typed by hand too", () => {
    expect(titles(row(card("BAECKEREI SCHMID", "9.10")))[0]).toBe("Bäckerei Schmid");
  });

  it("lists each title once, with how often it was used", () => {
    const found = similarBookings([row(card("MIGROS LUZERN BAHNHOF", "41.00"))], books).get(
      "row-1",
    )!;
    expect(found[0].booking.description).toBe("Wocheneinkauf");
    expect(found[0].times).toBe(30);
    expect(found.filter((s) => s.booking.description === "Wocheneinkauf")).toHaveLength(1);
  });

  it("only looks at the account the payment came in on", () => {
    const text = card("BAECKEREI HUG AG LUZERN", "6.80");
    expect(titles(row(text, { source_account_id: "other" }))).toEqual([]);
  });

  it("does not offer a booking that only shares the bank's boilerplate", () => {
    expect(titles(row(card("DECATHLON EMMEN", "333.00")))).toEqual([]);
  });

  it("uses place and amount when the text names nobody", () => {
    const here = { latitude: 47.05, longitude: 8.31, location_accuracy_m: 20 };
    const books2 = [
      past("Parkhaus", { amount: 4, ...here }),
      past("Kino", { amount: 19, latitude: 47.4, longitude: 8.5 }),
    ];
    const found = similarBookings([row("bezahlt", { amount: 4, ...here })], books2).get("row-1")!;
    expect(found.map((s) => s.booking.description)).toEqual(["Parkhaus"]);
  });
});

describe("inOwnSpelling", () => {
  const books = [
    past("Bäckerei Hug"),
    past("Coop-Pronto"),
    past("coop pronto"),
    past("SBB Ticket"),
  ];

  it("puts back capitals, umlauts and punctuation", () => {
    expect(inOwnSpelling("bäckerei hug", books)).toBe("Bäckerei Hug");
    expect(inOwnSpelling("BAECKEREI HUG", books)).toBe("Bäckerei Hug");
    expect(inOwnSpelling("sbb-ticket", books)).toBe("SBB Ticket");
  });

  it("takes the spelling used most, and the latest when used equally", () => {
    expect(inOwnSpelling("COOP PRONTO", books)).toBe("Coop-Pronto");
    // One typo, even the latest, does not become the spelling.
    expect(inOwnSpelling("migors", [past("migros"), past("Migros"), past("Migros")])).toBe(
      "migors",
    );
    expect(inOwnSpelling("migros", [past("migros"), past("Migros"), past("Migros")])).toBe(
      "Migros",
    );
  });

  it("leaves a new title alone", () => {
    expect(inOwnSpelling("Bäckerei Schmid", books)).toBe("Bäckerei Schmid");
  });
});

describe("buildPendingPrompt", () => {
  const here = { latitude: 47.050123, longitude: 8.309456, location_label: "Bäckerei Hug" };
  const books = [
    past("Znüni", {
      category_id: OUT,
      note: "Gipfeli #büro",
      amount: 7.2,
      arrived: card("BAECKEREI HUG AG LUZERN", "7.20"),
      ...here,
    }),
  ];
  const rows = [row(card("BAECKEREI HUG AG LUZERN", "6.80"), here)];
  const prompt = buildPendingPrompt({
    rows,
    past: books,
    similar: similarBookings(rows, books),
    categories: [
      { id: FOOD, name: "Lebensmittel", group: null, kind: null },
      { id: OUT, name: "Auswärts", group: "Essen", kind: "expense" },
    ],
    accountName: () => "Privatkonto",
    currencyCode: "CHF",
    titleLimit: 100,
    places: "",
    nearRefs: new Map(),
  });

  it("shows the past booking with its title, category, tags and arrival text", () => {
    const line = prompt.text.split("\n").find((l) => l.startsWith("- Znüni"))!;
    expect(line).toContain("c2 Auswärts");
    expect(line).toContain("tags: büro");
    expect(line).toContain("note: Gipfeli");
    expect(line).toContain("arrived as: Kartenzahlung");
  });

  it("sends no ids and no coordinates", () => {
    expect(prompt.text).not.toContain(OUT);
    expect(prompt.text).not.toContain("row-1");
    expect(prompt.text).not.toMatch(/47\.05|8\.309/);
  });

  it("leaves account, card and reference numbers out, and keeps the rest", () => {
    const r = row(
      "CHF 1250.00 28.12.2026 IKEA 6023 ROTHENBURG IBAN AT61 1904 3002 3457 3201 COOP Karte XXXX4821 Ref 210000000003139471430009017",
    );
    const text = buildPendingPrompt({
      rows: [r],
      past: [],
      similar: new Map(),
      categories: [],
      accountName: () => "-",
      currencyCode: "CHF",
      titleLimit: 1,
      places: "",
      nearRefs: new Map(),
    }).text;
    expect(text).toContain(
      "CHF 1250.00 28.12.2026 IKEA 6023 ROTHENBURG IBAN [iban] COOP Karte [card] Ref [number]",
    );
  });

  it("turns the refs of an answer back into ids, and drops unknown ones", () => {
    const parse = (category: string) =>
      parseModelSuggestions(
        resolvePromptRefs(
          { suggestions: [{ pending_id: "r1", description: "Znüni", category, confidence: 0.9 }] },
          prompt,
        ),
        new Set(["row-1"]),
        new Set([FOOD, OUT]),
      ).get("row-1");
    expect(parse("c2")?.category_id).toBe(OUT);
    expect(parse("c2 Auswärts")?.category_id).toBe(OUT);
    expect(parse("c9")?.category_id).toBeNull();
    expect(resolvePromptRefs(null, prompt)).toBeNull();
  });
});

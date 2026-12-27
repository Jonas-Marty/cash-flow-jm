// The demo household: a made-up person in Zurich whose books exercise the app's
// features. Every date is an offset from `today`, so the data never goes stale,
// and every random choice comes from one seeded source, so the same options give
// the same SQL.
//
// Rows are inserted directly where nothing but the row itself is at stake
// (accounts, envelopes, budgets, everyday spending). Anything with rules attached
// is left to the app's own database functions: recurring rules are posted by
// `process_recurring_rules` and a history helper that mirrors
// `apply_recurring_rule_backfill`, and transfer differences by their trigger.
import {
  addDays,
  dayOf,
  dayOfMonth,
  insert,
  monthOfYear,
  monthStart,
  r2,
  raw,
  rng,
  uuid,
  weekday,
  type Rng,
  type SqlValue,
} from "./lib";

export interface SeedOptions {
  /** The anchor day, `yyyy-mm-dd`. Everything is placed relative to it. */
  today: string;
  /** Seed of the random source. */
  seed: number;
  /** Multiplier for everyday spending (performance tests). */
  scale: number;
  /** Months of history before the current month. */
  months: number;
}

export const DEFAULT_OPTIONS: Omit<SeedOptions, "today"> = { seed: 1, scale: 1, months: 18 };

export interface DemoUser {
  key: string;
  email: string;
  name: string;
  admin: boolean;
}

/** Order matters: the first user created on an empty instance becomes admin. */
export const DEMO_USERS: DemoUser[] = [
  { key: "admin", email: "admin@demo.invalid", name: "Demo Admin", admin: true },
  { key: "lea", email: "lea@demo.invalid", name: "Lea Muster", admin: false },
  { key: "max", email: "max@demo.invalid", name: "Max Beispiel", admin: false },
  // Owns nothing, for the first-start walkthrough.
  { key: "new", email: "neu@demo.invalid", name: "Neu Muster", admin: false },
];

export const userId = (key: string) => uuid(`user:${key}`);

type Row = Record<string, SqlValue>;

/** Collects statements and counts rows per table for the summary. */
class Out {
  readonly parts: string[] = [];
  readonly counts: Record<string, number> = {};
  sql(s: string) {
    if (s) this.parts.push(s);
  }
  rows(table: string, rows: Row[]) {
    this.counts[table] = (this.counts[table] ?? 0) + rows.length;
    this.sql(insert(`public.${table}`, rows));
  }
}

const asUser = (key: string) =>
  `SELECT set_config('request.jwt.claims', '${JSON.stringify({ sub: userId(key), role: "authenticated" })}', true);`;

// ================================================================= Lea Muster =

interface Envelope {
  key: string;
  name: string;
  group: string | null;
  budget: number;
  rolls?: boolean;
  emoji?: string;
  opening?: number;
  archived?: boolean;
}

const GROUPS = [
  { key: "income", name: "Einnahmen", kind: "income" },
  { key: "fixed", name: "Fixkosten", kind: "expense" },
  { key: "daily", name: "Alltag", kind: "expense" },
  { key: "saving", name: "Sparen", kind: "savings" },
] as const;

// Covers every row of architecture.md §3.3's combination table.
const ENVELOPES: Envelope[] = [
  { key: "salary", name: "Lohn", group: "income", budget: 6850, emoji: "💼" },
  { key: "side", name: "Nebenverdienst", group: "income", budget: 200, emoji: "📚" },
  // income + rolls_over: "set aside part of the salary" (badge in Settings)
  {
    key: "bonusReserve",
    name: "Bonus-Rücklage",
    group: "income",
    budget: 100,
    rolls: true,
    emoji: "🪙",
  },
  { key: "rent", name: "Miete", group: "fixed", budget: 1200, emoji: "🏠" },
  { key: "health", name: "Krankenkasse", group: "fixed", budget: 421, emoji: "🩺" },
  { key: "phone", name: "Handy & Internet", group: "fixed", budget: 65, emoji: "📱" },
  { key: "power", name: "Strom", group: "fixed", budget: 47, emoji: "⚡" },
  // expense group + rolls_over: saving up for bills inside a spending group
  {
    key: "insurance",
    name: "Versicherungen",
    group: "fixed",
    budget: 58,
    rolls: true,
    emoji: "🛡️",
    opening: 100,
  },
  {
    key: "ga",
    name: "Bahnabo GA",
    group: "fixed",
    budget: 322,
    rolls: true,
    emoji: "🚆",
    opening: 1300,
  },
  { key: "groceries", name: "Lebensmittel", group: "daily", budget: 700, emoji: "🛒" },
  { key: "restaurants", name: "Restaurants", group: "daily", budget: 280, emoji: "🍽️" },
  { key: "transport", name: "Mobilität", group: "daily", budget: 60, emoji: "🚲" },
  { key: "leisure", name: "Freizeit", group: "daily", budget: 220, emoji: "🎭" },
  { key: "household", name: "Haushalt", group: "daily", budget: 90, emoji: "🧽" },
  { key: "clothes", name: "Kleider", group: "daily", budget: 120, emoji: "👕" },
  {
    key: "magazines",
    name: "Zeitschriften",
    group: "daily",
    budget: 20,
    emoji: "📰",
    archived: true,
  },
  {
    key: "emergency",
    name: "Notreserve",
    group: "saving",
    budget: 1800,
    rolls: true,
    emoji: "🧯",
    opening: 9000,
  },
  {
    key: "holidays",
    name: "Ferien",
    group: "saving",
    budget: 450,
    rolls: true,
    emoji: "🏖️",
    opening: 1200,
  },
  {
    key: "gifts",
    name: "Geschenke",
    group: "saving",
    budget: 60,
    rolls: true,
    emoji: "🎁",
    opening: 150,
  },
  // savings group without rolls_over: behaves as a monthly expense (badge)
  { key: "bike", name: "Neues Velo", group: "saving", budget: 100, emoji: "🚴" },
  // ungrouped, both flavours
  { key: "misc", name: "Diverses", group: null, budget: 30 },
  {
    key: "taxes",
    name: "Steuern",
    group: null,
    budget: 600,
    rolls: true,
    emoji: "🧾",
    opening: 1500,
  },
];

interface Account {
  key: string;
  name: string;
  type: "asset" | "liability";
  currency: "CHF" | "EUR" | "USD";
  opening: number;
  emoji?: string;
  pinned?: boolean;
  archived?: boolean;
}

const ACCOUNTS: Account[] = [
  {
    key: "ubs",
    name: "UBS Privatkonto",
    type: "asset",
    currency: "CHF",
    opening: 4200,
    emoji: "🏦",
    pinned: true,
  },
  {
    key: "visa",
    name: "Visa Karte",
    type: "liability",
    currency: "CHF",
    opening: 0,
    emoji: "💳",
    pinned: true,
  },
  {
    key: "savings",
    name: "Sparkonto",
    type: "asset",
    currency: "CHF",
    opening: 18500,
    emoji: "🐖",
  },
  { key: "cash", name: "Bargeld", type: "asset", currency: "CHF", opening: 150, emoji: "💵" },
  // Its opening balance has no value in francs, so the app has not converted its
  // bookings: /currencies has something to review, as after the upgrade.
  { key: "eur", name: "Revolut EUR", type: "asset", currency: "EUR", opening: 320, emoji: "💶" },
  {
    key: "eurCash",
    name: "Bargeld EUR",
    type: "asset",
    currency: "EUR",
    opening: 0,
    emoji: "💶",
  },
  { key: "usd", name: "Wise USD", type: "asset", currency: "USD", opening: 0, emoji: "💲" },
  {
    key: "giftcard",
    name: "Coop Geschenkkarte",
    type: "asset",
    currency: "CHF",
    opening: 0,
    emoji: "🎟️",
  },
  {
    key: "postfinance",
    name: "Altes Postkonto",
    type: "asset",
    currency: "CHF",
    opening: 0,
    archived: true,
  },
];

const SYMBOL = { CHF: "CHF", EUR: "€", USD: "$" } as const;

export const PLACES = [
  { label: "Migros Zürich HB", lat: 47.377917, lon: 8.540354 },
  { label: "Coop Bahnhofbrücke", lat: 47.376512, lon: 8.542488 },
  { label: "Migros Limmatplatz", lat: 47.384601, lon: 8.531046 },
  { label: "Denner Langstrasse", lat: 47.379321, lon: 8.527219 },
];

interface Holiday {
  offset: number; // months before the current one
  startDay: number;
  days: number;
  account: "eur" | "usd";
  rate: number; // units of foreign currency per CHF
  load: number; // CHF moved before leaving
  tag: string;
  where: string[];
}

const HOLIDAYS: Holiday[] = [
  {
    offset: -15,
    startDay: 8,
    days: 9,
    account: "eur",
    rate: 1.06,
    load: 1400,
    tag: "#italien",
    where: ["Trattoria da Gino", "Coop Italia", "Museo Uffizi", "Gelateria Vivoli", "Trenitalia"],
  },
  {
    offset: -9,
    startDay: 14,
    days: 7,
    account: "usd",
    rate: 1.24,
    load: 1800,
    tag: "#newyork",
    where: ["Joe's Pizza", "Whole Foods", "MoMA", "MTA MetroCard", "Strand Books"],
  },
  {
    offset: -3,
    startDay: 3,
    days: 7,
    account: "eur",
    rate: 1.07,
    load: 1200,
    tag: "#spanien",
    where: ["Mercadona", "Bar Pinotxo", "Sagrada Família", "Renfe", "La Boqueria"],
  },
];

export function buildLea(o: SeedOptions, out: Out) {
  const R = rng(o.seed);
  const uid = userId("lea");
  const id = (k: string) => uuid(`lea:${k}`);
  const acc = (k: string) => id(`account:${k}`);
  const env = (k: string) => id(`envelope:${k}`);
  const first = monthStart(o.today, -o.months);
  const current = monthStart(o.today);

  out.sql(asUser("lea"));

  // ---------------------------------------------------------------- accounts
  out.rows(
    "accounts",
    ACCOUNTS.map((a, i) => ({
      id: acc(a.key),
      user_id: uid,
      name: a.name,
      type: a.type,
      opening_balance: a.opening,
      currency_code: a.currency,
      currency_symbol: SYMBOL[a.currency],
      emoji: a.emoji ?? null,
      pinned: a.pinned ?? false,
      pin_order: a.pinned ? i : null,
      archived: a.archived ?? false,
    })),
  );

  // --------------------------------------------------------------- envelopes
  out.rows(
    "category_groups",
    GROUPS.map((g, i) => ({
      id: id(`group:${g.key}`),
      user_id: uid,
      name: g.name,
      kind: g.kind,
      sort_order: i,
    })),
  );
  out.rows(
    "categories",
    ENVELOPES.map((e, i) => ({
      id: env(e.key),
      user_id: uid,
      name: e.name,
      group_id: e.group ? id(`group:${e.group}`) : null,
      allocated_budget: e.budget,
      rolls_over: e.rolls ?? false,
      opening_balance: e.opening ?? 0,
      emoji: e.emoji ?? null,
      sort_order: i,
      archived: e.archived ?? false,
      pinned: ["groceries", "restaurants"].includes(e.key),
      pin_order: e.key === "groceries" ? 0 : e.key === "restaurants" ? 1 : null,
    })),
  );
  // Sweep targets at all three levels; the trigger wants the target to exist.
  out.sql(`UPDATE public.category_groups SET sweep_target_category_id = '${env("emergency")}' WHERE id = '${id("group:fixed")}';
UPDATE public.categories SET sweep_target_category_id = '${env("holidays")}' WHERE id = '${env("clothes")}';
UPDATE public.settings SET default_sweep_category_id = '${env("emergency")}', capture_location = true,
       net_worth_show_converted = true, language = 'de', format_locale = 'de'
 WHERE user_id = '${uid}';`);

  // ----------------------------------------------------------------- budgets
  const budgets: Row[] = [];
  for (let m = -o.months; m <= 0; m++) {
    const month = monthStart(o.today, m);
    for (const e of ENVELOPES) {
      let amount = e.budget;
      if (e.key === "groceries" && m < -6) amount = 650; // raised with "forward" six months ago
      if (e.key === "clothes" && m === -4) amount = 250; // a one-month correction (winter coat)
      budgets.push({ category_id: env(e.key), month, amount });
    }
  }
  // Next month is decided for two envelopes only; the rest stays undecided.
  for (const k of ["rent", "groceries"]) {
    budgets.push({
      category_id: env(k),
      month: monthStart(o.today, 1),
      amount: ENVELOPES.find((e) => e.key === k)!.budget,
    });
  }
  out.rows("category_budgets", budgets);

  // ------------------------------------------------------------ transactions
  const tx: Row[] = [];
  const cardByMonth = new Map<string, number>();
  let n = 0;
  const add = (t: {
    on: string;
    amount: number;
    type: "expense" | "income" | "transfer";
    from: string;
    to?: string;
    toAmount?: number;
    cat?: string;
    desc: string;
    note?: string;
    split?: string;
    place?: (typeof PLACES)[number];
    diffCat?: string;
  }) => {
    if (t.on > o.today) return;
    const amount = r2(t.amount);
    if (t.from === "visa" && t.type === "expense") {
      const m = monthStart(t.on);
      cardByMonth.set(m, r2((cardByMonth.get(m) ?? 0) + amount));
    }
    tx.push({
      id: id(`tx:${n++}`),
      user_id: uid,
      occurred_on: t.on,
      amount,
      type: t.type,
      source_account_id: acc(t.from),
      destination_account_id: t.to ? acc(t.to) : null,
      destination_amount: t.toAmount ?? null,
      category_id: t.cat ? env(t.cat) : null,
      description: t.desc,
      note: t.note ?? null,
      split_group_id: t.split ?? null,
      difference_category_id: t.diffCat ? env(t.diffCat) : null,
      latitude: t.place?.lat ?? null,
      longitude: t.place?.lon ?? null,
      location_label: t.place?.label ?? null,
      location_accuracy_m: t.place ? R.int(8, 35) : null,
      location_source: t.place ? "device" : null,
    });
  };

  const holidayOn = (day: string) =>
    HOLIDAYS.find((h) => {
      const start = dayOf(monthStart(o.today, h.offset), h.startDay);
      return day >= start && day < addDays(start, h.days);
    });

  let cash = ACCOUNTS.find((a) => a.key === "cash")!.opening;
  for (let day = first; day <= o.today; day = addDays(day, 1)) {
    const dow = weekday(day);
    const weekend = dow === 0 || dow === 6;
    const recent = day >= addDays(o.today, -90);
    const away = holidayOn(day);
    const dom = dayOfMonth(day);

    if (dom % 7 === 3 && cash < 60) {
      add({ on: day, amount: 200, type: "transfer", from: "ubs", to: "cash", desc: "Bancomat" });
      cash += 200;
    }
    if (dom === 7)
      add({
        on: day,
        amount: 12.95,
        type: "expense",
        from: "visa",
        cat: "leisure",
        desc: "Spotify",
      });

    for (let k = 0; k < o.scale; k++) {
      if (away) break;
      if (R.chance(weekend ? 0.65 : 0.45)) {
        const shop = R.pick(["Migros", "Coop", "Denner", "Aldi", "Lidl", "Volg"]);
        const place =
          recent && R.chance(0.4) ? PLACES.find((p) => p.label.startsWith(shop)) : undefined;
        add({
          on: day,
          amount: weekend ? R.float(45, 160) : R.float(9, 70),
          type: "expense",
          from: R.chance(0.65) ? "visa" : "ubs",
          cat: "groceries",
          desc: shop,
          place,
        });
      }
      if (R.chance(dow === 5 || dow === 6 ? 0.45 : 0.2)) {
        const lunch = !weekend && R.chance(0.6);
        add({
          on: day,
          amount: lunch ? R.float(16, 28) : R.float(35, 120),
          type: "expense",
          from: "visa",
          cat: "restaurants",
          desc: lunch
            ? R.pick(["Tibits", "Hiltl", "Kantine", "Nooch"])
            : R.pick(["Zeughauskeller", "Rosso", "Bebe", "Les Halles"]),
          note: lunch && R.chance(0.3) ? "#mittag" : undefined,
        });
      }
      if (R.chance(0.15)) {
        add({
          on: day,
          amount: R.float(3, 24),
          type: "expense",
          from: "visa",
          cat: "transport",
          desc: R.pick(["SBB Billett", "ZVV", "PubliBike"]),
        });
      }
      if (R.chance(0.1)) {
        add({
          on: day,
          amount: R.float(15, 90),
          type: "expense",
          from: "visa",
          cat: "leisure",
          desc: R.pick(["Kino Arthouse", "Hallenbad City", "Orell Füssli", "Tonhalle"]),
        });
      }
      if (R.chance(0.07)) {
        add({
          on: day,
          amount: R.float(10, 120),
          type: "expense",
          from: "visa",
          cat: "household",
          desc: R.pick(["IKEA", "Jumbo", "Do it + Garden"]),
        });
      }
      if (R.chance(0.045)) {
        add({
          on: day,
          amount: R.float(30, 160),
          type: "expense",
          from: "visa",
          cat: "clothes",
          desc: R.pick(["Zalando", "H&M", "Uniqlo", "Globus"]),
        });
      }
      if (R.chance(0.15) && cash > 30) {
        const amount = r2(Math.min(cash - 5, R.float(3, 25)));
        cash -= amount;
        add({
          on: day,
          amount,
          type: "expense",
          from: "cash",
          cat: R.chance(0.6) ? "groceries" : "restaurants",
          desc: R.pick(["Bäckerei Kleiner", "Wochenmarkt", "Kiosk", "Café Schober"]),
          note: R.chance(0.2) ? "#znüni" : undefined,
        });
      }
    }

    // A split purchase about twice a month: food and household goods on one receipt.
    if (!away && dom % 14 === 6) {
      const group = id(`split:${day}`);
      add({
        on: day,
        amount: R.float(40, 90),
        type: "expense",
        from: "visa",
        cat: "groceries",
        desc: "Migros Wocheneinkauf",
        split: group,
      });
      add({
        on: day,
        amount: R.float(12, 35),
        type: "expense",
        from: "visa",
        cat: "household",
        desc: "Migros Wocheneinkauf",
        split: group,
        note: "Putzmittel",
      });
    }

    // Side income, irregular: the income envelope's variance.
    if (dom === 18 && R.chance(0.55)) {
      add({
        on: day,
        amount: R.float(150, 600),
        type: "income",
        from: "ubs",
        cat: "side",
        desc: "Nachhilfe",
        note: "#nachhilfe",
      });
    }

    // 13th salary in December: income above plan.
    if (monthOfYear(day) === 12 && dom === 20) {
      add({
        on: day,
        amount: 6850,
        type: "income",
        from: "ubs",
        cat: "salary",
        desc: "13. Monatslohn",
      });
    }
  }

  // Holidays: load the foreign account, book the flight on the card, spend abroad.
  for (const h of HOLIDAYS) {
    if (-h.offset > o.months) continue;
    const start = dayOf(monthStart(o.today, h.offset), h.startDay);
    const foreign = r2(h.load * h.rate);
    add({
      on: addDays(start, -40),
      amount: R.float(380, 820),
      type: "expense",
      from: "visa",
      cat: "holidays",
      desc: R.pick(["Swiss", "easyJet", "Edelweiss"]),
      note: `#ferien ${h.tag}`,
    });
    add({
      on: addDays(start, -3),
      amount: h.load,
      type: "transfer",
      from: "ubs",
      to: h.account,
      toAmount: foreign,
      desc: `Ferienkasse ${h.account.toUpperCase()}`,
    });
    let left = foreign;
    for (let d = 0; d < h.days; d++) {
      for (let k = 0; k < 4; k++) {
        const amount = r2(R.float(12, 150));
        if (left - amount < foreign * 0.08) break;
        left -= amount;
        add({
          on: addDays(start, d),
          amount,
          type: "expense",
          from: h.account,
          cat: "holidays",
          desc: R.pick(h.where),
          note: `#ferien ${h.tag}`,
        });
      }
    }
  }

  // Gift card bought at a discount: a transfer whose difference goes to an envelope.
  const giftDay = dayOf(monthStart(o.today, -6), 4);
  add({
    on: giftDay,
    amount: 480,
    type: "transfer",
    from: "ubs",
    to: "giftcard",
    toAmount: 500,
    diffCat: "emergency",
    desc: "Coop Geschenkkarten (4 % Rabatt)",
    note: "#giftcard-load",
  });
  let card = 500;
  for (let i = 0; i < 9; i++) {
    const amount = r2(Math.min(card, R.float(25, 70)));
    if (amount <= 0) break;
    card -= amount;
    add({
      on: addDays(giftDay, 3 + i * 9),
      amount,
      type: "expense",
      from: "giftcard",
      cat: "groceries",
      desc: "Coop",
      note: "#giftcard",
    });
  }

  // One-offs.
  add({
    on: dayOf(monthStart(o.today, -11), 14),
    amount: 3240,
    type: "expense",
    from: "ubs",
    cat: "taxes",
    desc: "Steueramt Zürich Schlussrechnung",
  });
  add({
    on: dayOf(monthStart(o.today, -7), 9),
    amount: 1180,
    type: "expense",
    from: "visa",
    cat: "bike",
    desc: "Velo Lade",
    note: "#velo",
  });
  add({
    on: dayOf(monthStart(o.today, -2), 21),
    amount: 89,
    type: "expense",
    from: "visa",
    cat: "gifts",
    desc: "Manor",
    note: "#geschenk Geburtstag Nina",
  });
  add({
    on: dayOf(monthStart(o.today, -1), 9),
    amount: 4.5,
    type: "expense",
    from: "ubs",
    desc: "Gebühr Auslandzahlung",
  });
  // The archived envelope still has a booking this month, so it is listed faded.
  add({
    on: current,
    amount: 18.5,
    type: "expense",
    from: "visa",
    cat: "magazines",
    desc: "Das Magazin",
  });

  out.rows("transactions", tx);

  // A reallocation between savings envelopes before the last holiday.
  out.rows("category_reallocations", [
    {
      id: id("realloc:holidays"),
      user_id: uid,
      from_category_id: env("emergency"),
      to_category_id: env("holidays"),
      amount: 600,
      occurred_on: dayOf(monthStart(o.today, -4), 20),
      note: "Aufstocken für Spanien",
    },
  ]);

  // ---------------------------------------------------------- recurring rules
  const start = (offset: number, day: number) => dayOf(monthStart(o.today, offset), day);
  const endOfLastMonth = addDays(current, -1);
  type RuleIn = {
    key: string;
    name: string;
    type: "expense" | "income" | "transfer";
    amount?: number;
    estimated?: number;
    from: string;
    to?: string;
    cat?: string;
    desc?: string;
    note?: string;
    starts: string;
    ends?: string;
    interval?: number;
    rule?: "FixedDay" | "LastDay" | "FirstDay";
    dom?: number;
    weekend?: "None" | "PreviousBusinessDay" | "NextBusinessDay";
    auto?: boolean;
    /** Post history up to this day with the helper (manual and variable rules). */
    history?: { until: string; amounts?: (number | null)[] };
    archiveAfter?: boolean;
  };
  // Due within the next week: the "upcoming" card always has something.
  const soon = dayOfMonth(addDays(o.today, 4));
  const rules: RuleIn[] = [
    {
      key: "salary",
      name: "Lohn",
      type: "income",
      amount: 6850,
      from: "ubs",
      cat: "salary",
      desc: "Lohn ${date:MMMM yyyy}",
      starts: start(-o.months, 25),
      dom: 25,
      weekend: "PreviousBusinessDay",
    },
    {
      key: "rent",
      name: "Miete",
      type: "expense",
      amount: 2400,
      from: "ubs",
      cat: "rent",
      desc: "Miete ${date:MMMM yyyy}",
      starts: start(-o.months, 1),
      rule: "FirstDay",
      weekend: "NextBusinessDay",
    },
    // §3.7: the partner's share is an income on the expense envelope.
    {
      key: "rentShare",
      name: "Mietanteil Nina",
      type: "income",
      amount: 1200,
      from: "ubs",
      cat: "rent",
      desc: "Mietanteil Nina",
      note: "#shared",
      starts: start(-o.months, 2),
      dom: 2,
      weekend: "NextBusinessDay",
    },
    {
      key: "phone",
      name: "Swisscom",
      type: "expense",
      amount: 64.9,
      from: "ubs",
      cat: "phone",
      desc: "Swisscom ${date:MMM yyyy}",
      starts: start(-o.months, 12),
      dom: 12,
    },
    {
      key: "standing",
      name: "Sparauftrag",
      type: "transfer",
      amount: 1500,
      from: "ubs",
      to: "savings",
      desc: "Sparauftrag",
      starts: start(-o.months, 26),
      dom: 26,
    },
    {
      key: "fees",
      name: "Kontoführung",
      type: "expense",
      amount: 5,
      from: "ubs",
      cat: "misc",
      desc: "Kontoführung UBS",
      starts: start(-o.months, 1),
      rule: "LastDay",
    },
    {
      key: "ga",
      name: "GA 2. Klasse",
      type: "expense",
      amount: 3860,
      from: "ubs",
      cat: "ga",
      desc: "SBB GA ${date:yyyy}",
      starts: start(-14, 15),
      dom: 15,
      interval: 12,
    },
    // Ended five months ago: no longer generates anything.
    {
      key: "taxRates",
      name: "Steuern Raten",
      type: "expense",
      amount: 600,
      from: "ubs",
      cat: "taxes",
      desc: "Steuern Rate ${runNumber}",
      starts: start(-o.months, 30),
      ends: addDays(monthStart(o.today, -5), -1),
      dom: 30,
    },
    // Manual: the current month's premium is due and unposted.
    {
      key: "health",
      name: "Krankenkasse",
      type: "expense",
      amount: 420.5,
      from: "ubs",
      cat: "health",
      desc: "Prämie ${date:MMMM yyyy}",
      starts: start(-o.months, 1),
      dom: 1,
      weekend: "NextBusinessDay",
      auto: false,
      history: { until: endOfLastMonth },
    },
    {
      key: "insurance",
      name: "Hausrat & Haftpflicht",
      type: "expense",
      amount: 172.4,
      from: "ubs",
      cat: "insurance",
      desc: "Mobiliar Q${quarter} ${date:yyyy}",
      starts: start(-o.months, 10),
      dom: 10,
      interval: 3,
      auto: false,
      history: { until: endOfLastMonth },
    },
    // Variable amount, quarterly: pending with an estimate.
    {
      key: "power",
      name: "Strom EKZ",
      type: "expense",
      estimated: 140,
      from: "ubs",
      cat: "power",
      desc: "EKZ Strom ${periodStart:MMM}–${periodEnd:MMM yyyy}",
      starts: start(-o.months, 20),
      dom: 20,
      interval: 3,
      auto: false,
      history: {
        until: endOfLastMonth,
        amounts: [131.2, 158.65, 119.4, 124.8, 162.3, 137.05, 121.9],
      },
    },
    // The card bill: variable, pays last month's card spending.
    {
      key: "card",
      name: "Visa Abrechnung",
      type: "transfer",
      estimated: 1800,
      from: "ubs",
      to: "visa",
      desc: "Visa ${date:MMMM}",
      starts: start(-o.months + 1, 25),
      dom: 25,
      weekend: "NextBusinessDay",
      auto: false,
      history: { until: endOfLastMonth },
    },
    {
      key: "dentist",
      name: "Zahnarzt Rate",
      type: "expense",
      amount: 150,
      from: "ubs",
      cat: "misc",
      desc: "Zahnarzt Dr. Keller Rate ${runNumber}/6",
      starts: dayOf(monthStart(o.today, -3), soon),
      ends: dayOf(monthStart(o.today, 2), soon),
      dom: soon,
      auto: false,
      history: { until: endOfLastMonth },
    },
    // Ended and then archived; one month skipped while the gym was closed.
    {
      key: "gym",
      name: "Fitnessabo",
      type: "expense",
      amount: 79,
      from: "ubs",
      cat: "leisure",
      desc: "Activ Fitness",
      starts: start(-o.months, 1),
      ends: addDays(monthStart(o.today, -8), -1),
      rule: "FirstDay",
      auto: false,
      history: {
        until: addDays(monthStart(o.today, -8), -1),
        amounts: [null, null, null, null, null, -1],
      },
      archiveAfter: true,
    },
  ];

  // The card bill for month m pays the card spending of month m-1.
  const cardRule = rules.find((r) => r.key === "card")!;
  cardRule.history!.amounts = [];
  for (let m = -o.months + 1; m < 0; m++) {
    const spent = cardByMonth.get(monthStart(o.today, m - 1)) ?? 0;
    cardRule.history!.amounts.push(spent > 0 ? spent : -1);
  }

  out.rows(
    "recurring_rules",
    rules.map((r) => {
      const rule = r.rule ?? "FixedDay";
      return {
        id: id(`rule:${r.key}`),
        user_id: uid,
        name: r.name,
        type: r.type,
        amount: r.amount ?? null,
        is_variable_amount: r.amount === undefined,
        estimated_amount: r.estimated ?? null,
        source_account_id: acc(r.from),
        destination_account_id: r.to ? acc(r.to) : null,
        category_id: r.cat ? env(r.cat) : null,
        description: r.desc ?? null,
        note: r.note ?? null,
        starts_on: r.starts,
        ends_on: r.ends ?? null,
        recurrence_interval: r.interval ?? 1,
        execution_day_rule: rule,
        execution_day_of_month: rule === "FixedDay" ? r.dom! : null,
        execution_weekend_adjustment: r.weekend ?? "None",
        period_day_rule: rule,
        period_day_of_month: rule === "FixedDay" ? r.dom! : null,
        auto_post: r.amount !== undefined && (r.auto ?? true),
      };
    }),
  );

  for (const r of rules.filter((x) => x.history)) {
    const amounts = r.history!.amounts;
    const arr = amounts
      ? `ARRAY[${amounts.map((a) => (a === null ? "NULL" : String(r2(a)))).join(",")}]::numeric[]`
      : "NULL";
    out.sql(
      `SELECT pg_temp.seed_rule_history('${id(`rule:${r.key}`)}', '${r.history!.until}', ${arr});`,
    );
  }
  const archived = rules.filter((r) => r.archiveAfter).map((r) => `'${id(`rule:${r.key}`)}'`);
  if (archived.length)
    out.sql(
      `UPDATE public.recurring_rules SET archived = true WHERE id IN (${archived.join(", ")});`,
    );
  out.counts.recurring_rules_history = rules.filter((x) => x.history).length;

  // Everything else the app would do on the next dashboard load.
  out.sql(`SELECT public.process_recurring_rules('${o.today}');`);
  out.sql(`SELECT public.ensure_month_budgets('${current}');`);
}

// ============================================================== Max Beispiel =

/** A small second household: anything of Lea's showing up here is an RLS leak. */
export function buildMax(o: SeedOptions, out: Out) {
  const R = rng(o.seed + 1000);
  const uid = userId("max");
  const id = (k: string) => uuid(`max:${k}`);
  out.sql(asUser("max"));
  out.rows("accounts", [
    {
      id: id("account:pf"),
      user_id: uid,
      name: "PostFinance",
      type: "asset",
      opening_balance: 2500,
      currency_code: "CHF",
      currency_symbol: "CHF",
    },
  ]);
  out.rows("category_groups", [
    { id: id("group:in"), user_id: uid, name: "Lohn", kind: "income", sort_order: 0 },
    { id: id("group:out"), user_id: uid, name: "Ausgaben", kind: "expense", sort_order: 1 },
  ]);
  const cats = [
    { key: "salary", name: "Lohn", group: "in", budget: 4800 },
    { key: "home", name: "Wohnen", group: "out", budget: 1650 },
    { key: "food", name: "Essen", group: "out", budget: 550 },
  ];
  out.rows(
    "categories",
    cats.map((c, i) => ({
      id: id(`cat:${c.key}`),
      user_id: uid,
      name: c.name,
      group_id: id(`group:${c.group}`),
      allocated_budget: c.budget,
      sort_order: i,
    })),
  );
  const budgets: Row[] = [];
  const tx: Row[] = [];
  let n = 0;
  for (let m = -3; m <= 0; m++) {
    const month = monthStart(o.today, m);
    for (const c of cats)
      budgets.push({ category_id: id(`cat:${c.key}`), month, amount: c.budget });
    const push = (on: string, amount: number, type: string, cat: string, desc: string) => {
      if (on <= o.today)
        tx.push({
          id: id(`tx:${n++}`),
          user_id: uid,
          occurred_on: on,
          amount: r2(amount),
          type,
          source_account_id: id("account:pf"),
          category_id: id(`cat:${cat}`),
          description: desc,
        });
    };
    push(dayOf(month, 1), 1650, "expense", "home", "Miete");
    push(dayOf(month, 25), 4800, "income", "salary", "Lohn");
    for (let k = 0; k < 10; k++)
      push(
        dayOf(month, R.int(1, 28)),
        R.float(12, 80),
        "expense",
        "food",
        R.pick(["Migros", "Coop", "Lidl"]),
      );
  }
  out.rows("category_budgets", budgets);
  out.rows("transactions", tx);
}

export { Out };

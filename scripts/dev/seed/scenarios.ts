// Scenario modules for Lea: the states a screen can be in that everyday spending
// never produces on its own. Each block below is one feature, named after the
// screen it shows up on, and goes through the app's own functions wherever the
// app has one (closing scopes aside, whose date close_scope takes from the
// clock: see pg_temp.seed_close_scope).
import { PLACES, type Out } from "./household";
import { addDays, dayOf, monthStart, r2, rng, uuid, type SqlValue } from "./lib";
import type { SeedOptions } from "./household";

type Row = Record<string, SqlValue>;

const RECONCILE_CATEGORY_NAME = "Reconciliation adjustment"; // as in finance.ts

export function buildLeaScenarios(o: SeedOptions, out: Out) {
  const R = rng(o.seed + 2000);
  const uid = uuid("user:lea");
  const id = (k: string) => uuid(`lea:${k}`);
  const acc = (k: string) => id(`account:${k}`);
  const env = (k: string) => id(`envelope:${k}`);
  const m = (offset: number, day: number) => dayOf(monthStart(o.today, offset), day);
  const ago = (n: number) => addDays(o.today, -n);
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

  const tx = (
    key: string,
    t: {
      on: string;
      amount: number;
      type?: "expense" | "income";
      from: string;
      cat?: string | null;
      desc: string;
      note?: string;
      owes?: { who: string; why?: string };
    },
  ): Row => ({
    id: id(`sc:${key}`),
    user_id: uid,
    occurred_on: t.on,
    amount: r2(t.amount),
    type: t.type ?? "expense",
    source_account_id: acc(t.from),
    category_id: t.cat ? (t.cat.length === 36 ? t.cat : env(t.cat)) : null,
    description: t.desc,
    note: t.note ?? null,
    is_reimbursable: !!t.owes,
    reimbursable_counterparty: t.owes?.who ?? null,
    reimbursable_reason: t.owes?.why ?? null,
  });
  const T = (key: string) => q(id(`sc:${key}`));

  // ------------------------------------------------------------ scopes (/scopes)
  const scopes = [
    { key: "wedding", name: "Hochzeit Sarah & Tom", emoji: "💒", funding: "gifts", budget: 800 },
    { key: "ski", name: "Skiweekend Davos", emoji: "⛷️", funding: "holidays", budget: 600 },
    { key: "jura", name: "Velotour Jura", emoji: "🚵", funding: "holidays", budget: 300 },
    { key: "party", name: "Geburtstagsfest 30", emoji: "🎂", funding: "gifts", budget: 500 },
    { key: "tuscany", name: "Toskana", emoji: "🍷", funding: "holidays", budget: 1000 },
  ];
  out.rows(
    "categories",
    scopes.map((s, i) => ({
      id: id(`scope:${s.key}`),
      user_id: uid,
      name: s.name,
      emoji: s.emoji,
      is_scope: true,
      rolls_over: true,
      funding_category_id: env(s.funding),
      allocated_budget: s.budget,
      sort_order: 9000 + i,
    })),
  );
  const sc = (k: string) => id(`scope:${k}`);
  const close = (k: string, on: string) =>
    out.sql(`SELECT pg_temp.seed_close_scope('${sc(k)}', '${on}');`);

  out.rows("transactions", [
    // Open and active: new entries default to it.
    tx("wedding1", {
      on: ago(20),
      amount: 320,
      from: "ubs",
      cat: sc("wedding"),
      desc: "Hotel Bellevue Thun",
    }),
    tx("wedding2", {
      on: ago(14),
      amount: 250,
      from: "visa",
      cat: sc("wedding"),
      desc: "Hochzeitsgeschenk",
    }),
    tx("wedding3", {
      on: ago(9),
      amount: 64,
      from: "visa",
      cat: sc("wedding"),
      desc: "SBB Zürich–Thun retour",
    }),
    tx("wedding4", {
      on: ago(2),
      amount: 85,
      from: "ubs",
      cat: sc("wedding"),
      desc: "Coiffeur Haarwerk",
    }),
    // Closed, settled against its funding envelope.
    tx("ski1", {
      on: m(-10, 6),
      amount: 158,
      from: "visa",
      cat: sc("ski"),
      desc: "Skipass Davos Klosters (2 Tage)",
    }),
    tx("ski2", {
      on: m(-10, 6),
      amount: 260,
      from: "visa",
      cat: sc("ski"),
      desc: "Hotel Schweizerhof",
    }),
    tx("ski3", {
      on: m(-10, 7),
      amount: 92.5,
      from: "visa",
      cat: sc("ski"),
      desc: "Fondue Chalet",
    }),
    tx("ski4", { on: m(-10, 8), amount: 38, from: "visa", cat: sc("ski"), desc: "Skimiete" }),
    // Closed, then a late bill reopened it.
    tx("jura1", {
      on: m(-6, 13),
      amount: 140,
      from: "visa",
      cat: sc("jura"),
      desc: "Hotel de la Gare Saignelégier",
    }),
    tx("jura2", { on: m(-6, 13), amount: 90, from: "visa", cat: sc("jura"), desc: "Velo-Miete" }),
    tx("jura3", {
      on: m(-6, 15),
      amount: 48.6,
      from: "visa",
      cat: sc("jura"),
      desc: "SBB Biel–Zürich",
    }),
    // Closed, reopened by a late booking, closed again.
    tx("party1", {
      on: m(-4, 10),
      amount: 250,
      from: "ubs",
      cat: sc("party"),
      desc: "Miete Gemeinschaftsraum",
    }),
    tx("party2", {
      on: m(-4, 10),
      amount: 182.4,
      from: "visa",
      cat: sc("party"),
      desc: "Getränke Denner",
    }),
    tx("party3", {
      on: m(-4, 11),
      amount: 45.9,
      from: "visa",
      cat: sc("party"),
      desc: "Deko Manor",
    }),
  ]);
  close("ski", m(-10, 12));
  close("jura", m(-6, 20));
  close("party", m(-4, 15));
  out.rows("transactions", [
    tx("jura4", {
      on: m(-5, 3),
      amount: 25,
      from: "ubs",
      cat: sc("jura"),
      desc: "Nachzahlung Velo-Miete",
    }),
    tx("party4", {
      on: m(-4, 22),
      amount: 39.9,
      from: "visa",
      cat: sc("party"),
      desc: "Fotobuch ifolor",
    }),
  ]);
  close("party", m(-4, 28));

  // Back from the trip, not closed yet: cards in francs, cash in euros. 376
  // francs bought 400 euros (0.94 each); 340 were spent and 60 are left, so the
  // trip cost 612.40 + 340 × 0.94 = 932.00 francs. Scopes add up amounts without
  // looking at the account's currency and show 952.40.
  out.rows("transactions", [
    {
      ...tx("tuscanyCash", {
        on: ago(41),
        amount: 376,
        from: "ubs",
        desc: "Bancomat Euro Ferien",
        note: "#toskana",
      }),
      type: "transfer",
      destination_account_id: acc("eurCash"),
      destination_amount: 400,
    },
  ]);
  const tuscany = (key: string, on: string, from: string, amount: number, desc: string) =>
    tx(`tuscany${key}`, { on, amount, from, cat: sc("tuscany"), desc, note: "#toskana" });
  out.rows("transactions", [
    tuscany("Card1", ago(40), "visa", 186.4, "Trenitalia Milano–Firenze"),
    tuscany("Card2", ago(40), "visa", 248, "Agriturismo Il Poggio"),
    tuscany("Card3", ago(38), "visa", 118, "Mietauto Siena"),
    tuscany("Card4", ago(36), "visa", 60, "Enoteca Montalcino"),
    tuscany("Cash1", ago(39), "eurCash", 96, "Trattoria da Mario"),
    tuscany("Cash2", ago(38), "eurCash", 84.5, "Mercato Centrale"),
    tuscany("Cash3", ago(37), "eurCash", 62, "Osteria Le Logge"),
    tuscany("Cash4", ago(36), "eurCash", 97.5, "Kochkurs Montepulciano"),
  ]);
  out.sql(
    `UPDATE public.settings SET active_scope_id = '${sc("wedding")}' WHERE user_id = '${uid}';`,
  );

  // ------------------------------------------------- reimbursables (IOUs, /links)
  out.rows("transactions", [
    tx("iouOpen", {
      on: ago(12),
      amount: 178,
      from: "visa",
      desc: "Ticketcorner Konzert (2 Tickets)",
      owes: { who: "Nina", why: "Ticket Hallenstadion" },
    }),
    tx("iouPart", {
      on: ago(25),
      amount: 240,
      from: "visa",
      desc: "Geschäftsessen Kunde",
      owes: { who: "Arbeitgeber", why: "Spesen" },
    }),
    tx("iouPartPay", {
      on: ago(8),
      amount: 150,
      type: "income",
      from: "ubs",
      desc: "Spesen Teilrückzahlung",
    }),
    tx("iouDone", {
      on: ago(30),
      amount: 64,
      from: "ubs",
      desc: "Bahnticket Mama",
      owes: { who: "Mama" },
    }),
    tx("iouDonePay", { on: ago(26), amount: 64, type: "income", from: "ubs", desc: "Twint Mama" }),
    tx("iouOff", {
      on: m(-3, 5),
      amount: 120,
      from: "ubs",
      desc: "Ausgelegt Konzert Marco",
      owes: { who: "Marco" },
    }),
    tx("iouOffPay", {
      on: m(-3, 20),
      amount: 70,
      type: "income",
      from: "ubs",
      desc: "Twint Marco",
    }),
    tx("iouCancel", {
      on: m(-2, 11),
      amount: 80,
      from: "ubs",
      desc: "Vorschuss Teamevent",
      owes: { who: "Arbeitgeber", why: "Teamevent" },
    }),
    tx("iouOver", {
      on: m(-1, 7),
      amount: 19.5,
      from: "cash",
      desc: "Pizza für Lukas",
      owes: { who: "Lukas" },
    }),
    tx("iouOverPay", {
      on: m(-1, 8),
      amount: 20,
      type: "income",
      from: "cash",
      desc: "Lukas zurück",
    }),
  ]);
  const link = (settler: string, links: [string, number][]) =>
    out.sql(
      `SELECT public.set_reimbursement_links(${T(settler)}, '${JSON.stringify(links.map(([k, a]) => ({ original_id: id(`sc:${k}`), amount: a })))}'::jsonb);`,
    );
  link("iouPartPay", [["iouPart", 150]]);
  link("iouDonePay", [["iouDone", 64]]);
  link("iouOffPay", [["iouOff", 70]]);
  link("iouOverPay", [["iouOver", 19.5]]);
  // Written off as writeOffReimbursable does it: no transaction, the original and
  // what settled it move to one envelope, which then carries the true net.
  const writeOff = (orig: string, settlers: string[], cat: string) =>
    out.sql(`UPDATE public.transactions SET category_id = '${env(cat)}', reimbursable_status = 'written_off',
       reimbursable_writeoff_category_id = '${env(cat)}', note = concat_ws(' ', nullif(note, ''), '#writeoff')
 WHERE id = ${T(orig)};
UPDATE public.transactions SET category_id = '${env(cat)}' WHERE id IN (${settlers.map(T).join(", ")});`);
  writeOff("iouOff", ["iouOffPay"], "leisure"); // 50 of 120 was never coming back
  writeOff("iouOver", ["iouOverPay"], "restaurants"); // overpaid: credits 0.50
  out.sql(`UPDATE public.transactions SET reimbursable_status = 'cancelled',
       reimbursable_cancel_reason = 'Firma übernimmt es doch nicht' WHERE id = ${T("iouCancel")};`);

  // A shared subscription: a split rule whose second slice is owed by Nina,
  // who has paid back the first month.
  const netflix = id("rule:netflix");
  out.rows("recurring_rules", [
    {
      id: netflix,
      user_id: uid,
      name: "Netflix (geteilt)",
      type: "expense",
      amount: 22.9,
      source_account_id: acc("visa"),
      starts_on: m(-3, 17),
      recurrence_interval: 1,
      execution_day_rule: "FixedDay",
      execution_day_of_month: 17,
      period_day_rule: "FixedDay",
      period_day_of_month: 17,
      is_split: true,
      // Split rules never auto-post (process_recurring_rules skips them); the
      // app posts them from the upcoming card.
      auto_post: false,
    },
  ]);
  out.rows("recurring_rule_slices", [
    {
      id: id("slice:netflix:1"),
      rule_id: netflix,
      sort_order: 0,
      amount: 11.45,
      category_id: env("leisure"),
      description: "Netflix ${date:MMM yyyy}",
    },
    {
      id: id("slice:netflix:2"),
      rule_id: netflix,
      sort_order: 1,
      amount: 11.45,
      description: "Netflix Anteil Nina",
      is_reimbursable: true,
      reimbursable_counterparty: "Nina",
      reimbursable_reason: "Netflix-Abo",
    },
  ]);
  // Posted up to last month, as apply_recurring_rule_backfill does for splits.
  out.sql(`SELECT public.apply_recurring_rule_backfill('${netflix}', 'post', '${addDays(monthStart(o.today), -1)}');
SELECT public.process_recurring_rules('${o.today}');`);
  out.rows("transactions", [
    tx("netflixPay", {
      on: m(-2, 25),
      amount: 11.45,
      type: "income",
      from: "ubs",
      desc: "Twint Nina Netflix",
    }),
  ]);
  out.sql(`SELECT public.set_reimbursement_links(${T("netflixPay")}, jsonb_build_array(jsonb_build_object(
  'original_id', (SELECT id FROM public.transactions WHERE recurring_rule_id = '${netflix}' AND is_reimbursable
                   ORDER BY occurred_on LIMIT 1), 'amount', 11.45)));`);

  // ------------------------------------------------- refunds ("Repays expenses")
  out.rows("transactions", [
    tx("refFull", { on: m(-2, 3), amount: 129.9, from: "visa", cat: "clothes", desc: "Zalando" }),
    tx("refFullPay", {
      on: m(-2, 14),
      amount: 129.9,
      type: "income",
      from: "visa",
      desc: "Zalando Rückerstattung",
    }),
    tx("refShare", {
      on: ago(40),
      amount: 186,
      from: "visa",
      cat: "restaurants",
      desc: "Kronenhalle (Gruppe)",
    }),
    tx("refSharePay", {
      on: ago(37),
      amount: 124,
      type: "income",
      from: "ubs",
      cat: "restaurants",
      desc: "Twint Gruppe Kronenhalle",
    }),
    tx("refSplit", {
      on: m(-5, 2),
      amount: 900,
      from: "ubs",
      cat: "holidays",
      desc: "Ferienhaus Tessin Anzahlung",
    }),
    tx("refSplitPay", {
      on: m(-5, 10),
      amount: 600,
      type: "income",
      from: "ubs",
      desc: "Anteil Ferienhaus Freunde",
    }),
    tx("refKeep", {
      on: ago(50),
      amount: 49,
      from: "visa",
      cat: "household",
      desc: "Galaxus Bestellung",
    }),
    tx("refKeepPay", {
      on: ago(44),
      amount: 52,
      type: "income",
      from: "visa",
      cat: "household",
      desc: "Galaxus Gutschrift inkl. Versand",
    }),
  ]);
  const refund = (settler: string, orig: string, amount: number, decision: object, who?: string) =>
    out.sql(
      `SELECT public.apply_refund_links(${T(settler)}, '${JSON.stringify([{ original_id: id(`sc:${orig}`), amount, decision }])}'::jsonb${who ? `, ${q(who)}` : ""});`,
    );
  refund("refFullPay", "refFull", 129.9, { budget: "remove" }, "Zalando");
  refund(
    "refSharePay",
    "refShare",
    124,
    { rest: "mine", how: "writeoff", category_id: env("restaurants") },
    "Freunde",
  );
  refund(
    "refSplitPay",
    "refSplit",
    600,
    { rest: "mine", how: "split", category_id: env("holidays") },
    "Freunde",
  );
  refund("refKeepPay", "refKeep", 49, {}, "Galaxus");

  // ----------------------------------------------------------- pending (/pending)
  const pending: Row[] = [];
  const shops = [
    { desc: "Migros", cat: "groceries" },
    { desc: "Coop Pronto", cat: "groceries" },
    { desc: "Tibits", cat: "restaurants" },
    { desc: "Kartenzahlung", cat: "groceries" },
    { desc: "SBB Mobile", cat: "transport" },
  ];
  for (let i = 0; i < 18; i++) {
    const day = ago(R.int(0, 9));
    const s = shops[i % shops.length];
    const from = R.chance(0.5) ? "visa" : "ubs";
    const amount = r2(R.float(6, 95));
    const variant = i % 5;
    const place = variant === 3 ? PLACES[i % PLACES.length] : undefined;
    const bank = from === "visa" ? "Visa" : "UBS";
    pending.push({
      id: id(`pending:${i}`),
      user_id: uid,
      status: "pending",
      source_account_id: acc(from),
      amount,
      type: "expense",
      occurred_on: day,
      // The phone's own rule set a category on some.
      category_id: variant === 0 ? env(s.cat) : null,
      description: s.desc,
      external_source: "finreader",
      external_ref: `demo-${o.seed}-${i}`,
      external_info: `${bank}: Belastung CHF ${amount.toFixed(2)} ${s.desc.toUpperCase()} ZUERICH, Karte •••• 4821`,
      latitude: place ? Number((place.lat + 0.00007).toFixed(6)) : null,
      longitude: place ? Number((place.lon - 0.00005).toFixed(6)) : null,
      location_accuracy_m: place ? 28 : null,
      location_source: place ? "device" : null,
      location_label: null,
      suggested_category_id: variant === 1 || variant === 2 || variant === 3 ? env(s.cat) : null,
      suggested_description:
        variant === 2 ? `${s.desc} Mittagessen` : variant === 3 ? place!.label : null,
      suggested_tags: variant === 2 ? "{mittag}" : "{}",
      suggested_location: place
        ? JSON.stringify({
            latitude: place.lat,
            longitude: place.lon,
            accuracy_m: 12,
            label: place.label,
            source: "device",
          })
        : null,
      suggestion_source: variant === 1 || variant === 3 ? "history" : variant === 2 ? "ai" : null,
      suggestion_confidence:
        variant === 1 ? 0.82 : variant === 2 ? 0.64 : variant === 3 ? 0.85 : null,
      // Variant 4 has not been looked at yet.
      suggested_at: variant === 4 ? null : `${day} 12:00:00+01`,
      created_at: `${day} ${String(8 + (i % 12)).padStart(2, "0")}:${String((i * 7) % 60).padStart(2, "0")}:00+01`,
    });
  }
  pending.push(
    {
      id: id("pending:twint"),
      user_id: uid,
      status: "pending",
      source_account_id: acc("ubs"),
      amount: 35,
      type: "income",
      occurred_on: ago(1),
      description: "Twint von Nina",
      external_source: "finreader",
      external_ref: `demo-${o.seed}-twint`,
      external_info: "UBS: Gutschrift CHF 35.00 TWINT NINA MUSTER",
    },
    {
      id: id("pending:fx"),
      user_id: uid,
      status: "pending",
      source_account_id: acc("ubs"),
      destination_account_id: acc("eur"),
      destination_amount: 316.8,
      amount: 300,
      type: "transfer",
      occurred_on: ago(3),
      description: "Revolut Aufladung",
      external_source: "finreader",
      external_ref: `demo-${o.seed}-fx`,
      external_info: "UBS: Belastung CHF 300.00 REVOLUT**TOP-UP",
    },
    {
      id: id("pending:rejected"),
      user_id: uid,
      status: "rejected",
      source_account_id: acc("visa"),
      amount: 23.4,
      type: "expense",
      occurred_on: ago(6),
      description: "Migros",
      external_source: "finreader",
      external_ref: `demo-${o.seed}-dup`,
      external_info: "Visa: Belastung CHF 23.40 MIGROS ZUERICH HB (Wiederholung)",
      rejected_at: `${ago(5)} 09:12:00+01`,
      reject_reason: "Doppelt erfasst",
    },
  );
  out.rows("transactions", [
    tx("confirmed", { on: ago(15), amount: 42.8, from: "visa", cat: "groceries", desc: "Coop" }),
  ]);
  pending.push({
    id: id("pending:confirmed"),
    user_id: uid,
    status: "confirmed",
    source_account_id: acc("visa"),
    amount: 42.8,
    type: "expense",
    occurred_on: ago(15),
    description: "Coop",
    category_id: env("groceries"),
    external_source: "finreader",
    external_ref: `demo-${o.seed}-ok`,
    external_info: "Visa: Belastung CHF 42.80 COOP-1234 ZUERICH",
    confirmed_transaction_id: id("sc:confirmed"),
    confirmed_at: `${ago(14)} 19:40:00+01`,
  });
  out.rows("pending_transactions", pending);

  // A bill proposal from the phone on the next unposted electricity bill.
  out.sql(`UPDATE public.recurring_occurrences o
   SET proposed_amount = 151.35, proposed_occurred_on = o.effective_on, proposal_source = 'finreader',
       proposal_ref = 'demo-ekz-' || o.due_on, proposed_at = now(),
       proposal_info = 'EKZ: Ihre Stromrechnung über CHF 151.35 ist bereit. Fällig am ' || to_char(o.effective_on, 'DD.MM.YYYY')
 WHERE o.id = (SELECT id FROM public.recurring_occurrences WHERE rule_id = '${id("rule:power")}' AND status = 'pending'
                ORDER BY due_on LIMIT 1);`);

  // ------------------------------------------------- statements (/reconcile)
  // Balances are read back from the books, so the matching ones match whatever
  // the seed booked; the others are off by a stated amount.
  out.rows("categories", [
    { id: env("reconcile"), user_id: uid, name: RECONCILE_CATEGORY_NAME, sort_order: 9999 },
  ]);
  // Budget rows (0) from the compensation's month on. Without them the
  // compensation in an elapsed month belongs to no term of
  // envelope_reconciliation and the residual is off by its amount: the app's own
  // ensureReconcileCategory has the same gap (it creates the category with no
  // budget history, and ensure_month_budgets only fills from the current month).
  out.rows(
    "category_budgets",
    [-3, -2, -1, 0].map((k) => ({
      category_id: env("reconcile"),
      month: monthStart(o.today, k),
      amount: 0,
    })),
  );
  const statements: string[] = [];
  const stmt = (
    key: string,
    account: string,
    asOf: string,
    status: string,
    offset: string,
    note: string | null,
    comp?: string,
  ) =>
    statements.push(`INSERT INTO public.account_statements (id, user_id, account_id, as_of, statement_balance, source, status, note, compensation_transaction_id)
SELECT '${id(`stmt:${key}`)}', '${uid}', '${acc(account)}', '${asOf}', pg_temp.posted_balance('${acc(account)}', '${asOf}') ${offset}, 'manual', '${status}', ${note ? q(note) : "NULL"}, ${comp ? T(comp) : "NULL"};`);
  const monthEnd = (k: number) => addDays(monthStart(o.today, -k + 1), -1);
  for (let k = 6; k >= 2; k--) {
    if (k === 3) continue;
    stmt(`ubs:${k}`, "ubs", monthEnd(k), "matched", "", "Kontoauszug");
  }
  // Compensated: the bank charged a fee the books did not have.
  out.rows("transactions", [
    tx("comp", {
      on: monthEnd(3),
      amount: 12,
      from: "ubs",
      cat: env("reconcile"),
      desc: "Abgleich Kontoauszug",
    }),
  ]);
  stmt("ubs:3", "ubs", monthEnd(3), "compensated", "", "Kontoauszug, Spesen nachgetragen", "comp");
  // Last month: off by a payment the books are missing.
  stmt("ubs:1", "ubs", monthEnd(1), "open", "- 23.40", "Kontoauszug");
  // Yesterday in e-banking: the bank has already booked what still waits in /pending.
  // (On the 1st, yesterday is last month's end, which has its own statement.)
  const eBanking = ago(1) > monthEnd(1) ? ago(1) : o.today;
  stmt(
    "ubs:now",
    "ubs",
    eBanking,
    "open",
    `- (SELECT coalesce(sum(CASE WHEN type = 'income' THEN -amount ELSE amount END), 0)
      FROM public.pending_transactions WHERE source_account_id = '${acc("ubs")}' AND status = 'pending' AND occurred_on <= '${eBanking}')`,
    "E-Banking",
  );
  for (let k = 3; k >= 1; k--)
    stmt(`visa:${k}`, "visa", monthEnd(k), "matched", "", "Kartenabrechnung");
  stmt(
    "savings:year",
    "savings",
    `${Number(o.today.slice(0, 4)) - 1}-12-31`,
    "matched",
    "",
    "Jahresauszug",
  );
  out.sql(statements.join("\n"));

  // ------------------------------------------------- statement imports (/statements)
  const last = monthStart(o.today, -1);
  const lastEnd = monthEnd(1);
  const imp = id("import:visa");
  out.sql(`INSERT INTO public.statement_imports (id, user_id, account_id, file_name, file_source, file_type, period_from, period_to,
  closing_balance, currency_code, status, model, match_window_days)
VALUES ('${imp}', '${uid}', '${acc("visa")}', 'Visa_Abrechnung_${last.slice(0, 7)}.pdf', 'none', 'application/pdf', '${last}', '${lastEnd}',
  pg_temp.posted_balance('${acc("visa")}', '${lastEnd}'), 'CHF', 'matched', 'demo-model', 3);
INSERT INTO public.statement_import_lines (id, import_id, user_id, line_no, booking_date, value_date, description, amount,
  raw_text, match_status, matched_transaction_id, match_score, decision)
SELECT gen_random_uuid(), '${imp}', '${uid}', rn, occurred_on, occurred_on + 1, upper(description),
       CASE WHEN type = 'expense' THEN -amount ELSE amount END,
       to_char(occurred_on, 'DD.MM.YY') || ' ' || upper(description) || ' ' || to_char(amount, 'FM999990.00'),
       CASE WHEN rn % 11 = 0 THEN 'probable' WHEN rn % 13 = 0 THEN 'resolved' ELSE 'exact' END,
       id, CASE WHEN rn % 11 = 0 THEN 0.72 ELSE 1 END, CASE WHEN rn % 13 = 0 THEN 'link' END
  FROM (SELECT t.*, row_number() OVER (ORDER BY occurred_on, id) AS rn FROM public.transactions t
         WHERE t.source_account_id = '${acc("visa")}' AND t.type <> 'transfer'
           AND t.occurred_on BETWEEN '${last}' AND '${lastEnd}') x;
INSERT INTO public.statement_import_lines (id, import_id, user_id, line_no, booking_date, value_date, description, amount,
  raw_text, match_status, decision)
VALUES ('${id("line:fee")}', '${imp}', '${uid}', 900, '${lastEnd}', '${lastEnd}', 'JAHRESGEBUEHR KARTE', -50,
        'JAHRESGEBUEHR KARTE 50.00', 'unmatched', NULL),
       ('${id("line:interest")}', '${imp}', '${uid}', 901, '${lastEnd}', '${lastEnd}', 'ZINSGUTSCHRIFT', 0.35,
        'ZINSGUTSCHRIFT 0.35', 'ignored', 'ignore');`);
  // One import still waiting for its matches.
  const imp2 = id("import:ubs");
  const cur = monthStart(o.today);
  out.sql(`INSERT INTO public.statement_imports (id, user_id, account_id, file_name, file_source, file_type, period_from, period_to,
  currency_code, status, model, match_window_days)
VALUES ('${imp2}', '${uid}', '${acc("ubs")}', 'UBS_Konto_${cur.slice(0, 7)}.csv', 'none', 'text/csv', '${cur}', '${o.today}', 'CHF', 'extracted', 'csv-parser', 3);
INSERT INTO public.statement_import_lines (id, import_id, user_id, line_no, booking_date, value_date, description, amount, raw_text, match_status)
SELECT gen_random_uuid(), '${imp2}', '${uid}', row_number() OVER (ORDER BY occurred_on, id), occurred_on, occurred_on,
       upper(description), CASE WHEN type = 'income' THEN amount ELSE -amount END, upper(description), 'unmatched'
  FROM public.transactions WHERE source_account_id = '${acc("ubs")}' AND occurred_on BETWEEN '${cur}' AND '${o.today}';`);

  // ------------------------------------------------- links (/links)
  out.rows("transactions", [
    tx("helmet", {
      on: m(-7, 16),
      amount: 129,
      from: "visa",
      cat: "bike",
      desc: "Velohelm und Schloss",
      note: "#velo",
    }),
  ]);
  const links: Row[] = [
    { id: id("link:ny"), user_id: uid, title: "New York", kind: "trip", note: "Herbstferien" },
    { id: id("link:bike"), user_id: uid, title: "Neues Velo", kind: "purchase" },
    {
      id: id("link:wedding"),
      user_id: uid,
      title: "Hochzeit Sarah & Tom",
      kind: "event",
      planned_on: addDays(o.today, 12),
    },
    {
      id: id("link:vienna"),
      user_id: uid,
      title: "Städtetrip Wien",
      kind: "trip",
      planned_on: addDays(o.today, 42),
      note: "Nightjet ab Zürich HB",
    },
    { id: id("link:tax"), user_id: uid, title: "Steuern", kind: "other" },
  ];
  out.rows("transaction_links", links);
  out.sql(`INSERT INTO public.transaction_link_members (link_id, transaction_id)
SELECT '${id("link:ny")}'::uuid, id FROM public.transactions WHERE user_id = '${uid}' AND note LIKE '%#newyork%'
UNION ALL SELECT '${id("link:bike")}'::uuid, id FROM public.transactions WHERE user_id = '${uid}' AND note LIKE '%#velo%'
UNION ALL SELECT '${id("link:wedding")}'::uuid, id FROM public.transactions WHERE category_id = '${sc("wedding")}'
UNION ALL SELECT '${id("link:tax")}'::uuid, id FROM public.transactions WHERE user_id = '${uid}' AND category_id = '${env("taxes")}' AND amount > 1000;`);

  // ------------------------------------------------- attachments
  out.sql(`INSERT INTO public.transaction_attachments (id, user_id, transaction_id, statement_id, source, display_name, link_url)
SELECT '${id("att:bike")}', '${uid}', id, NULL, 'link', 'Rechnung Velo Lade.pdf', 'https://example.invalid/belege/velo-lade.pdf'
  FROM public.transactions WHERE user_id = '${uid}' AND description = 'Velo Lade' LIMIT 1;
INSERT INTO public.transaction_attachments (id, user_id, transaction_id, statement_id, source, display_name, link_url) VALUES
 ('${id("att:hotel")}', '${uid}', '${id("sc:wedding1")}', NULL, 'link', 'Buchungsbestätigung Hotel Bellevue.pdf', 'https://example.invalid/belege/bellevue.pdf'),
 ('${id("att:long")}', '${uid}', '${id("sc:refFull")}', NULL, 'link',
  'Zalando_Retourenschein_und_Rueckerstattungsbestaetigung_Bestellnummer_10294857261_vom_${m(-2, 3)}_Kundenkonto_Lea_Muster.pdf',
  'https://example.invalid/belege/zalando-retoure.pdf'),
 ('${id("att:stmt")}', '${uid}', NULL, '${id("stmt:ubs:1")}', 'link', 'UBS Kontoauszug ${last.slice(0, 7)}.pdf', 'https://example.invalid/auszuege/ubs.pdf');`);

  // ------------------------------------------------- AI (/ai-usage, /assistant)
  // Two connections that point nowhere and are switched off: the log names them,
  // nothing ever calls them.
  const local = id("ai:local");
  const cloud = id("ai:cloud");
  out.rows("ai_endpoints", [
    {
      id: local,
      user_id: uid,
      name: "Ollama (lokal)",
      base_url: "http://ollama.example.invalid:11434/v1",
      model: "llama3.1:8b",
      enabled: false,
      priority: 1,
      context_level: "compact",
      health_mode: "fast",
    },
    {
      id: cloud,
      user_id: uid,
      name: "Cloud (Fallback)",
      base_url: "https://ai.example.invalid/v1",
      model: "demo-large",
      enabled: false,
      priority: 2,
      context_level: "full",
      health_mode: "fast",
    },
  ]);
  const convs = [
    {
      key: "c1",
      title: "Wie viel für Restaurants?",
      q: "Wie viel habe ich letzten Monat für Restaurants ausgegeben?",
      a: "Im letzten Monat waren es CHF 312.40 in 14 Buchungen, rund 30 Franken über dem Budget.",
    },
    {
      key: "c2",
      title: "Ferienbudget Wien",
      q: "Reicht das Ferien-Kuvert für einen Städtetrip nach Wien?",
      a: "Das Kuvert Ferien hat aktuell genug Guthaben; ein Wochenende mit Nightjet und Hotel liegt erfahrungsgemäss bei CHF 600–800.",
    },
  ];
  out.rows(
    "ai_conversations",
    convs.map((c, i) => ({
      id: id(`ai:${c.key}`),
      user_id: uid,
      title: c.title,
      created_at: `${ago(3 + i * 9)} 20:15:00+01`,
    })),
  );
  out.rows(
    "ai_messages",
    convs.flatMap((c, i) => [
      {
        id: id(`ai:${c.key}:q`),
        conversation_id: id(`ai:${c.key}`),
        user_id: uid,
        role: "user",
        content: JSON.stringify({ text: c.q }),
        created_at: `${ago(3 + i * 9)} 20:15:00+01`,
      },
      {
        id: id(`ai:${c.key}:a`),
        conversation_id: id(`ai:${c.key}`),
        user_id: uid,
        role: "assistant",
        content: JSON.stringify({ text: c.a }),
        created_at: `${ago(3 + i * 9)} 20:15:09+01`,
      },
    ]),
  );
  const log: Row[] = [];
  for (let d = 60; d >= 0; d--) {
    for (let k = R.int(0, 5); k > 0; k--) {
      const roll = R.next();
      const kind =
        roll < 0.4
          ? "chat_request"
          : roll < 0.7
            ? "pending_enrich"
            : roll < 0.8
              ? "statement_classify"
              : roll < 0.95
                ? "tool_call"
                : "recurring_extract";
      const fallback = kind !== "tool_call" && R.chance(0.08);
      const failed = kind !== "tool_call" && !fallback && R.chance(0.04);
      const prompt = kind === "tool_call" ? null : R.int(400, 6000);
      const completion = kind === "tool_call" || failed ? null : R.int(40, 700);
      log.push({
        id: id(`ai:log:${d}:${k}`),
        user_id: uid,
        occurred_at: `${ago(d)} ${String(R.int(7, 22)).padStart(2, "0")}:${String(R.int(0, 59)).padStart(2, "0")}:00+01`,
        kind,
        tool_name:
          kind === "tool_call"
            ? R.pick(["search_transactions", "envelope_balance", "month_summary"])
            : null,
        conversation_id:
          kind === "chat_request" || kind === "tool_call" ? id(`ai:${convs[d % 2].key}`) : null,
        endpoint_id: fallback ? cloud : local,
        endpoint_name: fallback ? "Cloud (Fallback)" : "Ollama (lokal)",
        intended_endpoint_id: kind === "tool_call" ? null : local,
        model: fallback ? "demo-large" : "llama3.1:8b",
        provider_host: fallback ? "ai.example.invalid" : "ollama.example.invalid",
        duration_ms: kind === "tool_call" ? R.int(5, 80) : R.int(600, 9000),
        ok: !failed,
        error_message: failed ? "timeout after 30000 ms" : null,
        prompt_tokens: failed ? null : prompt,
        completion_tokens: completion,
        total_tokens: failed || prompt === null ? null : prompt + (completion ?? 0),
        cached_tokens:
          fallback || failed || prompt === null ? null : R.int(0, Math.floor(prompt / 2)),
      });
    }
  }
  out.rows("ai_audit_logs", log);

  // ------------------------------------------------- API token and webhook (Settings)
  // The token is derived from the demo password, so whoever can log in can also
  // try the public API: cfjm_demo_<password>.
  out.sql(`INSERT INTO public.api_tokens (id, user_id, name, token_hash, last_used_at) VALUES
 ('${id("token:demo")}', '${uid}', 'FinReader (Demo)', encode(digest('cfjm_demo_' || :'demo_password', 'sha256'), 'hex'), '${ago(1)} 18:02:00+01');
INSERT INTO public.api_tokens (id, user_id, name, token_hash, last_used_at, revoked_at) VALUES
 ('${id("token:old")}', '${uid}', 'Altes Handy', encode(digest('${id("token:old")}', 'sha256'), 'hex'), '${m(-5, 2)} 07:30:00+01', '${m(-5, 3)} 21:00:00+01');`);
  out.rows("webhooks", [
    {
      id: id("hook:1"),
      user_id: uid,
      name: "Haushaltsbuch-Bot",
      url: "https://hooks.example.invalid/cash-flow",
      events: "{transaction.created.api,transaction.created.recurring}",
      active: false,
    },
  ]);
}

/** Audit history a person would have made, written after the seed's own entries are dropped. */
export function leaAuditHistory(o: SeedOptions): Row[] {
  const R = rng(o.seed + 3000);
  const uid = uuid("user:lea");
  const rows: Row[] = [];
  for (let d = 30; d >= 0; d -= R.int(1, 3)) {
    rows.push({
      user_id: uid,
      occurred_at: `${addDays(o.today, -d)} 0${R.int(7, 9)}:${R.int(10, 59)}:00+01`,
      action: "login",
      metadata: JSON.stringify({ provider: "email" }),
    });
  }
  rows.push({
    user_id: uid,
    occurred_at: `${dayOf(monthStart(o.today, -3), 2)} 21:14:00+01`,
    action: "custom",
    metadata: JSON.stringify({
      event: "budget.retroactive_change",
      category: "Kleider",
      month: monthStart(o.today, -4).slice(0, 7),
      old_amount: 120,
      new_amount: 250,
      scope: "month",
    }),
  });
  rows.push({
    user_id: uid,
    occurred_at: `${addDays(o.today, -2)} 19:03:00+01`,
    action: "update",
    table_name: "transactions",
    row_id: uuid("lea:sc:wedding4"),
    diff: JSON.stringify({ description: { old: "Kartenzahlung", new: "Coiffeur Haarwerk" } }),
  });
  return rows;
}

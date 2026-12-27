// Build the demo dataset as one SQL script.
//
//   bun scripts/dev/seed/generate.ts [--today yyyy-mm-dd] [--seed N] [--scale N] [--months N] > seed.sql
//   psql -v demo_password=... -f seed.sql
//
// The script runs in one transaction and refuses to touch a database that is not
// marked as dev, demo or test (`app.environment`, see seed-demo.sh). It deletes
// the previous demo users (every *@demo.invalid account and everything they own),
// creates them again, fills their books, and checks that the books close before
// committing. Other users on the instance are left alone.
import {
  DEFAULT_OPTIONS,
  DEMO_USERS,
  Out,
  buildLea,
  buildMax,
  userId,
  type SeedOptions,
} from "./household";
import { insert, isIsoDate, monthStart } from "./lib";
import { buildLeaScenarios, leaAuditHistory } from "./scenarios";

export const ALLOWED_ENVIRONMENTS = ["dev", "demo", "test"];

const GUARD = `DO $guard$
BEGIN
  IF coalesce(current_setting('app.environment', true), '') NOT IN (${ALLOWED_ENVIRONMENTS.map((e) => `'${e}'`).join(", ")}) THEN
    RAISE EXCEPTION 'refusing to seed demo data: app.environment is "%", not dev, demo or test',
      coalesce(current_setting('app.environment', true), '');
  END IF;
END $guard$;`;

// Everything the demo users own. Child tables first; foreign keys and triggers are
// off (replica mode) so the order of the rest does not matter. auth.users goes
// last, with triggers back on, so its own cascades run.
const RESET = `CREATE TEMP TABLE seed_old_users ON COMMIT DROP AS
  SELECT id FROM auth.users WHERE email LIKE '%@demo.invalid';
SET LOCAL session_replication_role = replica;
DELETE FROM public.transaction_tags WHERE transaction_id IN
  (SELECT id FROM public.transactions WHERE user_id IN (SELECT id FROM seed_old_users));
DELETE FROM public.transaction_link_members WHERE link_id IN
  (SELECT id FROM public.transaction_links WHERE user_id IN (SELECT id FROM seed_old_users));
DELETE FROM public.recurring_occurrences WHERE rule_id IN
  (SELECT id FROM public.recurring_rules WHERE user_id IN (SELECT id FROM seed_old_users));
DELETE FROM public.recurring_rule_slices WHERE rule_id IN
  (SELECT id FROM public.recurring_rules WHERE user_id IN (SELECT id FROM seed_old_users));
DELETE FROM public.category_budgets WHERE category_id IN
  (SELECT id FROM public.categories WHERE user_id IN (SELECT id FROM seed_old_users));
DO $reset$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
      JOIN information_schema.tables tb USING (table_schema, table_name)
     WHERE c.table_schema = 'public' AND c.column_name = 'user_id' AND tb.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('DELETE FROM public.%I WHERE user_id IN (SELECT id FROM seed_old_users)', t);
  END LOOP;
END $reset$;
SET LOCAL session_replication_role = origin;
DELETE FROM auth.users WHERE id IN (SELECT id FROM seed_old_users);`;

// Posts a rule's history the way apply_recurring_rule_backfill('post') does, but
// with an amount per occurrence: variable rules get real amounts instead of being
// turned into pending rows. NULL takes the rule's amount; -1 skips the occurrence.
const RULE_HISTORY = `CREATE FUNCTION pg_temp.seed_rule_history(p_rule uuid, p_until date, p_amounts numeric[])
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  r public.recurring_rules; v_n int := 0; v_i int := 0; v_due date; v_eff date;
  v_pf date; v_pt date; v_run int; v_amt numeric; v_tx uuid; v_locale text;
BEGIN
  SELECT * INTO r FROM public.recurring_rules WHERE id = p_rule;
  SELECT format_locale INTO v_locale FROM public.settings WHERE user_id = r.user_id LIMIT 1;
  WHILE v_n <= 400 LOOP
    v_due := public.series_step(r.starts_on, r.execution_day_rule, r.execution_day_of_month, r.recurrence_interval, v_n);
    v_n := v_n + 1;
    EXIT WHEN v_due > p_until;
    CONTINUE WHEN v_due < r.starts_on OR (r.ends_on IS NOT NULL AND v_due > r.ends_on);
    v_eff := public.weekend_shift(v_due, r.execution_weekend_adjustment);
    CONTINUE WHEN v_eff > p_until;
    v_i := v_i + 1;
    v_amt := coalesce(p_amounts[v_i], r.amount, r.estimated_amount);
    IF v_amt < 0 THEN
      INSERT INTO public.recurring_occurrences (rule_id, due_on, effective_on, status)
      VALUES (r.id, v_due, v_eff, 'skipped');
      CONTINUE;
    END IF;
    SELECT pb.period_from, pb.period_to INTO v_pf, v_pt
      FROM public.period_bounds_for_due_months(r.starts_on, r.ends_on, r.execution_day_rule,
           r.execution_day_of_month, r.period_day_rule, r.period_day_of_month,
           r.period_offset_months, r.recurrence_interval, v_due) pb;
    v_run := public.exec_index_for_due(r.starts_on, r.ends_on, r.execution_day_rule,
             r.execution_day_of_month, r.recurrence_interval, v_due);
    INSERT INTO public.transactions
      (user_id, occurred_on, amount, type, source_account_id, destination_account_id,
       category_id, description, note, recurring_rule_id)
    VALUES
      (r.user_id, v_eff, v_amt, r.type, r.source_account_id, r.destination_account_id, r.category_id,
       public.interpolate_template(r.description, v_due, v_eff, v_pf, v_pt, v_run, v_locale),
       public.interpolate_template(r.note, v_due, v_eff, v_pf, v_pt, v_run, v_locale), r.id)
    RETURNING id INTO v_tx;
    INSERT INTO public.recurring_occurrences (rule_id, due_on, effective_on, status, transaction_id, posted_at)
    VALUES (r.id, v_due, v_eff, 'posted', v_tx, (v_eff + time '19:30') AT TIME ZONE 'Europe/Zurich');
  END LOOP;
END $fn$;`;

// close_scope dates its reallocation and closed_at from the clock; the seed needs
// scopes closed months ago. Same arithmetic as close_scope, with a date.
const SCOPE_CLOSE = `CREATE FUNCTION pg_temp.seed_close_scope(p_scope uuid, p_on date)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE s public.categories; v numeric;
BEGIN
  SELECT * INTO s FROM public.categories WHERE id = p_scope AND is_scope AND closed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'seed: scope % missing or closed', p_scope; END IF;
  v := round(public.scope_balance(p_scope), 2);
  IF v <> 0 THEN
    INSERT INTO public.category_reallocations
      (user_id, from_category_id, to_category_id, amount, occurred_on, note, closes_scope)
    VALUES (s.user_id, CASE WHEN v < 0 THEN s.funding_category_id ELSE p_scope END,
            CASE WHEN v < 0 THEN p_scope ELSE s.funding_category_id END, abs(v), p_on, 'Scope close', true);
  END IF;
  UPDATE public.categories SET closed_at = (p_on + time '18:00') AT TIME ZONE 'Europe/Zurich' WHERE id = p_scope;
END $fn$;

-- What the books say an account held at the end of a day, posted entries only
-- (the Verlauf tab's balance).
CREATE FUNCTION pg_temp.posted_balance(p_account uuid, p_on date)
RETURNS numeric LANGUAGE sql STABLE AS $fn$
  SELECT a.opening_balance
       + coalesce((SELECT sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END)
                     FROM public.transactions t WHERE t.source_account_id = a.id AND t.occurred_on <= p_on), 0)
       + coalesce((SELECT sum(coalesce(t.destination_amount, t.amount))
                     FROM public.transactions t WHERE t.destination_account_id = a.id
                      AND t.type = 'transfer' AND t.occurred_on <= p_on), 0)
    FROM public.accounts a WHERE a.id = p_account
$fn$;`;

function users(): string {
  const rows = DEMO_USERS.map((u) => {
    const id = userId(u.key);
    return `('00000000-0000-0000-0000-000000000000', '${id}', 'authenticated', 'authenticated', '${u.email}',
   crypt(:'demo_password', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}',
   '${JSON.stringify({ name: u.name, demo: true })}', now(), now(), '', '', '', '')`;
  });
  const identities = DEMO_USERS.map((u) => {
    const id = userId(u.key);
    return `('${id}', '${id}', '${JSON.stringify({ sub: id, email: u.email, email_verified: true })}', 'email', now(), now(), now())`;
  });
  const admins = DEMO_USERS.filter((u) => u.admin).map((u) => `('${userId(u.key)}', 'admin')`);
  // One INSERT per user, in order: handle_new_user makes the first user of an empty
  // instance admin, and the explicit role below covers an instance that has others.
  return [
    ...rows.map(
      (
        r,
      ) => `INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
  email_change_token_new, email_change) VALUES
  ${r};`,
    ),
    `INSERT INTO auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at) VALUES
  ${identities.join(",\n  ")};`,
    `INSERT INTO public.user_roles (user_id, role) VALUES ${admins.join(", ")} ON CONFLICT DO NOTHING;`,
  ].join("\n");
}

// The balance-sheet identity (architecture.md §3.3.1) must close at every date.
// Checked as each user, on the 1st and 15th of every month and on the anchor day.
function verify(o: SeedOptions): string {
  const from = monthStart(o.today, -o.months);
  return DEMO_USERS.filter((u) => u.key === "lea" || u.key === "max")
    .map(
      (
        u,
      ) => `SELECT set_config('request.jwt.claims', '${JSON.stringify({ sub: userId(u.key), role: "authenticated" })}', true);
DO $verify$
DECLARE d date; v numeric;
BEGIN
  FOR d IN SELECT x::date FROM generate_series('${from}'::date, '${o.today}'::date, interval '1 day') x
            WHERE extract(day FROM x) IN (1, 15) OR x::date = '${o.today}'::date
  LOOP
    SELECT residual INTO v FROM public.envelope_reconciliation(d);
    IF abs(coalesce(v, 0)) > 0.005 THEN
      RAISE EXCEPTION 'books do not close for ${u.email} on %: residual %', d, v;
    END IF;
  END LOOP;
END $verify$;`,
    )
    .join("\n");
}

export function generate(options: Partial<SeedOptions> & { today: string }) {
  const given = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined));
  const o: SeedOptions = { ...DEFAULT_OPTIONS, ...given } as SeedOptions;
  if (!isIsoDate(o.today)) throw new Error(`--today must be yyyy-mm-dd, got ${o.today}`);
  if (!(o.scale >= 1 && Number.isInteger(o.scale)))
    throw new Error("--scale must be a whole number ≥ 1");
  // The scenarios reach ten months back and need budget history there.
  if (!(o.months >= 12 && o.months <= 36)) throw new Error("--months must be between 12 and 36");

  const out = new Out();
  buildLea(o, out);
  buildLeaScenarios(o, out);
  buildMax(o, out);

  const sql = [
    `-- Cash-Flow demo dataset. Generated, do not edit.`,
    `-- today=${o.today} seed=${o.seed} scale=${o.scale} months=${o.months}`,
    `\\set ON_ERROR_STOP on`,
    `SET client_min_messages = warning;`,
    `BEGIN;`,
    GUARD,
    `SET LOCAL search_path = public, extensions;`,
    RESET,
    users(),
    RULE_HISTORY,
    SCOPE_CLOSE,
    ...out.parts,
    verify(o),
    // The seed's own writes are not history anyone made; drop them from the audit log.
    `DELETE FROM public.audit_logs WHERE user_id IN (${DEMO_USERS.map((u) => `'${userId(u.key)}'`).join(", ")});`,
    insert("public.audit_logs", leaAuditHistory(o)),
    `COMMIT;`,
    ``,
  ].join("\n\n");

  return { sql, counts: out.counts, options: o };
}

// ---------------------------------------------------------------------- CLI --

if (import.meta.main) {
  const args = process.argv.slice(2);
  const opt = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i === -1 ? undefined : args[i + 1];
  };
  const num = (name: string) => (opt(name) === undefined ? undefined : Number(opt(name)));
  // Today in Zurich, not in UTC: just after midnight the two disagree.
  const today =
    opt("today") ?? new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" });
  const { sql, counts } = generate({
    today,
    seed: num("seed"),
    scale: num("scale"),
    months: num("months"),
  });
  process.stdout.write(sql);
  process.stderr.write(`demo seed for ${today}: ${JSON.stringify(counts)}\n`);
}

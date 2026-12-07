-- A monthly envelope with bookings in a month it has no budget row for.
--
-- "Compensate" on /reconcile creates "Reconciliation adjustment" the first time
-- it is needed, and budget rows only exist from then on. A statement dated in
-- an earlier month books the difference there, before the envelope's first
-- row. Imported or back-dated entries do the same to any monthly envelope.
-- Such a month counts as budget 0: its spending is overspend, swept at month
-- end like any other, and the books still close.
--
-- Run by scripts/dev/test-sql.sh. Raises on the first failed check.

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a1', 'sql-test@test.invalid');
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);

CREATE TEMP TABLE ids AS SELECT
  gen_random_uuid() AS acc, gen_random_uuid() AS g_inc, gen_random_uuid() AS g_exp, gen_random_uuid() AS g_sav,
  gen_random_uuid() AS salary, gen_random_uuid() AS food, gen_random_uuid() AS buffer,
  gen_random_uuid() AS adj_late, gen_random_uuid() AS adj_none;

INSERT INTO public.accounts (id, user_id, name, type, opening_balance)
  SELECT acc, auth.uid(), 'Konto', 'asset', 1000 FROM ids;
INSERT INTO public.category_groups (id, user_id, name, kind)
  SELECT g_inc, auth.uid(), 'Income', 'income'::category_group_kind FROM ids UNION ALL
  SELECT g_exp, auth.uid(), 'Living', 'expense' FROM ids UNION ALL
  SELECT g_sav, auth.uid(), 'Savings', 'savings' FROM ids;
INSERT INTO public.categories (id, user_id, name, group_id, rolls_over, opening_balance)
  SELECT salary, auth.uid(), 'Salary', g_inc, false, 0 FROM ids UNION ALL
  SELECT food, auth.uid(), 'Food', g_exp, false, 0 FROM ids UNION ALL
  SELECT buffer, auth.uid(), 'Buffer', g_sav, true, 1000 FROM ids UNION ALL
  -- Created in December, like ensureReconcileCategory: no group, rows from December on.
  SELECT adj_late, auth.uid(), 'Reconciliation adjustment', NULL, false, 0 FROM ids UNION ALL
  -- No budget row at all.
  SELECT adj_none, auth.uid(), 'Imported', g_exp, false, 0 FROM ids;
INSERT INTO public.settings (user_id, default_sweep_category_id) SELECT auth.uid(), buffer FROM ids
  ON CONFLICT (user_id) DO UPDATE SET default_sweep_category_id = EXCLUDED.default_sweep_category_id;

INSERT INTO public.category_budgets (category_id, month, amount)
  SELECT i.salary, m, 500 FROM ids i, unnest('{2026-10-01,2026-11-01,2026-12-01}'::date[]) m UNION ALL
  SELECT i.food,   m, 400 FROM ids i, unnest('{2026-10-01,2026-11-01,2026-12-01}'::date[]) m UNION ALL
  SELECT i.buffer, m, 100 FROM ids i, unnest('{2026-10-01,2026-11-01,2026-12-01}'::date[]) m UNION ALL
  SELECT i.adj_late, '2026-12-01', 0 FROM ids i;

INSERT INTO public.transactions (user_id, type, amount, source_account_id, category_id, occurred_on)
  SELECT auth.uid(), 'income'::transaction_type,  500, acc, salary,   d FROM ids, unnest('{2026-10-25,2026-11-25}'::date[]) d UNION ALL
  SELECT auth.uid(), 'expense', 350, acc, food,     d FROM ids, unnest('{2026-10-10,2026-11-10,2026-12-03}'::date[]) d UNION ALL
  -- The compensation, dated in October.
  SELECT auth.uid(), 'expense',  30, acc, adj_late, '2026-10-15' FROM ids UNION ALL
  -- A refund that came back on it in November.
  SELECT auth.uid(), 'income',   12, acc, adj_late, '2026-11-20' FROM ids UNION ALL
  -- Imported entries on an envelope with no row, last month and this month.
  SELECT auth.uid(), 'expense',  20, acc, adj_none, '2026-11-05' FROM ids UNION ALL
  SELECT auth.uid(), 'expense',   7, acc, adj_none, '2026-12-04' FROM ids;

DO $$
DECLARE
  d date;
  r record;
  v_buffer numeric;
  v_ledger numeric;
  v_buffer_id uuid := (SELECT buffer FROM ids);
BEGIN
  -- The books close on every day, mid-month and across month ends.
  FOR d IN SELECT gs::date FROM generate_series('2026-10-01'::date, '2026-12-31', '1 day') gs LOOP
    SELECT * INTO r FROM public.envelope_reconciliation(d);
    IF abs(r.residual) > 0.005 THEN
      RAISE EXCEPTION 'residual on % is %, want 0 (expense_open %, rollover %)', d, r.residual, r.expense_open, r.rollover_total;
    END IF;

    -- The sweep target's ledger adds up to its balance.
    SELECT cumulative_balance INTO v_buffer FROM public.category_savings_balance(d) WHERE category_id = v_buffer_id;
    SELECT running_balance INTO v_ledger
      FROM (SELECT running_balance, row_number() OVER () rn FROM public.category_ledger(v_buffer_id, NULL, d)) y
     ORDER BY rn DESC LIMIT 1;
    IF abs(v_buffer - v_ledger) > 0.005 THEN
      RAISE EXCEPTION 'Buffer on %: balance %, ledger %', d, v_buffer, v_ledger;
    END IF;
  END LOOP;

  -- October: Food left 50, adjustment overspent by 30 -> +20. November: Food 50,
  -- adjustment +12 (refund), Imported -20 -> +42. Plus 1000 opening, 100/month.
  SELECT cumulative_balance INTO v_buffer FROM public.category_savings_balance('2026-12-15') WHERE category_id = v_buffer_id;
  IF v_buffer <> 1000 + 300 + 20 + 42 THEN
    RAISE EXCEPTION 'Buffer on 2026-12-15 is %, want %', v_buffer, 1000 + 300 + 20 + 42;
  END IF;

  -- This month's spending on an envelope without a row is open overspend.
  SELECT * INTO r FROM public.envelope_reconciliation('2026-12-15');
  IF r.expense_open <> (400 - 350) + (0 - 0) + (0 - 7) THEN
    RAISE EXCEPTION 'expense_open on 2026-12-15 is %, want 43', r.expense_open;
  END IF;
END $$;

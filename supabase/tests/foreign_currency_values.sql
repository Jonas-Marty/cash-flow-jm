-- Bookings on foreign accounts count in budgets and scopes at their stored
-- value in the main currency (migration 20261223120000).
--
-- Run by scripts/dev/test-sql.sh. Raises on the first failed check.

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a1', 'sql-test@test.invalid');
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);

CREATE FUNCTION pg_temp.is(p_got numeric, p_want numeric, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, expected %', p_what, p_got, p_want; END IF;
END $$;
CREATE FUNCTION pg_temp.is(p_got text, p_want text, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, expected %', p_what, p_got, p_want; END IF;
END $$;
-- The books close on every day, whatever the rates.
CREATE FUNCTION pg_temp.books_close(p_what text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d date; v numeric;
BEGIN
  FOR d IN SELECT generate_series('2026-09-25'::date, '2026-12-31', '1 day') LOOP
    SELECT residual INTO v FROM public.envelope_reconciliation(d);
    IF abs(v) > 0.005 THEN RAISE EXCEPTION '%: residual % on %', p_what, v, d; END IF;
  END LOOP;
END $$;
CREATE FUNCTION pg_temp.tx(p_type text, p_on date, p_amount numeric, p_from text, p_cat text DEFAULT NULL,
                           p_to text DEFAULT NULL, p_dest numeric DEFAULT NULL, p_base numeric DEFAULT NULL)
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.transactions (user_id, type, occurred_on, amount, source_account_id, category_id,
                                   destination_account_id, destination_amount, base_amount)
  VALUES (auth.uid(), p_type::public.transaction_type, p_on, p_amount,
          (SELECT id FROM public.accounts WHERE name = p_from),
          (SELECT id FROM public.categories WHERE name = p_cat),
          (SELECT id FROM public.accounts WHERE name = p_to), p_dest, p_base)
  RETURNING id $$;
CREATE FUNCTION pg_temp.base(p_id uuid) RETURNS numeric LANGUAGE sql AS $$
  SELECT base_amount FROM public.transactions WHERE id = p_id $$;
CREATE FUNCTION pg_temp.src(p_id uuid) RETURNS text LANGUAGE sql AS $$
  SELECT base_source FROM public.transactions WHERE id = p_id $$;
CREATE FUNCTION pg_temp.held(p_acc text, OUT units numeric, OUT value numeric) LANGUAGE sql AS $$
  SELECT s.units, s.value FROM public.accounts a, public.account_base_state(a.id, 'infinity') s WHERE a.name = p_acc $$;
CREATE FUNCTION pg_temp.cat(p_name text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM public.categories WHERE name = p_name $$;
CREATE FUNCTION pg_temp.saving() RETURNS numeric LANGUAGE sql AS $$
  SELECT cumulative_balance FROM public.category_savings_balance(GREATEST(CURRENT_DATE, '2026-12-31')) WHERE name = 'Sparen' $$;

INSERT INTO public.settings (user_id, currency_code, currency_symbol) VALUES (auth.uid(), 'CHF', 'CHF')
  ON CONFLICT (user_id) DO UPDATE SET currency_code = 'CHF';
INSERT INTO public.accounts (user_id, name, type, opening_balance, currency_code, opening_base_amount) VALUES
  (auth.uid(), 'Bank', 'asset', 5000, 'CHF', NULL),
  (auth.uid(), 'Euro', 'asset', 100, 'EUR', 95),
  (auth.uid(), 'Euro 2', 'asset', 0, 'EUR', NULL),
  (auth.uid(), 'Dollar', 'asset', 0, 'USD', NULL);
INSERT INTO public.categories (user_id, name, rolls_over, opening_balance) VALUES (auth.uid(), 'Sparen', true, 3000);
INSERT INTO public.categories (user_id, name, rolls_over) VALUES (auth.uid(), 'Food', false);
UPDATE public.settings SET default_sweep_category_id = pg_temp.cat('Sparen') WHERE user_id = auth.uid();
INSERT INTO public.categories (user_id, name, rolls_over, is_scope, funding_category_id)
  SELECT auth.uid(), n, true, true, pg_temp.cat('Sparen') FROM unnest('{Trip,Old trip}'::text[]) n;
INSERT INTO public.fx_day_rates (currency_code, on_date, rate) VALUES ('EUR', '2026-11-02', 0.93), ('EUR', '2026-11-20', 0.90);

-- ---------------------------------------------------- every way in and out --
DO $$
DECLARE
  w uuid; dep uuid; ret uuid; earn uuid; e uuid; x uuid; h record; v numeric;
BEGIN
  w := pg_temp.tx('transfer', '2026-11-02', 376, 'Bank', NULL, 'Euro', 400);
  PERFORM pg_temp.is(pg_temp.src(w), 'exchange', 'withdrawal');
  PERFORM pg_temp.is((SELECT destination_base_amount FROM public.transactions WHERE id = w), 376, 'withdrawal value');

  -- Average of 100 @ 95.00 and 400 @ 376.00.
  dep := pg_temp.tx('expense', '2026-11-03', 200, 'Euro', 'Trip');
  PERFORM pg_temp.is(pg_temp.base(dep), 188.40, 'spending takes the average');
  PERFORM pg_temp.is(pg_temp.src(dep), 'average', 'spending');

  earn := pg_temp.tx('income', '2026-11-04', 50, 'Euro', 'Trip');
  PERFORM pg_temp.is(pg_temp.base(earn), 46.50, 'earned money takes the day rate');

  -- The deposit comes back when the day rate is another one: it still cancels out.
  UPDATE public.transactions SET is_reimbursable = true WHERE id = dep;
  ret := pg_temp.tx('income', '2026-11-20', 200, 'Euro', 'Trip');
  PERFORM pg_temp.is(pg_temp.base(ret), 180, 'unlinked income');
  PERFORM public.set_reimbursement_links(ret, jsonb_build_array(jsonb_build_object('original_id', dep, 'amount', 200)));
  PERFORM pg_temp.is(pg_temp.base(ret), 188.40, 'returned deposit takes the rate it was paid at');
  PERFORM pg_temp.is(pg_temp.src(ret), 'linked', 'returned deposit');
  -- Partly: 150 at the deposit's rate, 50 at the day's.
  PERFORM public.set_reimbursement_links(ret, jsonb_build_array(jsonb_build_object('original_id', dep, 'amount', 150)));
  PERFORM pg_temp.is(pg_temp.base(ret), 141.30 + 45, 'partly linked income');
  PERFORM public.set_reimbursement_links(ret, jsonb_build_array(jsonb_build_object('original_id', dep, 'amount', 200)));

  -- Changed back to francs: the loss goes to "Nicht zugeordnet".
  SELECT unallocated_transfers INTO v FROM public.envelope_reconciliation('2026-12-31');
  PERFORM pg_temp.is(v, 0, 'an exchange leaves nothing unassigned');
  x := pg_temp.tx('transfer', '2026-11-21', 100, 'Euro', NULL, 'Bank', 90);
  SELECT unallocated_transfers INTO v FROM public.envelope_reconciliation('2026-12-31');
  PERFORM pg_temp.is(v, 90 - pg_temp.base(x), 'loss on changing back');

  -- Between foreign accounts the value travels along.
  x := pg_temp.tx('transfer', '2026-11-22', 100, 'Euro', NULL, 'Dollar', 110);
  PERFORM pg_temp.is((SELECT destination_base_amount FROM public.transactions WHERE id = x), pg_temp.base(x), 'euro to dollar');

  -- Emptying the account leaves no value behind.
  SELECT * INTO h FROM pg_temp.held('Euro');
  e := pg_temp.tx('expense', '2026-11-25', h.units, 'Euro', 'Food');
  SELECT * INTO h FROM pg_temp.held('Euro');
  PERFORM pg_temp.is(h.units, 0, 'emptied'); PERFORM pg_temp.is(h.value, 0, 'nothing left over');
  PERFORM pg_temp.books_close('every way in and out');
END $$;

-- --------------------------------------------- editing, typing, no rate known --
DO $$
DECLARE
  a uuid; b uuid; c uuid;
BEGIN
  PERFORM pg_temp.tx('transfer', '2026-12-01', 95, 'Bank', NULL, 'Euro 2', 100);
  a := pg_temp.tx('expense', '2026-12-02', 10, 'Euro 2', 'Food');
  UPDATE public.transactions SET description = 'x', category_id = pg_temp.cat('Trip') WHERE id = a;
  PERFORM pg_temp.is(pg_temp.base(a), 9.50, 'other edits keep the value');
  -- Another withdrawal at another rate does not touch what is booked.
  PERFORM pg_temp.tx('transfer', '2026-12-01', 80, 'Bank', NULL, 'Euro 2', 100);
  PERFORM pg_temp.is(pg_temp.base(a), 9.50, 'a later rate changes nothing');
  UPDATE public.transactions SET amount = 20 WHERE id = a;
  PERFORM pg_temp.is(pg_temp.base(a), 19, 'another amount keeps the rate');
  UPDATE public.transactions SET base_amount = 18 WHERE id = a;
  PERFORM pg_temp.is(pg_temp.src(a), 'manual', 'typed value');
  UPDATE public.transactions SET base_amount = NULL WHERE id = a;
  PERFORM pg_temp.is(pg_temp.base(a), 17.50, 'cleared: worked out again');
  b := pg_temp.tx('expense', '2026-12-02', 10, 'Euro 2', 'Food', NULL, NULL, 9.99);
  PERFORM pg_temp.is(pg_temp.base(b), 9.99, 'typed on a new booking');

  -- No day rate for dollars: a guess, marked, and replaced once the rate is there.
  c := pg_temp.tx('income', '2026-12-05', 30, 'Dollar', 'Trip');
  PERFORM pg_temp.is(pg_temp.src(c), 'missing', 'no rate known');
  INSERT INTO public.fx_day_rates (currency_code, on_date, rate) VALUES ('USD', '2026-12-04', 0.8);
  PERFORM pg_temp.is(public.apply_base_values('{}', true), 1, 'only the missing one is filled in');
  PERFORM pg_temp.is(pg_temp.base(c), 24, 'filled in');
  PERFORM pg_temp.is(pg_temp.base(b), 9.99, 'typed value untouched');
  PERFORM pg_temp.books_close('editing');
END $$;

-- ------------------------------------------------- backdated, unlinked, overdrawn --
DO $$
DECLARE
  late uuid; early uuid; ret uuid; h record;
BEGIN
  INSERT INTO public.accounts (user_id, name, type, opening_balance, currency_code)
    VALUES (auth.uid(), 'Euro 3', 'asset', 0, 'EUR');
  PERFORM pg_temp.tx('transfer', '2026-11-01', 95, 'Bank', NULL, 'Euro 3', 100);
  PERFORM pg_temp.tx('transfer', '2026-11-10', 80, 'Bank', NULL, 'Euro 3', 100);
  late := pg_temp.tx('expense', '2026-11-12', 100, 'Euro 3', 'Food');
  early := pg_temp.tx('expense', '2026-11-03', 50, 'Euro 3', 'Food');
  PERFORM pg_temp.is(pg_temp.base(early), 47.50, 'backdated: the rate of its day');
  PERFORM pg_temp.is(pg_temp.base(late), 87.50, 'later spending keeps its value');
  -- Whatever the order, the last booking takes what is left.
  PERFORM pg_temp.is(pg_temp.base(pg_temp.tx('expense', '2026-11-13', 50, 'Euro 3', 'Food')), 40, 'the rest');
  SELECT * INTO h FROM pg_temp.held('Euro 3');
  PERFORM pg_temp.is(h.units, 0, 'emptied after backdating'); PERFORM pg_temp.is(h.value, 0, 'no value left over');

  -- Unlinked again, a repayment goes back to the rate of its day.
  UPDATE public.transactions SET is_reimbursable = true WHERE id = late;
  ret := pg_temp.tx('income', '2026-11-20', 100, 'Euro 3', 'Food');
  PERFORM public.set_reimbursement_links(ret, jsonb_build_array(jsonb_build_object('original_id', late, 'amount', 100)));
  PERFORM pg_temp.is(pg_temp.base(ret), 87.50, 'linked');
  DELETE FROM public.transaction_reimbursements WHERE settling_transaction_id = ret;
  PERFORM pg_temp.is(pg_temp.base(ret), 90, 'unlinked');
  PERFORM pg_temp.is(pg_temp.src(ret), 'day', 'unlinked');

  -- A cent more than the account holds, then topped up by a cent.
  PERFORM pg_temp.is(pg_temp.base(pg_temp.tx('expense', '2026-11-21', 100.01, 'Euro 3', 'Food')), 90.01, 'overdrawn');
  PERFORM pg_temp.books_close('backdated, unlinked, overdrawn');
END $$;

-- ------------------------------------------------ bookings from before, closed --
DO $$
DECLARE
  v_spent uuid; v_saving numeric; v_scope numeric; v_acc uuid; r record; v_n integer;
BEGIN
  -- As the app wrote them until now: no value anywhere.
  INSERT INTO public.accounts (user_id, name, type, opening_balance, currency_code)
    VALUES (auth.uid(), 'Old euro', 'asset', 50, 'EUR') RETURNING id INTO v_acc;
  PERFORM pg_temp.tx('transfer', '2026-10-01', 180, 'Bank', NULL, 'Old euro', 200);
  v_spent := pg_temp.tx('expense', '2026-10-03', 100, 'Old euro', 'Old trip');
  PERFORM pg_temp.is(pg_temp.base(v_spent), NULL::numeric, 'not converted: counts 1:1');
  PERFORM public.close_scope(pg_temp.cat('Old trip'));
  v_saving := pg_temp.saving();
  PERFORM pg_temp.books_close('before confirming');

  -- The preview writes nothing.
  SELECT * INTO r FROM public.preview_base_values(jsonb_build_object(v_acc, 45)) p
   WHERE p.kind = 'scope' AND p.ref_id = pg_temp.cat('Old trip');
  PERFORM pg_temp.is(r.before, 100, 'preview before'); PERFORM pg_temp.is(r.after, 90, 'preview after');
  PERFORM pg_temp.is(pg_temp.base(v_spent), NULL::numeric, 'preview rolled back');

  PERFORM public.apply_base_values(jsonb_build_object(v_acc, 45));
  PERFORM pg_temp.is(pg_temp.base(v_spent), 90, 'confirmed');
  IF (SELECT closed_at IS NULL FROM public.categories WHERE name = 'Old trip') THEN
    RAISE EXCEPTION 'the scope was reopened';
  END IF;
  PERFORM pg_temp.is(public.scope_balance(pg_temp.cat('Old trip')), 0, 'the closed scope holds 0');
  PERFORM pg_temp.is(pg_temp.saving() - v_saving, 10, 'the difference is back in its funding envelope');
  PERFORM pg_temp.is((SELECT count(*) FROM public.category_reallocations WHERE closes_scope), 1, 'one closing reallocation');
  PERFORM pg_temp.books_close('after confirming');
  PERFORM pg_temp.is(public.apply_base_values('{"nothing": 1}'), 0, 'confirming again changes nothing');

  -- A changed amount still reopens the scope.
  UPDATE public.transactions SET amount = 110 WHERE id = v_spent;
  IF (SELECT closed_at IS NOT NULL FROM public.categories WHERE name = 'Old trip') THEN
    RAISE EXCEPTION 'a changed amount must reopen the scope';
  END IF;
  PERFORM pg_temp.is(pg_temp.base(v_spent), 99, 'at the same rate');
  PERFORM pg_temp.books_close('reopened');
END $$;

-- ------------------------------------------------------------ split bookings --
DO $$
DECLARE g uuid := gen_random_uuid(); ids uuid[]; one uuid; v_acc uuid;
BEGIN
  INSERT INTO public.accounts (user_id, name, type, opening_balance, currency_code, opening_base_amount)
    VALUES (auth.uid(), 'Euro 5', 'asset', 200, 'EUR', 190) RETURNING id INTO v_acc;
  ids := public.save_split_group(g, '2026-12-11', 'expense', v_acc,
    '[{"amount": 60, "base_amount": 54}, {"amount": 40}]');
  PERFORM pg_temp.is(pg_temp.base(ids[1]), 54, 'typed slice');
  PERFORM pg_temp.is(pg_temp.src(ids[1]), 'manual', 'typed slice');
  PERFORM pg_temp.is(pg_temp.base(ids[2]), 38.86, 'automatic slice: average of the rest');
  -- The same value with another amount is still typed; one not sent keeps its rate.
  PERFORM public.save_split_group(g, '2026-12-11', 'expense', v_acc, jsonb_build_array(
    jsonb_build_object('id', ids[1], 'amount', 50, 'base_amount', 54), jsonb_build_object('id', ids[2], 'amount', 50)));
  PERFORM pg_temp.is(pg_temp.base(ids[1]), 54, 'typed again, not rescaled');
  PERFORM pg_temp.is(pg_temp.base(ids[2]), 48.58, 'the slice keeps its rate');
  PERFORM public.save_split_group(g, '2026-12-11', 'expense', v_acc, jsonb_build_array(
    jsonb_build_object('id', ids[1], 'amount', 50, 'base_amount', NULL), jsonb_build_object('id', ids[2], 'amount', 50)));
  PERFORM pg_temp.is(pg_temp.src(ids[1]), 'average', 'back to automatic');
  one := pg_temp.tx('expense', '2026-12-12', 10, 'Euro 5', 'Food', NULL, NULL, 9.90);
  UPDATE public.transactions SET amount = 20, base_amount = 9.90, base_source = 'typed' WHERE id = one;
  PERFORM pg_temp.is(pg_temp.base(one), 9.90, 'corrected amount, same typed value');
  PERFORM pg_temp.is(pg_temp.src(one), 'manual', 'stored as manual');
  PERFORM pg_temp.books_close('splits');
END $$;

-- ------------------------------------------------ an opening balance from 0 --
DO $$
DECLARE v_acc uuid;
BEGIN
  INSERT INTO public.accounts (user_id, name, type, opening_balance, currency_code)
    VALUES (auth.uid(), 'Euro 4', 'asset', 0, 'EUR') RETURNING id INTO v_acc;
  PERFORM pg_temp.is(public.account_is_converted(v_acc)::text, 'true', 'nothing to convert at 0');
  UPDATE public.accounts SET opening_balance = 40 WHERE id = v_acc;
  PERFORM pg_temp.is(public.account_is_converted(v_acc)::text, 'false', 'from 0: asks for a value');
  UPDATE public.accounts SET opening_base_amount = 38 WHERE id = v_acc;
  UPDATE public.accounts SET opening_balance = 80 WHERE id = v_acc;
  PERFORM pg_temp.is((SELECT opening_base_amount FROM public.accounts WHERE id = v_acc), 76, 'later changes keep the rate');
END $$;

-- ------------------------------ reviewing with a closed scope, both directions --
DO $$
DECLARE v_acc uuid; v_t uuid; v_saving numeric;
BEGIN
  INSERT INTO public.categories (user_id, name, rolls_over, opening_balance) VALUES (auth.uid(), 'Other fund', true, 500);
  INSERT INTO public.categories (user_id, name, rolls_over, is_scope, funding_category_id)
    VALUES (auth.uid(), 'Weekend', true, true, pg_temp.cat('Other fund'));
  SELECT id INTO v_acc FROM public.accounts WHERE name = 'Euro 4';
  v_t := pg_temp.tx('expense', '2026-12-10', 40, 'Euro 4', 'Weekend');
  PERFORM pg_temp.is(pg_temp.base(v_t), 38, 'at the opening rate');
  PERFORM public.close_scope(pg_temp.cat('Weekend'));
  v_saving := pg_temp.saving();
  -- Typed on the review page: dearer than it was closed at, then cheaper.
  PERFORM public.apply_base_values(jsonb_build_object(v_t, 42));
  PERFORM pg_temp.is((SELECT cumulative_balance FROM public.category_savings_balance(GREATEST(CURRENT_DATE, '2026-12-31')) WHERE name = 'Other fund'), 458, 'the funding category pays the difference');
  PERFORM public.apply_base_values(jsonb_build_object(v_t, 30));
  PERFORM pg_temp.is((SELECT cumulative_balance FROM public.category_savings_balance(GREATEST(CURRENT_DATE, '2026-12-31')) WHERE name = 'Other fund'), 470, 'and gets it back');
  PERFORM pg_temp.is(public.scope_balance(pg_temp.cat('Weekend')), 0, 'the scope holds 0');
  PERFORM pg_temp.is((SELECT (closed_at IS NOT NULL)::text FROM public.categories WHERE name = 'Weekend'), 'true', 'still closed');
  PERFORM pg_temp.is(pg_temp.saving(), v_saving, 'no other category is touched');
  PERFORM pg_temp.books_close('closed scope reviewed');
END $$;

-- ------------------------------------------------------- another main currency --
DO $$
DECLARE v_values bigint; v_refused boolean := false;
BEGIN
  SELECT count(*) INTO v_values FROM public.transactions WHERE base_amount IS NOT NULL;
  BEGIN
    UPDATE public.settings SET currency_code = 'EUR' WHERE user_id = auth.uid();
  EXCEPTION WHEN raise_exception THEN v_refused := true;
  END;
  PERFORM pg_temp.is(v_refused::text, 'true', 'refused once there are bookings');
  PERFORM pg_temp.is(public.main_currency(auth.uid()), 'CHF', 'still francs');
  PERFORM pg_temp.is((SELECT count(*) FROM public.transactions WHERE base_amount IS NOT NULL), v_values, 'no value lost');
  -- Other settings, and saving the same currency, are not affected.
  UPDATE public.settings SET currency_code = 'CHF', currency_symbol = 'Fr.' WHERE user_id = auth.uid();
  PERFORM pg_temp.books_close('main currency refused');
END $$;

-- Before the first booking it can be changed; opening values then start over.
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a2', 'sql-test-2@test.invalid');
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
INSERT INTO public.settings (user_id, currency_code, currency_symbol) VALUES (auth.uid(), 'CHF', 'CHF')
  ON CONFLICT (user_id) DO UPDATE SET currency_code = 'CHF';
INSERT INTO public.accounts (user_id, name, type, opening_balance, currency_code, opening_base_amount) VALUES
  (auth.uid(), 'New francs', 'asset', 100, 'CHF', NULL), (auth.uid(), 'New dollars', 'asset', 100, 'USD', 80);
INSERT INTO public.fx_day_rates (currency_code, on_date, rate) VALUES ('USD', '2026-12-01', 0.8);
DO $$
BEGIN
  UPDATE public.settings SET currency_code = 'EUR' WHERE user_id = auth.uid();
  PERFORM pg_temp.is(public.main_currency(auth.uid()), 'EUR', 'changed before the first booking');
  PERFORM pg_temp.is((SELECT count(*) FROM public.accounts WHERE user_id = auth.uid() AND opening_base_amount IS NOT NULL), 0, 'opening values cleared');
  PERFORM pg_temp.is((SELECT count(*) FROM public.fx_day_rates WHERE user_id = auth.uid()), 0, 'rates for the old currency are gone');
  PERFORM pg_temp.is((SELECT count(*) FROM public.foreign_account_overview() WHERE NOT converted), 2, 'both wait for a review');
END $$;

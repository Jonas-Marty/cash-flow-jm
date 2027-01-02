-- The impact preview shows debts being settled and made, exactly as saving
-- leaves them, and money owed to someone is not unallocated
-- (migration 20270102120000).
--
-- Run by scripts/dev/test-sql.sh. Raises on the first failed check.

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a1', 'sql-test@test.invalid');
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
INSERT INTO public.settings (user_id, currency_code, currency_symbol) VALUES (auth.uid(), 'CHF', 'CHF')
  ON CONFLICT (user_id) DO UPDATE SET currency_code = 'CHF';
INSERT INTO public.accounts (id, user_id, name, type, opening_balance, currency_code)
  VALUES ('00000000-0000-0000-0000-00000000000a', auth.uid(), 'Bank', 'asset', 5000, 'CHF');
INSERT INTO public.categories (id, user_id, name, rolls_over, opening_balance)
  VALUES ('00000000-0000-0000-0000-0000000000c1', auth.uid(), 'Sparen', true, 5000);
INSERT INTO public.categories (id, user_id, name, rolls_over)
  VALUES ('00000000-0000-0000-0000-0000000000c2', auth.uid(), 'Food', false);
-- Anna owes 80 for a ticket; the dinner is an ordinary expense.
INSERT INTO public.transactions (id, user_id, type, occurred_on, amount, source_account_id, category_id, is_reimbursable, reimbursable_counterparty)
VALUES ('00000000-0000-0000-0000-0000000000e1', auth.uid(), 'expense', CURRENT_DATE, 80, '00000000-0000-0000-0000-00000000000a', NULL, true, 'Anna'),
       ('00000000-0000-0000-0000-0000000000e2', auth.uid(), 'expense', CURRENT_DATE, 60, '00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000c2', false, NULL);

CREATE FUNCTION pg_temp.snap() RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.preview_impact_snapshot(CURRENT_DATE, ARRAY[date_trunc('month', CURRENT_DATE)::date]) $$;
CREATE FUNCTION pg_temp.val(p jsonb, k text) RETURNS numeric LANGUAGE sql AS $$ SELECT COALESCE((p->k->>'value')::numeric, 0) $$;
CREATE FUNCTION pg_temp.is(p_got numeric, p_want numeric, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, expected %', p_what, p_got, p_want; END IF;
END $$;
CREATE FUNCTION pg_temp.tx(t text, a numeric, x jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('type', t, 'amount', a, 'occurred_on', CURRENT_DATE,
                            'source_account_id', '00000000-0000-0000-0000-00000000000a') || x $$;
CREATE FUNCTION pg_temp.link(p_orig text, a numeric, d jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('original_id', '00000000-0000-0000-0000-0000000000' || p_orig, 'amount', a, 'decision', d))) $$;

-- Preview the ops, then save them the way the app does; every figure the
-- preview names must be what saving leaves, and nothing else may move.
CREATE FUNCTION pg_temp.same(p_what text, p_ops jsonb) RETURNS uuid[] LANGUAGE plpgsql AS $$
DECLARE b jsonb := pg_temp.snap(); a jsonb; r record; o jsonb; v_id uuid; ids uuid[] := '{}'; n int; m int; v numeric;
BEGIN
  DROP TABLE IF EXISTS p;
  CREATE TEMP TABLE p AS SELECT * FROM public.preview_transaction_impact(p_ops, '{}');
  IF EXISTS (SELECT 1 FROM p WHERE kind = 'error') THEN
    RAISE EXCEPTION '%: preview refused: %', p_what, (SELECT error FROM p WHERE kind = 'error');
  END IF;
  IF pg_temp.snap() <> b THEN RAISE EXCEPTION '%: the preview changed something', p_what; END IF;
  FOR o IN SELECT * FROM jsonb_array_elements(p_ops) LOOP
    IF o->>'op' = 'insert' THEN
      INSERT INTO public.transactions (user_id, type, amount, occurred_on, source_account_id, category_id, is_reimbursable, reimbursable_counterparty)
      SELECT auth.uid(), x.type, x.amount, x.occurred_on, x.source_account_id, x.category_id, COALESCE(x.is_reimbursable, false), x.reimbursable_counterparty
        FROM jsonb_populate_record(NULL::public.transactions, o->'row') x RETURNING id INTO v_id;
    ELSE
      v_id := (o->>'id')::uuid;
      UPDATE public.transactions SET amount = (o->'row'->>'amount')::numeric WHERE id = v_id;
    END IF;
    ids := ids || v_id;
  END LOOP;
  FOR n IN 1 .. jsonb_array_length(p_ops) LOOP
    IF p_ops->(n-1) ? 'links' THEN
      PERFORM public.apply_refund_links(ids[n], p_ops->(n-1)->'links', p_ops->(n-1)->>'counterparty');
    END IF;
  END LOOP;
  a := pg_temp.snap();
  SELECT count(*) INTO n FROM p;
  SELECT count(*) INTO m FROM (SELECT jsonb_object_keys(a) k UNION SELECT jsonb_object_keys(b)) x
   WHERE abs(pg_temp.val(a, k) - pg_temp.val(b, k)) >= 0.005;
  PERFORM pg_temp.is(n, m, p_what || ': figures that move');
  FOR r IN SELECT *, kind || CASE kind
                     WHEN 'person' THEN ':' || CASE WHEN income THEN 'owe' ELSE 'owed' END || ':' || lower(label)
                     WHEN 'month' THEN ':' || ref_id || ':' || month
                     WHEN 'unallocated' THEN '' ELSE ':' || ref_id END AS k FROM p LOOP
    PERFORM pg_temp.is(r.now, pg_temp.val(b, r.k), p_what || ': now ' || r.k);
    PERFORM pg_temp.is(r.after, pg_temp.val(a, r.k), p_what || ': after ' || r.k);
  END LOOP;
  SELECT residual INTO v FROM public.envelope_reconciliation(CURRENT_DATE);
  PERFORM pg_temp.is(v, 0, p_what || ': residual');
  RETURN ids;
END $$;

-- Anna sends 100 instead of 80: 80 repays the ticket, 20 goes back to her.
CREATE TEMP TABLE got AS SELECT pg_temp.same('too much', jsonb_build_array(
  jsonb_build_object('op', 'insert', 'row', pg_temp.tx('income', 80), 'counterparty', 'Anna',
    'links', pg_temp.link('e1', 80, '{"rest":"coming","how":"writeoff","budget":"none"}')),
  jsonb_build_object('op', 'insert', 'row', pg_temp.tx('income', 20, '{"is_reimbursable":true,"reimbursable_counterparty":"Anna"}')))) AS ids;
SELECT pg_temp.is(pg_temp.val(pg_temp.snap(), 'person:owed:anna'), 0, 'the ticket is settled');
SELECT pg_temp.is(pg_temp.val(pg_temp.snap(), 'person:owe:anna'), 20, 'you owe Anna 20');
SELECT pg_temp.is(unallocated, 0, 'her 20 are not free money'), pg_temp.is(outstanding_reimbursements, 20, 'they are in transit')
  FROM public.envelope_reconciliation(CURRENT_DATE);

-- Five back, then the rest.
SELECT pg_temp.same('5 back', jsonb_build_array(jsonb_build_object('op', 'insert', 'row', pg_temp.tx('expense', 5),
  'links', jsonb_build_array(jsonb_build_object('original_id', ids[2], 'amount', 5))))) FROM got;
SELECT pg_temp.is(unallocated, 0, 'after 5 back'), pg_temp.is(outstanding_reimbursements, 15, '15 still to go back')
  FROM public.envelope_reconciliation(CURRENT_DATE);
SELECT pg_temp.same('15 back', jsonb_build_array(jsonb_build_object('op', 'insert', 'row', pg_temp.tx('expense', 15),
  'links', jsonb_build_array(jsonb_build_object('original_id', ids[2], 'amount', 15))))) FROM got;
SELECT pg_temp.is(pg_temp.val(pg_temp.snap(), 'person:owe:anna'), 0, 'nothing owed any more');

-- Half of the ordinary dinner comes back: the other half is now owed.
SELECT pg_temp.same('part of an ordinary expense', jsonb_build_array(
  jsonb_build_object('op', 'insert', 'row', pg_temp.tx('income', 20), 'counterparty', 'Ben',
    'links', pg_temp.link('e2', 20, '{"rest":"coming","how":"writeoff","budget":"remove"}'))));
SELECT pg_temp.is(pg_temp.val(pg_temp.snap(), 'person:owed:ben'), 40, 'Ben owes the rest');

-- The rest as your own share, split off.
SELECT pg_temp.same('my share split off', jsonb_build_array(
  jsonb_build_object('op', 'insert', 'row', pg_temp.tx('income', 10), 'counterparty', 'Ben',
    'links', pg_temp.link('e2', 10, '{"rest":"mine","how":"split","budget":"none","category_id":"00000000-0000-0000-0000-0000000000c2"}'))));
SELECT pg_temp.is(pg_temp.val(pg_temp.snap(), 'person:owed:ben'), 0, 'Ben owes nothing');

-- Editing the first income down to 50: its link follows, 30 are open again.
SELECT pg_temp.same('edited down', jsonb_build_array(jsonb_build_object('op', 'update', 'id', ids[1],
  'row', jsonb_build_object('amount', 50), 'links', pg_temp.link('e1', 50)))) FROM got;
SELECT pg_temp.is(pg_temp.val(pg_temp.snap(), 'person:owed:anna'), 30, 'Anna owes 30 again');

-- apply_recurring_rule_backfill() followed by process_recurring_rules(), as the rule editor
-- calls them: each past payment exists once, whatever the user chose.
\set ON_ERROR_STOP on
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-00000000000a', 'a@test.invalid');
INSERT INTO public.accounts (id, user_id, name, type, currency_code) VALUES
  ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000000a', 'A', 'asset', 'CHF');

DO $$
DECLARE
  a CONSTANT uuid := '00000000-0000-0000-0000-00000000000a';
  acc CONSTANT uuid := '00000000-0000-0000-0000-0000000000aa';
  d CONSTANT date := '2027-01-02';
  c RECORD;
  r uuid;
  v_got int[];
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a)::text, true);
  -- Due 5 October, 5 November, 5 December. With history, November is done already.
  FOR c IN
    SELECT auto, history, mode, again,
           3 - history::int AS open_payments
      FROM unnest(ARRAY[true, false]) auto, unnest(ARRAY[true, false]) history,
           unnest(ARRAY['none', 'post', 'pending']) mode, unnest(ARRAY[false, true]) again
  LOOP
    DELETE FROM public.recurring_rules WHERE user_id = a;
    DELETE FROM public.pending_transactions WHERE user_id = a;
    DELETE FROM public.transactions WHERE user_id = a;
    INSERT INTO public.recurring_rules
      (user_id, name, type, amount, source_account_id, recurrence_interval, execution_day_rule,
       execution_day_of_month, execution_weekend_adjustment, period_day_rule, period_day_of_month,
       starts_on, auto_post)
    VALUES (a, 'R', 'expense', 10, acc, 1, 'FixedDay', 5, 'None', 'FixedDay', 1, '2026-10-01', c.auto)
    RETURNING id INTO r;
    IF c.history THEN
      INSERT INTO public.recurring_occurrences (rule_id, due_on, effective_on, status)
      VALUES (r, '2026-11-05', '2026-11-05', 'posted');
    END IF;
    PERFORM public.apply_recurring_rule_backfill(r, c.mode, d);
    PERFORM public.process_recurring_rules(d);
    IF c.again THEN
      -- Saving the rule again: the editor drops what is still planned first.
      DELETE FROM public.recurring_occurrences WHERE rule_id = r AND status = 'pending';
      PERFORM public.apply_recurring_rule_backfill(r, c.mode, d);
      PERFORM public.process_recurring_rules(d);
    END IF;

    v_got := ARRAY[
      (SELECT count(*) FROM public.transactions WHERE user_id = a),
      (SELECT count(*) FROM public.pending_transactions WHERE user_id = a),
      (SELECT count(*) FROM public.recurring_occurrences WHERE rule_id = r AND status = 'pending' AND effective_on <= d)];
    IF v_got <> ARRAY[
      CASE WHEN c.mode = 'post' THEN c.open_payments ELSE 0 END,
      CASE WHEN c.mode = 'pending' THEN c.open_payments ELSE 0 END,
      0] THEN
      RAISE EXCEPTION '%: booked, in Pending, due = %', c, v_got;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.recurring_occurrences WHERE rule_id = r AND status = 'pending' AND effective_on = '2027-01-05') THEN
      RAISE EXCEPTION '%: the next payment is not planned', c;
    END IF;
  END LOOP;
END $$;

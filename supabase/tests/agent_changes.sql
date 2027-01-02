-- save_split_group_for_user() and set_month_budgets_for_user(): only the chosen user's rows,
-- the caller's own user restored afterwards, and out of reach for signed-in users.
\set ON_ERROR_STOP on
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-00000000000a', 'a@test.invalid'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.invalid');
INSERT INTO public.accounts (id, user_id, name, type, currency_code) VALUES
  ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000000a', 'A', 'asset', 'CHF');
INSERT INTO public.categories (id, user_id, name) VALUES
  ('00000000-0000-0000-0000-0000000000ca', '00000000-0000-0000-0000-00000000000a', 'Only A');
INSERT INTO public.transactions (id, user_id, type, amount, occurred_on, source_account_id) VALUES
  ('00000000-0000-0000-0000-0000000000ea', '00000000-0000-0000-0000-00000000000a', 'expense', 10, '2026-12-01', '00000000-0000-0000-0000-0000000000aa');

DO $$
DECLARE
  a CONSTANT uuid := '00000000-0000-0000-0000-00000000000a';
  b CONSTANT uuid := '00000000-0000-0000-0000-00000000000b';
  v_slices CONSTANT jsonb := '[{"id":"00000000-0000-0000-0000-0000000000ea","amount":6},{"id":null,"amount":4}]';
  v_budget CONSTANT jsonb := '[{"category_id":"00000000-0000-0000-0000-0000000000ca","amount":50}]';
  f regprocedure;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b)::text, true);

  BEGIN
    PERFORM public.save_split_group_for_user(b, gen_random_uuid(), '2026-12-01', 'expense', '00000000-0000-0000-0000-0000000000aa', v_slices);
    RAISE EXCEPTION 'user B split an entry of user A' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  BEGIN
    PERFORM public.set_month_budgets_for_user(b, '2026-12-01', 'month', v_budget);
    RAISE EXCEPTION 'user B set a budget of user A' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;

  PERFORM public.save_split_group_for_user(a, gen_random_uuid(), '2026-12-01', 'expense', '00000000-0000-0000-0000-0000000000aa', v_slices);
  IF (SELECT array_agg(amount ORDER BY amount) FROM public.transactions WHERE user_id = a) <> '{4,6}' THEN
    RAISE EXCEPTION 'the entry was not split';
  END IF;
  PERFORM public.set_month_budgets_for_user(a, '2026-12-01', 'month', v_budget);
  IF (SELECT amount FROM public.category_budgets WHERE category_id = '00000000-0000-0000-0000-0000000000ca' AND month = '2026-12-01') <> 50 THEN
    RAISE EXCEPTION 'the budget was not set';
  END IF;

  IF auth.uid() IS DISTINCT FROM b THEN
    RAISE EXCEPTION 'the caller''s own user was not restored: %', auth.uid();
  END IF;
  FOREACH f IN ARRAY ARRAY[
    'public.save_split_group_for_user(uuid, uuid, date, text, uuid, jsonb, jsonb)',
    'public.set_month_budgets_for_user(uuid, date, text, jsonb)']::regprocedure[] LOOP
    IF has_function_privilege('authenticated', f, 'EXECUTE') OR has_function_privilege('anon', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'signed-in users must not choose the user: %', f;
    END IF;
  END LOOP;
END $$;

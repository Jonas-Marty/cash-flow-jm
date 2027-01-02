-- The *_for_user() functions of 20270102190000: only the chosen user's rows, the caller's own
-- user restored afterwards, and out of reach for signed-in users.
\set ON_ERROR_STOP on
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-00000000000a', 'a@test.invalid'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.invalid');
INSERT INTO public.accounts (id, user_id, name, type, currency_code, opening_balance) VALUES
  ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000000a', 'A', 'asset', 'CHF', 0);
INSERT INTO public.categories (id, user_id, name, rolls_over, is_scope) VALUES
  ('00000000-0000-0000-0000-0000000000ca', '00000000-0000-0000-0000-00000000000a', 'Saved', true, false),
  ('00000000-0000-0000-0000-0000000000cb', '00000000-0000-0000-0000-00000000000a', 'Trip', true, true);

DO $$
DECLARE
  a CONSTANT uuid := '00000000-0000-0000-0000-00000000000a';
  b CONSTANT uuid := '00000000-0000-0000-0000-00000000000b';
  acc CONSTANT uuid := '00000000-0000-0000-0000-0000000000aa';
  sav CONSTANT uuid := '00000000-0000-0000-0000-0000000000ca';
  trip CONSTANT uuid := '00000000-0000-0000-0000-0000000000cb';
  c text;
  f regprocedure;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b)::text, true);
  FOREACH c IN ARRAY ARRAY[
    format('SELECT public.archive_account_for_user(%L, %L, NULL, NULL, %L, NULL)', b, acc, '2026-12-01'),
    format('SELECT public.archive_savings_envelope_for_user(%L, %L, NULL)', b, sav),
    format('SELECT public.close_scope_for_user(%L, %L, NULL)', b, trip)] LOOP
    BEGIN EXECUTE c; EXCEPTION WHEN OTHERS THEN NULL; END;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.accounts WHERE id = acc AND archived)
    OR EXISTS (SELECT 1 FROM public.categories WHERE user_id = a AND (archived OR closed_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'user B changed something of user A';
  END IF;
  IF EXISTS (SELECT 1 FROM public.account_balances_as_of_for_user(b, '2026-12-01') WHERE id = acc) THEN
    RAISE EXCEPTION 'user B saw a balance of user A';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.account_balances_as_of_for_user(a, '2026-12-01') WHERE id = acc) THEN
    RAISE EXCEPTION 'no balance for the own account';
  END IF;
  PERFORM public.close_scope_for_user(a, trip, NULL);
  IF (SELECT closed_at FROM public.categories WHERE id = trip) IS NULL THEN RAISE EXCEPTION 'not closed'; END IF;
  PERFORM public.reopen_scope_for_user(a, trip);
  IF (SELECT closed_at FROM public.categories WHERE id = trip) IS NOT NULL THEN RAISE EXCEPTION 'not reopened'; END IF;
  PERFORM public.archive_savings_envelope_for_user(a, sav, NULL);
  PERFORM public.archive_account_for_user(a, acc, NULL, NULL, '2026-12-01', NULL);
  IF NOT (SELECT archived FROM public.accounts WHERE id = acc)
    OR NOT (SELECT archived FROM public.categories WHERE id = sav) THEN
    RAISE EXCEPTION 'not archived';
  END IF;

  IF auth.uid() IS DISTINCT FROM b THEN
    RAISE EXCEPTION 'the caller''s own user was not restored: %', auth.uid();
  END IF;
  FOREACH f IN ARRAY ARRAY[
    'public.archive_account_for_user(uuid, uuid, uuid, uuid, date, text)',
    'public.archive_savings_envelope_for_user(uuid, uuid, uuid)',
    'public.close_scope_for_user(uuid, uuid, text)',
    'public.reopen_scope_for_user(uuid, uuid)',
    'public.account_balances_as_of_for_user(uuid, date)']::regprocedure[] LOOP
    IF has_function_privilege('authenticated', f, 'EXECUTE') OR has_function_privilege('anon', f, 'EXECUTE') THEN
      RAISE EXCEPTION '% is open to users', f;
    END IF;
  END LOOP;
END $$;

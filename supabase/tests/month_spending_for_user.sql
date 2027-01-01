-- category_month_spending_for_user(): the chosen user's figures only, the caller's own user
-- restored afterwards, and out of reach for signed-in users.
\set ON_ERROR_STOP on
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-00000000000a', 'a@test.invalid'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.invalid');
INSERT INTO public.categories (id, user_id, name, allocated_budget) VALUES
  ('00000000-0000-0000-0000-0000000000ca', '00000000-0000-0000-0000-00000000000a', 'Only A', 10),
  ('00000000-0000-0000-0000-0000000000cb', '00000000-0000-0000-0000-00000000000b', 'Only B', 20);

DO $$
DECLARE
  v_names text[];
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b"}', true);
  SELECT array_agg(name) INTO v_names
    FROM public.category_month_spending_for_user('00000000-0000-0000-0000-00000000000a', '2026-12-01');
  IF NOT 'Only A' = ANY (v_names) OR 'Only B' = ANY (v_names) THEN
    RAISE EXCEPTION 'expected only the categories of user A, got %', v_names;
  END IF;
  IF auth.uid() IS DISTINCT FROM '00000000-0000-0000-0000-00000000000b'::uuid THEN
    RAISE EXCEPTION 'the caller''s own user was not restored: %', auth.uid();
  END IF;
  IF has_function_privilege('authenticated', 'public.category_month_spending_for_user(uuid, date)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.category_month_spending_for_user(uuid, date)', 'EXECUTE') THEN
    RAISE EXCEPTION 'signed-in users must not choose the user';
  END IF;
END $$;

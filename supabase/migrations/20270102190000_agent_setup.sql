-- Archiving accounts and savings categories, closing scopes and balances on a day know the
-- user only from a session, which an agent's token does not have. These set the user for the
-- length of the call, like save_split_group_for_user(). Only the server may choose the user.
CREATE OR REPLACE FUNCTION public.archive_account_for_user(p_user_id uuid, p_account_id uuid, p_counter_account_id uuid, p_category_id uuid, p_on date, p_description text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_claims text := current_setting('request.jwt.claims', true);
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user_id)::text, true);
  PERFORM public.archive_account(p_account_id, p_counter_account_id, p_category_id, p_on, p_description);
  PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
END;
$$;

CREATE OR REPLACE FUNCTION public.archive_savings_envelope_for_user(p_user_id uuid, p_id uuid, p_move_remaining_to uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_claims text := current_setting('request.jwt.claims', true);
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user_id)::text, true);
  PERFORM public.archive_savings_envelope(p_id, p_move_remaining_to);
  PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
END;
$$;

CREATE OR REPLACE FUNCTION public.close_scope_for_user(p_user_id uuid, p_scope_id uuid, p_note text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_claims text := current_setting('request.jwt.claims', true);
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user_id)::text, true);
  PERFORM public.close_scope(p_scope_id, p_note);
  PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
END;
$$;

CREATE OR REPLACE FUNCTION public.reopen_scope_for_user(p_user_id uuid, p_scope_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_claims text := current_setting('request.jwt.claims', true);
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user_id)::text, true);
  PERFORM public.reopen_scope(p_scope_id);
  PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
END;
$$;

CREATE OR REPLACE FUNCTION public.account_balances_as_of_for_user(p_user_id uuid, p_date date)
RETURNS TABLE(id uuid, balance numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_claims text := current_setting('request.jwt.claims', true);
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user_id)::text, true);
  RETURN QUERY SELECT b.id, b.balance FROM public.account_balances_as_of(p_date) b;
  PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.archive_account_for_user(uuid, uuid, uuid, uuid, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_account_for_user(uuid, uuid, uuid, uuid, date, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.archive_savings_envelope_for_user(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_savings_envelope_for_user(uuid, uuid, uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.close_scope_for_user(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_scope_for_user(uuid, uuid, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.reopen_scope_for_user(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reopen_scope_for_user(uuid, uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.account_balances_as_of_for_user(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_balances_as_of_for_user(uuid, date) TO service_role;

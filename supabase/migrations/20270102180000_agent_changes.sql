-- Splitting an entry and setting budgets know the user only from a session, which an agent's
-- token does not have. These set the user for the length of the call, like
-- category_month_spending_for_user(). Only the server may choose the user.
CREATE OR REPLACE FUNCTION public.save_split_group_for_user(
  p_user_id uuid, p_group_id uuid, p_occurred_on date, p_type text,
  p_source_account_id uuid, p_slices jsonb, p_location jsonb DEFAULT NULL)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_claims text := current_setting('request.jwt.claims', true);
  v_ids uuid[];
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user_id)::text, true);
  v_ids := public.save_split_group(p_group_id, p_occurred_on, p_type, p_source_account_id, p_slices, p_location);
  PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  RETURN v_ids;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_month_budgets_for_user(
  p_user_id uuid, p_month date, p_scope text, p_amounts jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_claims text := current_setting('request.jwt.claims', true);
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user_id)::text, true);
  PERFORM public.set_month_budgets(p_month, p_scope, p_amounts);
  PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_split_group_for_user(uuid, uuid, date, text, uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_split_group_for_user(uuid, uuid, date, text, uuid, jsonb, jsonb) TO service_role;
REVOKE EXECUTE ON FUNCTION public.set_month_budgets_for_user(uuid, date, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_month_budgets_for_user(uuid, date, text, jsonb) TO service_role;

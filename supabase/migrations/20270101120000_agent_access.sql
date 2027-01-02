-- Tokens for agents: what a token may do, and until when.
-- Existing tokens keep the access they always had. Levels: src/lib/tokenAccess.ts.
ALTER TABLE public.api_tokens
  ADD COLUMN IF NOT EXISTS access text NOT NULL DEFAULT 'full',
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

ALTER TABLE public.api_tokens DROP CONSTRAINT IF EXISTS api_tokens_access_check;
ALTER TABLE public.api_tokens
  ADD CONSTRAINT api_tokens_access_check CHECK (access IN ('read', 'propose', 'book', 'full'));

-- category_month_spending() knows the user only from a session, which a token caller does not
-- have. This sets the user for the length of the call. Only the server may choose the user.
CREATE OR REPLACE FUNCTION public.category_month_spending_for_user(p_user_id uuid, p_month date)
RETURNS TABLE(category_id uuid, name text, group_id uuid, group_name text, kind public.category_group_kind, rolls_over boolean, is_scope boolean, sort_order integer, group_sort_order integer, allocated numeric, spent_or_received numeric, variance numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_claims text := current_setting('request.jwt.claims', true);
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user_id)::text, true);
  RETURN QUERY SELECT * FROM public.category_month_spending(p_month);
  PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.category_month_spending_for_user(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.category_month_spending_for_user(uuid, date) TO service_role;

NOTIFY pgrst, 'reload schema';

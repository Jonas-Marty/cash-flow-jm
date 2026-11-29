-- Daily balance history of one account, for comparing against e-banking
-- (/reconcile, tab "Verlauf").
--
-- account_history(p_account_id, p_from, p_to) returns everything the page needs
-- to list one row per day that has a change:
--
--   start_balance   posted balance at the end of p_from - 1 (same rule as the
--                   account_balances view: opening balance + posted entries;
--                   pending items and unposted recurring occurrences excluded)
--   opening_balance the account's opening balance
--   has_older       whether any posted entry lies before p_from
--   transactions    posted entries in [p_from, p_to], signed from this
--                   account's point of view
--   unposted        every unposted item on or before p_to, whatever its date,
--                   so the page can show a cumulative "incl. unposted" balance:
--                   pending confirmations (status 'pending') and recurring
--                   occurrences still 'pending' (due, not posted, not skipped)
--   statements      bank balances recorded in account_statements in the range
--
-- Read-only, runs as the caller so RLS applies; auth.uid() is checked as well.

CREATE OR REPLACE FUNCTION public.account_history(p_account_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH acc AS (
    SELECT a.* FROM public.accounts a
     WHERE a.id = p_account_id AND a.user_id = auth.uid()
  ),
  posted AS (
    SELECT t.id, t.occurred_on, t.created_at, t.type, t.description,
           t.category_id,
           CASE WHEN t.source_account_id = p_account_id THEN t.destination_account_id
                ELSE t.source_account_id END AS other_account_id,
           CASE WHEN t.source_account_id = p_account_id THEN
                  CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END
                ELSE COALESCE(t.destination_amount, t.amount) END AS signed
      FROM public.transactions t
     WHERE t.user_id = auth.uid()
       AND (t.source_account_id = p_account_id
            OR (t.destination_account_id = p_account_id AND t.type = 'transfer'))
  ),
  pend AS (
    SELECT 'pending'::text AS kind, p.id, p.occurred_on,
           COALESCE(NULLIF(p.description, ''), p.suggested_description) AS description,
           CASE WHEN p.source_account_id = p_account_id THEN
                  CASE WHEN p.type = 'income' THEN p.amount ELSE -p.amount END
                ELSE COALESCE(p.destination_amount, p.amount) END AS signed
      FROM public.pending_transactions p
     WHERE p.user_id = auth.uid() AND p.status = 'pending'
       AND (p.source_account_id = p_account_id
            OR (p.destination_account_id = p_account_id AND p.type = 'transfer'))
       AND p.occurred_on <= p_to
  ),
  rec AS (
    SELECT 'recurring'::text AS kind, o.id, o.effective_on AS occurred_on,
           r.name AS description,  -- the description is a template (${date:…})
           (CASE WHEN r.source_account_id = p_account_id AND r.type <> 'income' THEN -1 ELSE 1 END)
             * COALESCE(o.proposed_amount,
                        CASE WHEN r.is_variable_amount THEN r.estimated_amount ELSE r.amount END,
                        0) AS signed
      FROM public.recurring_occurrences o
      JOIN public.recurring_rules r ON r.id = o.rule_id
     WHERE r.user_id = auth.uid() AND o.status = 'pending'
       AND (r.source_account_id = p_account_id
            OR (r.destination_account_id = p_account_id AND r.type = 'transfer'))
       AND o.effective_on <= p_to
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM acc) THEN NULL ELSE jsonb_build_object(
    'opening_balance', (SELECT opening_balance FROM acc),
    'start_balance', (SELECT opening_balance FROM acc)
                     + COALESCE((SELECT SUM(signed) FROM posted WHERE occurred_on < p_from), 0),
    'has_older', EXISTS (SELECT 1 FROM posted WHERE occurred_on < p_from),
    'transactions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', x.id, 'occurred_on', x.occurred_on, 'type', x.type,
               'description', x.description, 'amount', x.signed,
               'category', c.name, 'other_account', oa.name)
             ORDER BY x.occurred_on, x.created_at, x.id)
        FROM posted x
        LEFT JOIN public.categories c ON c.id = x.category_id
        LEFT JOIN public.accounts oa ON oa.id = x.other_account_id
       WHERE x.occurred_on BETWEEN p_from AND p_to), '[]'::jsonb),
    'unposted', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'kind', u.kind, 'id', u.id, 'occurred_on', u.occurred_on,
               'description', u.description, 'amount', u.signed)
             ORDER BY u.occurred_on, u.kind, u.id)
        FROM (SELECT * FROM pend UNION ALL SELECT * FROM rec) u), '[]'::jsonb),
    'statements', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', s.id, 'as_of', s.as_of, 'statement_balance', s.statement_balance,
               'source', s.source, 'status', s.status)
             ORDER BY s.as_of, s.updated_at DESC)
        FROM public.account_statements s
       WHERE s.account_id = p_account_id AND s.user_id = auth.uid()
         AND s.as_of BETWEEN p_from AND p_to), '[]'::jsonb)
  ) END;
$function$;

REVOKE EXECUTE ON FUNCTION public.account_history(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.account_history(uuid, date, date) TO authenticated;

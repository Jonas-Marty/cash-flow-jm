-- A monthly envelope's month without a budget row counts as budget 0.
--
-- Monthly envelopes reached the books only through their category_budgets
-- rows: envelope_reconciliation's open remainder and unswept leftovers, the
-- sweep in category_savings_balance, the sweep rows in category_ledger and the
-- Auswirkung card all started from the rows and looked up the spending. A
-- booking in a month the envelope has no row for counted nowhere, and the
-- envelopes-against-accounts check on /envelopes was off by its amount.
--
-- Rows only exist from the month an envelope was created (ensure_month_budgets
-- fills up to the current month and never before the first row). So it hits
-- "Reconciliation adjustment", which ensureReconcileCategory creates the first
-- time a statement is compensated: a statement dated in an earlier month books
-- the difference before the envelope's first row. Back-dated and imported
-- entries do the same to any monthly envelope.
--
-- monthly_envelope_months(p_to) now gives every month a monthly envelope has a
-- row or a booking in, with budget 0 where there is no row. All four start from
-- it. Such a month is overspent by what was booked, and at month end the
-- overspend is swept to the target like any other. Rolling envelopes and
-- scopes are unchanged: they sum their bookings directly. No rows are
-- written, so the budget grid still shows those months as not decided.
--
-- The functions are pg_get_functiondef of the previous definitions with those
-- parts edited. Test: supabase/tests/backdated_monthly_envelope.sql.

CREATE OR REPLACE FUNCTION public.monthly_envelope_months(p_to date)
 RETURNS TABLE(category_id uuid, month date, allocated numeric, spent numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  -- Signed expense-minus-income, as everywhere else: income on an expense
  -- envelope is a refund, expense on an income envelope a correction.
  WITH monthly AS (
    SELECT c.id FROM public.categories c
     WHERE c.user_id = auth.uid() AND c.rolls_over = false
  ),
  budgeted AS (
    SELECT cb.category_id, cb.month, cb.amount
      FROM public.category_budgets cb
      JOIN monthly mo ON mo.id = cb.category_id
     WHERE cb.month <= p_to
  ),
  booked AS (
    SELECT t.category_id, date_trunc('month', t.occurred_on)::date AS month,
           SUM(CASE WHEN t.type = 'expense' THEN t.amount
                    WHEN t.type = 'income' THEN -t.amount ELSE 0 END) AS spent
      FROM public.transactions t
      JOIN monthly mo ON mo.id = t.category_id
     WHERE t.user_id = auth.uid() AND t.occurred_on <= p_to
     GROUP BY 1, 2
  )
  SELECT COALESCE(b.category_id, s.category_id), COALESCE(b.month, s.month),
         COALESCE(b.amount, 0), COALESCE(s.spent, 0)
    FROM budgeted b
    FULL JOIN booked s ON s.category_id = b.category_id AND s.month = b.month
$function$;

REVOKE ALL ON FUNCTION public.monthly_envelope_months(date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.monthly_envelope_months(date) TO authenticated;

CREATE OR REPLACE FUNCTION public.envelope_reconciliation(p_as_of date)
 RETURNS TABLE(accounts_total numeric, rollover_total numeric, expense_open numeric, income_open numeric, outstanding_reimbursements numeric, unallocated numeric, residual numeric, unallocated_openings numeric, unallocated_uncategorized numeric, unallocated_transfers numeric, unallocated_plan_gap numeric, unallocated_assigned numeric, unallocated_unswept numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_month_start date := date_trunc('month', p_as_of)::date;
  v_accounts numeric := 0;
  v_rollover numeric := 0;
  v_expense_open numeric := 0;
  v_income_open numeric := 0;
  v_outstanding numeric := 0;
  v_uncat numeric := 0;
  v_fx numeric := 0;
  v_plan_gap numeric := 0;
  v_unassigned_openings numeric := 0;
  v_assigned numeric := 0;
  v_unswept numeric := 0;
  v_unallocated numeric := 0;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;

  -- Real money: openings, plus every transaction that moved any.
  SELECT COALESCE(SUM(
    a.opening_balance
    + COALESCE((
        SELECT SUM(CASE WHEN t.type = 'expense' THEN -t.amount
                        WHEN t.type = 'income' THEN t.amount
                        WHEN t.type = 'transfer' THEN -t.amount END)
        FROM public.transactions t
        WHERE t.source_account_id = a.id AND t.user_id = v_uid AND t.occurred_on <= p_as_of
      ), 0)
    + COALESCE((
        SELECT SUM(COALESCE(t.destination_amount, t.amount))
        FROM public.transactions t
        WHERE t.destination_account_id = a.id AND t.user_id = v_uid
          AND t.type = 'transfer' AND t.occurred_on <= p_as_of
      ), 0)
  ), 0)
  INTO v_accounts
  FROM public.accounts a
  WHERE a.user_id = v_uid;

  -- Envelopes that carry forward, including scopes.
  SELECT COALESCE(SUM(cumulative_balance), 0)
    INTO v_rollover
    FROM public.category_savings_balance(p_as_of);

  -- Envelopes that reset monthly hold only the current month's remainder;
  -- earlier months have already been swept into the target.
  -- A month without a budget row counts as budget 0 (monthly_envelope_months).
  SELECT COALESCE(SUM(m.allocated - m.spent), 0)
    INTO v_expense_open
    FROM public.monthly_envelope_months(p_as_of) m
    JOIN public.categories c ON c.id = m.category_id
    LEFT JOIN public.category_groups g ON g.id = c.group_id
   WHERE COALESCE(g.kind, 'expense'::category_group_kind) <> 'income'
     AND m.month = v_month_start;

  -- An income envelope is a conduit: it starts the month owing the plan and is
  -- settled when the salary lands. Negative before payday, zero after.
  SELECT COALESCE(SUM(-m.spent - m.allocated), 0)
    INTO v_income_open
    FROM public.monthly_envelope_months(p_as_of) m
    JOIN public.categories c ON c.id = m.category_id
    JOIN public.category_groups g ON g.id = c.group_id
   WHERE g.kind = 'income'
     AND m.month = v_month_start;

  -- Money you laid out for someone else and have not got back. It belongs to no
  -- envelope because it is an asset in transit, not spending. Only the
  -- uncategorised ones: a categorised original is already charged to its
  -- envelope, where the refund nets against it.
  SELECT COALESCE(-SUM(GREATEST(0, t.amount - COALESCE((
            SELECT SUM(l.amount) FROM public.transaction_reimbursements l
             JOIN public.transactions st ON st.id = l.settling_transaction_id
             WHERE l.original_transaction_id = t.id AND st.occurred_on <= p_as_of), 0))), 0)
    INTO v_outstanding
    FROM public.transactions t
   WHERE t.user_id = v_uid
     AND t.is_reimbursable = true
     AND t.reimbursable_status = 'open'
     AND t.category_id IS NULL
     AND t.occurred_on <= p_as_of;

  -- Everything else that has to live somewhere for the books to close.
  SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END), 0)
    INTO v_uncat
    FROM public.transactions t
   WHERE t.user_id = v_uid AND t.category_id IS NULL
     AND t.type <> 'transfer' AND t.occurred_on <= p_as_of;

  SELECT COALESCE(SUM(COALESCE(t.destination_amount, t.amount) - t.amount), 0)
    INTO v_fx
    FROM public.transactions t
   WHERE t.user_id = v_uid AND t.type = 'transfer' AND t.occurred_on <= p_as_of;

  -- Planned income that was never assigned to an envelope (or over-assigned).
  -- Zero while the plan balances; this is where it surfaces when it stops.
  SELECT COALESCE(SUM(
           CASE WHEN g.kind = 'income' AND NOT c.rolls_over THEN cb.amount ELSE -cb.amount END
         ), 0)
    INTO v_plan_gap
    FROM public.category_budgets cb
    JOIN public.categories c ON c.id = cb.category_id
    LEFT JOIN public.category_groups g ON g.id = c.group_id
   WHERE c.user_id = v_uid
     AND c.is_scope = false
     AND cb.month <= p_as_of;

  -- Opening money not yet handed to an envelope. Same predicate the balance
  -- function counts, so what one adds the other drops.
  SELECT COALESCE((SELECT SUM(a.opening_balance) FROM public.accounts a
                    WHERE a.user_id = v_uid), 0)
       - COALESCE((SELECT SUM(c.opening_balance) FROM public.categories c
                    WHERE c.user_id = v_uid AND c.rolls_over = true AND c.is_scope = false), 0)
    INTO v_unassigned_openings;

  -- Assigned by hand: a reallocation with no source budget takes money out of
  -- here into a budget; one with no target gives it back.
  SELECT COALESCE(SUM(CASE WHEN r.from_category_id IS NULL THEN -r.amount
                           WHEN r.to_category_id IS NULL THEN r.amount ELSE 0 END), 0)
    INTO v_assigned
    FROM public.category_reallocations r
   WHERE r.user_id = v_uid AND r.occurred_on <= p_as_of
     AND (r.from_category_id IS NULL OR r.to_category_id IS NULL);

  -- Leftovers of monthly envelopes that have nowhere to go: no target on the
  -- envelope, its group or in Settings. category_savings_balance sweeps them
  -- into no envelope, so they are still nobody's money. Same months and the
  -- same allocated-minus-spent as the sweep.
  SELECT COALESCE(SUM(CASE WHEN COALESCE(g.kind, 'expense'::category_group_kind) = 'income'
                           THEN -m.spent - m.allocated
                           ELSE m.allocated - m.spent END), 0)
    INTO v_unswept
    FROM public.monthly_envelope_months(p_as_of) m
    JOIN public.categories c ON c.id = m.category_id
    LEFT JOIN public.category_groups g ON g.id = c.group_id
   WHERE m.month + INTERVAL '1 month' <= p_as_of
     AND COALESCE(c.sweep_target_category_id, g.sweep_target_category_id,
                  (SELECT s.default_sweep_category_id FROM public.settings s WHERE s.user_id = v_uid LIMIT 1)) IS NULL;

  -- Partitioned so outstanding_reimbursements is not counted twice.
  v_unallocated := v_uncat - v_outstanding + v_fx + v_plan_gap + v_unassigned_openings + v_assigned + v_unswept;

  accounts_total := v_accounts;
  rollover_total := v_rollover;
  expense_open := v_expense_open;
  income_open := v_income_open;
  outstanding_reimbursements := v_outstanding;
  unallocated := v_unallocated;
  residual := v_accounts - (v_rollover + v_expense_open + v_income_open + v_outstanding + v_unallocated);
  unallocated_openings := v_unassigned_openings;
  unallocated_uncategorized := v_uncat - v_outstanding;
  unallocated_transfers := v_fx;
  unallocated_plan_gap := v_plan_gap;
  unallocated_assigned := v_assigned;
  unallocated_unswept := v_unswept;
  RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.category_savings_balance(p_as_of date)
 RETURNS TABLE(category_id uuid, name text, archived boolean, cumulative_balance numeric, month_activity numeric, from_transactions numeric, from_reallocations numeric, from_sweeps numeric, from_allocations numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_month_start date := date_trunc('month', p_as_of)::date;
  v_month_end date := (date_trunc('month', p_as_of) + INTERVAL '1 month')::date;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;

  RETURN QUERY
  WITH savings AS (
    SELECT c.id, c.name, c.archived, c.is_scope, c.opening_balance
      FROM public.categories c
     WHERE c.user_id = v_uid AND c.rolls_over = true
  ),
  -- transactions credited/debited directly on the envelope
  tx AS (
    SELECT t.category_id,
      SUM(CASE
        WHEN t.type = 'income' AND t.occurred_on <= p_as_of THEN t.amount
        WHEN t.type = 'expense' AND t.occurred_on <= p_as_of THEN -t.amount
        ELSE 0 END) AS cum,
      SUM(CASE
        WHEN t.type = 'income' AND t.occurred_on >= v_month_start AND t.occurred_on < v_month_end THEN t.amount
        WHEN t.type = 'expense' AND t.occurred_on >= v_month_start AND t.occurred_on < v_month_end THEN -t.amount
        ELSE 0 END) AS mth
    FROM public.transactions t
    JOIN savings s ON s.id = t.category_id
    WHERE t.user_id = v_uid
    GROUP BY t.category_id
  ),
  -- the monthly allocation, credited in full on day 1 of each month.
  -- Scopes are excluded: they sit outside the monthly plan.
  alloc AS (
    SELECT cb.category_id AS cid,
      SUM(CASE WHEN cb.month <= p_as_of THEN cb.amount ELSE 0 END) AS cum,
      SUM(CASE WHEN cb.month = v_month_start THEN cb.amount ELSE 0 END) AS mth
    FROM public.category_budgets cb
    JOIN savings s ON s.id = cb.category_id
    WHERE s.is_scope = false
    GROUP BY cb.category_id
  ),
  -- What the envelope already held on day one. Assigned once in Settings, not
  -- derived, and deliberately excluded for scopes, which are funded at close.
  opening AS (
    SELECT s.id AS cid, COALESCE(s.opening_balance, 0) AS cum
      FROM savings s WHERE s.is_scope = false
  ),
  rin AS (
    SELECT r.to_category_id AS cid,
      SUM(CASE WHEN r.occurred_on <= p_as_of THEN r.amount ELSE 0 END) AS cum,
      SUM(CASE WHEN r.occurred_on >= v_month_start AND r.occurred_on < v_month_end THEN r.amount ELSE 0 END) AS mth
    FROM public.category_reallocations r
    WHERE r.user_id = v_uid
    GROUP BY r.to_category_id
  ),
  rout AS (
    SELECT r.from_category_id AS cid,
      SUM(CASE WHEN r.occurred_on <= p_as_of THEN r.amount ELSE 0 END) AS cum,
      SUM(CASE WHEN r.occurred_on >= v_month_start AND r.occurred_on < v_month_end THEN r.amount ELSE 0 END) AS mth
    FROM public.category_reallocations r
    WHERE r.user_id = v_uid
    GROUP BY r.from_category_id
  ),
  default_target AS (
    SELECT default_sweep_category_id AS tgt FROM public.settings WHERE user_id = v_uid LIMIT 1
  ),
  -- Swept from non-rolling envelopes once a month is fully elapsed. Income
  -- envelopes are included: a bonus or a short month has to reach an envelope
  -- too, otherwise it silently stops being anyone's money.
  -- A month without a budget row counts as budget 0 (monthly_envelope_months).
  per_env_spent AS (
    SELECT m.category_id, m.month, m.allocated, m.spent,
           COALESCE(g.kind, 'expense'::category_group_kind) = 'income' AS is_income,
           COALESCE(c.sweep_target_category_id, g.sweep_target_category_id, (SELECT tgt FROM default_target)) AS target_cid
      FROM public.monthly_envelope_months(p_as_of) m
      JOIN public.categories c ON c.id = m.category_id
      LEFT JOIN public.category_groups g ON g.id = c.group_id
     WHERE m.month + INTERVAL '1 month' <= p_as_of
  ),
  sweeps AS (
    -- spent is signed expense-minus-income, so an income envelope's variance
    -- is (received - allocated) = (-spent) - allocated.
    SELECT target_cid AS cid,
           SUM(CASE WHEN is_income THEN (-spent) - allocated
                    ELSE allocated - spent END) AS cum
    FROM per_env_spent
    WHERE target_cid IS NOT NULL
    GROUP BY target_cid
  )
  SELECT
    s.id, s.name, s.archived,
    COALESCE(tx.cum, 0) + COALESCE(alloc.cum, 0) + COALESCE(opening.cum, 0) + COALESCE(rin.cum, 0) - COALESCE(rout.cum, 0) + COALESCE(sweeps.cum, 0) AS cumulative_balance,
    COALESCE(tx.mth, 0) + COALESCE(alloc.mth, 0) + COALESCE(rin.mth, 0) - COALESCE(rout.mth, 0) AS month_activity,
    COALESCE(tx.cum, 0) AS from_transactions,
    COALESCE(rin.cum, 0) - COALESCE(rout.cum, 0) AS from_reallocations,
    COALESCE(sweeps.cum, 0) AS from_sweeps,
    COALESCE(alloc.cum, 0) + COALESCE(opening.cum, 0) AS from_allocations
  FROM savings s
  LEFT JOIN tx ON tx.category_id = s.id
  LEFT JOIN alloc ON alloc.cid = s.id
  LEFT JOIN opening ON opening.cid = s.id
  LEFT JOIN rin ON rin.cid = s.id
  LEFT JOIN rout ON rout.cid = s.id
  LEFT JOIN sweeps ON sweeps.cid = s.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.category_ledger(p_category_id uuid, p_from date, p_to date)
 RETURNS TABLE(entry_key text, occurred_on date, kind text, amount numeric, running_balance numeric, transaction_id uuid, reallocation_id uuid, counterpart_category_id uuid, account_id uuid, description text, meta jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_cat public.categories%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  SELECT * INTO v_cat FROM public.categories c WHERE c.id = p_category_id AND c.user_id = v_uid;
  IF NOT FOUND THEN RETURN; END IF;

  RETURN QUERY
  WITH default_target AS (
    SELECT s.default_sweep_category_id AS tgt FROM public.settings s WHERE s.user_id = v_uid LIMIT 1
  ),
  -- Non-rolling envelopes and where their leftovers go, as in the balance function.
  sweepers AS (
    SELECT c.id, COALESCE(g.kind, 'expense'::category_group_kind) = 'income' AS is_income,
           COALESCE(c.sweep_target_category_id, g.sweep_target_category_id, (SELECT tgt FROM default_target)) AS target_cid
      FROM public.categories c
      LEFT JOIN public.category_groups g ON g.id = c.group_id
     WHERE c.user_id = v_uid AND c.rolls_over = false
  ),
  relevant_sweepers AS (
    SELECT sw.* FROM sweepers sw
     WHERE (v_cat.rolls_over AND sw.target_cid = p_category_id)
        OR (NOT v_cat.rolls_over AND sw.id = p_category_id)
  ),
  -- Every month with a budget row or a booking; no row counts as budget 0.
  sweep_rows AS (
    SELECT m.category_id AS source_cid, rs.target_cid, m.month,
           (m.month + INTERVAL '1 month')::date AS on_date,
           rs.is_income, m.allocated,
           CASE WHEN rs.is_income THEN -m.spent ELSE m.spent END AS actual,
           CASE WHEN rs.is_income THEN -m.spent - m.allocated
                ELSE m.allocated - m.spent END AS variance
      FROM public.monthly_envelope_months(p_to) m
      JOIN relevant_sweepers rs ON rs.id = m.category_id
     WHERE (m.month + INTERVAL '1 month')::date <= p_to
  ),
  entries AS (
    SELECT 'opening'::text AS e_key, NULL::date AS e_on, 'opening'::text AS e_kind,
           v_cat.opening_balance AS e_amount, 0 AS e_ord, ''::text AS e_tie,
           NULL::uuid AS e_tx, NULL::uuid AS e_re, NULL::uuid AS e_cp, NULL::uuid AS e_acc,
           NULL::text AS e_desc, NULL::jsonb AS e_meta
     WHERE v_cat.rolls_over AND NOT v_cat.is_scope AND COALESCE(v_cat.opening_balance, 0) <> 0

    UNION ALL
    SELECT 'alloc-' || cb.month, cb.month, 'allocation', cb.amount, 2, '',
           NULL, NULL, NULL, NULL, NULL, jsonb_build_object('month', cb.month)
      FROM public.category_budgets cb
     WHERE cb.category_id = p_category_id AND NOT v_cat.is_scope
       AND cb.amount <> 0 AND cb.month <= p_to

    UNION ALL
    SELECT CASE WHEN v_cat.rolls_over THEN 'sweep-' || sr.source_cid || '-' || sr.month
                ELSE 'sweep-out-' || sr.month END,
           sr.on_date,
           CASE WHEN v_cat.rolls_over THEN 'sweep_in' ELSE 'sweep_out' END,
           CASE WHEN v_cat.rolls_over THEN sr.variance ELSE -sr.variance END,
           1, sr.source_cid::text,
           NULL, NULL,
           CASE WHEN v_cat.rolls_over THEN sr.source_cid ELSE sr.target_cid END,
           NULL, NULL,
           jsonb_build_object('month', sr.month, 'allocated', sr.allocated,
                              'actual', sr.actual, 'income', sr.is_income)
      FROM sweep_rows sr
     WHERE sr.variance <> 0
       -- A leftover with nowhere to go stays in its envelope's month; the
       -- balance function drops it too, so only show it leaving when it does.
       AND (v_cat.rolls_over OR sr.target_cid IS NOT NULL)

    UNION ALL
    SELECT 'realloc-' || r.id || CASE WHEN r.to_category_id = p_category_id THEN '-in' ELSE '-out' END,
           r.occurred_on, 'reallocation',
           CASE WHEN r.to_category_id = p_category_id THEN r.amount ELSE -r.amount END,
           3, r.created_at::text || r.id::text,
           r.transaction_id, r.id,
           CASE WHEN r.to_category_id = p_category_id THEN r.from_category_id ELSE r.to_category_id END,
           NULL, r.note, NULL
      FROM public.category_reallocations r
     WHERE r.user_id = v_uid AND r.occurred_on <= p_to
       AND (r.to_category_id = p_category_id OR r.from_category_id = p_category_id)

    UNION ALL
    SELECT 'tx-' || t.id, t.occurred_on, 'transaction',
           CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END,
           4, t.created_at::text || t.id::text,
           t.id, NULL, NULL, t.source_account_id, t.description, NULL
      FROM public.transactions t
     WHERE t.user_id = v_uid AND t.category_id = p_category_id
       AND t.type IN ('income', 'expense') AND t.occurred_on <= p_to
  ),
  ran AS (
    SELECT e.*,
           SUM(e.e_amount) OVER (
             ORDER BY COALESCE(e.e_on, '-infinity'::date), e.e_ord, e.e_tie, e.e_key
             ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS e_running
      FROM entries e
  )
  SELECT r.e_key, r.e_on, r.e_kind, r.e_amount, r.e_running,
         r.e_tx, r.e_re, r.e_cp, r.e_acc, r.e_desc, r.e_meta
    FROM ran r
   WHERE p_from IS NULL OR (r.e_on IS NOT NULL AND r.e_on >= p_from)
   ORDER BY COALESCE(r.e_on, '-infinity'::date), r.e_ord, r.e_tie, r.e_key;
END;
$function$;

CREATE OR REPLACE FUNCTION public.preview_impact_snapshot(p_as_of date, p_months date[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH default_target AS (
    SELECT default_sweep_category_id AS tgt FROM public.settings WHERE user_id = auth.uid() LIMIT 1
  )
  SELECT COALESCE(jsonb_object_agg(k, v), '{}'::jsonb) FROM (
    SELECT 'account:' || a.id AS k,
           jsonb_build_object('kind', 'account', 'id', a.id, 'value', public.account_balance(a.id)) AS v
      FROM public.accounts a
     WHERE a.user_id = auth.uid() AND NOT a.archived
    UNION ALL
    SELECT 'envelope:' || b.category_id,
           jsonb_build_object('kind', 'envelope', 'id', b.category_id, 'value', b.cumulative_balance)
      FROM public.category_savings_balance(p_as_of) b
    UNION ALL
    -- Swept the way category_savings_balance() sweeps: a month that is over
    -- sends its leftover to the budget's, its group's or the default target.
    -- Up to this month, a month without a budget row has budget 0, as there;
    -- category_month_spending would show the row before it or the template.
    SELECT 'month:' || r.category_id || ':' || m.month,
           jsonb_build_object('kind', 'month', 'id', r.category_id, 'month', m.month,
                              'income', r.kind = 'income', 'allocated', b.allocated,
                              'value', CASE WHEN r.kind = 'income' THEN r.spent_or_received
                                            ELSE b.allocated - r.spent_or_received END,
                              'closed', m.month + INTERVAL '1 month' <= p_as_of,
                              'sweep_target', CASE
                                WHEN m.month + INTERVAL '1 month' <= p_as_of
                                THEN COALESCE(c.sweep_target_category_id, g.sweep_target_category_id,
                                              (SELECT tgt FROM default_target))
                              END)
      FROM unnest(p_months) AS m(month)
      CROSS JOIN LATERAL public.category_month_spending(m.month) r
      JOIN public.categories c ON c.id = r.category_id
      LEFT JOIN public.category_groups g ON g.id = c.group_id
      CROSS JOIN LATERAL (
        SELECT CASE WHEN m.month <= date_trunc('month', p_as_of)::date
                    THEN COALESCE((SELECT cb.amount FROM public.category_budgets cb
                                    WHERE cb.category_id = r.category_id AND cb.month = m.month), 0)
                    ELSE r.allocated END AS allocated
      ) b
     WHERE NOT r.rolls_over AND NOT r.is_scope
    UNION ALL
    SELECT 'unallocated',
           jsonb_build_object('kind', 'unallocated', 'value', e.unallocated)
      FROM public.envelope_reconciliation(p_as_of) e
    UNION ALL
    SELECT 'person:' || p.dir || ':' || p.who,
           jsonb_build_object('kind', 'person', 'label', p.label, 'income', p.dir = 'owe', 'value', p.open)
      FROM (
        SELECT CASE WHEN t.type = 'income' THEN 'owe' ELSE 'owed' END AS dir,
               lower(btrim(COALESCE(t.reimbursable_counterparty, ''))) AS who,
               min(btrim(COALESCE(t.reimbursable_counterparty, ''))) AS label,
               SUM(GREATEST(0, t.amount - COALESCE((
                 SELECT SUM(l.amount) FROM public.transaction_reimbursements l
                  WHERE l.original_transaction_id = t.id), 0))) AS open
          FROM public.transactions t
         WHERE t.user_id = auth.uid()
           AND t.is_reimbursable
           AND t.reimbursable_status = 'open'
           AND t.type <> 'transfer'
         GROUP BY 1, 2
      ) p
  ) s;
$function$;


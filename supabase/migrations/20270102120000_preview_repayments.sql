-- Debts in the impact preview and in the books.
--
-- 1. envelope_reconciliation: an open reimbursable INCOME (money lent to you, or
--    sent to you by mistake, that goes back) was subtracted from the money in
--    transit like an expense. CHF 20 owed to someone showed as CHF 40 more in
--    "unallocated"; it is now CHF 20 in transit and nothing unallocated.
-- 2. preview_transaction_impact: an operation may carry `links` and
--    `counterparty`, the arguments of apply_refund_links() for that row. They
--    are applied in the trial run, so the preview shows debts being settled and
--    what the repayment decisions change on the expenses.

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
    COALESCE(a.opening_base_amount, a.opening_balance)
    + COALESCE((
        SELECT SUM(CASE WHEN t.type = 'expense' THEN -COALESCE(t.base_amount, t.amount)
                        WHEN t.type = 'income' THEN COALESCE(t.base_amount, t.amount)
                        WHEN t.type = 'transfer' THEN -COALESCE(t.base_amount, t.amount) END)
        FROM public.transactions t
        WHERE t.source_account_id = a.id AND t.user_id = v_uid AND t.occurred_on <= p_as_of
      ), 0)
    + COALESCE((
        SELECT SUM(COALESCE(t.destination_base_amount, t.destination_amount, t.amount))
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
  -- envelope, where the refund nets against it. An income counts the other way
  -- round: money that is to go back to someone is in your account, not yours.
  SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN 1 ELSE -1 END * COALESCE(t.base_amount, t.amount) / t.amount * GREATEST(0, t.amount - COALESCE((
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
  SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN COALESCE(t.base_amount, t.amount) ELSE -COALESCE(t.base_amount, t.amount) END), 0)
    INTO v_uncat
    FROM public.transactions t
   WHERE t.user_id = v_uid AND t.category_id IS NULL
     AND t.type <> 'transfer' AND t.occurred_on <= p_as_of;

  SELECT COALESCE(SUM(COALESCE(t.destination_base_amount, t.destination_amount, t.amount) - COALESCE(t.base_amount, t.amount)), 0)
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
  SELECT COALESCE((SELECT SUM(COALESCE(a.opening_base_amount, a.opening_balance)) FROM public.accounts a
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

CREATE OR REPLACE FUNCTION public.preview_transaction_impact(p_ops jsonb, p_entry_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS TABLE(kind text, ref_id uuid, month date, label text, now numeric, without numeric, after numeric, allocated numeric, income boolean, closed boolean, sweep_target uuid, error text)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_op jsonb;
  v_row jsonb;
  v_dates date[];
  v_months date[];
  v_as_of date;
  v_now jsonb;
  v_without jsonb;
  v_after jsonb;
  v_error text := NULL;
  v_id uuid;
  v_linked jsonb := '[]'::jsonb;
  r public.transactions%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  IF jsonb_typeof(p_ops) IS DISTINCT FROM 'array' OR jsonb_array_length(p_ops) = 0 THEN RETURN; END IF;
  p_entry_ids := COALESCE(p_entry_ids, '{}');

  -- Every date the change touches: new dates, and the current dates of the
  -- rows it updates or deletes or that make up the entry.
  SELECT array_agg(DISTINCT d) INTO v_dates FROM (
    SELECT (o->'row'->>'occurred_on')::date AS d FROM jsonb_array_elements(p_ops) o
     WHERE o->'row' ? 'occurred_on'
    UNION
    SELECT t.occurred_on FROM jsonb_array_elements(p_ops) o
      JOIN public.transactions t ON t.id = (o->>'id')::uuid
     WHERE o->>'op' IN ('update', 'delete')
    UNION
    SELECT t.occurred_on FROM public.transactions t WHERE t.id = ANY (p_entry_ids)
    UNION
    SELECT CURRENT_DATE FROM jsonb_array_elements(p_ops) o
     WHERE o->>'op' = 'insert' AND NOT (o->'row' ? 'occurred_on')
  ) x WHERE d IS NOT NULL;
  v_dates := COALESCE(v_dates, ARRAY[CURRENT_DATE]);
  SELECT array_agg(DISTINCT date_trunc('month', d)::date) INTO v_months FROM unnest(v_dates) d;
  SELECT GREATEST(CURRENT_DATE, MAX(d)) INTO v_as_of FROM unnest(v_dates) d;

  v_now := public.preview_impact_snapshot(v_as_of, v_months);
  v_without := v_now;

  IF cardinality(p_entry_ids) > 0 THEN
    BEGIN
      DELETE FROM public.transactions WHERE id = ANY (p_entry_ids) AND user_id = v_uid;
      v_without := public.preview_impact_snapshot(v_as_of, v_months);
      RAISE EXCEPTION 'preview rolled back' USING ERRCODE = 'P0099';
    EXCEPTION
      WHEN SQLSTATE 'P0099' THEN NULL;
      WHEN OTHERS THEN v_error := SQLERRM;
    END;
  END IF;

  IF v_error IS NULL THEN
    BEGIN
      FOR v_op IN SELECT * FROM jsonb_array_elements(p_ops) LOOP
        v_row := COALESCE(v_op->'row', '{}'::jsonb);
        v_id := (v_op->>'id')::uuid;
        r := jsonb_populate_record(NULL::public.transactions, v_row);
        IF v_op->>'op' = 'insert' THEN
          INSERT INTO public.transactions
            (user_id, type, amount, base_amount, destination_amount, source_account_id, destination_account_id,
             category_id, occurred_on, description, difference_category_id, is_reimbursable,
             reimbursable_counterparty)
          VALUES
            (v_uid, r.type, r.amount, r.base_amount, r.destination_amount, r.source_account_id, r.destination_account_id,
             r.category_id, COALESCE(r.occurred_on, CURRENT_DATE), r.description, r.difference_category_id,
             COALESCE(r.is_reimbursable, false), r.reimbursable_counterparty)
          RETURNING id INTO v_id;
        ELSIF v_op->>'op' = 'update' THEN
          UPDATE public.transactions t SET
            type = CASE WHEN v_row ? 'type' THEN r.type ELSE t.type END,
            amount = CASE WHEN v_row ? 'amount' THEN r.amount ELSE t.amount END,
            base_amount = CASE WHEN v_row ? 'base_amount' THEN r.base_amount ELSE t.base_amount END,
            base_source = CASE WHEN v_row ->> 'base_source' = 'typed' THEN 'typed' ELSE t.base_source END,
            destination_amount = CASE WHEN v_row ? 'destination_amount' THEN r.destination_amount ELSE t.destination_amount END,
            source_account_id = CASE WHEN v_row ? 'source_account_id' THEN r.source_account_id ELSE t.source_account_id END,
            destination_account_id = CASE WHEN v_row ? 'destination_account_id' THEN r.destination_account_id ELSE t.destination_account_id END,
            category_id = CASE WHEN v_row ? 'category_id' THEN r.category_id ELSE t.category_id END,
            occurred_on = CASE WHEN v_row ? 'occurred_on' THEN r.occurred_on ELSE t.occurred_on END,
            description = CASE WHEN v_row ? 'description' THEN r.description ELSE t.description END,
            difference_category_id = CASE WHEN v_row ? 'difference_category_id' THEN r.difference_category_id ELSE t.difference_category_id END,
            is_reimbursable = CASE WHEN v_row ? 'is_reimbursable' THEN COALESCE(r.is_reimbursable, false) ELSE t.is_reimbursable END,
            reimbursable_counterparty = CASE WHEN v_row ? 'reimbursable_counterparty' THEN r.reimbursable_counterparty ELSE t.reimbursable_counterparty END
           WHERE t.id = (v_op->>'id')::uuid AND t.user_id = v_uid;
        ELSIF v_op->>'op' = 'delete' THEN
          DELETE FROM public.transactions WHERE id = (v_op->>'id')::uuid AND user_id = v_uid;
        ELSE
          RAISE EXCEPTION 'unknown preview operation %', v_op->>'op';
        END IF;
        IF v_op->>'op' <> 'delete' AND jsonb_typeof(v_op->'links') = 'array' THEN
          v_linked := v_linked || jsonb_build_array(jsonb_build_object('id', v_id, 'links', v_op->'links', 'counterparty', v_op->>'counterparty'));
        END IF;
      END LOOP;

      -- What the rows repay, once all of them are there, as saving does it.
      FOR v_op IN SELECT * FROM jsonb_array_elements(v_linked) LOOP
        PERFORM public.apply_refund_links((v_op->>'id')::uuid, v_op->'links', v_op->>'counterparty');
      END LOOP;

      v_after := public.preview_impact_snapshot(v_as_of, v_months);
      RAISE EXCEPTION 'preview rolled back' USING ERRCODE = 'P0099';
    EXCEPTION
      WHEN SQLSTATE 'P0099' THEN NULL;
      WHEN OTHERS THEN v_error := SQLERRM;
    END;
  END IF;

  IF v_error IS NOT NULL THEN
    kind := 'error'; error := v_error;
    RETURN NEXT;
    RETURN;
  END IF;

  RETURN QUERY
  WITH keys AS (
    SELECT k FROM jsonb_object_keys(v_now) k
    UNION SELECT k FROM jsonb_object_keys(v_without) k
    UNION SELECT k FROM jsonb_object_keys(v_after) k
  ), j AS (
    SELECT COALESCE(v_after->k, v_now->k, v_without->k) AS meta,
           COALESCE((v_now->k->>'value')::numeric, 0) AS n,
           COALESCE((v_without->k->>'value')::numeric, 0) AS w,
           COALESCE((v_after->k->>'value')::numeric, 0) AS a
      FROM keys
  )
  SELECT j.meta->>'kind', (j.meta->>'id')::uuid, (j.meta->>'month')::date, j.meta->>'label',
         j.n, j.w, j.a,
         (j.meta->>'allocated')::numeric, (j.meta->>'income')::boolean, (j.meta->>'closed')::boolean,
         (j.meta->>'sweep_target')::uuid, NULL::text
    FROM j
   WHERE abs(j.a - j.n) >= 0.005 OR abs(j.a - j.w) >= 0.005;
END;
$function$;

NOTIFY pgrst, 'reload schema';

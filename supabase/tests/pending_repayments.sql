-- Pending entries that repay an expense: confirming links them in any order, never for more
-- than is open, and never to somebody else's expense.
\set ON_ERROR_STOP on
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-00000000000a', 'a@test.invalid'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.invalid');
INSERT INTO public.accounts (id, user_id, name, type) VALUES
  ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000000a', 'Bank A', 'asset'),
  ('00000000-0000-0000-0000-0000000000ab', '00000000-0000-0000-0000-00000000000b', 'Bank B', 'asset');

CREATE FUNCTION pg_temp.confirm(p_id uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  INSERT INTO public.transactions (user_id, source_account_id, amount, type, occurred_on, is_reimbursable)
  SELECT user_id, source_account_id, amount, type, occurred_on, is_reimbursable
    FROM public.pending_transactions WHERE id = p_id RETURNING id INTO v;
  UPDATE public.pending_transactions SET status = 'confirmed', confirmed_transaction_id = v WHERE id = p_id;
  RETURN v;
END $$;

DO $$
DECLARE
  a uuid := '00000000-0000-0000-0000-00000000000a';
  acc uuid := '00000000-0000-0000-0000-0000000000aa';
  e uuid; i1 uuid; i2 uuid; i3 uuid; foreign_i uuid; v_exp uuid; v_late uuid; v_foreign uuid;
  v_sum numeric; v_status text;
BEGIN
  INSERT INTO public.pending_transactions (user_id, source_account_id, amount, type, occurred_on, is_reimbursable)
  VALUES (a, acc, 30, 'expense', '2027-01-02', true) RETURNING id INTO e;
  INSERT INTO public.pending_transactions (user_id, source_account_id, amount, type, occurred_on, repays_pending_id)
  VALUES (a, acc, 12, 'income', '2027-01-02', e) RETURNING id INTO i1;
  INSERT INTO public.pending_transactions (user_id, source_account_id, amount, type, occurred_on, repays_pending_id)
  VALUES (a, acc, 12, 'income', '2027-01-02', e) RETURNING id INTO i2;
  INSERT INTO public.pending_transactions (user_id, source_account_id, amount, type, occurred_on, repays_pending_id)
  VALUES (a, acc, 12, 'income', '2027-01-02', e) RETURNING id INTO i3;
  INSERT INTO public.pending_transactions (user_id, source_account_id, amount, type, occurred_on, repays_pending_id)
  VALUES ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000ab', 5, 'income', '2027-01-02', e)
  RETURNING id INTO foreign_i;

  v_foreign := pg_temp.confirm(foreign_i);
  PERFORM pg_temp.confirm(i1);            -- before the expense
  v_exp := pg_temp.confirm(e);
  PERFORM pg_temp.confirm(i2);            -- after it
  SELECT SUM(amount) INTO v_sum FROM public.transaction_reimbursements WHERE original_transaction_id = v_exp;
  IF v_sum IS DISTINCT FROM 24 THEN RAISE EXCEPTION 'expected 24 linked, got %', v_sum; END IF;

  v_late := pg_temp.confirm(i3);          -- pays 12, only 6 are open
  SELECT amount INTO v_sum FROM public.transaction_reimbursements WHERE settling_transaction_id = v_late;
  SELECT reimbursable_status INTO v_status FROM public.transactions WHERE id = v_exp;
  IF v_sum IS DISTINCT FROM 6 OR v_status <> 'settled' THEN
    RAISE EXCEPTION 'expected 6 linked and settled, got % and %', v_sum, v_status;
  END IF;
  IF EXISTS (SELECT 1 FROM public.transaction_reimbursements WHERE settling_transaction_id = v_foreign) THEN
    RAISE EXCEPTION 'linked to another user''s expense';
  END IF;

  -- No link: the expense is settled, the income repays something already, another currency.
  INSERT INTO public.transactions (user_id, source_account_id, amount, type, occurred_on)
  VALUES (a, acc, 5, 'income', '2027-01-02') RETURNING id INTO i1;
  IF public.link_repayment(a, v_exp, i1) <> 0 THEN RAISE EXCEPTION 'linked to a settled expense'; END IF;
  INSERT INTO public.transactions (user_id, source_account_id, amount, type, occurred_on)
  VALUES (a, acc, 50, 'expense', '2027-01-02') RETURNING id INTO v_exp;
  IF public.link_repayment(a, v_exp, v_late) <> 0 THEN RAISE EXCEPTION 'one income linked twice'; END IF;
  INSERT INTO public.accounts (user_id, name, type, currency_code) VALUES (a, 'Euro', 'asset', 'EUR') RETURNING id INTO acc;
  INSERT INTO public.transactions (user_id, source_account_id, amount, type, occurred_on)
  VALUES (a, acc, 5, 'income', '2027-01-02') RETURNING id INTO i2;
  IF public.link_repayment(a, v_exp, i2) <> 0 THEN RAISE EXCEPTION 'linked across currencies'; END IF;
  IF public.link_repayment(a, v_exp, i1) <> 5 THEN RAISE EXCEPTION 'a plain link failed'; END IF;
END $$;

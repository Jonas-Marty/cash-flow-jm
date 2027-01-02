-- A pending entry can already say that it will be paid back, or which expense it
-- repays. The link itself is made when the user confirms, in whatever order the
-- entries are confirmed.
ALTER TABLE public.pending_transactions
  ADD COLUMN IF NOT EXISTS is_reimbursable boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reimbursable_counterparty text,
  ADD COLUMN IF NOT EXISTS repays_transaction_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS repays_pending_id uuid REFERENCES public.pending_transactions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS pending_transactions_repays_pending_idx
  ON public.pending_transactions (repays_pending_id) WHERE repays_pending_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pending_transactions_repays_transaction_idx
  ON public.pending_transactions (repays_transaction_id) WHERE repays_transaction_id IS NOT NULL;

COMMENT ON COLUMN public.pending_transactions.repays_transaction_id IS
  'Booked expense this income repays; linked on confirm.';
COMMENT ON COLUMN public.pending_transactions.repays_pending_id IS
  'Expense still pending (or confirmed since) that this income repays; linked once both are booked.';

-- Links an income to the expense it repays, for as much as is still open, and
-- returns the linked amount. Returns 0 and changes nothing where a link makes no
-- sense: another user's rows, an income that repays something already, another
-- currency, or an expense that is settled, written off or cancelled.
-- Runs as the caller: for a signed-in user row-level security hides other users' rows,
-- whatever p_user_id says; the server (service_role) passes the token's user.
CREATE OR REPLACE FUNCTION public.link_repayment(p_user_id uuid, p_original_id uuid, p_settling_id uuid)
RETURNS numeric
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  o public.transactions%ROWTYPE;
  s public.transactions%ROWTYPE;
  v_amount numeric;
BEGIN
  SELECT * INTO o FROM public.transactions
   WHERE id = p_original_id AND user_id = p_user_id AND type = 'expense' FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT * INTO s FROM public.transactions
   WHERE id = p_settling_id AND user_id = p_user_id AND type = 'income';
  IF NOT FOUND THEN RETURN 0; END IF;
  IF o.is_reimbursable AND o.reimbursable_status IS DISTINCT FROM 'open' THEN RETURN 0; END IF;
  IF (SELECT currency_code FROM public.accounts WHERE id = o.source_account_id)
     IS DISTINCT FROM (SELECT currency_code FROM public.accounts WHERE id = s.source_account_id) THEN
    RETURN 0;
  END IF;
  IF EXISTS (SELECT 1 FROM public.transaction_reimbursements WHERE settling_transaction_id = s.id) THEN
    RETURN 0;
  END IF;

  SELECT round(LEAST(s.amount, o.amount - COALESCE(SUM(amount), 0)), 2) INTO v_amount
    FROM public.transaction_reimbursements WHERE original_transaction_id = o.id;
  IF v_amount <= 0 THEN RETURN 0; END IF;

  IF NOT o.is_reimbursable THEN
    UPDATE public.transactions
       SET is_reimbursable = true, reimbursable_status = 'open', reimbursable_flagged_by_link = true
     WHERE id = o.id;
  END IF;
  INSERT INTO public.transaction_reimbursements (user_id, original_transaction_id, settling_transaction_id, amount)
  VALUES (p_user_id, o.id, s.id, v_amount);
  RETURN v_amount;
END;
$$;

REVOKE ALL ON FUNCTION public.link_repayment(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_repayment(uuid, uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.link_confirmed_pending()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_id uuid;
BEGIN
  -- This entry repays an expense that is booked, now or earlier.
  PERFORM public.link_repayment(
    NEW.user_id,
    COALESCE(NEW.repays_transaction_id,
             (SELECT confirmed_transaction_id FROM public.pending_transactions WHERE id = NEW.repays_pending_id)),
    NEW.confirmed_transaction_id);
  -- Entries confirmed before the expense they repay.
  FOR v_id IN
    SELECT confirmed_transaction_id FROM public.pending_transactions
     WHERE repays_pending_id = NEW.id AND status = 'confirmed' AND confirmed_transaction_id IS NOT NULL
     ORDER BY occurred_on, created_at, id
  LOOP
    PERFORM public.link_repayment(NEW.user_id, NEW.confirmed_transaction_id, v_id);
  END LOOP;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS pending_transactions_link_confirmed ON public.pending_transactions;
CREATE TRIGGER pending_transactions_link_confirmed
  AFTER UPDATE ON public.pending_transactions
  FOR EACH ROW
  WHEN (NEW.status = 'confirmed' AND OLD.status IS DISTINCT FROM 'confirmed'
        AND NEW.confirmed_transaction_id IS NOT NULL)
  EXECUTE FUNCTION public.link_confirmed_pending();

NOTIFY pgrst, 'reload schema';

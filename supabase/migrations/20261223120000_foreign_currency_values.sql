-- Foreign currency: every booking on a foreign account also has a value in the
-- main currency, stored once. Budgets, scopes and "Nicht zugeordnet" add up
-- that value.
--
-- Until now they added up transactions.amount whatever the account's currency,
-- so € 340 of holiday cash counted as CHF 340 and closing a scope took too much
-- (or too little) from its funding envelope.
--
-- 1. transactions.base_amount: what the booking is worth in the main currency.
--    For a transfer, what left the source; destination_base_amount is what
--    arrived. NULL on main-currency accounts, where the amount is the value.
--    accounts.opening_base_amount is the same for an opening balance.
--
-- 2. A trigger fills it in when a booking is saved, and nothing changes it
--    afterwards on its own: exchange rates move, past scopes and months do not.
--      money in    transfer from the main currency: what was paid for it
--                  income that repays an expense: the rate of that expense
--                  other income: the day's rate
--      money out   the average rate of what the account holds; the booking that
--                  empties the account takes all that is left
--    base_source says which rule applied. 'manual' is a value the user typed;
--    'missing' is a guess because no rate was known, replaced once one is.
--
-- 3. Existing foreign bookings keep NULL and so keep counting 1:1. Nothing
--    moves on deploy. An account with such rows is "not converted", and new
--    bookings on it stay 1:1 too, until the user has seen the old and new
--    totals on /currencies and confirmed them (propose_, preview_ and
--    apply_base_values).
--
-- 4. A changed value in a closed scope settles the scope again at the new total,
--    on the day it was closed; it stays closed. (A changed amount still reopens.)
--
-- 5. fx_day_rates caches the day rates the app fetched, per user: the database
--    cannot fetch them itself.

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS base_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS destination_base_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS base_source text;
ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_base_source_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_base_source_check
  CHECK (base_source IS NULL OR base_source IN ('exchange', 'average', 'linked', 'day', 'manual', 'missing'));
ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_base_amount_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_base_amount_check
  CHECK (COALESCE(base_amount, 0) >= 0 AND COALESCE(destination_base_amount, 0) >= 0);

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS opening_base_amount numeric(14,2);

CREATE TABLE IF NOT EXISTS public.fx_day_rates (
  user_id uuid NOT NULL DEFAULT auth.uid(),
  currency_code text NOT NULL,
  on_date date NOT NULL,
  -- Units of the user's main currency for one unit of currency_code.
  rate numeric NOT NULL CHECK (rate > 0),
  PRIMARY KEY (user_id, currency_code, on_date)
);
ALTER TABLE public.fx_day_rates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own fx rates" ON public.fx_day_rates;
CREATE POLICY "own fx rates" ON public.fx_day_rates FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
REVOKE ALL ON public.fx_day_rates FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fx_day_rates TO authenticated;
GRANT ALL ON public.fx_day_rates TO service_role;

CREATE OR REPLACE FUNCTION public.main_currency(p_user_id uuid)
 RETURNS text LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT s.currency_code FROM public.settings s
                    WHERE s.user_id = p_user_id ORDER BY s.created_at LIMIT 1), 'CHF');
$function$;

-- The day's rate: that day's, or the last one before it (no rates are published
-- at weekends). NULL when none is known within ten days.
CREATE OR REPLACE FUNCTION public.fx_day_rate(p_user_id uuid, p_currency text, p_on date)
 RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT r.rate FROM public.fx_day_rates r
   WHERE r.user_id = p_user_id AND r.currency_code = p_currency
     AND r.on_date <= p_on AND r.on_date > p_on - 10
   ORDER BY r.on_date DESC LIMIT 1;
$function$;

-- Whether a foreign account's money all has a value. p_skip leaves one booking out.
CREATE OR REPLACE FUNCTION public.account_is_converted(p_account_id uuid, p_skip uuid DEFAULT NULL)
 RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT NOT EXISTS (SELECT 1 FROM public.accounts a
                      WHERE a.id = p_account_id AND a.opening_balance <> 0 AND a.opening_base_amount IS NULL)
     AND NOT EXISTS (SELECT 1 FROM public.transactions t
                      WHERE t.source_account_id = p_account_id AND t.base_amount IS NULL
                        AND t.id IS DISTINCT FROM p_skip)
     AND NOT EXISTS (SELECT 1 FROM public.transactions t
                      WHERE t.destination_account_id = p_account_id AND t.type = 'transfer'
                        AND t.destination_base_amount IS NULL AND t.id IS DISTINCT FROM p_skip);
$function$;

-- What a foreign account holds at the end of a day, in its own currency and in value.
CREATE OR REPLACE FUNCTION public.account_base_state(p_account_id uuid, p_on date, p_skip uuid DEFAULT NULL)
 RETURNS TABLE(units numeric, value numeric)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT a.opening_balance + COALESCE(s.units, 0) + COALESCE(d.units, 0),
         COALESCE(a.opening_base_amount, a.opening_balance) + COALESCE(s.value, 0) + COALESCE(d.value, 0)
    FROM public.accounts a
    LEFT JOIN LATERAL (
      SELECT SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END) AS units,
             SUM(CASE WHEN t.type = 'income' THEN COALESCE(t.base_amount, t.amount)
                      ELSE -COALESCE(t.base_amount, t.amount) END) AS value
        FROM public.transactions t
       WHERE t.source_account_id = a.id AND t.occurred_on <= p_on AND t.id IS DISTINCT FROM p_skip
    ) s ON true
    LEFT JOIN LATERAL (
      SELECT SUM(COALESCE(t.destination_amount, t.amount)) AS units,
             SUM(COALESCE(t.destination_base_amount, t.destination_amount, t.amount)) AS value
        FROM public.transactions t
       WHERE t.destination_account_id = a.id AND t.type = 'transfer'
         AND t.occurred_on <= p_on AND t.id IS DISTINCT FROM p_skip
    ) d ON true
   WHERE a.id = p_account_id;
$function$;

-- A stand-in when no day rate is known: the exchange into the account closest in time.
CREATE OR REPLACE FUNCTION public.nearest_exchange_rate(p_account_id uuid, p_on date)
 RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT t.amount / t.destination_amount
    FROM public.transactions t
    JOIN public.accounts s ON s.id = t.source_account_id
   WHERE t.destination_account_id = p_account_id AND t.type = 'transfer' AND t.destination_amount > 0
     AND s.currency_code = public.main_currency(s.user_id)
   ORDER BY abs(t.occurred_on - p_on), t.occurred_on LIMIT 1;
$function$;

-- The value of one booking on a converted foreign account, by the rules above.
-- Transfers count as money out here; what they bring in is the trigger's part.
CREATE OR REPLACE FUNCTION public.base_value_for(
  p_account_id uuid, p_type public.transaction_type, p_on date, p_amount numeric, p_skip uuid DEFAULT NULL)
 RETURNS TABLE(base numeric, source text)
 LANGUAGE plpgsql STABLE SET search_path TO 'public'
AS $function$
DECLARE
  v_acc public.accounts%ROWTYPE;
  v_units numeric;
  v_value numeric;
  v_rate numeric;
BEGIN
  SELECT * INTO v_acc FROM public.accounts WHERE id = p_account_id;
  IF p_type <> 'income' THEN
    SELECT s.units, s.value INTO v_units, v_value FROM public.account_base_state(p_account_id, p_on, p_skip) s;
    IF v_units > 0 AND v_value > 0 THEN
      base := CASE WHEN p_amount = v_units THEN v_value ELSE round(p_amount * v_value / v_units, 2) END;
      source := 'average';
      RETURN NEXT; RETURN;
    END IF;
  END IF;
  v_rate := public.fx_day_rate(v_acc.user_id, v_acc.currency_code, p_on);
  source := CASE WHEN v_rate IS NULL THEN 'missing' ELSE 'day' END;
  base := round(p_amount * COALESCE(v_rate, public.nearest_exchange_rate(p_account_id, p_on), 1), 2);
  RETURN NEXT;
END;
$function$;

-- What the form shows before saving. converted = false: the account still counts 1:1.
CREATE OR REPLACE FUNCTION public.suggest_base_amount(
  p_account_id uuid, p_type text, p_on date, p_amount numeric, p_skip uuid DEFAULT NULL)
 RETURNS TABLE(base numeric, source text, converted boolean)
 LANGUAGE plpgsql STABLE SET search_path TO 'public'
AS $function$
DECLARE
  v_acc public.accounts%ROWTYPE;
BEGIN
  SELECT * INTO v_acc FROM public.accounts WHERE id = p_account_id AND user_id = auth.uid();
  IF NOT FOUND OR v_acc.currency_code = public.main_currency(v_acc.user_id) OR COALESCE(p_amount, 0) <= 0 THEN RETURN; END IF;
  converted := public.account_is_converted(p_account_id, p_skip);
  IF converted THEN
    SELECT b.base, b.source INTO base, source
      FROM public.base_value_for(p_account_id, p_type::public.transaction_type, p_on, p_amount, p_skip) b;
  END IF;
  RETURN NEXT;
END;
$function$;

-- True while apply_base_values() (or a currency change) writes values itself.
CREATE OR REPLACE FUNCTION public.base_values_given()
 RETURNS boolean LANGUAGE sql STABLE
AS $function$ SELECT COALESCE(current_setting('app.base_values_given', true), '') = 'on' $function$;

CREATE OR REPLACE FUNCTION public.set_base_amount()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_main text;
  v_src text;
  v_dst text;
  v_src_foreign boolean;
  v_dst_foreign boolean;
  v_typed numeric := NULL;
BEGIN
  IF public.base_values_given() THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.amount = OLD.amount AND NEW.type = OLD.type
       AND NEW.source_account_id = OLD.source_account_id
       AND NEW.destination_account_id IS NOT DISTINCT FROM OLD.destination_account_id
       AND NEW.destination_amount IS NOT DISTINCT FROM OLD.destination_amount
       AND NEW.base_amount IS NOT DISTINCT FROM OLD.base_amount
       AND (NEW.occurred_on = OLD.occurred_on OR OLD.base_source IS DISTINCT FROM 'day') THEN
      NEW.destination_base_amount := OLD.destination_base_amount;
      NEW.base_source := OLD.base_source;
      RETURN NEW;
    END IF;
    IF NEW.base_amount IS DISTINCT FROM OLD.base_amount THEN v_typed := NEW.base_amount; END IF;
  ELSE
    v_typed := NEW.base_amount;
  END IF;

  v_main := public.main_currency(NEW.user_id);
  SELECT currency_code INTO v_src FROM public.accounts WHERE id = NEW.source_account_id;
  SELECT currency_code INTO v_dst FROM public.accounts WHERE id = NEW.destination_account_id;
  v_src_foreign := COALESCE(v_src <> v_main, false);
  v_dst_foreign := COALESCE(NEW.type = 'transfer' AND v_dst <> v_main, false);

  IF (NOT v_src_foreign AND NOT v_dst_foreign)
     -- An account whose older bookings count 1:1 stays that way until they are confirmed.
     OR (v_src_foreign AND NOT public.account_is_converted(NEW.source_account_id, NEW.id))
     OR (v_dst_foreign AND NOT public.account_is_converted(NEW.destination_account_id, NEW.id)) THEN
    NEW.base_amount := NULL;
    NEW.destination_base_amount := NULL;
    NEW.base_source := NULL;
    RETURN NEW;
  END IF;

  IF NOT v_src_foreign THEN
    NEW.base_amount := NULL;
    NEW.base_source := 'exchange';
  ELSIF v_typed IS NOT NULL AND NEW.type <> 'transfer' THEN
    NEW.base_amount := round(v_typed, 2);
    NEW.base_source := 'manual';
  ELSIF TG_OP = 'UPDATE' AND NEW.type <> 'transfer' AND OLD.type = NEW.type
        AND OLD.source_account_id = NEW.source_account_id
        AND OLD.base_amount IS NOT NULL AND NEW.base_amount IS NOT NULL
        AND NEW.amount <> OLD.amount THEN
    -- Another amount at the rate the booking already has.
    NEW.base_amount := round(NEW.amount * OLD.base_amount / OLD.amount, 2);
    NEW.base_source := OLD.base_source;
  ELSE
    SELECT b.base, b.source INTO NEW.base_amount, NEW.base_source
      FROM public.base_value_for(NEW.source_account_id, NEW.type, NEW.occurred_on, NEW.amount, NEW.id) b;
  END IF;

  NEW.destination_base_amount := CASE
    WHEN NOT v_dst_foreign THEN NULL
    -- More arrived than was sent, in the same currency: the extra has a value too.
    WHEN v_src = v_dst THEN round(COALESCE(NEW.base_amount, NEW.amount) * COALESCE(NEW.destination_amount, NEW.amount) / NEW.amount, 2)
    ELSE COALESCE(NEW.base_amount, NEW.amount) END;
  RETURN NEW;
END;
$function$;

-- After the other BEFORE triggers (they run by name), which clean up the row.
DROP TRIGGER IF EXISTS trg_zz_set_base_amount ON public.transactions;
CREATE TRIGGER trg_zz_set_base_amount
  BEFORE INSERT OR UPDATE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.set_base_amount();

-- An income that repays expenses is worth what those were, so a returned
-- deposit cancels out exactly; the rest of it has the day's rate.
CREATE OR REPLACE FUNCTION public.revalue_repayment(p_income_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  t public.transactions%ROWTYPE;
  v_linked numeric;
  v_linked_base numeric;
  v_rest record;
BEGIN
  SELECT * INTO t FROM public.transactions WHERE id = p_income_id;
  IF NOT FOUND OR t.type <> 'income' OR t.base_amount IS NULL OR t.base_source = 'manual' THEN RETURN; END IF;
  SELECT COALESCE(SUM(l.amount), 0), COALESCE(SUM(l.amount * o.base_amount / o.amount), 0)
    INTO v_linked, v_linked_base
    FROM public.transaction_reimbursements l
    JOIN public.transactions o ON o.id = l.original_transaction_id AND o.type = 'expense' AND o.base_amount IS NOT NULL
    JOIN public.accounts a ON a.id = o.source_account_id
   WHERE l.settling_transaction_id = t.id
     AND a.currency_code = (SELECT currency_code FROM public.accounts WHERE id = t.source_account_id);
  v_linked := LEAST(v_linked, t.amount);
  SELECT b.base, b.source INTO v_rest FROM public.base_value_for(
    t.source_account_id, t.type, t.occurred_on, t.amount - v_linked, t.id) b;
  PERFORM set_config('app.base_values_given', 'on', true);
  UPDATE public.transactions
     SET base_amount = round(v_linked_base + v_rest.base, 2),
         base_source = CASE WHEN v_linked < t.amount AND v_rest.source = 'missing' THEN 'missing'
                            WHEN v_linked > 0 THEN 'linked' ELSE v_rest.source END
   WHERE id = t.id;
  PERFORM set_config('app.base_values_given', '', true);
END;
$function$;
REVOKE ALL ON FUNCTION public.revalue_repayment(uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.revalue_repayment_on_link()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF public.base_values_given() THEN RETURN NULL; END IF;
  IF TG_OP <> 'INSERT' THEN PERFORM public.revalue_repayment(OLD.settling_transaction_id); END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM public.revalue_repayment(NEW.settling_transaction_id); END IF;
  RETURN NULL;
END;
$function$;
DROP TRIGGER IF EXISTS trg_revalue_repayment ON public.transaction_reimbursements;
CREATE TRIGGER trg_revalue_repayment
  AFTER INSERT OR UPDATE OR DELETE ON public.transaction_reimbursements
  FOR EACH ROW EXECUTE FUNCTION public.revalue_repayment_on_link();

CREATE OR REPLACE FUNCTION public.revalue_repayments_of_expense()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF public.base_values_given() THEN RETURN NULL; END IF;
  FOR v_id IN SELECT l.settling_transaction_id FROM public.transaction_reimbursements l
               WHERE l.original_transaction_id = NEW.id LOOP
    PERFORM public.revalue_repayment(v_id);
  END LOOP;
  RETURN NULL;
END;
$function$;
DROP TRIGGER IF EXISTS trg_revalue_repayments_of_expense ON public.transactions;
CREATE TRIGGER trg_revalue_repayments_of_expense
  AFTER UPDATE ON public.transactions
  FOR EACH ROW WHEN (NEW.type = 'expense' AND NEW.base_amount IS NOT NULL
                     AND NEW.base_amount / NEW.amount IS DISTINCT FROM OLD.base_amount / OLD.amount)
  EXECUTE FUNCTION public.revalue_repayments_of_expense();

-- Another currency makes every value meaningless: back to "not converted", so
-- the user confirms new ones. An opening balance changed from 0 has no rate to
-- keep either: its value becomes NULL on purpose, which asks for one.
CREATE OR REPLACE FUNCTION public.reset_base_on_account_change()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.currency_code IS DISTINCT FROM OLD.currency_code THEN
    NEW.opening_base_amount := NULL;
    PERFORM set_config('app.base_values_given', 'on', true);
    UPDATE public.transactions SET base_amount = NULL, destination_base_amount = NULL, base_source = NULL
     WHERE (source_account_id = NEW.id OR destination_account_id = NEW.id)
       AND (base_amount IS NOT NULL OR destination_base_amount IS NOT NULL OR base_source IS NOT NULL);
    PERFORM set_config('app.base_values_given', '', true);
  ELSIF NEW.currency_code = public.main_currency(NEW.user_id) THEN
    NEW.opening_base_amount := NULL;
  ELSIF TG_OP = 'UPDATE' AND NEW.opening_balance <> OLD.opening_balance
        AND NEW.opening_base_amount IS NOT DISTINCT FROM OLD.opening_base_amount THEN
    -- Another opening balance at the rate it had.
    NEW.opening_base_amount := CASE WHEN OLD.opening_balance <> 0
      THEN round(NEW.opening_balance * OLD.opening_base_amount / OLD.opening_balance, 2) END;
  END IF;
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS trg_reset_base_on_account_change ON public.accounts;
CREATE TRIGGER trg_reset_base_on_account_change
  BEFORE INSERT OR UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.reset_base_on_account_change();

CREATE OR REPLACE FUNCTION public.reset_base_on_main_currency_change()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM set_config('app.base_values_given', 'on', true);
  DELETE FROM public.fx_day_rates WHERE user_id = NEW.user_id;
  UPDATE public.accounts SET opening_base_amount = NULL
   WHERE user_id = NEW.user_id AND opening_base_amount IS NOT NULL;
  UPDATE public.transactions SET base_amount = NULL, destination_base_amount = NULL, base_source = NULL
   WHERE user_id = NEW.user_id
     AND (base_amount IS NOT NULL OR destination_base_amount IS NOT NULL OR base_source IS NOT NULL);
  PERFORM set_config('app.base_values_given', '', true);
  RETURN NULL;
END;
$function$;
DROP TRIGGER IF EXISTS trg_reset_base_on_main_currency_change ON public.settings;
CREATE TRIGGER trg_reset_base_on_main_currency_change
  AFTER UPDATE OF currency_code ON public.settings
  FOR EACH ROW WHEN (NEW.currency_code IS DISTINCT FROM OLD.currency_code)
  EXECUTE FUNCTION public.reset_base_on_main_currency_change();

-- ------------------------------------------------------------- closed scopes --

-- Brings a closed scope back to 0 after a value in it changed, by changing the
-- reallocation that closed it. The scope is opened for the moment this takes,
-- because the guards protect the reallocations of a closed one.
CREATE OR REPLACE FUNCTION public.resettle_closed_scope(p_scope_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_scope public.categories%ROWTYPE;
  v_balance numeric;
  v_close public.category_reallocations%ROWTYPE;
  v_in numeric;   -- what closing put into the scope (negative: took out)
BEGIN
  SELECT * INTO v_scope FROM public.categories
   WHERE id = p_scope_id AND is_scope AND closed_at IS NOT NULL AND funding_category_id IS NOT NULL;
  IF NOT FOUND THEN RETURN; END IF;
  v_balance := round(public.scope_balance(p_scope_id), 2);
  IF v_balance = 0 THEN RETURN; END IF;

  SELECT * INTO v_close FROM public.category_reallocations
   WHERE closes_scope AND p_scope_id IN (to_category_id, from_category_id)
   ORDER BY occurred_on DESC, created_at DESC LIMIT 1;
  v_in := CASE WHEN v_close.id IS NULL THEN 0
               WHEN v_close.to_category_id = p_scope_id THEN v_close.amount ELSE -v_close.amount END - v_balance;

  UPDATE public.categories SET closed_at = NULL WHERE id = p_scope_id;
  IF v_close.id IS NOT NULL AND v_in <> 0 THEN
    UPDATE public.category_reallocations
       SET amount = abs(v_in),
           from_category_id = CASE WHEN v_in > 0 THEN COALESCE(NULLIF(v_close.from_category_id, p_scope_id), v_close.to_category_id) ELSE p_scope_id END,
           to_category_id = CASE WHEN v_in > 0 THEN p_scope_id ELSE COALESCE(NULLIF(v_close.to_category_id, p_scope_id), v_close.from_category_id) END
     WHERE id = v_close.id;
  ELSIF v_close.id IS NOT NULL THEN
    DELETE FROM public.category_reallocations WHERE id = v_close.id;
  ELSE
    INSERT INTO public.category_reallocations
      (user_id, from_category_id, to_category_id, amount, occurred_on, note, closes_scope)
    VALUES (v_scope.user_id,
            CASE WHEN v_in > 0 THEN v_scope.funding_category_id ELSE p_scope_id END,
            CASE WHEN v_in > 0 THEN p_scope_id ELSE v_scope.funding_category_id END,
            abs(v_in), v_scope.closed_at::date, 'Scope close', true);
  END IF;
  UPDATE public.categories SET closed_at = v_scope.closed_at WHERE id = p_scope_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.resettle_closed_scope(uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reopen_closed_scope_on_change()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.amount IS NOT DISTINCT FROM OLD.amount
     AND NEW.type IS NOT DISTINCT FROM OLD.type
     AND NEW.category_id IS NOT DISTINCT FROM OLD.category_id THEN
    -- Same money at another exchange rate: the scope stays closed.
    IF NEW.base_amount IS DISTINCT FROM OLD.base_amount THEN
      PERFORM public.resettle_closed_scope(NEW.category_id);
    END IF;
    RETURN NULL;
  END IF;
  FOR v_id IN
    SELECT c.id FROM public.categories c
     WHERE c.is_scope AND c.closed_at IS NOT NULL
       AND c.id IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.category_id END,
                    CASE WHEN TG_OP <> 'DELETE' THEN NEW.category_id END)
  LOOP
    PERFORM public.reopen_scope_internal(v_id);
  END LOOP;
  RETURN NULL;
END;
$function$;

-- ------------------------------------------------- reviewing and recalculating --

-- Every foreign booking and opening balance with the value it would get if all
-- of them were worked out again, oldest first. Typed values are kept. Nothing is
-- written. p_overrides carries values typed on the page, by transaction or
-- account id: {"<id>": 188.40}; null puts one back to the automatic rule.
CREATE OR REPLACE FUNCTION public.propose_base_values(p_overrides jsonb DEFAULT '{}'::jsonb)
 RETURNS TABLE(transaction_id uuid, account_id uuid, occurred_on date, currency_code text, amount numeric,
               current_base numeric, current_dest_base numeric, current_source text,
               base numeric, dest_base numeric, source text)
 LANGUAGE plpgsql STABLE SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_main text;
  v_state jsonb := '{}'::jsonb;    -- account id -> {u: units, v: value}
  v_expense jsonb := '{}'::jsonb;  -- repaid expense id -> value per unit
  v_over jsonb := COALESCE(p_overrides, '{}'::jsonb);
  r record;
  v_u numeric; v_v numeric; v_rate numeric;
  v_linked numeric; v_linked_base numeric;
  v_dest_units numeric;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  v_main := public.main_currency(v_uid);

  FOR r IN
    SELECT a.*, COALESCE((SELECT LEAST(MIN(t.occurred_on), a.created_at::date) FROM public.transactions t
                           WHERE a.id IN (t.source_account_id, t.destination_account_id)), a.created_at::date) AS since
      FROM public.accounts a
     WHERE a.user_id = v_uid AND a.currency_code <> v_main ORDER BY a.created_at, a.id
  LOOP
    transaction_id := NULL; account_id := r.id; occurred_on := r.since; currency_code := r.currency_code;
    amount := r.opening_balance; current_base := r.opening_base_amount; current_dest_base := NULL;
    current_source := NULL; dest_base := NULL;
    IF r.opening_balance = 0 THEN
      base := 0; source := 'manual';
    ELSIF jsonb_typeof(v_over -> r.id::text) = 'number' THEN
      base := round((v_over ->> r.id::text)::numeric, 2); source := 'manual';
    ELSIF r.opening_base_amount IS NOT NULL AND NOT v_over ? r.id::text THEN
      base := r.opening_base_amount; source := 'manual';
    ELSE
      v_rate := public.fx_day_rate(v_uid, r.currency_code, r.since);
      base := round(r.opening_balance * COALESCE(v_rate, public.nearest_exchange_rate(r.id, r.since), 1), 2);
      source := CASE WHEN v_rate IS NULL THEN 'missing' ELSE 'day' END;
    END IF;
    v_state := v_state || jsonb_build_object(r.id, jsonb_build_object('u', r.opening_balance, 'v', base));
    IF r.opening_balance <> 0 THEN RETURN NEXT; END IF;
  END LOOP;

  FOR r IN
    SELECT t.*, s.currency_code AS src_cur, d.currency_code AS dst_cur,
           s.currency_code <> v_main AS src_foreign, COALESCE(d.currency_code <> v_main, false) AS dst_foreign,
           EXISTS (SELECT 1 FROM public.transaction_reimbursements l WHERE l.settling_transaction_id = t.id) AS repays,
           EXISTS (SELECT 1 FROM public.transaction_reimbursements l WHERE l.original_transaction_id = t.id) AS repaid
      FROM public.transactions t
      JOIN public.accounts s ON s.id = t.source_account_id
      LEFT JOIN public.accounts d ON d.id = t.destination_account_id
     WHERE t.user_id = v_uid AND (s.currency_code <> v_main OR d.currency_code <> v_main)
     -- Within a day money comes in first; a repayment follows what it repays.
     ORDER BY t.occurred_on,
              CASE WHEN s.currency_code = v_main THEN 0
                   WHEN t.type = 'income' AND NOT EXISTS (
                     SELECT 1 FROM public.transaction_reimbursements l WHERE l.settling_transaction_id = t.id) THEN 1
                   WHEN t.type = 'transfer' THEN 2 WHEN t.type = 'expense' THEN 3 ELSE 4 END,
              t.created_at, t.id
  LOOP
    transaction_id := r.id; account_id := CASE WHEN r.src_foreign THEN r.source_account_id ELSE r.destination_account_id END;
    occurred_on := r.occurred_on;
    currency_code := CASE WHEN r.src_foreign THEN r.src_cur ELSE r.dst_cur END;
    amount := CASE WHEN r.src_foreign THEN r.amount ELSE COALESCE(r.destination_amount, r.amount) END;
    current_base := r.base_amount; current_dest_base := r.destination_base_amount; current_source := r.base_source;

    IF NOT r.src_foreign THEN
      base := NULL; source := 'exchange';
    ELSE
      v_u := (v_state -> r.source_account_id::text ->> 'u')::numeric;
      v_v := (v_state -> r.source_account_id::text ->> 'v')::numeric;
      v_rate := public.fx_day_rate(v_uid, r.src_cur, r.occurred_on);
      IF r.type <> 'transfer' AND jsonb_typeof(v_over -> r.id::text) = 'number' THEN
        base := round((v_over ->> r.id::text)::numeric, 2); source := 'manual';
      ELSIF r.base_source = 'manual' AND NOT v_over ? r.id::text THEN
        base := r.base_amount; source := 'manual';
      ELSIF r.type <> 'income' AND v_u > 0 AND v_v > 0 THEN
        base := CASE WHEN r.amount = v_u THEN v_v ELSE round(r.amount * v_v / v_u, 2) END;
        source := 'average';
      ELSE
        v_linked := 0; v_linked_base := 0;
        IF r.type = 'income' AND r.repays THEN
          SELECT COALESCE(SUM(l.amount), 0), COALESCE(SUM(l.amount * (v_expense ->> l.original_transaction_id::text)::numeric), 0)
            INTO v_linked, v_linked_base
            FROM public.transaction_reimbursements l
           WHERE l.settling_transaction_id = r.id AND v_expense ? l.original_transaction_id::text;
          v_linked := LEAST(v_linked, r.amount);
        END IF;
        base := round(v_linked_base + (r.amount - v_linked)
                      * COALESCE(v_rate, public.nearest_exchange_rate(r.source_account_id, r.occurred_on), 1), 2);
        source := CASE WHEN v_linked < r.amount AND v_rate IS NULL THEN 'missing'
                       WHEN v_linked > 0 THEN 'linked' ELSE 'day' END;
      END IF;
      v_state := jsonb_set(v_state, ARRAY[r.source_account_id::text], jsonb_build_object(
        'u', v_u + CASE WHEN r.type = 'income' THEN r.amount ELSE -r.amount END,
        'v', v_v + CASE WHEN r.type = 'income' THEN base ELSE -base END));
      IF r.repaid AND r.type = 'expense' THEN
        v_expense := v_expense || jsonb_build_object(r.id, base / r.amount);
      END IF;
    END IF;

    dest_base := NULL;
    IF r.dst_foreign THEN
      v_dest_units := COALESCE(r.destination_amount, r.amount);
      dest_base := CASE WHEN r.src_cur = r.dst_cur THEN round(COALESCE(base, r.amount) * v_dest_units / r.amount, 2)
                        ELSE COALESCE(base, r.amount) END;
      v_state := jsonb_set(v_state, ARRAY[r.destination_account_id::text], jsonb_build_object(
        'u', (v_state -> r.destination_account_id::text ->> 'u')::numeric + v_dest_units,
        'v', (v_state -> r.destination_account_id::text ->> 'v')::numeric + dest_base));
    END IF;
    RETURN NEXT;
  END LOOP;
END;
$function$;

-- Writes the proposal. p_only_missing: only bookings saved before a rate was
-- known. Returns how many bookings and opening balances changed.
CREATE OR REPLACE FUNCTION public.apply_base_values(p_overrides jsonb DEFAULT '{}'::jsonb, p_only_missing boolean DEFAULT false)
 RETURNS integer LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE
  p record;
  v_n integer := 0;
BEGIN
  PERFORM set_config('app.base_values_given', 'on', true);
  FOR p IN SELECT * FROM public.propose_base_values(p_overrides) x
            WHERE x.current_base IS DISTINCT FROM x.base OR x.current_dest_base IS DISTINCT FROM x.dest_base
               OR (x.transaction_id IS NOT NULL AND x.current_source IS DISTINCT FROM x.source)
  LOOP
    CONTINUE WHEN p_only_missing AND (p.current_source IS DISTINCT FROM 'missing' OR p.source = 'missing');
    IF p.transaction_id IS NULL THEN
      UPDATE public.accounts SET opening_base_amount = p.base WHERE id = p.account_id AND user_id = auth.uid();
    ELSE
      UPDATE public.transactions
         SET base_amount = p.base, destination_base_amount = p.dest_base, base_source = p.source
       WHERE id = p.transaction_id AND user_id = auth.uid();
    END IF;
    v_n := v_n + 1;
  END LOOP;
  PERFORM set_config('app.base_values_given', '', true);
  RETURN v_n;
END;
$function$;

-- What apply_base_values(p_overrides) would change, without changing it: rolling
-- budgets and scopes, months of monthly budgets, "Nicht zugeordnet", and for
-- scopes (a closed one holds 0 before and after) what they cost.
CREATE OR REPLACE FUNCTION public.preview_base_values(p_overrides jsonb DEFAULT '{}'::jsonb)
 RETURNS TABLE(kind text, ref_id uuid, month date, before numeric, after numeric)
 LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_months date[];
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  SELECT COALESCE(array_agg(DISTINCT date_trunc('month', t.occurred_on)::date), '{}') INTO v_months
    FROM public.transactions t
    JOIN public.accounts a ON a.id = t.source_account_id
    JOIN public.categories c ON c.id = t.category_id AND NOT c.rolls_over
   WHERE t.user_id = v_uid AND a.currency_code <> public.main_currency(v_uid);

  v_before := public.preview_snapshot(CURRENT_DATE, v_months) || public.scope_cost_snapshot();
  BEGIN
    PERFORM public.apply_base_values(p_overrides);
    v_after := public.preview_snapshot(CURRENT_DATE, v_months) || public.scope_cost_snapshot();
    RAISE EXCEPTION 'preview rolled back' USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL;
  END;

  RETURN QUERY
  SELECT COALESCE(a.value, b.value)->>'kind', (COALESCE(a.value, b.value)->>'id')::uuid,
         (COALESCE(a.value, b.value)->>'month')::date,
         COALESCE((b.value->>'value')::numeric, 0), COALESCE((a.value->>'value')::numeric, 0)
    FROM jsonb_each(v_before) b FULL JOIN jsonb_each(v_after) a ON a.key = b.key
   WHERE abs(COALESCE((a.value->>'value')::numeric, 0) - COALESCE((b.value->>'value')::numeric, 0)) >= 0.005;
END;
$function$;

CREATE OR REPLACE FUNCTION public.scope_cost_snapshot()
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT COALESCE(jsonb_object_agg('scope:' || c.id, jsonb_build_object('kind', 'scope', 'id', c.id, 'value', (
           SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN -1 ELSE 1 END * COALESCE(t.base_amount, t.amount)), 0)
             FROM public.transactions t WHERE t.category_id = c.id AND t.type <> 'transfer'))), '{}'::jsonb)
    FROM public.categories c WHERE c.user_id = auth.uid() AND c.is_scope;
$function$;

-- Foreign accounts at a glance: what they hold, what that cost, and whether
-- anything is waiting for the user (unconverted) or for a rate (missing).
CREATE OR REPLACE FUNCTION public.foreign_account_overview()
 RETURNS TABLE(account_id uuid, currency_code text, units numeric, base_value numeric, converted boolean, missing integer)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT a.id, a.currency_code, s.units, s.value, public.account_is_converted(a.id),
         (SELECT count(*)::integer FROM public.transactions t
           WHERE t.base_source = 'missing' AND a.id IN (t.source_account_id, t.destination_account_id))
    FROM public.accounts a
    CROSS JOIN LATERAL public.account_base_state(a.id, 'infinity') s
   WHERE a.user_id = auth.uid() AND a.currency_code <> public.main_currency(auth.uid());
$function$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'main_currency(uuid)', 'fx_day_rate(uuid,text,date)', 'account_is_converted(uuid,uuid)',
    'account_base_state(uuid,date,uuid)', 'nearest_exchange_rate(uuid,date)',
    'base_value_for(uuid,public.transaction_type,date,numeric,uuid)',
    'suggest_base_amount(uuid,text,date,numeric,uuid)', 'propose_base_values(jsonb)',
    'apply_base_values(jsonb,boolean)', 'preview_base_values(jsonb)', 'scope_cost_snapshot()',
    'foreign_account_overview()'] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION public.' || f || ' FROM public, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.' || f || ' TO authenticated, service_role';
  END LOOP;
END $grants$;

-- ------------------------------------------- everything that adds up budgets --
-- The functions below are unchanged except that they add up
-- COALESCE(base_amount, amount) instead of amount (and the destination and
-- opening counterparts).

CREATE OR REPLACE FUNCTION public.scope_balance(p_scope_id uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT SUM(CASE WHEN t.type = 'income' THEN COALESCE(t.base_amount, t.amount)
                                   WHEN t.type = 'expense' THEN -COALESCE(t.base_amount, t.amount) ELSE 0 END)
                     FROM public.transactions t WHERE t.category_id = p_scope_id), 0)
       + COALESCE((SELECT SUM(r.amount) FROM public.category_reallocations r
                    WHERE r.to_category_id = p_scope_id), 0)
       - COALESCE((SELECT SUM(r.amount) FROM public.category_reallocations r
                    WHERE r.from_category_id = p_scope_id), 0);
$function$;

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
           SUM(CASE WHEN t.type = 'expense' THEN COALESCE(t.base_amount, t.amount)
                    WHEN t.type = 'income' THEN -COALESCE(t.base_amount, t.amount) ELSE 0 END) AS spent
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

CREATE OR REPLACE FUNCTION public.category_month_spending(p_month date)
 RETURNS TABLE(category_id uuid, name text, group_id uuid, group_name text, kind category_group_kind, rolls_over boolean, is_scope boolean, sort_order integer, group_sort_order integer, allocated numeric, spent_or_received numeric, variance numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_start date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + INTERVAL '1 month')::date;
BEGIN
  RETURN QUERY
  SELECT
    c.id,
    c.name,
    c.group_id,
    g.name,
    -- effective kind: rolls_over wins; otherwise fall back to group kind
    -- (default 'expense' for ungrouped non-savings envelopes).
    CASE
      WHEN c.rolls_over THEN 'savings'::public.category_group_kind
      WHEN COALESCE(g.kind, 'expense'::public.category_group_kind) = 'income' THEN 'income'::public.category_group_kind
      ELSE 'expense'::public.category_group_kind
    END AS kind,
    c.rolls_over,
    COALESCE(c.is_scope, false),
    c.sort_order,
    COALESCE(g.sort_order, 0),
    b.amount AS allocated,
    COALESCE((
      SELECT
        CASE
          WHEN c.rolls_over THEN 0
          WHEN COALESCE(g.kind, 'expense'::public.category_group_kind) = 'income' THEN
            SUM(CASE WHEN t.type = 'income' THEN COALESCE(t.base_amount, t.amount) ELSE 0 END)
          ELSE
            SUM(CASE WHEN t.type = 'expense' THEN COALESCE(t.base_amount, t.amount)
                     WHEN t.type = 'income' THEN -COALESCE(t.base_amount, t.amount) ELSE 0 END)
        END
      FROM public.transactions t
      WHERE t.category_id = c.id AND t.user_id = v_uid
        AND t.occurred_on >= v_start AND t.occurred_on < v_end
    ), 0) AS spent_or_received,
    CASE
      WHEN c.rolls_over THEN 0
      WHEN COALESCE(g.kind, 'expense'::public.category_group_kind) = 'income' THEN
        COALESCE((
          SELECT SUM(CASE WHEN t.type = 'income' THEN COALESCE(t.base_amount, t.amount) ELSE 0 END)
          FROM public.transactions t
          WHERE t.category_id = c.id AND t.user_id = v_uid
            AND t.occurred_on >= v_start AND t.occurred_on < v_end
        ), 0) - b.amount
      ELSE
        b.amount - COALESCE((
          SELECT SUM(CASE WHEN t.type = 'expense' THEN COALESCE(t.base_amount, t.amount)
                          WHEN t.type = 'income' THEN -COALESCE(t.base_amount, t.amount) ELSE 0 END)
          FROM public.transactions t
          WHERE t.category_id = c.id AND t.user_id = v_uid
            AND t.occurred_on >= v_start AND t.occurred_on < v_end
        ), 0)
    END AS variance
  FROM public.categories c
  LEFT JOIN public.category_groups g ON g.id = c.group_id
  -- Exact row for the month, else the nearest prior one, else the template.
  CROSS JOIN LATERAL (
    SELECT COALESCE(
      (SELECT cb.amount
         FROM public.category_budgets cb
        WHERE cb.category_id = c.id AND cb.month <= v_start
        ORDER BY cb.month DESC
        LIMIT 1),
      c.allocated_budget
    ) AS amount
  ) b
  WHERE c.archived = false AND c.user_id = v_uid
  ORDER BY (c.group_id IS NULL), COALESCE(g.sort_order, 0), g.name NULLS LAST, c.sort_order, c.name;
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
        WHEN t.type = 'income' AND t.occurred_on <= p_as_of THEN COALESCE(t.base_amount, t.amount)
        WHEN t.type = 'expense' AND t.occurred_on <= p_as_of THEN -COALESCE(t.base_amount, t.amount)
        ELSE 0 END) AS cum,
      SUM(CASE
        WHEN t.type = 'income' AND t.occurred_on >= v_month_start AND t.occurred_on < v_month_end THEN COALESCE(t.base_amount, t.amount)
        WHEN t.type = 'expense' AND t.occurred_on >= v_month_start AND t.occurred_on < v_month_end THEN -COALESCE(t.base_amount, t.amount)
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
           CASE WHEN t.type = 'income' THEN COALESCE(t.base_amount, t.amount) ELSE -COALESCE(t.base_amount, t.amount) END,
           4, t.created_at::text || t.id::text,
           t.id, NULL, NULL, t.source_account_id, t.description,
           -- What was paid, when the entry counts at its value in the main currency.
           CASE WHEN t.base_amount IS NOT NULL THEN jsonb_build_object('paid', t.amount) END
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
  -- envelope, where the refund nets against it.
  SELECT COALESCE(-SUM(COALESCE(t.base_amount, t.amount) / t.amount * GREATEST(0, t.amount - COALESCE((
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

CREATE OR REPLACE FUNCTION public.set_opening_balances(p_balances jsonb)
 RETURNS TABLE(reopened_id uuid)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ids uuid[];
  v_amounts numeric[];
  v_accounts numeric;
  v_total numeric;
  v_bad text;
  v_reopen uuid[];
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  IF jsonb_typeof(COALESCE(p_balances, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'balances must be a list';
  END IF;

  SELECT COALESCE(array_agg(category_id), '{}'), COALESCE(array_agg(amount), '{}')
    INTO v_ids, v_amounts
    FROM (SELECT x.category_id, round(COALESCE(x.amount, 0), 2) AS amount
            FROM jsonb_to_recordset(COALESCE(p_balances, '[]'::jsonb)) AS x(category_id uuid, amount numeric)
           WHERE x.category_id IS NOT NULL) w;

  IF cardinality(v_ids) <> (SELECT count(DISTINCT i) FROM unnest(v_ids) i) THEN
    RAISE EXCEPTION 'a budget appears twice';
  END IF;

  IF EXISTS (SELECT 1 FROM unnest(v_ids) i
              WHERE NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id = i AND c.user_id = v_uid)) THEN
    RAISE EXCEPTION 'budget not found';
  END IF;

  SELECT string_agg(c.name, ', ') INTO v_bad
    FROM unnest(v_ids, v_amounts) AS w(category_id, amount)
    JOIN public.categories c ON c.id = w.category_id
   WHERE (NOT c.rolls_over OR c.is_scope) AND w.amount <> 0;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'only budgets that roll over and are not scopes hold an opening balance: %', v_bad;
  END IF;

  -- The total after saving, counted like envelope_reconciliation counts it.
  SELECT COALESCE(SUM(COALESCE(a.opening_base_amount, a.opening_balance)), 0) INTO v_accounts
    FROM public.accounts a WHERE a.user_id = v_uid;
  SELECT COALESCE(SUM(COALESCE(w.amount, c.opening_balance)), 0) INTO v_total
    FROM public.categories c
    LEFT JOIN unnest(v_ids, v_amounts) AS w(category_id, amount) ON w.category_id = c.id
   WHERE c.user_id = v_uid AND c.rolls_over AND NOT c.is_scope;
  IF v_total > v_accounts + 0.005 THEN
    RAISE EXCEPTION 'the budgets would start with %, more than the accounts held (%)', v_total, v_accounts;
  END IF;

  SELECT COALESCE(array_agg(c.id), '{}') INTO v_reopen
    FROM unnest(v_ids, v_amounts) AS w(category_id, amount)
    JOIN public.categories c ON c.id = w.category_id
   WHERE c.archived AND abs(c.opening_balance - w.amount) >= 0.005;

  UPDATE public.categories SET archived = false
   WHERE id = ANY (v_reopen) AND user_id = v_uid;
  DELETE FROM public.category_reallocations r
   WHERE r.user_id = v_uid AND r.archives_category
     AND (r.from_category_id = ANY (v_reopen) OR r.to_category_id = ANY (v_reopen));

  UPDATE public.categories c
     SET opening_balance = w.amount
    FROM unnest(v_ids, v_amounts) AS w(category_id, amount)
   WHERE c.id = w.category_id AND c.user_id = v_uid
     AND abs(c.opening_balance - w.amount) >= 0.005;

  RETURN QUERY SELECT unnest(v_reopen);
END;
$function$;

CREATE OR REPLACE FUNCTION public.sync_transfer_difference()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_same_currency boolean := false;
  v_diff numeric := 0;
BEGIN
  IF NEW.type = 'transfer' AND NEW.difference_category_id IS NOT NULL
     AND NEW.destination_amount IS NOT NULL THEN
    SELECT s.currency_code IS NOT DISTINCT FROM d.currency_code
      INTO v_same_currency
      FROM public.accounts s, public.accounts d
     WHERE s.id = NEW.source_account_id AND d.id = NEW.destination_account_id;
    v_diff := COALESCE(NEW.destination_base_amount, NEW.destination_amount) - COALESCE(NEW.base_amount, NEW.amount);
  END IF;

  IF COALESCE(v_same_currency, false) AND v_diff > 0 THEN
    INSERT INTO public.category_reallocations
      (user_id, from_category_id, to_category_id, amount, occurred_on, note, transaction_id)
    VALUES
      (NEW.user_id, NULL, NEW.difference_category_id, v_diff, NEW.occurred_on, NEW.description, NEW.id)
    ON CONFLICT (transaction_id) DO UPDATE
      SET from_category_id = NULL,
          to_category_id = EXCLUDED.to_category_id,
          amount = EXCLUDED.amount,
          occurred_on = EXCLUDED.occurred_on,
          note = EXCLUDED.note;
  ELSE
    DELETE FROM public.category_reallocations WHERE transaction_id = NEW.id;
  END IF;
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.preview_transaction_change(p_ops jsonb)
 RETURNS TABLE(kind text, ref_id uuid, month date, before numeric, after numeric, allocated numeric, income boolean, error text)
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
  v_before jsonb;
  v_after jsonb;
  v_error text := NULL;
  r public.transactions%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  IF jsonb_typeof(p_ops) IS DISTINCT FROM 'array' OR jsonb_array_length(p_ops) = 0 THEN RETURN; END IF;

  -- Every date the change touches: new dates, and the current dates of the rows
  -- it updates or deletes (moving a booking out of a month changes that month).
  SELECT array_agg(DISTINCT d) INTO v_dates FROM (
    SELECT (o->'row'->>'occurred_on')::date AS d FROM jsonb_array_elements(p_ops) o
     WHERE o->'row' ? 'occurred_on'
    UNION
    SELECT t.occurred_on FROM jsonb_array_elements(p_ops) o
      JOIN public.transactions t ON t.id = (o->>'id')::uuid
     WHERE o->>'op' IN ('update', 'delete')
    UNION
    SELECT CURRENT_DATE FROM jsonb_array_elements(p_ops) o
     WHERE o->>'op' = 'insert' AND NOT (o->'row' ? 'occurred_on')
  ) x WHERE d IS NOT NULL;
  v_dates := COALESCE(v_dates, ARRAY[CURRENT_DATE]);
  SELECT array_agg(DISTINCT date_trunc('month', d)::date) INTO v_months FROM unnest(v_dates) d;
  SELECT GREATEST(CURRENT_DATE, MAX(d)) INTO v_as_of FROM unnest(v_dates) d;

  v_before := public.preview_snapshot(v_as_of, v_months);

  BEGIN
    FOR v_op IN SELECT * FROM jsonb_array_elements(p_ops) LOOP
      v_row := COALESCE(v_op->'row', '{}'::jsonb);
      r := jsonb_populate_record(NULL::public.transactions, v_row);
      IF v_op->>'op' = 'insert' THEN
        INSERT INTO public.transactions
          (user_id, type, amount, base_amount, destination_amount, source_account_id, destination_account_id,
           category_id, occurred_on, description, difference_category_id, is_reimbursable)
        VALUES
          (v_uid, r.type, r.amount, r.base_amount, r.destination_amount, r.source_account_id, r.destination_account_id,
           r.category_id, COALESCE(r.occurred_on, CURRENT_DATE), r.description, r.difference_category_id,
           COALESCE(r.is_reimbursable, false));
      ELSIF v_op->>'op' = 'update' THEN
        UPDATE public.transactions t SET
          type = CASE WHEN v_row ? 'type' THEN r.type ELSE t.type END,
          amount = CASE WHEN v_row ? 'amount' THEN r.amount ELSE t.amount END,
            base_amount = CASE WHEN v_row ? 'base_amount' THEN r.base_amount ELSE t.base_amount END,
          destination_amount = CASE WHEN v_row ? 'destination_amount' THEN r.destination_amount ELSE t.destination_amount END,
          source_account_id = CASE WHEN v_row ? 'source_account_id' THEN r.source_account_id ELSE t.source_account_id END,
          destination_account_id = CASE WHEN v_row ? 'destination_account_id' THEN r.destination_account_id ELSE t.destination_account_id END,
          category_id = CASE WHEN v_row ? 'category_id' THEN r.category_id ELSE t.category_id END,
          occurred_on = CASE WHEN v_row ? 'occurred_on' THEN r.occurred_on ELSE t.occurred_on END,
          description = CASE WHEN v_row ? 'description' THEN r.description ELSE t.description END,
          difference_category_id = CASE WHEN v_row ? 'difference_category_id' THEN r.difference_category_id ELSE t.difference_category_id END,
          is_reimbursable = CASE WHEN v_row ? 'is_reimbursable' THEN COALESCE(r.is_reimbursable, false) ELSE t.is_reimbursable END
         WHERE t.id = (v_op->>'id')::uuid AND t.user_id = v_uid;
      ELSIF v_op->>'op' = 'delete' THEN
        DELETE FROM public.transactions WHERE id = (v_op->>'id')::uuid AND user_id = v_uid;
      ELSE
        RAISE EXCEPTION 'unknown preview operation %', v_op->>'op';
      END IF;
    END LOOP;

    v_after := public.preview_snapshot(v_as_of, v_months);
    -- Undo everything above. Only this exact code is the planned way out.
    RAISE EXCEPTION 'preview rolled back' USING ERRCODE = 'P0099';
  EXCEPTION
    WHEN SQLSTATE 'P0099' THEN NULL;
    WHEN OTHERS THEN v_error := SQLERRM;
  END;

  IF v_error IS NOT NULL THEN
    kind := 'error'; error := v_error;
    RETURN NEXT;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT COALESCE(a.value->>'kind', b.value->>'kind'),
         (COALESCE(a.value, b.value)->>'id')::uuid,
         (COALESCE(a.value, b.value)->>'month')::date,
         COALESCE((b.value->>'value')::numeric, 0),
         COALESCE((a.value->>'value')::numeric, 0),
         (COALESCE(a.value, b.value)->>'allocated')::numeric,
         (COALESCE(a.value, b.value)->>'income')::boolean,
         NULL::text
    FROM jsonb_each(v_before) b
    FULL JOIN jsonb_each(v_after) a ON a.key = b.key
   WHERE abs(COALESCE((a.value->>'value')::numeric, 0) - COALESCE((b.value->>'value')::numeric, 0)) >= 0.005;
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
        r := jsonb_populate_record(NULL::public.transactions, v_row);
        IF v_op->>'op' = 'insert' THEN
          INSERT INTO public.transactions
            (user_id, type, amount, base_amount, destination_amount, source_account_id, destination_account_id,
             category_id, occurred_on, description, difference_category_id, is_reimbursable,
             reimbursable_counterparty)
          VALUES
            (v_uid, r.type, r.amount, r.base_amount, r.destination_amount, r.source_account_id, r.destination_account_id,
             r.category_id, COALESCE(r.occurred_on, CURRENT_DATE), r.description, r.difference_category_id,
             COALESCE(r.is_reimbursable, false), r.reimbursable_counterparty);
        ELSIF v_op->>'op' = 'update' THEN
          UPDATE public.transactions t SET
            type = CASE WHEN v_row ? 'type' THEN r.type ELSE t.type END,
            amount = CASE WHEN v_row ? 'amount' THEN r.amount ELSE t.amount END,
            base_amount = CASE WHEN v_row ? 'base_amount' THEN r.base_amount ELSE t.base_amount END,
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

CREATE OR REPLACE FUNCTION public.apply_refund_links(p_settling_id uuid, p_links jsonb, p_counterparty text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_settler public.transactions%ROWTYPE;
  v_orig public.transactions%ROWTYPE;
  v_currency text;
  v_cp text := NULLIF(btrim(COALESCE(p_counterparty, '')), '');
  l jsonb;
  d jsonb;
  v_amount numeric;
  v_other numeric;
  v_open numeric;
  v_rest numeric;
  v_rest_mode text;
  v_how text;
  v_budget text;
  v_cat uuid;
  v_group uuid;
  v_plain jsonb := '[]'::jsonb;
  v_writeoffs jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  SELECT * INTO v_settler FROM public.transactions WHERE id = p_settling_id AND user_id = v_uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'transaction not found'; END IF;
  IF jsonb_typeof(COALESCE(p_links, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'links must be a list';
  END IF;
  SELECT currency_code INTO v_currency FROM public.accounts WHERE id = v_settler.source_account_id;

  FOR l IN SELECT * FROM jsonb_array_elements(COALESCE(p_links, '[]'::jsonb)) LOOP
    v_amount := round(NULLIF(l->>'amount', '')::numeric, 2);
    d := l->'decision';
    IF d IS NULL OR jsonb_typeof(d) <> 'object' THEN
      v_plain := v_plain || jsonb_build_array(jsonb_build_object('original_id', l->>'original_id', 'amount', v_amount));
      CONTINUE;
    END IF;

    IF v_settler.type <> 'income' THEN
      RAISE EXCEPTION 'only an income can repay an expense';
    END IF;
    IF v_amount IS NULL OR v_amount <= 0 THEN
      RAISE EXCEPTION 'every repaid amount must be greater than zero';
    END IF;
    SELECT * INTO v_orig FROM public.transactions
     WHERE id = NULLIF(l->>'original_id', '')::uuid AND user_id = v_uid
     FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'expense not found'; END IF;
    IF v_orig.type <> 'expense' THEN
      RAISE EXCEPTION 'only an expense can be repaid this way';
    END IF;
    IF (SELECT currency_code FROM public.accounts WHERE id = v_orig.source_account_id) IS DISTINCT FROM v_currency THEN
      RAISE EXCEPTION 'the expense is in another currency than this income';
    END IF;
    IF v_orig.is_reimbursable AND v_orig.reimbursable_status IS DISTINCT FROM 'open' THEN
      RAISE EXCEPTION 'this expense is already settled, written off or cancelled';
    END IF;

    SELECT COALESCE(SUM(amount), 0) INTO v_other
      FROM public.transaction_reimbursements
     WHERE original_transaction_id = v_orig.id AND settling_transaction_id <> p_settling_id;
    v_open := v_orig.amount - v_other;
    IF v_amount > v_open + 0.005 THEN
      RAISE EXCEPTION 'more than is open on this expense (%)', v_open;
    END IF;
    v_rest := round(v_open - v_amount, 2);
    v_rest_mode := COALESCE(d->>'rest', 'coming');
    v_how := COALESCE(d->>'how', 'writeoff');
    v_budget := COALESCE(d->>'budget', 'none');
    v_cat := NULLIF(d->>'category_id', '')::uuid;
    IF v_cat IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.categories WHERE id = v_cat AND user_id = v_uid
    ) THEN
      RAISE EXCEPTION 'unknown category';
    END IF;

    -- Reimbursable from now on; the person is taken only where none is named.
    IF NOT v_orig.is_reimbursable THEN
      UPDATE public.transactions
         SET is_reimbursable = true,
             reimbursable_status = 'open',
             reimbursable_counterparty = v_cp,
             reimbursable_flagged_by_link = true
       WHERE id = v_orig.id;
    ELSIF v_orig.reimbursable_counterparty IS NULL AND v_cp IS NOT NULL THEN
      UPDATE public.transactions SET reimbursable_counterparty = v_cp WHERE id = v_orig.id;
    END IF;

    IF v_rest > 0.005 AND v_rest_mode = 'mine' THEN
      IF v_cat IS NULL THEN
        RAISE EXCEPTION 'choose a category for your share';
      END IF;
      IF v_how = 'split' THEN
        -- The row keeps its id, links and attachments as the reimbursable
        -- part, without a category; your share is a new line of the split.
        v_group := COALESCE(v_orig.split_group_id, gen_random_uuid());
        UPDATE public.transactions
           SET amount = v_orig.amount - v_rest,
               split_group_id = v_group,
               reimbursable_prior_category_id = COALESCE(reimbursable_prior_category_id, category_id),
               category_id = NULL
         WHERE id = v_orig.id;
        INSERT INTO public.transactions
          (user_id, occurred_on, amount, base_amount, description, note, type, source_account_id,
           category_id, split_group_id, latitude, longitude, location_accuracy_m,
           location_label, location_source)
        VALUES
          (v_uid, v_orig.occurred_on, v_rest, round(v_orig.base_amount * v_rest / v_orig.amount, 2), v_orig.description, v_orig.note, 'expense',
           v_orig.source_account_id, v_cat, v_group, v_orig.latitude, v_orig.longitude,
           v_orig.location_accuracy_m, v_orig.location_label, v_orig.location_source);
      ELSE
        -- Written off once the link exists, so the status sticks.
        v_writeoffs := v_writeoffs || jsonb_build_array(jsonb_build_object('id', v_orig.id, 'category_id', v_cat));
      END IF;
    ELSIF v_budget = 'remove' AND v_orig.category_id IS NOT NULL THEN
      UPDATE public.transactions
         SET reimbursable_prior_category_id = category_id,
             category_id = NULL
       WHERE id = v_orig.id;
    END IF;

    v_plain := v_plain || jsonb_build_array(jsonb_build_object('original_id', v_orig.id, 'amount', v_amount));
  END LOOP;

  PERFORM public.set_reimbursement_links(p_settling_id, v_plain);

  -- Writing off: the expense and every repayment that repays only it go to the
  -- one category, so it carries the true net (architecture §3.7). This row's
  -- own category was already set by the app.
  FOR l IN SELECT * FROM jsonb_array_elements(v_writeoffs) LOOP
    v_cat := (l->>'category_id')::uuid;
    UPDATE public.transactions
       SET category_id = v_cat,
           reimbursable_status = 'written_off',
           reimbursable_writeoff_category_id = v_cat,
           note = concat_ws(' ', NULLIF(btrim(COALESCE(note, '')), ''), '#writeoff')
     WHERE id = (l->>'id')::uuid;
    UPDATE public.transactions s
       SET category_id = v_cat
     WHERE s.user_id = v_uid
       AND s.id <> p_settling_id
       AND s.id IN (SELECT settling_transaction_id FROM public.transaction_reimbursements
                     WHERE original_transaction_id = (l->>'id')::uuid)
       AND NOT EXISTS (SELECT 1 FROM public.transaction_reimbursements o
                        WHERE o.settling_transaction_id = s.id
                          AND o.original_transaction_id <> (l->>'id')::uuid);
  END LOOP;
END;
$function$;

-- The main currency is fixed once there is a booking. Budgets, opening balances
-- of categories, scope plans and reallocations are plain amounts in it: changing
-- it would relabel them without converting them, and drop every stored value of
-- a foreign booking (architecture §3.14).
CREATE OR REPLACE FUNCTION public.lock_main_currency()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.transactions WHERE user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'The main currency cannot be changed once there are bookings';
  END IF;
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS trg_lock_main_currency ON public.settings;
CREATE TRIGGER trg_lock_main_currency
  BEFORE UPDATE OF currency_code ON public.settings
  FOR EACH ROW WHEN (NEW.currency_code IS DISTINCT FROM OLD.currency_code)
  EXECUTE FUNCTION public.lock_main_currency();

NOTIFY pgrst, 'reload schema';

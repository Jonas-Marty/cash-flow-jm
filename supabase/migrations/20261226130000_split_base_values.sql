-- Split bookings can carry a typed value in the main currency (architecture
-- §3.14): save_split_group takes base_amount per slice. Left out, a kept slice
-- keeps its rate; null puts it back to the automatic rule.
--
-- base_source = 'typed' on an UPDATE says that the value sent is what the user
-- typed even if it equals the stored one: with another amount it would otherwise
-- be taken for the old value and rescaled. The trigger turns it into 'manual'.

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
       AND NEW.base_source IS DISTINCT FROM 'typed'
       AND (NEW.occurred_on = OLD.occurred_on OR OLD.base_source IS DISTINCT FROM 'day') THEN
      NEW.destination_base_amount := OLD.destination_base_amount;
      NEW.base_source := OLD.base_source;
      RETURN NEW;
    END IF;
    IF NEW.base_amount IS DISTINCT FROM OLD.base_amount OR NEW.base_source = 'typed' THEN
      v_typed := NEW.base_amount;
    END IF;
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

CREATE OR REPLACE FUNCTION public.save_split_group(
  p_group_id uuid,
  p_occurred_on date,
  p_type text,
  p_source_account_id uuid,
  p_slices jsonb,
  p_location jsonb DEFAULT NULL
)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_type public.transaction_type;
  v_count int;
  v_idx int;
  s jsonb;
  v_id uuid;
  v_amount numeric;
  v_category uuid;
  v_ids uuid[] := '{}';
  v_lat numeric := NULLIF(p_location->>'latitude', '')::numeric;
  v_lng numeric := NULLIF(p_location->>'longitude', '')::numeric;
  v_acc numeric := NULLIF(p_location->>'location_accuracy_m', '')::numeric;
  v_label text := p_location->>'location_label';
  v_source text := p_location->>'location_source';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_group_id IS NULL THEN
    RAISE EXCEPTION 'a split group id is required';
  END IF;
  IF jsonb_typeof(p_slices) <> 'array' THEN
    RAISE EXCEPTION 'p_slices must be a JSON array';
  END IF;
  v_count := jsonb_array_length(p_slices);
  IF v_count < 2 THEN
    RAISE EXCEPTION 'a split group needs at least 2 slices';
  END IF;

  v_type := p_type::public.transaction_type;
  IF v_type = 'transfer' THEN
    RAISE EXCEPTION 'transfers cannot be part of a split group';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.accounts WHERE id = p_source_account_id AND user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'unknown source account';
  END IF;

  FOR v_idx IN 0 .. v_count - 1 LOOP
    s := p_slices -> v_idx;
    v_id := NULLIF(s ->> 'id', '')::uuid;
    v_amount := NULLIF(s ->> 'amount', '')::numeric;
    v_category := NULLIF(s ->> 'category_id', '')::uuid;

    IF v_amount IS NULL OR v_amount <= 0 THEN
      RAISE EXCEPTION 'every slice needs an amount greater than zero';
    END IF;
    IF v_category IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.categories WHERE id = v_category AND user_id = v_uid
    ) THEN
      RAISE EXCEPTION 'unknown category';
    END IF;

    IF v_id IS NOT NULL THEN
      -- Only the caller's own rows, and only ones that already belong to this
      -- group or to no group at all (the "turn a single transaction into a
      -- split" case). Anything else would silently steal a row.
      UPDATE public.transactions t
         SET occurred_on = p_occurred_on,
             amount = v_amount,
             description = NULLIF(s ->> 'description', ''),
             note = NULLIF(s ->> 'note', ''),
             type = v_type,
             source_account_id = p_source_account_id,
             destination_account_id = NULL,
             category_id = v_category,
             split_group_id = p_group_id,
             is_reimbursable = COALESCE((s ->> 'is_reimbursable')::boolean, false),
             reimbursable_counterparty = NULLIF(s ->> 'reimbursable_counterparty', ''),
             reimbursable_reason = NULLIF(s ->> 'reimbursable_reason', ''),
             latitude = v_lat,
             longitude = v_lng,
             location_accuracy_m = v_acc,
             location_label = v_label,
             location_source = v_source,
             base_amount = CASE WHEN s ? 'base_amount' THEN (s ->> 'base_amount')::numeric ELSE t.base_amount END,
             base_source = CASE WHEN s ->> 'base_amount' IS NOT NULL THEN 'typed' ELSE t.base_source END
       WHERE t.id = v_id
         AND t.user_id = v_uid
         AND (t.split_group_id = p_group_id OR t.split_group_id IS NULL);
      IF NOT FOUND THEN
        RAISE EXCEPTION 'transaction % is not part of this split group', v_id;
      END IF;
    ELSE
      INSERT INTO public.transactions
        (user_id, occurred_on, amount, description, note, type,
         source_account_id, destination_account_id, category_id, split_group_id,
         is_reimbursable, reimbursable_counterparty, reimbursable_reason,
         latitude, longitude, location_accuracy_m, location_label, location_source,
         base_amount)
      VALUES
        (v_uid, p_occurred_on, v_amount, NULLIF(s ->> 'description', ''),
         NULLIF(s ->> 'note', ''), v_type,
         p_source_account_id, NULL, v_category, p_group_id,
         COALESCE((s ->> 'is_reimbursable')::boolean, false),
         NULLIF(s ->> 'reimbursable_counterparty', ''),
         NULLIF(s ->> 'reimbursable_reason', ''),
         v_lat, v_lng, v_acc, v_label, v_source,
         (s ->> 'base_amount')::numeric)
      RETURNING id INTO v_id;
    END IF;

    v_ids := v_ids || v_id;
  END LOOP;

  -- Slices the user removed from the group.
  DELETE FROM public.transactions
   WHERE split_group_id = p_group_id
     AND user_id = v_uid
     AND NOT (id = ANY (v_ids));

  -- Report a violation here, with a usable message, instead of at COMMIT.
  SET CONSTRAINTS public.trg_validate_transaction_split_group IMMEDIATE;

  RETURN v_ids;
END;
$$;

-- The previews pass 'typed' on too, so that they show what saving will store.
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
            base_source = CASE WHEN v_row ->> 'base_source' = 'typed' THEN 'typed' ELSE t.base_source END,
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

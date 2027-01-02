-- An incoming payment can carry a suggestion which open expense it pays back.
-- Only a suggestion: the user links it. repays_checked_at says the row was looked
-- at, so that the same payment is not sent to the AI again and again.
ALTER TABLE public.statement_import_lines
  ADD COLUMN IF NOT EXISTS suggested_repays_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS suggested_repays_reason jsonb,
  ADD COLUMN IF NOT EXISTS repays_checked_at timestamptz;
ALTER TABLE public.pending_transactions
  ADD COLUMN IF NOT EXISTS suggested_repays_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS suggested_repays_reason jsonb,
  ADD COLUMN IF NOT EXISTS repays_checked_at timestamptz;

CREATE INDEX IF NOT EXISTS statement_import_lines_suggested_repays_idx
  ON public.statement_import_lines (suggested_repays_id) WHERE suggested_repays_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pending_transactions_suggested_repays_idx
  ON public.pending_transactions (suggested_repays_id) WHERE suggested_repays_id IS NOT NULL;

COMMENT ON COLUMN public.statement_import_lines.suggested_repays_reason IS
  'Why: {"kind":"person","who"} | {"kind":"amount","n"} | {"kind":"ai","text"}. See src/lib/repaymentSuggest.ts.';
COMMENT ON COLUMN public.pending_transactions.suggested_repays_reason IS
  'Why: {"kind":"person","who"} | {"kind":"amount","n"} | {"kind":"ai","text"}. See src/lib/repaymentSuggest.ts.';

NOTIFY pgrst, 'reload schema';

-- A statement import can carry a name of its own, so the file need not have a
-- useful one. NULL means "not named": the app shows file_name instead.
ALTER TABLE public.statement_imports
  ADD COLUMN IF NOT EXISTS name text;

NOTIFY pgrst, 'reload schema';

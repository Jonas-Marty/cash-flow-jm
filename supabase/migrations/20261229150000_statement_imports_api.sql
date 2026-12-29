-- Statements sent through the public API (/api/public/statement-imports).

-- The numbers an account's statements print: IBAN, account number, masked card number.
-- They tell which account a statement belongs to. Full card numbers are never stored;
-- src/lib/accountNumbers.ts shortens them before they get here.
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS statement_numbers text[] NOT NULL DEFAULT '{}'::text[];

-- Such an import exists before its file is read: status is 'processing', then 'matched',
-- or 'failed' with the reason in error_message. external_path is the file to read.
ALTER TABLE public.statement_imports
  ADD COLUMN IF NOT EXISTS external_id text,
  ADD COLUMN IF NOT EXISTS external_path text,
  ADD COLUMN IF NOT EXISTS error_message text;

-- One import per file, so that a client can send it again after a timeout.
CREATE UNIQUE INDEX IF NOT EXISTS statement_imports_external_key
  ON public.statement_imports (user_id, external_id)
  WHERE external_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';

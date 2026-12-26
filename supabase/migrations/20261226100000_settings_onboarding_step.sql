-- Where a user is in the first-start walkthrough, so it resumes on any device.
-- NULL means it was never started: the app then offers it to users who have no
-- account yet, and leaves everyone else alone. No backfill needed.
ALTER TABLE public.settings
  ADD COLUMN IF NOT EXISTS onboarding_step text
  CHECK (onboarding_step IN ('accounts', 'budgets', 'expense', 'review', 'done'));

NOTIFY pgrst, 'reload schema';

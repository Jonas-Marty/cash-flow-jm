-- Whether the list of guides ("Nächste Schritte") is on the overview.
-- NULL decides by itself: shown after the first-start walkthrough, as long as
-- a guide is open. The user's own choice (hide, show again) is true or false.
ALTER TABLE public.settings
  ADD COLUMN IF NOT EXISTS guides_hidden boolean;

NOTIFY pgrst, 'reload schema';

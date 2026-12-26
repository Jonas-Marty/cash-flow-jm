import * as React from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { fetchRecurringRules, fetchSettings, type Settings } from "@/lib/finance";
import { GUIDES, showGuides, type GuideId } from "@/lib/guides";

/** The guides with their state, whether the list is on the overview, and how to start one. */
export function useGuides() {
  const navigate = useNavigate();
  const setHidden = useSetGuidesHidden();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const hidden = settingsQ.data?.guides_hidden;
  const storedStep = settingsQ.data?.onboarding_step;
  const wanted = showGuides({ hidden, storedStep, anyOpen: true }) || storedStep === "review";
  const rulesQ = useQuery({
    queryKey: ["recurring_rules"],
    queryFn: fetchRecurringRules,
    enabled: wanted,
  });
  const items = rulesQ.data
    ? GUIDES.map((g) => ({ id: g.id, done: g.isDone({ rules: rulesQ.data }) }))
    : [];
  return {
    items,
    visible:
      items.length > 0 && showGuides({ hidden, storedStep, anyOpen: items.some((g) => !g.done) }),
    hide: () => setHidden(true),
    start: (id: GuideId) => navigate({ to: "/settings", search: { guide: id }, hash: "recurring" }),
  };
}

function useSetGuidesHidden() {
  const qc = useQueryClient();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const settingsId = settingsQ.data?.id;
  return React.useCallback(
    async (guides_hidden: boolean) => {
      if (!settingsId) return;
      await qc.cancelQueries({ queryKey: ["settings"] });
      qc.setQueryData<Settings>(["settings"], (s) => (s ? { ...s, guides_hidden } : s));
      const { error } = await supabase
        .from("settings")
        .update({ guides_hidden })
        .eq("id", settingsId);
      if (error) toast.error(error.message);
      void qc.invalidateQueries({ queryKey: ["settings"] });
    },
    [qc, settingsId],
  );
}

/** "Anleitungen" in the menus: brings the list back, also for long-time users. */
export function useShowGuides() {
  const setHidden = useSetGuidesHidden();
  const navigate = useNavigate();
  return async () => {
    await setHidden(false);
    navigate({ to: "/" });
  };
}

/** The guide named in the address, so it survives a reload and ends on leaving. */
export function useRunningGuide() {
  const search = useSearch({ strict: false }) as { guide?: string };
  const navigate = useNavigate();
  return {
    running: GUIDES.find((g) => g.id === search.guide)?.id,
    end: () => navigate({ to: "/" }),
  };
}

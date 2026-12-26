import * as React from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { fetchCategories, fetchRecurringRules, fetchSettings, type Settings } from "@/lib/finance";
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
  const categoriesQ = useQuery({
    queryKey: ["categories"],
    queryFn: fetchCategories,
    enabled: wanted,
  });
  const data = rulesQ.data &&
    categoriesQ.data && { rules: rulesQ.data, categories: categoriesQ.data };
  const items = data ? GUIDES.map((g) => ({ id: g.id, done: g.isDone(data) })) : [];
  return {
    items,
    visible:
      items.length > 0 && showGuides({ hidden, storedStep, anyOpen: items.some((g) => !g.done) }),
    hide: () => setHidden(true),
    start: (id: GuideId) => {
      const { to, hash } = GUIDES.find((g) => g.id === id)!;
      return navigate({ to, search: { guide: id }, hash });
    },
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

/**
 * Which of these guides is named in the address. Kept there, it survives a
 * reload and ends on leaving the page.
 */
export function useRunningGuide<T extends GuideId>(ids: readonly T[]) {
  const search = useSearch({ strict: false }) as { guide?: string };
  const navigate = useNavigate();
  return {
    running: ids.find((id) => id === search.guide),
    end: () => navigate({ to: "/" }),
  };
}

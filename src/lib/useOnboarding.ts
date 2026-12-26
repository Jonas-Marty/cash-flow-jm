import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { fetchAccounts, fetchSettings, type Settings } from "@/lib/finance";
import { resolveStep, type OnboardingStep } from "@/lib/onboarding";

/** Where the user is in the first-start walkthrough, and how to move on. */
export function useOnboarding() {
  const qc = useQueryClient();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const stored = settingsQ.data?.onboarding_step;
  const accountsQ = useQuery({
    queryKey: ["accounts"],
    queryFn: fetchAccounts,
    enabled: !!settingsQ.data && stored === null,
  });
  const step = settingsQ.data ? resolveStep(stored, accountsQ.data?.length) : null;
  const settingsId = settingsQ.data?.id;

  const setStep = React.useCallback(
    async (next: OnboardingStep) => {
      if (!settingsId) return;
      // The cache moves first: the pages redirect on it. A refetch already under
      // way would put the old step back, so it is dropped.
      await qc.cancelQueries({ queryKey: ["settings"] });
      qc.setQueryData<Settings>(["settings"], (s) => (s ? { ...s, onboarding_step: next } : s));
      const { error } = await supabase
        .from("settings")
        .update({ onboarding_step: next })
        .eq("id", settingsId);
      if (error) toast.error(error.message);
      else void qc.invalidateQueries({ queryKey: ["settings"] });
    },
    [qc, settingsId],
  );

  return { step, active: step !== null && step !== "done", neverAsked: stored === null, setStep };
}

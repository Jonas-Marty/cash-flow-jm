import * as React from "react";
import { useNavigate } from "@tanstack/react-router";
import { useOnboarding } from "@/lib/useOnboarding";

/** "Einführung starten" in the menus: back to the first step, whatever was reached. */
export function useRestartWalkthrough() {
  const { setStep } = useOnboarding();
  const navigate = useNavigate();
  return React.useCallback(async () => {
    await setStep("accounts");
    navigate({ to: "/start" });
  }, [setStep, navigate]);
}

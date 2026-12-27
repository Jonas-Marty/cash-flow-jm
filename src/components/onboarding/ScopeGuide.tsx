import * as React from "react";
import { HintCard } from "@/components/onboarding/HintCard";
import { useI18n } from "@/i18n";
import { celebrate } from "@/lib/confetti";
import { SCOPE_CREATED_AT, SCOPE_HINTS } from "@/lib/guides";

/**
 * Leads through /scopes: creating a scope for real, then what to do with it
 * while the event lasts and when it is over. Creating it moves on by itself.
 */
export function ScopeGuide({
  created,
  canFund,
  onEnd,
}: {
  created: boolean;
  /** Whether there is a savings budget to pay the scope from. */
  canFund: boolean;
  onEnd: () => void;
}) {
  const { t } = useI18n();
  const [index, setIndex] = React.useState(0);
  React.useEffect(() => {
    if (created) setIndex(SCOPE_CREATED_AT);
  }, [created]);
  const hint = SCOPE_HINTS[index]!;
  const isDone = index === SCOPE_HINTS.length - 1;
  React.useEffect(() => {
    if (isDone) celebrate("big");
  }, [isDone]);

  // The scope was just created and the effect has not caught up yet.
  if (created && index < SCOPE_CREATED_AT) return null;
  // The highlighted button itself creates the scope.
  const byButton = index === SCOPE_CREATED_AT - 1;
  return (
    <HintCard
      key={hint.key}
      hint={hint}
      texts="guides.scope"
      endLabel={t("guides.end")}
      onNext={byButton ? undefined : isDone ? onEnd : () => setIndex(index + 1)}
      onEnd={onEnd}
    >
      {hint.key === "funding" && !canFund ? (
        <p className="mt-1 text-sm text-muted-foreground">{t("guides.scope.funding.none")}</p>
      ) : undefined}
    </HintCard>
  );
}

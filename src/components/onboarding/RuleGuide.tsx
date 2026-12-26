import * as React from "react";
import { HintCard } from "@/components/onboarding/HintCard";
import { useI18n } from "@/i18n";
import { celebrate } from "@/lib/confetti";
import { RULE_HINTS, type RuleGuideId } from "@/lib/guides";

/**
 * Leads through the dialog for a recurring booking, field by field. It follows
 * the dialog: closing it without saving goes back to the button that opens it.
 */
export function RuleGuide({
  guide,
  dialogOpen,
  saved,
  onEnd,
}: {
  guide: RuleGuideId;
  dialogOpen: boolean;
  saved: boolean;
  onEnd: () => void;
}) {
  const { t } = useI18n();
  const [index, setIndex] = React.useState(0);
  React.useEffect(() => setIndex(dialogOpen ? 1 : 0), [dialogOpen]);
  React.useEffect(() => {
    if (saved) celebrate("big");
  }, [saved]);

  const hints = RULE_HINTS[guide];
  const common = { texts: `guides.${guide}`, endLabel: t("guides.end"), onEnd };
  if (saved) {
    return <HintCard {...common} key="done" hint={{ target: null, key: "done" }} onNext={onEnd} />;
  }
  // The dialog has just opened or closed and the effect has not caught up yet.
  if (dialogOpen !== index > 0) return null;
  const hint = hints[index]!;
  // Opening the dialog and saving it are done with the highlighted button itself.
  const byButton = index === 0 || index === hints.length - 1;
  return (
    <HintCard
      {...common}
      key={hint.key}
      hint={hint}
      overDialog={dialogOpen}
      onNext={byButton ? undefined : () => setIndex(index + 1)}
    />
  );
}

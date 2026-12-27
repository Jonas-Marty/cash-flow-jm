import * as React from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Rocket } from "lucide-react";
import { EndButton, HintCard } from "@/components/onboarding/HintCard";
import { useGuides } from "@/components/onboarding/useGuides";
import { useI18n } from "@/i18n";
import { celebrate } from "@/lib/confetti";
import {
  fetchCategories,
  fetchEnvelopeReconciliation,
  fetchSettings,
  fmtMoney,
} from "@/lib/finance";
import { TOUR_HINTS, hintIndexFor } from "@/lib/onboarding";
import { useOnboarding } from "@/lib/useOnboarding";
import { cn } from "@/lib/utils";

/**
 * The part of the walkthrough that runs on the real screens. It sends a new
 * user from the overview to /start, and later points at one element at a time.
 * The page underneath stays usable, because the user is meant to use it.
 */
export function WalkthroughTour() {
  const { step } = useOnboarding();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  // Only the overview hands over to /start, so a direct link still opens its page.
  const toStart = pathname === "/" && (step === "accounts" || step === "budgets");
  React.useEffect(() => {
    if (toStart) navigate({ to: "/start", replace: true });
  }, [toStart, navigate]);

  if (step !== "expense" && step !== "review") return null;
  return <Hints key={step} step={step} pathname={pathname} />;
}

function Hints({ step, pathname }: { step: "expense" | "review"; pathname: string }) {
  const { t } = useI18n();
  const { setStep } = useOnboarding();
  const navigate = useNavigate();
  const hints = TOUR_HINTS[step];
  const [index, setIndex] = React.useState(() => Math.max(0, hintIndexFor(hints, 0, pathname)));

  // Follow the user: opening a page of this step moves to its first hint.
  React.useEffect(() => {
    setIndex((i) => {
      const next = hintIndexFor(hints, i, pathname);
      return next < 0 ? i : next;
    });
  }, [hints, pathname]);

  const hint = hints[index]!;
  const isFinish = hint.key === "finish";
  React.useEffect(() => {
    if (isFinish) celebrate("big");
  }, [isFinish]);

  const end = () => void setStep("done");
  const guides = useGuides();
  const offerSalary = isFinish && guides.items.some((g) => g.id === "salary" && !g.done);

  if (hintIndexFor(hints, index, pathname) < 0) {
    return (
      <div className="fixed bottom-24 left-4 z-[45] flex items-center rounded-full border bg-popover pr-1 text-popover-foreground shadow-lg md:bottom-6">
        <button
          type="button"
          onClick={() => navigate({ to: hint.path })}
          className="flex items-center gap-2 py-2 pl-4 pr-2 text-sm font-medium"
        >
          <Rocket className="h-4 w-4" /> {t("tour.resume")}
        </button>
        <EndButton onClick={end} />
      </div>
    );
  }
  // The page is changing and the effect above has not caught up yet.
  if (hint.path !== pathname) return null;

  const following = hints[index + 1];
  const next = () => {
    if (!following) end();
    else if (following.path !== pathname) navigate({ to: following.path });
    else setIndex(index + 1);
  };
  const skip = async () => {
    await setStep("review");
    navigate({ to: "/envelopes" });
  };

  return (
    <HintCard
      key={hint.key}
      hint={hint}
      // Saving the expense is what completes that step, so its last hint has no button.
      onNext={
        hint.key === "save"
          ? undefined
          : offerSalary
            ? () => {
                end();
                guides.start("salary");
              }
            : next
      }
      nextLabel={offerSalary ? t("guides.salary.start") : undefined}
      onSkip={step === "expense" ? () => void skip() : offerSalary ? end : undefined}
      skipLabel={offerSalary ? t("guides.later") : undefined}
      onEnd={end}
    >
      {hint.key === "sweep" ? (
        <SweepBody />
      ) : hint.key === "plan" ? (
        <>
          <p className="mt-1 text-sm text-muted-foreground">{t("tour.plan.body")}</p>
          <PlanFigures />
        </>
      ) : offerSalary ? (
        <p className="mt-1 text-sm text-muted-foreground">{t("tour.finish.body_guides")}</p>
      ) : undefined}
    </HintCard>
  );
}

/** The user's own numbers: the same money, once on accounts and once as a plan. */
function PlanFigures() {
  const { t } = useI18n();
  const { data: rec } = useQuery({
    queryKey: ["reconciliation", "walkthrough"],
    queryFn: () => fetchEnvelopeReconciliation(),
    staleTime: 0,
  });
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  if (!rec) return null;
  const total = Number(rec.accounts_total);
  const free = Number(rec.unallocated);
  const planned = total - free;
  // With a salary still to come or money owed the three do not read as a simple sum.
  const simple =
    planned >= 0 &&
    free >= 0 &&
    Math.abs(Number(rec.income_open)) < 0.005 &&
    Math.abs(Number(rec.outstanding_reimbursements)) < 0.005;
  if (!simple) return null;
  const symbol = settingsQ.data?.currency_symbol ?? "CHF";
  return (
    <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 rounded-md bg-muted px-3 py-2 text-sm">
      {(
        [
          ["accounts", total],
          ["budgets", planned],
          ["free", free],
        ] as const
      ).map(([key, value]) => (
        <React.Fragment key={key}>
          <dt className={cn(key === "accounts" ? "font-medium" : "pl-3 text-muted-foreground")}>
            {t(`tour.plan.${key}`)}
          </dt>
          <dd className={cn("text-right tabular-nums", key === "accounts" && "font-medium")}>
            {fmtMoney(value, symbol)}
          </dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

function SweepBody() {
  const { t } = useI18n();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const categoriesQ = useQuery({ queryKey: ["categories"], queryFn: fetchCategories });
  const id = settingsQ.data?.default_sweep_category_id;
  const name = id ? categoriesQ.data?.find((c) => c.id === id)?.name : undefined;
  return (
    <div className="mt-1 space-y-2 text-sm text-muted-foreground">
      <p>{name ? t("tour.sweep.body", { name }) : t("tour.sweep.body_none")}</p>
      <p>{t("tour.sweep.bank")}</p>
    </div>
  );
}

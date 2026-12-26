import * as React from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Rocket, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { celebrate } from "@/lib/confetti";
import {
  fetchCategories,
  fetchEnvelopeReconciliation,
  fetchSettings,
  fmtMoney,
} from "@/lib/finance";
import { TOUR_HINTS, hintIndexFor, type TourHint } from "@/lib/onboarding";
import { useOnboarding } from "@/lib/useOnboarding";
import { cn } from "@/lib/utils";

/** How long to look for an element before showing the hint in the middle instead. */
const GIVE_UP_MS = 2500;
const RING = 6;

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
      onNext={hint.key === "save" ? undefined : next}
      onSkip={step === "expense" ? () => void skip() : undefined}
      onEnd={end}
    />
  );
}

function EndButton({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-7 w-7 shrink-0"
      aria-label={t("start.end")}
      title={t("start.end")}
      onClick={onClick}
    >
      <X className="h-4 w-4" />
    </Button>
  );
}

function HintCard({
  hint,
  onNext,
  onSkip,
  onEnd,
}: {
  hint: TourHint;
  onNext?: () => void;
  onSkip?: () => void;
  onEnd: () => void;
}) {
  const { t } = useI18n();
  const titleId = React.useId();
  const [incomplete, setIncomplete] = React.useState(false);
  const { rect, missing } = useTargetRect(hint.target);
  const nextKey = `tour.${hint.key}.next`;
  const nextLabel = t(nextKey) === nextKey ? t("tour.next") : t(nextKey);

  const goOn = () => {
    const field = hint.required ? findTarget(hint.target!)?.querySelector("input") : null;
    if (field && !field.value.trim()) {
      setIncomplete(true);
      field.focus();
    } else onNext?.();
  };

  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <h2 id={titleId} className="font-semibold leading-7">
          {t(`tour.${hint.key}.title`)}
        </h2>
        {onNext && hint.key === "finish" ? null : <EndButton onClick={onEnd} />}
      </div>
      {hint.key === "sweep" ? (
        <SweepBody />
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">{t(`tour.${hint.key}.body`)}</p>
      )}
      {hint.key === "plan" && <PlanFigures />}
      {incomplete && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {t(`tour.${hint.key}.required`)}
        </p>
      )}
      {(onNext || onSkip) && (
        <div className="mt-3 flex items-center justify-end gap-2">
          {onSkip && (
            <Button type="button" variant="ghost" size="sm" onClick={onSkip}>
              {t("start.skip")}
            </Button>
          )}
          {onNext && (
            <Button type="button" size="sm" onClick={goOn}>
              {nextLabel}
            </Button>
          )}
        </div>
      )}
    </>
  );

  if (!hint.target || missing) {
    return (
      <div className="pointer-events-none fixed inset-0 z-[45] flex items-center justify-center bg-black/40 p-4">
        <div
          role="dialog"
          aria-labelledby={titleId}
          className="pointer-events-auto w-80 max-w-full rounded-md border bg-popover p-4 text-popover-foreground shadow-lg"
        >
          {body}
        </div>
      </div>
    );
  }
  if (!rect) return null;

  return (
    <Popover open>
      <PopoverAnchor asChild>
        <div
          aria-hidden
          data-tour-ring={hint.target}
          className={cn(
            "pointer-events-none fixed z-[45] rounded-lg ring-2 ring-primary",
            "shadow-[0_0_0_9999px_rgb(0_0_0/0.4)]",
          )}
          style={{
            left: rect.left - RING,
            top: rect.top - RING,
            width: rect.width + RING * 2,
            height: rect.height + RING * 2,
          }}
        />
      </PopoverAnchor>
      <PopoverContent
        aria-labelledby={titleId}
        className="w-80 max-w-[calc(100vw-24px)]"
        sideOffset={8}
        collisionPadding={12}
        // The user works in the page while this is open: it must not take the
        // focus from the amount field, and clicks elsewhere must not close it.
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        {body}
      </PopoverContent>
    </Popover>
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

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The visible element with this `data-tour`: phone and desktop can each have one. */
function findTarget(target: string): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${target}"]`)).find(
    (el) => el.getClientRects().length > 0,
  );
}

/**
 * Follows the element on screen, frame by frame: lists load above it, fields
 * grow, the page scrolls. `missing` turns true when it never shows up.
 */
function useTargetRect(target: string | null): { rect: Rect | null; missing: boolean } {
  const [rect, setRect] = React.useState<Rect | null>(null);
  const [missing, setMissing] = React.useState(false);

  React.useEffect(() => {
    if (!target) return;
    let frame = 0;
    let lastSeen = performance.now();
    let scrolled = false;
    const tick = () => {
      const el = findTarget(target);
      if (el) {
        lastSeen = performance.now();
        if (!scrolled) {
          scrolled = true;
          el.scrollIntoView({ block: "center", behavior: "instant" });
        }
        const r = el.getBoundingClientRect();
        setRect((prev) =>
          prev &&
          prev.left === r.left &&
          prev.top === r.top &&
          prev.width === r.width &&
          prev.height === r.height
            ? prev
            : { left: r.left, top: r.top, width: r.width, height: r.height },
        );
        setMissing(false);
      } else if (performance.now() - lastSeen > GIVE_UP_MS) {
        setMissing(true);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);

  return { rect, missing };
}

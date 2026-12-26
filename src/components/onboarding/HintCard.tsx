import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import type { Hint } from "@/lib/onboarding";
import { cn } from "@/lib/utils";

/** How long to look for an element before showing the hint in the middle instead. */
const GIVE_UP_MS = 2500;
/** How long content above the element may still push it out of view. */
const SETTLE_MS = 3000;
const RING = 6;

export function EndButton({ onClick, label }: { onClick: () => void; label?: string }) {
  const { t } = useI18n();
  const text = label ?? t("start.end");
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-7 w-7 shrink-0"
      aria-label={text}
      title={text}
      onClick={onClick}
    >
      <X className="h-4 w-4" />
    </Button>
  );
}

/** One hint: a card at the element it explains, with the rest of the page dimmed. */
export function HintCard({
  hint,
  texts = "tour",
  overDialog = false,
  children,
  endLabel,
  skipLabel,
  nextLabel: givenNextLabel,
  onNext,
  onSkip,
  onEnd,
}: {
  hint: Hint;
  /** Where its texts are: `<texts>.<key>.title`, `.body`, `.next`, `.required`. */
  texts?: string;
  /** For a target inside a dialog: draws above it, and beside it when there is room. */
  overDialog?: boolean;
  /** Replaces the body text. */
  children?: React.ReactNode;
  endLabel?: string;
  skipLabel?: string;
  nextLabel?: string;
  onNext?: () => void;
  onSkip?: () => void;
  onEnd: () => void;
}) {
  const { t } = useI18n();
  const titleId = React.useId();
  const [incomplete, setIncomplete] = React.useState(false);
  const { rect, missing } = useTargetRect(hint.target, overDialog);
  const nextKey = `${texts}.${hint.key}.next`;
  const nextLabel = givenNextLabel ?? (t(nextKey) === nextKey ? t("tour.next") : t(nextKey));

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
          {t(`${texts}.${hint.key}.title`)}
        </h2>
        {onNext && hint.key === "finish" ? null : <EndButton onClick={onEnd} label={endLabel} />}
      </div>
      {children ?? (
        <p className="mt-1 text-sm text-muted-foreground">{t(`${texts}.${hint.key}.body`)}</p>
      )}
      {incomplete && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {t(`${texts}.${hint.key}.required`)}
        </p>
      )}
      {(onNext || onSkip) && (
        <div className="mt-3 flex items-center justify-end gap-2">
          {onSkip && (
            <Button type="button" variant="ghost" size="sm" onClick={onSkip}>
              {skipLabel ?? t("start.skip")}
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

  const ring = (
    <div
      aria-hidden
      data-tour-ring={hint.target}
      className={cn(
        "pointer-events-none fixed rounded-lg ring-2 ring-primary",
        overDialog ? "z-50" : "z-[45]",
        "shadow-[0_0_0_9999px_rgb(0_0_0/0.4)]",
      )}
      style={{
        left: rect.left - RING,
        top: rect.top - RING,
        width: rect.width + RING * 2,
        height: rect.height + RING * 2,
      }}
    />
  );
  return (
    <Popover open>
      {/* In a portal of its own above a dialog: with the same z-index the later
          one wins, so menus opened from the dialog still come out on top. */}
      {overDialog ? (
        createPortal(<PopoverAnchor asChild>{ring}</PopoverAnchor>, document.body)
      ) : (
        <PopoverAnchor asChild>{ring}</PopoverAnchor>
      )}
      <PopoverContent
        aria-labelledby={titleId}
        className="w-80 max-w-[calc(100vw-24px)]"
        side={overDialog && window.innerWidth >= 1024 ? "right" : "bottom"}
        sideOffset={8}
        collisionPadding={12}
        // The user works in the page while this is open: it must not take the
        // focus from the amount field, and clicks elsewhere must not close it.
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        {body}
      </PopoverContent>
    </Popover>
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
function useTargetRect(
  target: string | null,
  inDialog: boolean,
): { rect: Rect | null; missing: boolean } {
  const [rect, setRect] = React.useState<Rect | null>(null);
  const [missing, setMissing] = React.useState(false);

  React.useEffect(() => {
    if (!target) return;
    let frame = 0;
    let lastSeen = performance.now();
    let firstSeen = 0;
    const tick = () => {
      const el = findTarget(target);
      if (el) {
        lastSeen = performance.now();
        let r = el.getBoundingClientRect();
        // Once at the start, and again while the page is still loading above it.
        const now = performance.now();
        const offScreen = r.bottom < 0 || r.top > window.innerHeight;
        if (!firstSeen || (offScreen && now - firstSeen < SETTLE_MS)) {
          firstSeen ||= now;
          // On a phone, a tall part of a dialog in the middle leaves no room for the hint.
          const tall = inDialog && window.innerWidth < 1024 && r.height > window.innerHeight * 0.3;
          if (tall) el.style.scrollMarginTop = "24px";
          el.scrollIntoView({ block: tall ? "start" : "center", behavior: "instant" });
          r = el.getBoundingClientRect();
        }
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
  }, [target, inDialog]);

  return { rect, missing };
}

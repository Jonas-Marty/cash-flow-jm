import { cn } from "@/lib/utils";

const R = 8;
const LENGTH = 2 * Math.PI * R;

/** A small ring filled clockwise to `value` (0–1). Decorative: say the same in words next to it. */
export function ProgressRing({
  value,
  barClassName = "stroke-success",
  trackClassName = "stroke-muted",
  className,
}: {
  value: number;
  barClassName?: string;
  trackClassName?: string;
  className?: string;
}) {
  const p = Math.max(0, Math.min(1, value));
  return (
    <svg viewBox="0 0 22 22" aria-hidden className={cn("h-[22px] w-[22px] shrink-0", className)}>
      <circle cx="11" cy="11" r={R} fill="none" strokeWidth="4" className={trackClassName} />
      <circle
        cx="11"
        cy="11"
        r={R}
        fill="none"
        strokeWidth="4"
        strokeDasharray={`${p * LENGTH} ${LENGTH}`}
        transform="rotate(-90 11 11)"
        className={barClassName}
      />
    </svg>
  );
}

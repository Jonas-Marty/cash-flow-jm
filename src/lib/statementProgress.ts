import type { StatementLineMatchStatus } from "@/lib/ai/statementTypes";

/** A line still waits for the user: missing in the app, or only probably matched. */
export function isOpenLine(line: { match_status: StatementLineMatchStatus | string }): boolean {
  return line.match_status === "unmatched" || line.match_status === "probable";
}

/** Below this share an arc of the small ring can't be seen. */
const MIN_ARC = 0.1;

/**
 * How much of an import's ring is green. Any open line leaves a visible piece of red, and
 * any settled one a visible piece of green, however long the statement is.
 */
export function settledArc(open: number, total: number): number {
  if (total <= 0 || open >= total) return 0;
  if (open <= 0) return 1;
  return Math.min(1 - MIN_ARC, Math.max(MIN_ARC, 1 - open / total));
}

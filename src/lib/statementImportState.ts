export type ImportState = "processing" | "failed" | "ready";

/**
 * Reading runs in the server's memory: a restart ends it without a word. After this long
 * it counts as failed, so that the user can start it again.
 */
export const PROCESSING_LIMIT_MS = 15 * 60 * 1000;

export function importState(
  imp: { status: string; updated_at?: string | null },
  now = Date.now(),
): ImportState {
  if (imp.status === "failed") return "failed";
  if (imp.status !== "processing") return "ready";
  const since = imp.updated_at ? Date.parse(imp.updated_at) : NaN;
  return Number.isFinite(since) && now - since > PROCESSING_LIMIT_MS ? "failed" : "processing";
}

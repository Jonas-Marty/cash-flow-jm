import type { Transaction } from "./finance";
import { locationFromRow, type TxLocation } from "./location";
import { recencyWeight } from "./descriptionScoring";
import { matchQuality, searchTokens } from "./searchQuery";

/** A place from the user's own transactions that matches what they typed. */
export type PastPlace = TxLocation & {
  /** The transaction description last used there, e.g. "Coop". */
  description: string | null;
  /** How many of the transactions searched were at this place. */
  count: number;
  score: number;
};

/**
 * The user's own places for the location search, best first, shown before
 * the OpenStreetMap results. A place matches when its address label or the
 * description of a transaction there matches the query (every word, or a
 * "quoted phrase"; see `searchQuery.ts`). As
 * for descriptions, each use counts less the older it is, and an exact or
 * prefix match counts more. Pins that round to the same 4 decimal places
 * (a cell of about 11 m) are one place,
 * shown with its most recent label.
 */
export function searchPastPlaces(
  transactions: Transaction[],
  query: string,
  limit = 4,
  now = Date.now(),
): PastPlace[] {
  if (query.trim().length < 2) return [];
  const tokens = searchTokens(query);
  if (tokens.length === 0) return [];
  const byKey = new Map<string, PastPlace & { lastOn: string }>();
  for (const t of transactions) {
    const loc = locationFromRow(t);
    if (!loc) continue;
    const quality = Math.max(matchQuality(loc.label, tokens), matchQuality(t.description, tokens));
    if (quality === 0) continue;
    const w = recencyWeight(t.occurred_on, now) * quality;
    const key = `${loc.latitude.toFixed(4)}|${loc.longitude.toFixed(4)}`;
    const cur = byKey.get(key);
    if (!cur) {
      byKey.set(key, {
        ...loc,
        accuracy_m: null,
        source: "manual",
        description: t.description ?? null,
        count: 1,
        score: w,
        lastOn: t.occurred_on,
      });
      continue;
    }
    cur.score += w;
    cur.count += 1;
    if (t.occurred_on > cur.lastOn) {
      cur.lastOn = t.occurred_on;
      if (loc.label) cur.label = loc.label;
      if (t.description) cur.description = t.description;
    } else {
      cur.label ??= loc.label;
      cur.description ??= t.description ?? null;
    }
  }
  return [...byKey.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ lastOn: _lastOn, ...place }) => place);
}

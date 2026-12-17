import type { Transaction } from "./finance";
import { locationFromRow, type TxLocation } from "./location";
import { recencyWeight } from "./descriptionScoring";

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
 * description of a transaction there contains the query (case ignored). As
 * for descriptions, each use counts less the older it is, and an exact or
 * prefix match counts more. Pins closer than about 11 m are one place,
 * shown with its most recent label.
 */
export function searchPastPlaces(
  transactions: Transaction[],
  query: string,
  limit = 4,
  now = Date.now(),
): PastPlace[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const byKey = new Map<string, PastPlace & { lastOn: string }>();
  for (const t of transactions) {
    const loc = locationFromRow(t);
    if (!loc) continue;
    const quality = Math.max(matchQuality(loc.label, q), matchQuality(t.description, q));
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

function matchQuality(text: string | null | undefined, q: string): number {
  const lower = (text ?? "").toLowerCase();
  if (!lower.includes(q)) return 0;
  if (lower === q) return 2.5;
  if (lower.startsWith(q)) return 1.8;
  return 1;
}

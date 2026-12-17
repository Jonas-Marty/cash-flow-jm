import type { Transaction } from "./finance";
import { matchQuality, searchTokens } from "./searchQuery";

const HALF_LIFE_DAYS = 30;
const MS_PER_DAY = 86_400_000;

/** How much a use on `occurredOn` still counts: 1 today, half after about 3 weeks. */
export function recencyWeight(occurredOn: string, now: number): number {
  const age = (now - new Date(occurredOn).getTime()) / MS_PER_DAY;
  if (age < 0) return 1;
  return Math.exp(-age / HALF_LIFE_DAYS);
}

/**
 * What the form already says, for ranking descriptions. A past use with the
 * same account or category counts more. A use with a different one keeps its
 * full weight: unlike tags, nothing is pushed down, so a description is never
 * lost because the form was filled in a new way.
 */
export interface DescriptionContext {
  sourceAccountId?: string;
  categoryId?: string;
}

export const DESC_ACCOUNT_BOOST = 2.0;
export const DESC_CATEGORY_BOOST = 2.0;

export type ScoredDescription = {
  description: string;
  score: number;
  lastOn: string;
  count: number;
};

/**
 * Past descriptions that match the query (every word, or a "quoted phrase";
 * see `searchQuery.ts`), best first. Each
 * use counts less the older it is, more for an exact or prefix match, and
 * more when it was made with the account or category now on the form.
 */
export function scoreDescriptions(
  transactions: Transaction[],
  query: string,
  ctx: DescriptionContext = {},
  now = Date.now(),
): ScoredDescription[] {
  const tokens = searchTokens(query);
  const map = new Map<string, ScoredDescription>();
  for (const t of transactions) {
    if (!t.description) continue;
    const p = t.description;
    const lower = p.toLowerCase();
    const quality = matchQuality(p, tokens);
    if (quality === 0) continue;
    let w = recencyWeight(t.occurred_on, now) * quality;
    if (ctx.sourceAccountId && t.source_account_id === ctx.sourceAccountId) {
      w *= DESC_ACCOUNT_BOOST;
    }
    if (ctx.categoryId && t.category_id === ctx.categoryId) w *= DESC_CATEGORY_BOOST;
    const existing = map.get(lower);
    if (!existing) {
      map.set(lower, { description: p, score: w, lastOn: t.occurred_on, count: 1 });
    } else {
      existing.score += w;
      existing.count += 1;
      if (t.occurred_on > existing.lastOn) {
        existing.lastOn = t.occurred_on;
        // Prefer the most recent casing
        existing.description = p;
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => b.score - a.score);
}

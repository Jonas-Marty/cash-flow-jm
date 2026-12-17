import type { Suggestion, SuggestionContext, SuggestionProvider } from "../types";
import { locationFromRow } from "@/lib/location";
import { MATCH_EXACT, MATCH_PREFIX, matchQuality, searchTokens } from "@/lib/searchQuery";

export const descriptionProvider: SuggestionProvider = {
  id: "description_match",
  enabled: () => true,
  async suggest(ctx: SuggestionContext): Promise<Suggestion[]> {
    if (ctx.description.trim().length < 2) return [];
    const tokens = searchTokens(ctx.description);
    if (tokens.length === 0) return [];

    // Group by description, pick the most recent transaction for each matching description
    const seen = new Map<
      string,
      { tx: SuggestionContext["recentTransactions"][number]; count: number }
    >();
    for (const t of ctx.recentTransactions) {
      if (t.type !== ctx.type) continue;
      if (!t.description) continue;
      const p = t.description.toLowerCase();
      if (matchQuality(t.description, tokens) === 0) continue;
      const existing = seen.get(p);
      if (!existing) {
        seen.set(p, { tx: t, count: 1 });
      } else {
        existing.count += 1;
        if (new Date(t.occurred_on) > new Date(existing.tx.occurred_on)) existing.tx = t;
      }
    }

    const out: Suggestion[] = [];
    for (const { tx, count } of seen.values()) {
      const p = (tx.description ?? "").toLowerCase();
      const quality = matchQuality(tx.description, tokens);
      const score = quality === MATCH_EXACT ? 0.55 : quality === MATCH_PREFIX ? 0.4 : 0.25;
      const cat = ctx.categories.find((c) => c.id === tx.category_id);
      out.push({
        id: `description:${p}`,
        score,
        label: tx.description ?? "",
        sublabel:
          [cat?.name, count > 1 ? `${count}×` : null].filter(Boolean).join(" · ") || undefined,
        source: "description_match",
        draft: {
          description: tx.description,
          category_id: tx.category_id,
          source_account_id: tx.source_account_id,
          location: locationFromRow(tx),
        },
      });
    }
    return out;
  },
};

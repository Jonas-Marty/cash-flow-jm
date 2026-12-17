/**
 * How typed search text is read, wherever the app searches as you type
 * (transactions list, description suggestions, own places in the location
 * search):
 *
 *   coop bern     two words, both must appear, in any order (AND)
 *   "coop bern"   one phrase, must appear exactly like that
 *
 * A quote still open while typing runs to the end. Case and accents are
 * ignored. A `#` in front of a bare word is dropped, so `#ferien` finds the
 * tag's text too.
 */

export const normalize = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

export function tokenize(query: string): string[] {
  const out: string[] = [];
  for (const m of query.matchAll(/"([^"]*)"?|(\S+)/g)) {
    const tok = m[1] !== undefined ? m[1].trim().replace(/\s+/g, " ") : m[2].replace(/^#/, "");
    if (tok) out.push(tok);
  }
  return out;
}

/** Tokens ready to compare against `normalize`d text. */
export function searchTokens(query: string): string[] {
  return tokenize(query).map(normalize);
}

/** `matchQuality` results, best first. */
export const MATCH_EXACT = 2.5;
export const MATCH_PREFIX = 1.8;
export const MATCH_INNER = 1;

/**
 * How well `text` matches: 0 when a token is missing, 2.5 when the text is
 * exactly the tokens, 1.8 when it starts with the first one, else 1.
 */
export function matchQuality(text: string | null | undefined, tokens: string[]): number {
  if (tokens.length === 0) return 1;
  // Collapse runs of spaces, as `tokenize` does in a quoted phrase.
  const n = normalize(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!tokens.every((t) => n.includes(t))) return 0;
  if (n === tokens.join(" ")) return MATCH_EXACT;
  if (n.startsWith(tokens[0])) return MATCH_PREFIX;
  return MATCH_INNER;
}

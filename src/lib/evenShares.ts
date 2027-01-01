/**
 * Shares an amount equally over `n` lines, to the cent. The first lines take the
 * cents that do not divide, so the shares always add up to the amount.
 */
export function evenShares(total: number, n: number): number[] {
  if (n < 1) return [];
  const cents = Math.round(total * 100);
  const base = Math.floor(cents / n);
  const extra = cents - base * n;
  return Array.from({ length: n }, (_, i) => (base + (i < extra ? 1 : 0)) / 100);
}

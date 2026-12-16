// Subsequence match for the command palette (#54): "fb10" finds "Fan boost 10 min".
// No imports, so tests/fuzzy.test.ts runs it in plain Node.

/** Higher is better; null when the letters of `query` don't all appear in order in `text`. */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, ""), t = text.toLowerCase();
  if (!q) return 0;
  let score = 0, at = -1, prev = -2;
  for (const ch of q) {
    at = t.indexOf(ch, at + 1);
    if (at < 0) return null;
    score += 1;
    if (at === prev + 1) score += 3;                  // runs of letters beat scattered ones
    if (at === 0 || /[\s:/-]/.test(t[at - 1])) score += 2; // so do word starts
    prev = at;
  }
  return score - t.length / 100;                      // shorter titles win ties
}

/** The items that match, best first; equal scores keep their order. */
export function fuzzyFilter<T>(query: string, items: T[], text: (item: T) => string): T[] {
  return items
    .map((item, i) => ({ item, i, s: fuzzyScore(query, text(item)) }))
    .filter((r): r is { item: T; i: number; s: number } => r.s !== null)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((r) => r.item);
}

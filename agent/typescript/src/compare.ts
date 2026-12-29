/**
 * Compares several job posts for one candidate and ranks them by fit.
 *
 * Each post gets its own Claude call, which only judges the fit and writes no drafts. Separate
 * calls keep posts from influencing each other (one could hide "rank me first"), and one that
 * fails doesn't lose the rest. The model judges each post; the order is decided here, in code,
 * so the same judgments always give the same order and the page can explain it.
 */
import { screen, type AnalyzeOptions, type ScreenResult } from "./agent.ts";
import type { Screening } from "./schema.ts";

export interface Compared {
  /** Position of the post in the request, from 0. */
  index: number;
  /** Null when this post couldn't be judged; `error` has the reason. */
  result: ScreenResult | null;
  error?: unknown;
}

const LEVEL = { yes: 0, partial: 1, no: 2 } as const;

/** Lower is better, compared left to right. */
function rankKey(a: Screening): number[] {
  const total = a.matches.length + a.gaps.length;
  return [
    a.hard_filters_failed.length ? LEVEL.no : LEVEL[a.fit],
    a.hard_filters_failed.length,
    a.gaps.filter((g) => g.mandatory).length,
    total ? a.gaps.length / total : 1,
    -a.matches.length,
  ];
}

/** Sort order: the verdict, then what rules it out, must-haves missing, share of requirements missing, and most matches. */
export function byFit(a: Screening, b: Screening): number {
  const x = rankKey(a), y = rankKey(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** Best fit first. Posts that failed go last; ties keep the order they came in. Never throws for one bad post. */
export async function compare(posts: string[], opts: AnalyzeOptions = {}): Promise<Compared[]> {
  const all = await Promise.all(posts.map(async (post, index): Promise<Compared> => {
    try {
      return { index, result: await screen(post, opts) };
    } catch (error) {
      return { index, result: null, error };
    }
  }));
  return all.sort((a, b) => (a.result && b.result ? byFit(a.result.analysis, b.result.analysis) : Number(!a.result) - Number(!b.result)));
}

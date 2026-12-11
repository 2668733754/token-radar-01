// Token launch radar v4 — full-universe coverage and ranking transparency.
//
// The board ranks 198 pre-token protocols; this module accounts for the
// other 560 snapshot protocols by name, so a reader can check that the
// board separates traded tokens from pre-token ones instead of taking
// the accounting lanes on faith: the 416 protocols whose token already
// trades (the comparable universe, with mcap/TVL where the snapshot
// records a market cap) and the 144 tokenless protocols excluded as
// wrapped, staked, bridged, versioned or exchange products of traded
// tokens, each with the house rule that excludes it. It also builds the
// three-ranking view of the top 40 (expected value, value-if-launched,
// launch odds side by side) so the ranking key can be audited against
// its two ingredients.

import { exclusionReason, isComp, recordsToken, type Protocol } from './model.ts';

const r3 = (x: number): number => Math.round(x * 1000) / 1000;
const r2 = (x: number): number => Math.round(x * 100) / 100;

/** One launched-token protocol: slug, category index, TVL $M, mcap/TVL (null when unrecorded), comparable flag. */
export interface LaunchedRow {
  s: string;
  c: number;
  tvlM: number;
  ratio: number | null;
  comp: boolean;
}

/** One excluded derivative: slug, category index, TVL $M, exclusion reason. */
export interface ExcludedRow {
  s: string;
  c: number;
  tvlM: number;
  reason: string;
}

export interface Universe {
  /** Every snapshot category (null shown as Uncategorized), sorted; rows index into it. */
  categories: string[];
  launched: LaunchedRow[];
  excluded: ExcludedRow[];
  /** Ranked slugs in rank order (the board itself carries their numbers). */
  rankedSlugs: string[];
  /** Protocols whose token trades with a recorded market cap. */
  withMcap: number;
  /** Launched protocols usable as valuation comparables (isComp). */
  compCount: number;
}

/**
 * The full 758-protocol accounting. Launched and excluded rows sort by
 * TVL descending (slug breaks ties) so the appendix reads largest-first;
 * ranked slugs stay in board rank order.
 */
export function buildUniverse(protocols: Protocol[], rankedSlugs: string[]): Universe {
  const categories = [...new Set(protocols.map((p) => p.category ?? 'Uncategorized'))].sort();
  const catIndex = new Map(categories.map((c, i) => [c, i]));
  const byTvl = (a: Protocol, b: Protocol): number => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1);
  const launched = protocols
    .filter(recordsToken)
    .sort(byTvl)
    .map((p) => ({
      s: p.slug,
      c: catIndex.get(p.category ?? 'Uncategorized')!,
      tvlM: Math.round(p.tvl_usd / 1e5) / 10,
      ratio: p.mcap_usd !== null && p.mcap_usd > 0 ? r2(p.mcap_usd / p.tvl_usd) : null,
      comp: isComp(p),
    }));
  const excluded = protocols
    .filter((p) => !recordsToken(p) && exclusionReason(p) !== null)
    .sort(byTvl)
    .map((p) => ({
      s: p.slug,
      c: catIndex.get(p.category ?? 'Uncategorized')!,
      tvlM: Math.round(p.tvl_usd / 1e5) / 10,
      reason: exclusionReason(p)!,
    }));
  return {
    categories,
    launched,
    excluded,
    rankedSlugs,
    withMcap: launched.filter((r) => r.ratio !== null).length,
    compCount: launched.filter((r) => r.comp).length,
  };
}

// ------------------------------------------------------- three rankings

/** The board facts the three-ranking view needs per row. */
export interface RankRow {
  slug: string;
  name: string;
  rank: number;
  ev: number;
  value: number;
  odds: number;
}

export interface ThreeRank {
  evRank: number;
  slug: string;
  name: string;
  evM: number;
  valueRank: number;
  valueM: number;
  oddsRank: number;
  oddsPct: number;
  /** Set where the three rankings disagree most: which ingredient carries or drags the row. */
  note: string;
}

/** Ranks by a score descending, slug ascending on ties (the board's own tie-break). */
function ranksBy(rows: RankRow[], score: (r: RankRow) => number): Map<string, number> {
  const order = [...rows].sort((a, b) => score(b) - score(a) || (a.slug < b.slug ? -1 : 1));
  return new Map(order.map((r, i) => [r.slug, i + 1]));
}

/**
 * The top `count` rows under all three rankings. A note is attached
 * where value rank or odds rank sits 15+ places from the EV rank: the
 * rows a reader should interrogate first.
 */
export function threeRankings(rows: RankRow[], count: number): ThreeRank[] {
  const valueRanks = ranksBy(rows, (r) => r.value);
  const oddsRanks = ranksBy(rows, (r) => r.odds);
  return rows.slice(0, count).map((r) => {
    const valueRank = valueRanks.get(r.slug)!;
    const oddsRank = oddsRanks.get(r.slug)!;
    let note = '';
    if (oddsRank - r.rank >= 15) {
      note = `stands on value: value #${valueRank}, odds #${oddsRank} (${Math.round(r.odds * 100)}%)`;
    } else if (valueRank - r.rank >= 15) {
      note = `stands on likelihood: odds #${oddsRank} (${Math.round(r.odds * 100)}%), value #${valueRank}`;
    } else if (r.rank - valueRank >= 15) {
      note = `odds hold it back: value #${valueRank}, odds ${Math.round(r.odds * 100)}%`;
    } else if (r.rank - oddsRank >= 15) {
      note = `value holds it back: odds #${oddsRank}, value $${(r.value / 1e6).toFixed(1)}M`;
    }
    return {
      evRank: r.rank,
      slug: r.slug,
      name: r.name,
      evM: Math.round(r.ev / 1e5) / 10,
      valueRank,
      valueM: Math.round(r.value / 1e5) / 10,
      oddsRank,
      oddsPct: Math.round(r.odds * 100),
      note,
    };
  });
}

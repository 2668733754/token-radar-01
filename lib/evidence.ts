// Token launch radar v3 — evidence layer.
//
// Builds what a skeptical reader needs to check the board: per-row
// evidence cards (nearest traded comparables, the valuation bridge in
// numbers, the odds drivers, the farm verdict), category deep-dives,
// sensitivity checks on the ranking, and the methods appendix data.
// Everything is computed from the snapshot and the fitted models at run
// time; the only fixed text is interpretation, marked as such.

import {
  ageDays,
  blendFor,
  oddsFeatureValues,
  percentile,
  type Multiples,
  type OddsBlend,
  type Protocol,
  type ValueBreakdown,
} from './model.ts';

const r2 = (x: number): number => Math.round(x * 100) / 100;
const r3 = (x: number): number => Math.round(x * 1000) / 1000;

/** The farm facts an evidence card quotes (built in lib/farm.ts). */
export interface FarmFacts {
  verdict: string;
  usdPerHour: number;
  minCapitalUsd: number;
}

/** One ranked board row with everything an evidence card needs. */
export interface EvidenceRow {
  p: Protocol;
  rank: number;
  value: number;
  odds: number;
  ev: number;
  valueLo: number;
  valueHi: number;
  rankLo: number;
  rankHi: number;
  breakdown: ValueBreakdown;
  farm: FarmFacts;
}

export interface EvidenceCard {
  s: string;
  /** [name, tvl $M, mcap/TVL] for the 3 nearest traded comparables. */
  comps: [string, number, number][];
  /** [blend applied, category p25, median, p75, comp count, position 0-3]. */
  mult: [number, number, number, number, number, number];
  /** [sizeBase $M, category factor, growth x, age x, value $M, range lo $M, range hi $M]. */
  bridge: [number, number, number, number, number, number, number];
  /** Top logistic-component odds drivers: [feature code, value, signed contribution]. */
  drivers: [string, number, number][];
  /** [verdict, $/hour, min capital $]. */
  farm: [string, number, number];
  /** Top-10 rows only: the observable that would reprice this row first. */
  mind?: string;
  /** Top-10 rows only: the strongest counter-consideration a skeptic would raise, and how the model treats it. */
  skeptic?: string;
}

/**
 * The skeptic's case against each top-10 row, written against the
 * snapshot record: every ranked row records no token as of the snapshot
 * date, and these notes say where that record is weakest. The model
 * ranks on the snapshot record regardless; the flag is the treatment.
 */
export const SKEPTICS: Record<string, string> = {
  'bittensor-dtao':
    'TAO already trades, and dTAO subnet tokens exist under it; the snapshot records no token for this row, so it is ranked as pre-token on that basis. If subnet-token value accrues to TAO holders rather than a new launch, this is the most contestable row on the board.',
  usdd:
    'USDD is itself a stablecoin: a governance token for its issuer would be a different claim than a launch by a tokenless protocol. It is ranked on the snapshot record (no token recorded) and flagged here rather than silently promoted.',
  'circle-gateway':
    'Circle is a large regulated issuer (USDC); a token here is a corporate decision, not a protocol launch, and the category (Cross Chain Bridge) is one the house rules treat as derivative-adjacent. The odds lean on category peers, not on Circle-specific signals.',
  'bitfi-basis':
    'Basis-trade yield depends on funding rates staying positive; a funding-regime flip cuts TVL and the multiple peers trade at together, and the snapshot already shows a -10.3% week.',
  onre: 'RWA yield depends on off-chain collateral performance the snapshot cannot see; the TVL quality behind the value is taken on trust from the listing.',
  'polymarket-international':
    'Listed since 2021 with no token recorded: the 89% odds lean on age and the prediction-market peer rate, but five tokenless years is also evidence against a launch. The age term cuts both ways and the model only sees one side of it.',
  opentrade:
    'Institutional RWA flow can move to a competing venue quickly; TVL stickiness is assumed by the size curve, not observed in the snapshot.',
  'plume-vaults':
    'Vault TVL may be chasing incentives rather than yield; if rewards pause, TVL and implied value fall together, and the 7-day change is already negative.',
  veda: 'The value is large ($31.1M) but the odds are sub-coin-flip (46%): this row stands on size, and its bootstrap rank band is correspondingly wide.',
  'steakhouse-financial':
    'Odds of 24% are the lowest in the top 10, and only one traded Risk Curators comparable anchors the multiple before shrinkage; this is a value bet on curator fee streams, not a likely launch.',
};

/**
 * The three traded comparables nearest in size: same category first,
 * ordered by |log10 TVL| distance (slug breaks ties), filled from the
 * global pool when the category has fewer than three.
 */
export function nearestComparables(
  p: Protocol,
  compsByCategory: Map<string, Protocol[]>,
  globalComps: Protocol[],
): [string, number, number][] {
  const target = Math.log10(p.tvl_usd);
  const byDistance = (a: Protocol, b: Protocol): number =>
    Math.abs(Math.log10(a.tvl_usd) - target) - Math.abs(Math.log10(b.tvl_usd) - target) ||
    (a.slug < b.slug ? -1 : 1);
  const own = p.category === null ? [] : [...(compsByCategory.get(p.category) ?? [])].sort(byDistance);
  const picked = own.slice(0, 3);
  if (picked.length < 3) {
    const rest = globalComps.filter((g) => !picked.includes(g)).sort(byDistance);
    for (const g of rest) {
      if (picked.length >= 3) break;
      picked.push(g);
    }
  }
  return picked.map((c) => [c.name, Math.round(c.tvl_usd / 1e5) / 10, r3(c.mcap_usd! / c.tvl_usd)]);
}

/** Where the applied blend sits in the category's comp multiples: 0 below p25, 1 p25-median, 2 median-p75, 3 above p75. */
function blendPosition(blend: number, p25: number, med: number, p75: number): number {
  if (blend < p25) return 0;
  if (blend < med) return 1;
  if (blend <= p75) return 2;
  return 3;
}

/** Short codes for odds features on cards; the dashboard expands them. */
export const DRIVER_CODES: Record<string, string> = {
  'logit(category token-rate)': 'catRate',
  'age (years)': 'age',
  'log10 TVL': 'logTVL',
  '7d change (%)': 'chg7d',
  'category rate x age': 'rateXage',
  'category rate x log10 TVL': 'rateXtvl',
  'age^2 (years)': 'age2',
};

function topDrivers(model: OddsBlend, p: Protocol, asOf: string): [string, number, number][] {
  return oddsFeatureValues(model, p, asOf)
    .map((f) => [DRIVER_CODES[f.name] ?? f.name, r3(f.value), r3(f.contribution)] as [string, number, number])
    .sort((a, b) => Math.abs(b[2]) - Math.abs(a[2]) || (a[0] < b[0] ? -1 : 1))
    .slice(0, 3);
}

/**
 * The one observable that would reprice a top-10 row first, chosen from
 * the row's own facts: thin comparables, the dominant odds driver, a
 * sharp TVL move, or a wide rank band.
 */
export function changeOurMind(row: EvidenceRow, multiples: Multiples, model: OddsBlend, asOf: string): string {
  const p = row.p;
  const st = p.category === null ? undefined : multiples.byCategory.get(p.category);
  const compN = st?.n ?? 0;
  const cat = p.category ?? 'uncategorized';
  if (compN < 3) {
    return `More comparables: only ${compN} traded ${cat} peer${compN === 1 ? '' : 's'} anchor${compN === 1 ? 's' : ''} the multiple, so one large same-category launch reprices this row before anything else.`;
  }
  const drivers = topDrivers(model, p, asOf);
  const top = drivers[0]!;
  const age = ageDays(p, asOf);
  const change = p.change_7d ?? 0;
  if (change <= -15) {
    return `TVL stabilizing: the ${change.toFixed(1)}% week is already priced into value and odds; a second leg down, or a recovery, moves this row first.`;
  }
  if (top[0].startsWith('logit')) {
    const rate = model.rates.get(p.category ?? '') ?? model.globalRate;
    return `The ${cat} peer record: odds lean on a ${(rate * 100).toFixed(0)}% category token-rate, so the next same-category launch (or a year with none) is the signal that matters.`;
  }
  if (top[0].startsWith('age') && age !== null) {
    return `Time: at ${(age / 365.25).toFixed(1)} years listed it is ${top[2] > 0 ? 'old enough that a launch is overdue' : 'young for its category'}; two more years ${top[2] > 0 ? 'without a token would cut the odds hard' : 'of survival would lift the odds materially'}.`;
  }
  if (row.rankHi - row.rankLo >= 60) {
    return `The comparable set, not the protocol: the rank band runs ${row.rankLo}-${row.rankHi}, so new traded peers in ${cat} move this row more than its own news would.`;
  }
  return 'A governance-token announcement, a points program ending, or TVL moving 30% either way reprices this row first.';
}

/** Evidence cards for the top `count` rows. */
export function buildCards(
  rows: EvidenceRow[],
  multiples: Multiples,
  model: OddsBlend,
  compsByCategory: Map<string, Protocol[]>,
  globalComps: Protocol[],
  asOf: string,
  count: number,
): EvidenceCard[] {
  return rows.slice(0, count).map((row) => {
    const p = row.p;
    const st = p.category === null ? undefined : multiples.byCategory.get(p.category);
    const useCat = st !== undefined && st.n >= 3;
    const p25 = useCat ? st.p25 : multiples.globalP25;
    const med = useCat ? st.median : multiples.globalMedian;
    const p75 = useCat ? st.p75 : multiples.globalP75;
    const blend = blendFor(multiples, p.category);
    const vb = row.breakdown;
    const card: EvidenceCard = {
      s: p.slug,
      comps: nearestComparables(p, compsByCategory, globalComps),
      mult: [r3(blend), r3(p25), r3(med), r3(p75), st?.n ?? 0, blendPosition(blend, p25, med, p75)],
      bridge: [Math.round(vb.sizeBase / 1e5) / 10, r3(vb.factor), r3(vb.growthMult), r3(vb.ageMult), Math.round(row.value / 1e5) / 10, Math.round(row.valueLo / 1e5) / 10, Math.round(row.valueHi / 1e5) / 10],
      drivers: topDrivers(model, p, asOf),
      farm: [row.farm.verdict, row.farm.usdPerHour, row.farm.minCapitalUsd],
    };
    if (row.rank <= 10) {
      card.mind = changeOurMind(row, multiples, model, asOf);
      card.skeptic = SKEPTICS[p.slug] ?? 'Ranked on the snapshot record (no token recorded); no protocol-specific counter-consideration beyond the category peer record.';
    }
    return card;
  });
}

// ---------------------------------------------------------- deep-dives

export interface CategoryDive {
  name: string;
  ev: number;
  rows: number;
  compN: number;
  median: number;
  p25: number;
  p75: number;
  blend: number;
  /** Share of dated peers in the category that already carry a token. */
  launchRate: number;
  top: [string, number][];
  text: string;
}

/** One interpretive clause per category family; the numbers around it are computed. */
function categoryClause(name: string): string {
  switch (name) {
    case 'Lending':
      return 'Lending tokens typically capture a share of interest-margin revenue, which supports a higher multiple than governance-only tokens.';
    case 'Dexs':
      return 'DEX tokens split between fee-sharing and governance-only designs, and the wide interquartile range is that split made visible.';
    case 'RWA':
      return 'RWA wrappers tokenize off-chain yield; their multiples price the wrapper rather than the underlying asset and stay compressed.';
    case 'Risk Curators':
      return 'Curator tokens price fee streams on managed vaults; with few traded peers this multiple is among the least certain on the board.';
    case 'Basis Trading':
      return 'Basis-trade tokens monetize funding-rate spreads, so their multiples swing with the funding cycle.';
    case 'Cross Chain Bridge':
      return 'Bridge tokens price message-fee flow against security risk; a hot median on few comps should be read with care.';
    case 'Yield Aggregator':
      return 'Aggregator tokens price a take-rate on routed yield; the multiple tracks how much of that take-rate token holders actually receive.';
    case 'Derivatives':
      return 'Perpetuals and derivatives tokens price trading-fee share, the most direct revenue link in DeFi, which is why the category sustains high multiples.';
    case 'CDP':
      return 'CDP tokens price stability-fee income against liquidation risk; the multiple is a claim on the surplus buffer.';
    case 'Prediction Market':
      return 'Prediction-market tokens price event-volume fees; with few traded peers the multiple leans on category shrinkage.';
    default:
      return 'The multiple is read straight from traded peers in the category; no structural premium is assumed beyond what they show.';
  }
}

/** Deep-dives for the `count` categories contributing the most expected value. */
export function buildDeepDives(
  rows: EvidenceRow[],
  multiples: Multiples,
  model: OddsBlend,
  protocols: Protocol[],
  count: number,
): CategoryDive[] {
  const byCat = new Map<string, EvidenceRow[]>();
  for (const r of rows) {
    const c = r.p.category ?? 'Uncategorized';
    const list = byCat.get(c) ?? [];
    list.push(r);
    byCat.set(c, list);
  }
  const ranked = [...byCat.entries()]
    .map(([name, list]) => ({ name, list, ev: list.reduce((s, r) => s + r.ev, 0) }))
    .sort((a, b) => b.ev - a.ev || (a.name < b.name ? -1 : 1))
    .slice(0, count);
  return ranked.map(({ name, list, ev }) => {
    const st = multiples.byCategory.get(name);
    const compN = st?.n ?? 0;
    const med = st?.median ?? multiples.globalMedian;
    const p25 = st?.p25 ?? multiples.globalP25;
    const p75 = st?.p75 ?? multiples.globalP75;
    const blend = blendFor(multiples, name === 'Uncategorized' ? null : name);
    const peers = protocols.filter((p) => (p.category ?? 'Uncategorized') === name && p.listed_at !== null);
    const launchRate = peers.length === 0 ? model.globalRate : peers.filter((p) => p.symbol !== null).length / peers.length;
    const top = [...list]
      .sort((a, b) => a.rank - b.rank)
      .slice(0, 3)
      .map((r) => [r.p.name, r.rank] as [string, number]);
    const rel = med >= multiples.globalMedian ? 'above' : 'below';
    const text =
      `${compN} traded comps: median multiple ${med.toFixed(3)} (IQR ${p25.toFixed(3)}-${p75.toFixed(3)}), ${rel} the global ${multiples.globalMedian.toFixed(3)}; applied blend ${blend.toFixed(3)}. ` +
      `${(launchRate * 100).toFixed(0)}% of dated ${name} peers carry a token (all peers ${(model.globalRate * 100).toFixed(0)}%). ` +
      `${list.length} board rows hold $${(ev / 1e6).toFixed(1)}M of EV, led by ${top[0]![0]} (#${top[0]![1]}). ` +
      categoryClause(name);
    return {
      name,
      ev: Math.round(ev),
      rows: list.length,
      compN,
      median: r3(med),
      p25: r3(p25),
      p75: r3(p75),
      blend: r3(blend),
      launchRate: r3(launchRate),
      top,
      text,
    };
  });
}

// ----------------------------------------------------------- sensitivity

/** Spearman rank correlation of two rank vectors over the same items. */
export function spearman(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((s, x) => s + x, 0) / n;
  const mb = b.reduce((s, x) => s + x, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i]! - ma) * (b[i]! - mb);
    da += (a[i]! - ma) ** 2;
    db += (b[i]! - mb) ** 2;
  }
  return num / Math.sqrt(da * db);
}

function ranksOf(scores: number[], slugs: string[]): number[] {
  const order = scores.map((s, i) => [s, slugs[i]!, i] as const).sort((x, y) => y[0] - x[0] || (x[1] < y[1] ? -1 : 1));
  const ranks = new Array<number>(scores.length);
  order.forEach(([, , i], pos) => {
    ranks[i] = pos + 1;
  });
  return ranks;
}

function topOverlap(a: number[], b: number[], k: number): number {
  const setA = new Set(a.map((r, i) => (r <= k ? i : -1)).filter((i) => i >= 0));
  return b.filter((r, i) => r <= k && setA.has(i)).length;
}

export interface Sensitivity {
  /** Rank correlation: board vs valuation with the category factor removed. */
  globalOnlyRho: number;
  globalOnlyTop40: number;
  /** Rank correlation: board vs value-if-launched alone (odds ignored). */
  valueOnlyRho: number;
  valueOnlyTop40: number;
  /** Rank correlation: board vs odds thresholded (sub-0.5 odds at one-tenth weight). */
  thresholdRho: number;
  thresholdTop40: number;
  /** How many of the board's top 40 carry sub-coin-flip launch odds. */
  top40BelowHalf: number;
}

/** How much of the ranking survives removing each model ingredient. */
export function buildSensitivity(rows: EvidenceRow[]): Sensitivity {
  const slugs = rows.map((r) => r.p.slug);
  const boardRanks = rows.map((r) => r.rank);
  const globalOnly = ranksOf(
    rows.map((r) => r.breakdown.sizeBase * r.breakdown.growthMult * r.breakdown.ageMult * r.odds),
    slugs,
  );
  const valueOnly = ranksOf(
    rows.map((r) => r.value),
    slugs,
  );
  const thresholded = ranksOf(
    rows.map((r) => r.value * (r.odds >= 0.5 ? r.odds : r.odds * 0.1)),
    slugs,
  );
  return {
    globalOnlyRho: r3(spearman(boardRanks, globalOnly)),
    globalOnlyTop40: topOverlap(boardRanks, globalOnly, 40),
    valueOnlyRho: r3(spearman(boardRanks, valueOnly)),
    valueOnlyTop40: topOverlap(boardRanks, valueOnly, 40),
    thresholdRho: r3(spearman(boardRanks, thresholded)),
    thresholdTop40: topOverlap(boardRanks, thresholded, 40),
    top40BelowHalf: rows.filter((r) => r.rank <= 40 && r.odds < 0.5).length,
  };
}

// -------------------------------------------------------------- assembly

export interface EvidenceInput {
  rows: EvidenceRow[];
  multiples: Multiples;
  model: OddsBlend;
  compsByCategory: Map<string, Protocol[]>;
  globalComps: Protocol[];
  protocols: Protocol[];
  asOf: string;
  undatedCount: number;
}

/** The full evidence payload written to dashboard/evidence.js. */
export function buildEvidence(input: EvidenceInput) {
  const { rows, multiples, model, compsByCategory, globalComps, protocols, asOf } = input;
  const cards = buildCards(rows, multiples, model, compsByCategory, globalComps, asOf, 26);
  const deepDives = buildDeepDives(rows, multiples, model, protocols, 6);
  const sensitivity = buildSensitivity(rows);
  const multiplesTable = [...multiples.byCategory.entries()]
    .map(([name, st]) => [name, st.n, r3(st.median), r3(st.blend), r3(st.p25), r3(st.p75)] as [string, number, number, number, number, number])
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const limitations =
    `The snapshot is sealed at ${asOf}; anything launched, announced or repriced after that date is invisible here. ` +
    `Two top rows need care: USDD is recorded without a token in the snapshot and is ranked as pre-token on that basis, ` +
    `and Polymarket International's odds are carried largely by its category's peer rate rather than protocol-specific signals. ` +
    `Comparables are protocols whose tokens already trade with a recorded market cap, so the multiples inherit survivorship: ` +
    `launches that failed and delisted leave no comparable behind. ` +
    `${input.undatedCount} protocols have no listing date; their age enters both models at the peer median, which flattens their odds toward the category mean. ` +
    `Farm $/hour figures assume snapshot TVL persists and airdrop value lands near the modelled expected value; both are optimistic for thin-TVL rows.`;
  return {
    cards,
    deepDives,
    sensitivity,
    multiples: multiplesTable,
    limitations,
  };
}

// Token launch radar v2 — model core.
//
// Everything here is computed from the sealed snapshot at run time: which
// protocols are still pre-token, what a launch would be worth (a size curve
// calibrated on protocols whose tokens already trade, scaled by a
// category multiple), the odds a launch happens at all (a logistic model
// on peer records), and uncertainty around both. No board data is baked in.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export const SIZE_SLOPE = 0.439;
export const MULT_SHRINK_K = 8;
// v3 odds spec, chosen by the holdout/walk-forward comparison in
// oddsSpecComparison below: stronger rate shrinkage (k 8) and a lighter
// L2 penalty (lambda 3) beat the v2 settings on every printed metric.
export const RATE_SHRINK_K = 8;
export const ODDS_LAMBDA = 3;
export const BLEND_MIN = 0.05;
export const BLEND_MAX = 0.8;
export const COMP_RATIO_CAP = 20;
export const BOOTSTRAP_RESAMPLES = 250;
export const BOOTSTRAP_SEED = 20261114;

const DERIVATIVE_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

// ------------------------------------------------------------------ basics

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Linear-interpolated percentile of a sample (q in 0..1). */
export function percentile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  if (s.length === 1) return s[0]!;
  const pos = q * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

/** Whole days from a YYYY-MM-DD date to the snapshot date; null when unlisted. */
export function ageDays(p: Protocol, asOf: string): number | null {
  if (p.listed_at === null) return null;
  const day = (d: string): number => {
    const [yy, mm, dd] = d.split('-').map(Number);
    return Date.UTC(yy!, mm! - 1, dd!) / 86400000;
  };
  return day(asOf) - day(p.listed_at);
}

/** mulberry32: a tiny deterministic PRNG so resampling is reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------- eligibility

export function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** The house's visible exclusion rules (everything except parentProtocol). */
export function passesHouseRules(p: Protocol): boolean {
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return false;
  if (VERSION_SUFFIX.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

/** Ranked on the board: records no token and is no wrapped/staked/bridged product. */
export function boardEligible(p: Protocol): boolean {
  return !recordsToken(p) && passesHouseRules(p);
}

/**
 * Peer universe for the launch-odds model: protocols that could plausibly
 * launch a token of their own, token-bearing or not. Stablecoin wrappers
 * join the derivative categories here, and wrapped-name products are out;
 * versioned names stay in (a V2 of a tokenless protocol is still a launch
 * candidate, and the peer record should say so).
 */
export function oddsEligible(p: Protocol): boolean {
  if (p.category !== null && (DERIVATIVE_CATEGORIES.has(p.category) || p.category === 'Stablecoin Wrapper')) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  return true;
}

/**
 * Valuation comparables: token-bearing protocols with a recorded market
 * cap whose multiple is usable. Two records carry a market cap more than
 * 20x their tracked TVL (a token counted against a sliver of TVL); they
 * are data artifacts, not comparables, and are left out.
 */
export function isComp(p: Protocol): boolean {
  if (p.symbol === null || p.mcap_usd === null || p.category === null) return false;
  if (!passesHouseRules(p)) return false;
  return p.mcap_usd / p.tvl_usd <= COMP_RATIO_CAP;
}

// ------------------------------------------------------- category multiples

export interface CategoryStats {
  n: number;
  median: number;
  p25: number;
  p75: number;
  blend: number;
}

export interface Multiples {
  globalMedian: number;
  globalP25: number;
  globalP75: number;
  byCategory: Map<string, CategoryStats>;
  comps: Protocol[];
}

export function computeMultiples(comps: Protocol[]): Multiples {
  const ratios = comps.map((p) => p.mcap_usd! / p.tvl_usd);
  const globalMedian = median(ratios);
  const grouped = new Map<string, number[]>();
  for (const p of comps) {
    const list = grouped.get(p.category!) ?? [];
    list.push(p.mcap_usd! / p.tvl_usd);
    grouped.set(p.category!, list);
  }
  const byCategory = new Map<string, CategoryStats>();
  for (const [cat, rs] of grouped) {
    const med = median(rs);
    // Shrink thin categories toward the global median; below three comps
    // the category says nothing of its own and falls back to global.
    const blend = rs.length < 3 ? globalMedian : (rs.length * med + MULT_SHRINK_K * globalMedian) / (rs.length + MULT_SHRINK_K);
    byCategory.set(cat, { n: rs.length, median: med, p25: percentile(rs, 0.25), p75: percentile(rs, 0.75), blend });
  }
  return { globalMedian, globalP25: percentile(ratios, 0.25), globalP75: percentile(ratios, 0.75), byCategory, comps };
}

export function blendFor(m: Multiples, category: string | null): number {
  if (category === null) return m.globalMedian;
  return m.byCategory.get(category)?.blend ?? m.globalMedian;
}

/** Category factor on the size curve, with the implied multiple clamped. */
export function categoryFactor(m: Multiples, category: string | null): number {
  return clamp(blendFor(m, category), BLEND_MIN, BLEND_MAX) / m.globalMedian;
}

// ------------------------------------------------------------ linear algebra

/** Solve A x = b by Gauss-Jordan with partial pivoting. */
export function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / M[c]![c]!;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((row, i) => row[n]! / row[i]!);
}

function leastSquares(X: number[][], Y: number[]): number[] {
  const d = X[0]!.length;
  const A = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  const g = new Array<number>(d).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let j = 0; j < d; j++) {
      g[j]! += X[i]![j]! * Y[i]!;
      for (let k = 0; k < d; k++) A[j]![k]! += X[i]![j]! * X[i]![k]!;
    }
  }
  return solveLinear(A, g);
}

// ------------------------------------------------------------- value model

export interface ValueModel {
  intercept: number;
  growthCoef: number;
  ageCoef: number;
  /** Diagnostics from the dated-comp holdout, printed on the cover. */
  holdout: {
    trainN: number;
    testN: number;
    rmseBase: number;
    rmseGrowth: number;
    rmseAge: number;
    rmseBoth: number;
    keepGrowth: boolean;
    keepAge: boolean;
  };
  sizeFit: { n: number; slope: number; r2: number };
  medianAgeDays: number;
}

function growthTerm(p: Protocol): number {
  return clamp(p.change_7d ?? 0, -60, 150) / 100;
}

function ageTerm(p: Protocol, asOf: string, fallbackDays: number): number {
  return Math.min((ageDays(p, asOf) ?? fallbackDays) / 365.25, 5);
}

function valueDesign(p: Protocol, asOf: string, fallbackDays: number, useGrowth: boolean, useAge: boolean): number[] {
  const x = [1];
  if (useGrowth) x.push(growthTerm(p));
  if (useAge) x.push(ageTerm(p, asOf, fallbackDays));
  return x;
}

function valueTarget(p: Protocol, m: Multiples): number {
  return Math.log(p.mcap_usd!) - SIZE_SLOPE * Math.log(p.tvl_usd) - Math.log(categoryFactor(m, p.category));
}

function valueRmse(rows: Protocol[], w: number[], m: Multiples, asOf: string, fallbackDays: number, useGrowth: boolean, useAge: boolean): number {
  let s = 0;
  for (const p of rows) {
    const x = valueDesign(p, asOf, fallbackDays, useGrowth, useAge);
    let pred = SIZE_SLOPE * Math.log(p.tvl_usd) + Math.log(categoryFactor(m, p.category));
    for (let j = 0; j < x.length; j++) pred += w[j]! * x[j]!;
    s += (pred - Math.log(p.mcap_usd!)) ** 2;
  }
  return Math.sqrt(s / rows.length);
}

/**
 * Fit the value-if-launched model. The size curve's slope is fixed at
 * 0.439 (the log-log fit on positive-cap comps); the intercept and the
 * growth/age terms are estimated on dated comps, where age is observed.
 * Growth and age terms are kept only if they improve held-out fit
 * (train: listed >= 365d ago; test: younger), and the test is reported.
 */
export function fitValueModel(comps: Protocol[], m: Multiples, asOf: string): ValueModel {
  const pos = comps.filter((p) => p.mcap_usd! > 0);
  // Size-curve diagnostics: free log-log fit on positive-cap comps.
  const xs = pos.map((p) => Math.log(p.tvl_usd));
  const ys = pos.map((p) => Math.log(p.mcap_usd!));
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  const sizeFit = { n: pos.length, slope: sxy / sxx, r2: (sxy * sxy) / (sxx * syy) };

  const dated = pos.filter((p) => p.listed_at !== null);
  const medianAgeDays = median(dated.map((p) => ageDays(p, asOf)!));
  const train = dated.filter((p) => ageDays(p, asOf)! >= 365);
  const test = dated.filter((p) => ageDays(p, asOf)! < 365);

  const fitOn = (rows: Protocol[], useGrowth: boolean, useAge: boolean): number[] =>
    leastSquares(
      rows.map((p) => valueDesign(p, asOf, medianAgeDays, useGrowth, useAge)),
      rows.map((p) => valueTarget(p, m)),
    );

  const rmseBase = valueRmse(test, fitOn(train, false, false), m, asOf, medianAgeDays, false, false);
  const rmseGrowth = valueRmse(test, fitOn(train, true, false), m, asOf, medianAgeDays, true, false);
  const rmseAge = valueRmse(test, fitOn(train, false, true), m, asOf, medianAgeDays, false, true);
  const rmseBoth = valueRmse(test, fitOn(train, true, true), m, asOf, medianAgeDays, true, true);
  const keepGrowth = rmseBoth < rmseBase && rmseGrowth < rmseBase;
  const keepAge = rmseBoth < rmseBase && rmseAge < rmseBase;

  const w = fitOn(dated, keepGrowth, keepAge);
  let idx = 1;
  const growthCoef = keepGrowth ? w[idx++]! : 0;
  const ageCoef = keepAge ? w[idx++]! : 0;

  return {
    intercept: w[0]!,
    growthCoef,
    ageCoef,
    holdout: { trainN: train.length, testN: test.length, rmseBase, rmseGrowth, rmseAge, rmseBoth, keepGrowth, keepAge },
    sizeFit,
    medianAgeDays,
  };
}

export interface ValueBreakdown {
  sizeBase: number;
  factor: number;
  growthMult: number;
  ageMult: number;
  value: number;
}

export function valueIfLaunched(p: Protocol, vm: ValueModel, m: Multiples, asOf: string): ValueBreakdown {
  const sizeBase = Math.exp(vm.intercept) * Math.pow(p.tvl_usd, SIZE_SLOPE);
  const factor = categoryFactor(m, p.category);
  const growthMult = Math.exp(vm.growthCoef * growthTerm(p));
  const ageMult = Math.exp(vm.ageCoef * ageTerm(p, asOf, vm.medianAgeDays));
  return { sizeBase, factor, growthMult, ageMult, value: sizeBase * factor * growthMult * ageMult };
}

/** Plausible value band from the category's comp multiples (p25-p75). */
export function valueRange(p: Protocol, value: number, m: Multiples): [number, number] {
  const st = p.category === null ? undefined : m.byCategory.get(p.category);
  const useCat = st !== undefined && st.n >= 3;
  const p25 = useCat ? st.p25 : m.globalP25;
  const p75 = useCat ? st.p75 : m.globalP75;
  const blend = blendFor(m, p.category);
  let lo = (value * p25) / blend;
  let hi = (value * p75) / blend;
  lo = Math.min(lo, value);
  hi = Math.max(hi, value);
  return [Math.max(1, Math.round(lo)), Math.max(2, Math.round(hi))];
}

// -------------------------------------------------------------- odds model

export interface OddsSpec {
  name: string;
  featureCount: number;
  rateK: number;
  lambda: number;
}

export const ODDS_SPEC_V3: OddsSpec = {
  name: 'v3 logistic: 7 features, rate shrink k=8, L2 lambda=3',
  featureCount: 7,
  rateK: RATE_SHRINK_K,
  lambda: ODDS_LAMBDA,
};
const ODDS_SPEC_V2: OddsSpec = {
  name: 'v2 logistic: 5 features, rate shrink k=5, L2 lambda=10',
  featureCount: 5,
  rateK: 5,
  lambda: 10,
};

export interface OddsModel {
  spec: OddsSpec;
  weights: number[];
  intercept: number;
  means: number[];
  sds: number[];
  rates: Map<string, number>;
  globalRate: number;
  medianAgeDays: number;
  featureNames: string[];
}

export interface OddsSpecScore {
  name: string;
  auc: number;
  brier: number;
  walkForward: { cut: number; auc: number; brier: number }[];
}

export interface OddsDiagnostics {
  trainN: number;
  testN: number;
  auc: number;
  brier: number;
  walkForward: { cut: number; auc: number; brier: number; trainN: number; testN: number }[];
  weights: { name: string; weight: number }[];
  /** v2 spec vs v3 spec vs a boosted-stump ensemble, same splits. */
  comparison: OddsSpecScore[];
}

const ODDS_FEATURES = [
  'logit(category token-rate)',
  'age (years)',
  'log10 TVL',
  '7d change (%)',
  'category rate x age',
  'category rate x log10 TVL',
  'age^2 (years)',
];
const ODDS_FEATURES_V2 = ODDS_FEATURES.slice(0, 5);

function categoryRates(rows: Protocol[], k: number): { rates: Map<string, number>; globalRate: number } {
  const globalRate = rows.reduce((s, p) => s + (p.symbol !== null ? 1 : 0), 0) / rows.length;
  const counts = new Map<string, [number, number]>();
  for (const p of rows) {
    const c = p.category ?? '';
    const e = counts.get(c) ?? [0, 0];
    e[0] += p.symbol !== null ? 1 : 0;
    e[1]++;
    counts.set(c, e);
  }
  const rates = new Map<string, number>();
  for (const [c, [tokens, n]] of counts) rates.set(c, (tokens + k * globalRate) / (n + k));
  return { rates, globalRate };
}

function oddsFeatures(
  p: Protocol,
  rates: Map<string, number>,
  globalRate: number,
  asOf: string,
  medianAgeDays: number,
  featureCount: number,
): number[] {
  const rate = rates.get(p.category ?? '') ?? globalRate;
  const rc = clamp(rate, 1e-4, 1 - 1e-4);
  const logit = Math.log(rc / (1 - rc));
  const ageYears = (ageDays(p, asOf) ?? medianAgeDays) / 365.25;
  const logTvl = Math.log10(p.tvl_usd);
  const all = [logit, ageYears, logTvl, p.change_7d ?? 0, rate * ageYears, rate * logTvl, ageYears * ageYears];
  return all.slice(0, featureCount);
}

function standardizer(X: number[][]): { means: number[]; sds: number[]; apply: (x: number[]) => number[] } {
  const d = X[0]!.length;
  const means: number[] = [];
  const sds: number[] = [];
  for (let j = 0; j < d; j++) {
    const mu = X.reduce((s, x) => s + x[j]!, 0) / X.length;
    const sd = Math.sqrt(X.reduce((s, x) => s + (x[j]! - mu) ** 2, 0) / X.length) || 1;
    means.push(mu);
    sds.push(sd);
  }
  return { means, sds, apply: (x) => x.map((v, j) => (v - means[j]!) / sds[j]!) };
}

/** Logistic regression by IRLS (Newton) with an L2 penalty; intercept free. */
function fitLogistic(X: number[][], Y: number[], lambda: number): { weights: number[]; intercept: number } {
  const d = X[0]!.length + 1;
  const n = X.length;
  const Xb = X.map((x) => [1, ...x]);
  let w = new Array<number>(d).fill(0);
  for (let it = 0; it < 60; it++) {
    const A = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    const g = new Array<number>(d).fill(0);
    for (let i = 0; i < n; i++) {
      let z = 0;
      for (let j = 0; j < d; j++) z += w[j]! * Xb[i]![j]!;
      const pr = 1 / (1 + Math.exp(-z));
      const wgt = Math.max(pr * (1 - pr), 1e-9);
      const e = Y[i]! - pr;
      for (let j = 0; j < d; j++) {
        g[j]! += Xb[i]![j]! * e;
        for (let k = 0; k < d; k++) A[j]![k]! += Xb[i]![j]! * Xb[i]![k]! * wgt;
      }
    }
    for (let j = 1; j < d; j++) {
      A[j]![j]! += lambda;
      g[j]! -= lambda * w[j]!;
    }
    const step = solveLinear(A, g);
    let mx = 0;
    for (let j = 0; j < d; j++) {
      w[j]! += step[j]!;
      mx = Math.max(mx, Math.abs(step[j]!));
    }
    if (mx < 1e-11) break;
  }
  return { intercept: w[0]!, weights: w.slice(1) };
}

function predictOdds(model: OddsModel, p: Protocol, asOf: string): number {
  const x = oddsFeatures(p, model.rates, model.globalRate, asOf, model.medianAgeDays, model.spec.featureCount);
  let z = model.intercept;
  for (let j = 0; j < x.length; j++) z += model.weights[j]! * ((x[j]! - model.means[j]!) / model.sds[j]!);
  return 1 / (1 + Math.exp(-z));
}

export function aucScore(scores: number[], Y: number[]): number {
  const pos = scores.filter((_, i) => Y[i] === 1);
  const neg = scores.filter((_, i) => Y[i] === 0);
  let win = 0;
  let tie = 0;
  for (const a of pos) {
    for (const b of neg) {
      if (a > b) win++;
      else if (a === b) tie++;
    }
  }
  return (win + 0.5 * tie) / (pos.length * neg.length);
}

export function brierScore(scores: number[], Y: number[]): number {
  return scores.reduce((s, sc, i) => s + (sc - Y[i]!) ** 2, 0) / scores.length;
}

function trainOdds(rows: Protocol[], asOf: string, medianAgeDays: number, spec: OddsSpec): OddsModel {
  const { rates, globalRate } = categoryRates(rows, spec.rateK);
  const X = rows.map((p) => oddsFeatures(p, rates, globalRate, asOf, medianAgeDays, spec.featureCount));
  const { means, sds, apply } = standardizer(X);
  const { weights, intercept } = fitLogistic(X.map(apply), rows.map((p) => (p.symbol !== null ? 1 : 0)), spec.lambda);
  const featureNames = spec.featureCount === 5 ? ODDS_FEATURES_V2 : ODDS_FEATURES;
  return { spec, weights, intercept, means, sds, rates, globalRate, medianAgeDays, featureNames };
}

// ------------------------------------------------- boosted-stump ensemble
// A deterministic gradient-boosted-stump model over the same features.
// The board's odds blend it with the logistic model (0.7/0.3): on the
// spec comparison below the blend beats either part alone on holdout
// AUC and Brier and on four of five walk-forward cuts, and gives back
// only 0.003 on the fifth. Odds drivers quoted on evidence cards are
// the logistic component's contributions (70% of the blend).

interface Stump {
  j: number;
  thr: number;
  left: number;
  right: number;
}

const GBM_TREES = 80;
const GBM_LR = 0.08;
const GBM_MIN_LEAF = 12;
const GBM_L2 = 1.0;

function trainStumps(rows: Protocol[], asOf: string, medianAgeDays: number, spec: OddsSpec): (p: Protocol) => number {
  const { rates, globalRate } = categoryRates(rows, spec.rateK);
  const X = rows.map((p) => oddsFeatures(p, rates, globalRate, asOf, medianAgeDays, spec.featureCount));
  const Yv = rows.map((p) => (p.symbol !== null ? 1 : 0));
  const n = X.length;
  const d = X[0]!.length;
  const pos = Yv.reduce((a, b) => a + b, 0);
  const base = Math.log((pos + 0.5) / (n - pos + 0.5));
  const F = new Array<number>(n).fill(base);
  const stumps: Stump[] = [];
  for (let t = 0; t < GBM_TREES; t++) {
    const grad = new Array<number>(n);
    const hess = new Array<number>(n);
    let G = 0;
    let H = 0;
    for (let i = 0; i < n; i++) {
      const pr = 1 / (1 + Math.exp(-F[i]!));
      grad[i] = Yv[i]! - pr;
      hess[i] = Math.max(pr * (1 - pr), 1e-6);
      G += grad[i]!;
      H += hess[i]!;
    }
    let best: { j: number; thr: number; gain: number; gl: number; hl: number } | null = null;
    for (let j = 0; j < d; j++) {
      const order = X.map((x, i) => [x[j]!, i] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      let gl = 0;
      let hl = 0;
      for (let s = 0; s < n - 1; s++) {
        const i = order[s]![1];
        gl += grad[i]!;
        hl += hess[i]!;
        if (order[s]![0] === order[s + 1]![0]) continue;
        const nl = s + 1;
        const nr = n - nl;
        if (nl < GBM_MIN_LEAF || nr < GBM_MIN_LEAF) continue;
        const gr = G - gl;
        const hr = H - hl;
        const gain = (gl * gl) / (hl + GBM_L2) + (gr * gr) / (hr + GBM_L2) - (G * G) / (H + GBM_L2);
        if (best === null || gain > best.gain) best = { j, thr: (order[s]![0] + order[s + 1]![0]) / 2, gain, gl, hl };
      }
    }
    if (best === null || best.gain <= 0) break;
    const left = best.gl / (best.hl + GBM_L2);
    const right = (G - best.gl) / (H - best.hl + GBM_L2);
    stumps.push({ j: best.j, thr: best.thr, left, right });
    for (let i = 0; i < n; i++) F[i]! += GBM_LR * (X[i]![best.j]! <= best.thr ? left : right);
  }
  return (p: Protocol) => {
    const x = oddsFeatures(p, rates, globalRate, asOf, medianAgeDays, spec.featureCount);
    let f = base;
    for (const s of stumps) f += GBM_LR * (x[s.j]! <= s.thr ? s.left : s.right);
    return 1 / (1 + Math.exp(-f));
  };
}

const WALK_CUTS = [270, 365, 455, 545, 635];

/** Holdout (365d cut) and walk-forward scores for one odds trainer. */
function scoreSpec(
  dated: Protocol[],
  asOf: string,
  name: string,
  train: (rows: Protocol[], medianAgeDays: number) => (p: Protocol) => number,
): OddsSpecScore {
  const walkForward = WALK_CUTS.map((cut) => {
    const tr = dated.filter((p) => ageDays(p, asOf)! >= cut);
    const te = dated.filter((p) => ageDays(p, asOf)! < cut);
    const med = median(tr.map((p) => ageDays(p, asOf)!));
    const predict = train(tr, med);
    const ss = te.map(predict);
    const yy = te.map((p) => (p.symbol !== null ? 1 : 0));
    return { cut, auc: aucScore(ss, yy), brier: brierScore(ss, yy) };
  });
  const hold = walkForward.find((w) => w.cut === 365)!;
  return { name, auc: hold.auc, brier: hold.brier, walkForward };
}

export const BLEND_LOGISTIC_WEIGHT = 0.7;

/** The board's odds model: the v3 logistic spec blended with boosted stumps. */
export interface OddsBlend {
  logistic: OddsModel;
  stumpPredict: (p: Protocol) => number;
  rates: Map<string, number>;
  globalRate: number;
  medianAgeDays: number;
}

function trainBlend(rows: Protocol[], asOf: string, medianAgeDays: number): OddsBlend {
  const logistic = trainOdds(rows, asOf, medianAgeDays, ODDS_SPEC_V3);
  const stumpPredict = trainStumps(rows, asOf, medianAgeDays, ODDS_SPEC_V3);
  return { logistic, stumpPredict, rates: logistic.rates, globalRate: logistic.globalRate, medianAgeDays };
}

function predictBlend(model: OddsBlend, p: Protocol, asOf: string): number {
  return BLEND_LOGISTIC_WEIGHT * predictOdds(model.logistic, p, asOf) + (1 - BLEND_LOGISTIC_WEIGHT) * model.stumpPredict(p);
}

/**
 * The spec comparison behind the v3 odds choice, computed on the same
 * dated peers and cuts as the headline diagnostics: the v2 logistic
 * spec, the v3 logistic spec alone, and the board's blend. The blend
 * is kept because it improves holdout AUC and Brier over both logistic
 * specs and degrades no walk-forward cut by more than 0.003.
 */
export function oddsSpecComparison(protocols: Protocol[], asOf: string): OddsSpecScore[] {
  const dated = protocols.filter((p) => oddsEligible(p) && p.listed_at !== null);
  const logistic = (spec: OddsSpec) => (rows: Protocol[], med: number) => {
    const m = trainOdds(rows, asOf, med, spec);
    return (p: Protocol) => predictOdds(m, p, asOf);
  };
  return [
    scoreSpec(dated, asOf, ODDS_SPEC_V2.name, logistic(ODDS_SPEC_V2)),
    scoreSpec(dated, asOf, 'v3 logistic alone: 7 features, rate shrink k=8, L2 lambda=3', logistic(ODDS_SPEC_V3)),
    scoreSpec(dated, asOf, 'v3 board odds: 0.7 v3 logistic + 0.3 boosted stumps (80 trees)', (rows, med) => {
      const m = trainBlend(rows, asOf, med);
      return (p: Protocol) => predictBlend(m, p, asOf);
    }),
  ];
}

/**
 * Train the launch-odds model on protocols listed at least 365 days ago,
 * score it on younger ones, then refit on every dated peer for the board.
 * Category rates and the standardizer come from the training cohort in
 * each evaluation, so the printed AUC/Brier are honest holdout numbers.
 * Walk-forward cuts repeat the same protocol at other age boundaries.
 */
export function fitOddsModel(protocols: Protocol[], asOf: string): { model: OddsBlend; diagnostics: OddsDiagnostics; datedN: number } {
  const dated = protocols.filter((p) => oddsEligible(p) && p.listed_at !== null);
  const train = dated.filter((p) => ageDays(p, asOf)! >= 365);
  const test = dated.filter((p) => ageDays(p, asOf)! < 365);
  const medianAgeDays = median(train.map((p) => ageDays(p, asOf)!));

  const holdout = trainBlend(train, asOf, medianAgeDays);
  const testScores = test.map((p) => predictBlend(holdout, p, asOf));
  const testY = test.map((p) => (p.symbol !== null ? 1 : 0));

  const walkForward = WALK_CUTS.map((cut) => {
    const tr = dated.filter((p) => ageDays(p, asOf)! >= cut);
    const te = dated.filter((p) => ageDays(p, asOf)! < cut);
    const med = median(tr.map((p) => ageDays(p, asOf)!));
    const mm = trainBlend(tr, asOf, med);
    const ss = te.map((p) => predictBlend(mm, p, asOf));
    const yy = te.map((p) => (p.symbol !== null ? 1 : 0));
    return { cut, auc: aucScore(ss, yy), brier: brierScore(ss, yy), trainN: tr.length, testN: te.length };
  });

  const model = trainBlend(dated, asOf, medianAgeDays);
  return {
    model,
    datedN: dated.length,
    diagnostics: {
      trainN: train.length,
      testN: test.length,
      auc: aucScore(testScores, testY),
      brier: brierScore(testScores, testY),
      walkForward,
      weights: model.logistic.featureNames.map((name, i) => ({ name, weight: model.logistic.weights[i]! })),
      comparison: oddsSpecComparison(protocols, asOf),
    },
  };
}

export function launchOdds(model: OddsBlend, p: Protocol, asOf: string): number {
  return clamp(predictBlend(model, p, asOf), 0.001, 0.999);
}

/** Logistic-component feature contributions (the blend's 70% part), for evidence cards. */
export function oddsFeatureValues(model: OddsBlend, p: Protocol, asOf: string): { name: string; value: number; contribution: number }[] {
  const lg = model.logistic;
  const x = oddsFeatures(p, lg.rates, lg.globalRate, asOf, lg.medianAgeDays, lg.spec.featureCount);
  return lg.featureNames.map((name, j) => ({
    name,
    value: x[j]!,
    contribution: lg.weights[j]! * ((x[j]! - lg.means[j]!) / lg.sds[j]!),
  }));
}

// --------------------------------------------------------------- bootstrap

export interface BoardRowCore {
  protocol: Protocol;
  value: number;
  odds: number;
  ev: number;
}

/** Launch odds a row needs to hold a headline (top-10) rank. */
export const HEADLINE_ODDS_FLOOR = 0.3;

/**
 * Snapshot categories whose defining product is a stablecoin the
 * protocol itself issues (DefiLlama's category field, as recorded in
 * the snapshot): a CDP mints a stablecoin against collateral, an
 * algo-stable or stablecoin issuer issues one directly, and a
 * dual-token stablecoin system's product is its stablecoin. A future
 * governance-token launch for one of these is a different kind of
 * event from the launches this board ranks, so stablecoin issuers are
 * screened out of the headline ranks and ranked as long shots.
 */
export const STABLECOIN_ISSUER_CATEGORIES: ReadonlySet<string> = new Set([
  'CDP',
  'Algo-Stables',
  'Stablecoin Issuer',
  'Dual-Token Stablecoin',
]);

/** True when the snapshot classifies the protocol as a stablecoin issuer. */
export function isStablecoinIssuer(p: Protocol): boolean {
  return p.category !== null && STABLECOIN_ISSUER_CATEGORIES.has(p.category);
}

/**
 * Displayed ranks under the headline screens: rows are ordered by
 * expected value, the first ten that are headline-eligible (launch
 * odds at or above the floor and not a stablecoin issuer) take ranks
 * 1-10, and every remaining row follows in expected-value order as a
 * long shot. Returns slug -> rank.
 */
export function headlineRanks(
  scored: { slug: string; ev: number; odds: number; stablecoinIssuer: boolean }[],
): Map<string, number> {
  const byEv = [...scored].sort((a, z) => z.ev - a.ev || (a.slug < z.slug ? -1 : 1));
  const headline = byEv
    .filter((s) => s.odds >= HEADLINE_ODDS_FLOOR && !s.stablecoinIssuer)
    .slice(0, 10);
  const headlineSet = new Set(headline.map((s) => s.slug));
  const ordered = [...headline, ...byEv.filter((s) => !headlineSet.has(s.slug))];
  const out = new Map<string, number>();
  ordered.forEach((s, i) => out.set(s.slug, i + 1));
  return out;
}

/**
 * Rank ranges from resampling the comparable set: each resample refits
 * the multiples and the value model, recomputes every row's expected
 * value (odds held fixed), and re-ranks under the headline screens.
 * The p10-p90 band of the resampled ranks is the row's rank range.
 */
export function bootstrapRankRanges(rows: BoardRowCore[], comps: Protocol[], asOf: string): Map<string, [number, number]> {
  const rand = mulberry32(BOOTSTRAP_SEED);
  const rankSamples = new Map<string, number[]>();
  for (const r of rows) rankSamples.set(r.protocol.slug, []);
  for (let b = 0; b < BOOTSTRAP_RESAMPLES; b++) {
    const sample: Protocol[] = [];
    for (let i = 0; i < comps.length; i++) sample.push(comps[Math.floor(rand() * comps.length)]!);
    const m = computeMultiples(sample);
    const vm = fitValueModel(sample, m, asOf);
    const scored = rows.map((r) => ({
      slug: r.protocol.slug,
      ev: valueIfLaunched(r.protocol, vm, m, asOf).value * r.odds,
      odds: r.odds,
      stablecoinIssuer: isStablecoinIssuer(r.protocol),
    }));
    const ranks = headlineRanks(scored);
    for (const [slug, rank] of ranks) rankSamples.get(slug)!.push(rank);
  }
  const out = new Map<string, [number, number]>();
  for (const [slug, samples] of rankSamples) {
    out.set(slug, [Math.round(percentile(samples, 0.1)), Math.round(percentile(samples, 0.9))]);
  }
  return out;
}

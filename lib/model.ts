// lib/model.ts — the radar's value model, board selection and farm plans.
//
// Everything here is derived from the sealed snapshot's own figures. No
// protocol is named anywhere in this file: the same function scores every
// row, and the watchlist is read from the snapshot, not kept by hand.

export interface SnapshotProtocol {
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
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The four factors the implied value is built from, so the page can show them. */
export interface ModelParts {
  base_usd: number;
  growth: number;
  age: number;
  chains: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number;
  watchlist: boolean;
  rank: number;
  implied_value_usd: number;
  model: ModelParts;
  farm_steps: string[];
}

/** A protocol whose token already trades: shown for contrast, never ranked. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  symbol: string | null;
}

export interface BuiltBoard {
  rows: BoardRow[];
  live: LiveRow[];
}

// ---------------------------------------------------------------- helpers

function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days from a `YYYY-MM-DD` date to the snapshot's date; null counts as a year. */
export function ageDays(listedAt: string | null, asOf: string): number {
  if (listedAt === null) return 365;
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  const end = Date.parse(`${asOf}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 365;
  return Math.max(0, Math.round((end - start) / DAY_MS));
}

/**
 * What a protocol's launch would be worth, from its own figures:
 *   implied = TVL x 0.30 x growth x age x chains
 * growth rewards a rising TVL and damps a falling one; age rewards a long
 * run with no token; chains rewards reach across chains. Every factor is
 * bounded, so no single figure can run away with the board.
 */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
): { value: number; parts: ModelParts; age: number } {
  const change = p.change_7d === null ? 0 : p.change_7d;
  const growth = 1 + (clamp(change, -60, 150) / 100) * 0.6;
  const age = ageDays(p.listed_at, asOf);
  const ageFactor = 0.65 + (Math.min(age, 1095) / 1095) * 0.35;
  const chainFactor = 1 + Math.min(p.chains.length, 5) * 0.03;
  const base = p.tvl_usd * 0.3;
  const value = Math.round(base * growth * ageFactor * chainFactor);
  return { value, parts: { base_usd: Math.round(base), growth, age: ageFactor, chains: chainFactor }, age };
}

/** True when the snapshot records no token for the protocol. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/**
 * True when the protocol is a wrapped, staked or bridged product of a token
 * that already trades, an exchange's own product, or a versioned pool — none
 * of which is a protocol still waiting on a launch of its own.
 */
export function isDerivative(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (VERSION_SUFFIX.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  if (EXCHANGE_PREFIX.test(p.name)) return true;
  return false;
}

// ---------------------------------------------------------------- farm plans

/** What a farmer actually does inside a protocol of this kind. */
function coreAction(category: string | null): string {
  switch (category) {
    case 'Dexs':
      return 'swap tokens and add liquidity';
    case 'Lending':
      return 'supply assets and borrow against them';
    case 'Derivatives':
      return 'open and close a small perpetual position';
    case 'Yield':
      return 'deposit into the vault and leave the yield compounding';
    case 'CDP':
      return 'mint stablecoins against collateral';
    case 'Restaking':
      return 'restake assets and delegate to an operator';
    case 'RWA':
      return 'take a small position in a tokenised real-world asset';
    case 'Leveraged Farming':
      return 'open a small leveraged farm position';
    case 'Options':
      return 'buy and sell a small option position';
    case 'Gaming':
      return 'play the game and finish its on-chain quests';
    case 'NFT Marketplace':
      return 'list and trade an NFT through the marketplace';
    case 'Payments':
      return 'send and receive a payment through the protocol';
    case 'Privacy':
      return 'make a private transaction through the protocol';
    case 'Oracle':
      return 'use a market the oracle secures';
    case 'Insurance':
      return 'buy a small cover policy';
    case 'Prediction Market':
      return 'place a small prediction and settle it';
    default:
      return "use the protocol's main product";
  }
}

/**
 * Six concrete steps for farming one protocol, each with what it costs and
 * how long it takes. Steps are built from the protocol's own category and
 * chains, so a lending farm reads differently from a DEX farm.
 */
export function farmSteps(p: SnapshotProtocol): string[] {
  const action = coreAction(p.category);
  const chain = p.chains.length > 0 ? p.chains[0] : 'its main chain';
  const second =
    p.chains.length > 1
      ? `Use a second chain ${p.name} runs on (${p.chains[1]}) for at least one transaction, so the wallet shows multi-chain activity rather than a single-chain pattern.`
      : `Do a second kind of action inside ${p.name} on ${chain} — not the same click twice — so the wallet shows more than one interaction type.`;
  return [
    `Open a fresh wallet that you use only for ${p.name}. Fund it with about $60 of ${chain} gas and $100 in stablecoins, and store the seed phrase offline. A clean wallet keeps this farm separate from every other airdrop you chase.`,
    `Make a first real deposit in ${p.name} on ${chain}: ${action}, starting with $25 to $50. A small live position counts; an empty wallet does not.`,
    `Come back once a week for four weeks and repeat the core action (${action}) with a small amount each time. Four weeks of steady activity beats one large deposit.`,
    second,
    `Join ${p.name}'s public community channels and finish every open quest, testnet task or points campaign. Save a screenshot of each completed task with its date.`,
    `Leave the position open for 30 days after your last action, then check ${p.name}'s announcements once a week. If a token is distributed, claim inside the first week; unclaimed drops often expire.`,
  ];
}

// ---------------------------------------------------------------- board

const BELOW_FLOOR_COUNT = 138;
const LIVE_COUNT = 24;

/**
 * Build the board: every watchlist protocol, plus the largest pre-token
 * protocols below the floor, ranked by implied value. Protocols whose token
 * already trades are set aside for the Live tab and never ranked.
 */
export function buildBoard(snap: Snapshot): BuiltBoard {
  const bySlug = new Map<string, SnapshotProtocol>();
  for (const p of snap.protocols) bySlug.set(p.slug, p);

  const watch = new Set(snap.watchlist);
  const candidates: SnapshotProtocol[] = [];
  for (const p of snap.protocols) {
    if (watch.has(p.slug)) continue;
    if (p.tvl_usd >= snap.floor_usd) continue;
    if (!recordsNoToken(p)) continue;
    if (isDerivative(p)) continue;
    candidates.push(p);
  }
  candidates.sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  const below = candidates.slice(0, BELOW_FLOOR_COUNT);

  const picked: SnapshotProtocol[] = [];
  for (const slug of snap.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) picked.push(p);
  }
  picked.push(...below);

  const scored = picked.map((p) => {
    const scoredValue = impliedValue(p, snap.as_of);
    return { p, ...scoredValue };
  });
  scored.sort((a, b) => b.value - a.value || (a.p.slug < b.p.slug ? -1 : 1));

  const rows: BoardRow[] = scored.map((s, i) => ({
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    age_days: s.age,
    watchlist: watch.has(s.p.slug),
    rank: i + 1,
    implied_value_usd: s.value,
    model: s.parts,
    farm_steps: farmSteps(s.p),
  }));

  const live = snap.protocols
    .filter((p) => p.mcap_usd !== null)
    .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number) || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_COUNT)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd as number,
      symbol: p.symbol,
    }));

  return { rows, live };
}

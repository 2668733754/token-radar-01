// Costed farm plans: concrete steps to farm each pre-token protocol,
// priced in dollars and minutes, with an hourly-return verdict.
//
// The economics are deliberately simple and stated on the cover: a launch
// is assumed to allocate 5% of its expected value to farmers; a farmer's
// share is their capital against the capital already chasing the same
// protocol (modelled as 2% of TVL); the farm window is 90 days. Steps
// vary by category archetype, TVL tier and chain gas reality — no single
// template with swapped verbs.

import { ageDays, type Protocol } from './model.ts';

export interface FarmStep {
  text: string;
  costUsd: number;
  minutes: number;
}

export interface FarmPlan {
  steps: FarmStep[];
  totalCostUsd: number;
  totalHours: number;
  expectedRewardUsd: number;
  usdPerHour: number;
  verdict: 'farm' | 'marginal' | 'skip';
  minCapitalUsd: number;
  riskNote: string;
  primaryChain: string;
  tier: string;
}

const FARM_WINDOW_WEEKS = 12;
const AIRDROP_SHARE = 0.05;
const COMPETING_TVL_FRACTION = 0.02;

interface ChainCosts {
  gasPerTx: number;
  bridgeUsd: number;
}

const CHAIN_COSTS: Record<string, ChainCosts> = {
  Ethereum: { gasPerTx: 12, bridgeUsd: 16 },
  Arbitrum: { gasPerTx: 0.5, bridgeUsd: 3 },
  Base: { gasPerTx: 0.3, bridgeUsd: 2 },
  Optimism: { gasPerTx: 0.4, bridgeUsd: 2 },
  Polygon: { gasPerTx: 0.2, bridgeUsd: 2 },
  Solana: { gasPerTx: 0.03, bridgeUsd: 1 },
  'Binance': { gasPerTx: 0.3, bridgeUsd: 2 },
  Avalanche: { gasPerTx: 0.6, bridgeUsd: 3 },
  Linea: { gasPerTx: 0.4, bridgeUsd: 2 },
  Scroll: { gasPerTx: 0.4, bridgeUsd: 2 },
  zkSync: { gasPerTx: 0.4, bridgeUsd: 2 },
  Blast: { gasPerTx: 0.4, bridgeUsd: 2 },
  Mantle: { gasPerTx: 0.3, bridgeUsd: 2 },
  Berachain: { gasPerTx: 0.5, bridgeUsd: 3 },
  Hyperliquid: { gasPerTx: 0.2, bridgeUsd: 2 },
  Sui: { gasPerTx: 0.05, bridgeUsd: 1 },
  Aptos: { gasPerTx: 0.05, bridgeUsd: 1 },
  Tron: { gasPerTx: 1.5, bridgeUsd: 3 },
  Bitcoin: { gasPerTx: 6, bridgeUsd: 10 },
  XRPL: { gasPerTx: 0.02, bridgeUsd: 1 },
  TON: { gasPerTx: 0.1, bridgeUsd: 1 },
};

function chainCosts(chain: string): ChainCosts {
  return CHAIN_COSTS[chain] ?? { gasPerTx: 1.0, bridgeUsd: 4 };
}

interface Tier {
  label: string;
  minCapitalUsd: number;
}

function tierFor(tvl: number): Tier {
  if (tvl >= 1_000_000_000) return { label: '>$1B TVL', minCapitalUsd: 5000 };
  if (tvl >= 250_000_000) return { label: '$250M-$1B TVL', minCapitalUsd: 2500 };
  if (tvl >= 50_000_000) return { label: '$50M-$250M TVL', minCapitalUsd: 1000 };
  if (tvl >= 10_000_000) return { label: '$10M-$50M TVL', minCapitalUsd: 500 };
  return { label: '<$10M TVL', minCapitalUsd: 250 };
}

function money(x: number): string {
  if (x >= 1000) return `$${Math.round(x).toLocaleString('en-US')}`;
  if (x >= 10) return `$${x.toFixed(0)}`;
  return `$${x.toFixed(2)}`;
}

/** Stable per-protocol hash for deterministic phrasing choices. */
function slugHash(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

type Archetype =
  | 'lending'
  | 'dex'
  | 'yield'
  | 'rwa'
  | 'basis'
  | 'cdp'
  | 'allocator'
  | 'derivatives'
  | 'prediction'
  | 'bridge'
  | 'privacy'
  | 'index'
  | 'payments'
  | 'stablecoin'
  | 'generic';

function archetypeFor(category: string | null): Archetype {
  switch (category) {
    case 'Lending':
      return 'lending';
    case 'Dexs':
      return 'dex';
    case 'Yield':
    case 'Yield Aggregator':
    case 'Leveraged Farming':
    case 'Farm':
      return 'yield';
    case 'RWA':
      return 'rwa';
    case 'Basis Trading':
      return 'basis';
    case 'CDP':
    case 'CDP Manager':
      return 'cdp';
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
    case 'Restaking':
    case 'Collateral Markets':
    case 'Liquidity Manager':
      return 'allocator';
    case 'Derivatives':
    case 'Options':
      return 'derivatives';
    case 'Prediction Market':
      return 'prediction';
    case 'Cross Chain Bridge':
      return 'bridge';
    case 'Privacy':
      return 'privacy';
    case 'Indexes':
      return 'index';
    case 'Payments':
      return 'payments';
    case 'Dual-Token Stablecoin':
    case 'Stablecoin Wrapper':
      return 'stablecoin';
    default:
      return 'generic';
  }
}

const RISK_NOTES: Record<Archetype, string> = {
  lending: 'Liquidation is the main risk: a sharp collateral drop can erase the position, so keep the health factor above 1.6 and alerts on.',
  dex: 'Impermanent loss on volatile pairs can outrun fees and points; stable pairs farm slower but keep principal intact.',
  yield: 'Vault strategies carry contract and lockup risk: withdrawals can queue for days, so never farm with money needed soon.',
  rwa: 'KYC and region gating decide eligibility, and redemptions settle on the issuer schedule, not yours.',
  basis: 'Funding can flip negative for weeks; the position bleeds carry while it waits, so size it to survive a bad month.',
  cdp: 'A peg slip plus a collateral drop is the liquidation path; mint at a conservative ratio and watch the peg weekly.',
  allocator: 'Curator and operator risk: a bad allocation or a slashing event hits delegated capital, and exits can queue.',
  derivatives: 'Perp positions liquidate fast in thin books; keep leverage at 1-2x and margin topped up.',
  prediction: 'Capital locks until markets resolve, and disputed resolutions can freeze payouts well past the snapshot.',
  bridge: 'Bridge contracts are a prime exploit target; route volume in small tranches and never park funds mid-route.',
  privacy: 'Small anonymity sets and shifting regulation can strand shielded funds; keep amounts modest.',
  index: 'Rebalancing drag and underlying-token risk compound quietly; check the basket contents monthly.',
  payments: 'Volume-based rewards convert poorly; only farm it with transfers you would make anyway.',
  stablecoin: 'Depeg risk is the whole game: a 2% slip wipes out months of points, so watch reserves and exit fast on stress.',
  generic: 'Points may expire worthless or convert at a punitive rate; treat every dollar of cost as sunk until a snapshot is announced.',
};

interface Ctx {
  name: string;
  chain: string;
  gas: number;
  bridge: number;
  capital: number;
  tier: Tier;
  hash: number;
}

function step(text: string, costUsd: number, minutes: number): FarmStep {
  return { text, costUsd: Math.round(costUsd * 100) / 100, minutes: Math.round(minutes) };
}

function setupStep(c: Ctx): FarmStep {
  const onChain = c.chain === 'Ethereum' ? 'fund it directly from an exchange withdrawal' : `bridge ${money(c.capital)} of stablecoins in`;
  return step(
    `Set up a fresh wallet for ${c.name} on ${c.chain} and ${onChain}; keep a small ${c.chain} gas buffer aside so later steps never stall mid-transaction.`,
    c.bridge + c.gas,
    15,
  );
}

function coreSteps(arch: Archetype, c: Ctx): FarmStep[] {
  const cap = money(c.capital);
  const half = money(c.capital / 2);
  switch (arch) {
    case 'lending':
      return [
        step(`Supply ${cap} of stablecoins to ${c.name}'s main lending market on ${c.chain} and enable it as collateral; this deposit is the position every later step builds on.`, c.gas * 2, 12),
        step(`Borrow ${half} against the deposit and re-supply it once, lifting your points-bearing balance about 1.5x while keeping the health factor above 1.6.`, c.gas * 3, 15),
      ];
    case 'dex':
      return [
        step(`Add ${cap} of liquidity to ${c.name}'s deepest stable pair on ${c.chain}; stable pairs earn fees and points without directional exposure.`, c.gas * 3, 15),
        step(`Add a second, smaller position (${half}) in the most-traded volatile pair only if its fee APR beats the stable pair by 5+ points; otherwise leave the capital in stables.`, c.gas * 3, 12),
      ];
    case 'yield':
      return [
        step(`Deposit ${cap} into ${c.name}'s flagship vault on ${c.chain}; pick the vault with the longest track record, not the highest headline APY.`, c.gas * 2, 10),
        step(`Split ${half} into a second vault strategy a week later so one strategy pause cannot freeze the whole farm.`, c.gas * 2, 10),
      ];
    case 'rwa':
      return [
        step(`Complete ${c.name}'s KYC and eligibility checks, then mint ${cap} of its tokenized treasury shares; unverified wallets earn nothing here.`, c.gas * 2, 35),
        step(`Hold the shares through at least one full yield cycle and reinvest the first payout instead of withdrawing, compounding the balance snapshots see.`, c.gas, 10),
      ];
    case 'basis':
      return [
        step(`Open a delta-neutral basis position on ${c.name}: hold ${cap} of the yield-bearing asset and short the matching perp so price moves cancel and funding is the return.`, c.gas * 4, 20),
        step(`Rebalance the hedge weekly so the short tracks the spot leg within 2%; basis points accrue to size held, not to trades made.`, c.gas * 12, 60),
      ];
    case 'cdp':
      return [
        step(`Lock ${cap} of collateral in ${c.name} and mint its stablecoin at a conservative 200% ratio; the minted balance is what points programs usually measure.`, c.gas * 3, 15),
        step(`Put the minted stablecoins to work in ${c.name}'s stability or savings module instead of letting them idle in the wallet.`, c.gas * 2, 10),
      ];
    case 'allocator':
      return [
        step(`Delegate ${cap} to a top-quartile curator vault on ${c.name}; curator choice matters more than size, so compare 90-day drawdowns before depositing.`, c.gas * 2, 15),
        step(`Split ${half} to a second curator with a different strategy mix, halving the damage if one allocation goes wrong.`, c.gas * 2, 12),
      ];
    case 'derivatives':
      return [
        step(`Fund a margin account on ${c.name} with ${cap} and trade the two most liquid pairs at 1-2x leverage; volume and open interest are what points count.`, c.gas * 3, 20),
        step(`Keep a resting limit-order ladder near the mid price so the account shows maker activity, not only taker volume.`, c.gas * 4, 15),
      ];
    case 'prediction':
      return [
        step(`Fund ${c.name} with ${cap} and provide liquidity in the highest-volume event markets; maker depth is usually weighted above raw trading volume.`, c.gas * 3, 20),
        step(`Roll settled positions into new markets within a day of resolution so capital never sits idle between events.`, c.gas * 6, 30),
      ];
    case 'bridge':
      return [
        step(`Route ${cap} through ${c.name} in four tranches across two weeks; bridges reward distinct volume days more than one large transfer.`, c.bridge * 4, 40),
        step(`Add one return trip per week so the wallet shows two-way usage rather than a single exit.`, c.bridge * 12, 60),
      ];
    case 'privacy':
      return [
        step(`Shield ${cap} into ${c.name}'s pool on ${c.chain} and let it sit at least a week; time-in-pool is the metric privacy points programs weight.`, c.gas * 2, 12),
        step(`Make one small shielded transfer per week to a second wallet you control, building a usage trail without moving the principal.`, c.gas * 12, 60),
      ];
    case 'index':
      return [
        step(`Buy ${cap} of ${c.name}'s index token and hold it; index points accrue to holders, and rebalancing is handled for you.`, c.gas * 2, 10),
        step(`Add ${half} after the next monthly rebalance if the basket still matches the exposure you want.`, c.gas, 8),
      ];
    case 'payments':
      return [
        step(`Route ${cap} of genuine payments through ${c.name} over the first month — recurring transfers to wallets you control count as usage without inventing volume.`, c.gas * 8, 40),
        step(`Set one weekly recurring transfer so the wallet shows sustained, not one-off, activity.`, c.gas * 12, 30),
      ];
    case 'stablecoin':
      return [
        step(`Mint or buy ${cap} of ${c.name}'s stablecoin and deposit it in the stability pool, where holder rewards usually concentrate.`, c.gas * 3, 12),
        step(`Keep a second ${half} in the plain savings module so a pool pause cannot trap the whole balance.`, c.gas * 2, 10),
      ];
    default:
      return [
        step(`Deposit ${cap} into ${c.name}'s main product on ${c.chain} and complete its onboarding quests; early, sized deposits are what snapshot criteria reward.`, c.gas * 3, 15),
        step(`Use the product's second feature (swap, stake or vote, whichever ${c.name} pushes hardest) at least twice in the first month.`, c.gas * 3, 12),
      ];
  }
}

function cadenceStep(c: Ctx): FarmStep {
  const variants = [
    `Keep a weekly cadence on ${c.name}: one meaningful transaction every week for ${FARM_WINDOW_WEEKS} weeks, since most points programs decay inactive wallets.`,
    `Touch ${c.name} once a week for ${FARM_WINDOW_WEEKS} weeks — a small deposit, trade or claim — because snapshot criteria usually require recent activity, not a single old deposit.`,
    `Schedule a weekly ${c.name} session for ${FARM_WINDOW_WEEKS} weeks: check the position, claim any rewards, and make one real transaction so the wallet never looks dormant.`,
  ];
  return step(variants[c.hash % variants.length]!, c.gas * FARM_WINDOW_WEEKS, 6 * FARM_WINDOW_WEEKS);
}

function engagementStep(c: Ctx): FarmStep {
  const variants = [
    `Join ${c.name}'s Discord and governance forum, link the farm wallet where asked, and vote in at least two proposals; community roles often gate bonus allocations.`,
    `Complete ${c.name}'s public quests or Galxe-style campaigns with the farm wallet, and keep the completion badges; they are cheap eligibility insurance.`,
    `Refer one real second wallet you control and use it lightly; referral graphs are a common multiplier, and self-referral through your own wallets is within most programs' rules.`,
    `Post one substantive piece of feedback in ${c.name}'s forum or beta channel; contributor lists are a recurring side door into allocations.`,
  ];
  return step(variants[(c.hash >>> 3) % variants.length]!, 0, 40);
}

function secondChainStep(c: Ctx, otherChain: string): FarmStep {
  const oc = chainCosts(otherChain);
  return step(
    `Mirror a smaller position (${money(c.capital / 2)}) on ${otherChain}, ${c.name}'s second chain; multi-chain footprints are a frequent snapshot filter.`,
    oc.bridgeUsd + oc.gasPerTx * 2,
    20,
  );
}

function monitorStep(arch: Archetype, c: Ctx): FarmStep {
  const focus: Record<Archetype, string> = {
    lending: 'health factor and borrow-rate spikes',
    dex: 'pool depth and fee APR against impermanent loss',
    yield: 'vault APY decay and withdrawal queue length',
    rwa: 'redemption windows and issuer attestations',
    basis: 'funding rate sign and hedge drift',
    cdp: 'peg deviation and collateral ratio',
    allocator: 'curator drawdowns and queue length',
    derivatives: 'margin ratio and funding payments',
    prediction: 'market resolutions and locked capital',
    bridge: 'bridge uptime and relayer fees',
    privacy: 'pool anonymity set size',
    index: 'basket composition after each rebalance',
    payments: 'fee changes and transfer limits',
    stablecoin: 'peg deviation and reserve reports',
    generic: 'points balance and program announcements',
  };
  return step(
    `Spend ten minutes a week monitoring ${focus[arch]} on ${c.name}; set price and program alerts so a change reaches you before it costs principal.`,
    0,
    10 * FARM_WINDOW_WEEKS,
  );
}

function riskGuardStep(arch: Archetype, c: Ctx): FarmStep {
  const guards: Record<Archetype, string> = {
    lending: `Set a hard exit rule: if the health factor falls under 1.3, repay debt the same day; liquidation penalties dwarf any points at stake.`,
    dex: `Cap volatile-pair exposure at a quarter of the farm; if impermanent loss passes 3% of principal, rotate back to the stable pair.`,
    yield: `Test a small withdrawal in week two to learn the real exit time before the position grows; a vault you cannot leave is a trap.`,
    rwa: `Confirm redemption terms in writing before scaling; if settlement stretches past a week, halve the position.`,
    basis: `If funding stays negative for seven straight days, unwind half the position; carry bleed compounds quietly.`,
    cdp: `Keep a stablecoin buffer outside ${c.name} equal to 20% of the debt so a peg wobble never forces a panic mint.`,
    allocator: `Re-check curator allocations monthly; if one vault's drawdown doubles the median, move to the second curator.`,
    derivatives: `Never let margin usage pass 50%; a single liquidation event costs more than a season of points.`,
    prediction: `Spread across at least four unrelated markets so one disputed resolution cannot freeze the whole farm.`,
    bridge: `Move funds in tranches under ${money(Math.max(250, c.capital / 4))} and wait for each to settle before sending the next.`,
    privacy: `Keep shielded amounts modest and document source of funds; compliance questions are easier answered early.`,
    index: `If a single underlying passes 40% of the basket, trim; concentration turns an index into a single-token bet.`,
    payments: `Only route payments you would make anyway; manufactured volume is the first thing anti-sybil filters remove.`,
    stablecoin: `Set a depeg alert at 0.5% deviation and pre-sign an exit route to a major stablecoin.`,
    generic: `Re-read the points terms monthly; programs change multipliers, and last month's optimal action can become worthless.`,
  };
  return step(guards[arch], c.gas, 15);
}

function claimReadyStep(c: Ctx): FarmStep {
  return step(
    `Keep the farm wallet funded with gas and active through any snapshot window: make one transaction in the final week, and never consolidate the position into a fresh wallet before a claim opens.`,
    c.gas * 2,
    10,
  );
}

function earlyAccessStep(c: Ctx): FarmStep {
  return step(
    `${c.name} is young, so join its waitlist, testnet or early-access program now; early cohorts are routinely weighted above late depositors of the same size.`,
    c.gas,
    25,
  );
}

function scaleStep(c: Ctx): FarmStep {
  return step(
    `Mid-window, if the position is healthy and points are tracking, add a second tranche of ${money(c.capital / 2)} from a separate wallet; two mid-size wallets often outscore one large one under per-wallet caps.`,
    c.bridge + c.gas * 2,
    20,
  );
}

export function buildFarmPlan(p: Protocol, evUsd: number, asOf: string): FarmPlan {
  const tier = tierFor(p.tvl_usd);
  const chain = p.chains[0] ?? 'Ethereum';
  const cc = chainCosts(chain);
  const ctx: Ctx = { name: p.name, chain, gas: cc.gasPerTx, bridge: cc.bridgeUsd, capital: tier.minCapitalUsd, tier, hash: slugHash(p.slug) };
  const arch = archetypeFor(p.category);

  const steps: FarmStep[] = [setupStep(ctx), ...coreSteps(arch, ctx), cadenceStep(ctx), engagementStep(ctx)];
  const otherChain = p.chains.find((ch) => ch !== chain);
  if (otherChain !== undefined) steps.push(secondChainStep(ctx, otherChain));
  const age = ageDays(p, asOf);
  if (age !== null && age < 365) steps.push(earlyAccessStep(ctx));
  steps.push(monitorStep(arch, ctx), riskGuardStep(arch, ctx), claimReadyStep(ctx));

  const totalCost = steps.reduce((s, x) => s + x.costUsd, 0);
  const totalHours = steps.reduce((s, x) => s + x.minutes, 0) / 60;
  const pool = evUsd * AIRDROP_SHARE;
  const share = tier.minCapitalUsd / (tier.minCapitalUsd + COMPETING_TVL_FRACTION * p.tvl_usd);
  const expected = pool * share;
  const perHour = (expected - totalCost) / totalHours;
  const verdict: FarmPlan['verdict'] = perHour >= 20 ? 'farm' : perHour >= 7 ? 'marginal' : 'skip';

  if (verdict === 'farm' && steps.length < 11) steps.push(scaleStep(ctx));

  const finalCost = steps.reduce((s, x) => s + x.costUsd, 0);
  const finalHours = steps.reduce((s, x) => s + x.minutes, 0) / 60;
  const finalPerHour = (expected - finalCost) / finalHours;
  const finalVerdict: FarmPlan['verdict'] = finalPerHour >= 20 ? 'farm' : finalPerHour >= 7 ? 'marginal' : 'skip';

  return {
    steps,
    totalCostUsd: Math.round(finalCost * 100) / 100,
    totalHours: Math.round(finalHours * 10) / 10,
    expectedRewardUsd: Math.round(expected),
    usdPerHour: Math.round(finalPerHour * 100) / 100,
    verdict: finalVerdict,
    minCapitalUsd: tier.minCapitalUsd,
    riskNote: RISK_NOTES[arch],
    primaryChain: chain,
    tier: tier.label,
  };
}

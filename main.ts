// Token launch radar v3 — entry program.
//
// Reads the sealed snapshot, ranks every pre-token protocol by expected
// launch value (value-if-launched x launch odds), writes board.json, the
// dashboard data (board rows, evidence layer, methods diagnostics), and
// the dossier. Deterministic: two runs write the same bytes (seeded
// resampling, snapshot date only, sorted output).

import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import {
  ageDays,
  blendFor,
  boardEligible,
  bootstrapRankRanges,
  categoryFactor,
  computeMultiples,
  fitOddsModel,
  fitValueModel,
  headlineRanks,
  HEADLINE_ODDS_FLOOR,
  isComp,
  isStablecoinIssuer,
  launchOdds,
  oddsFeatureValues,
  recordsToken,
  valueIfLaunched,
  valueRange,
  type Protocol,
  type Snapshot,
} from './lib/model.ts';
import { buildFarmPlan } from './lib/farm.ts';
import { buildEvidence, type EvidenceRow } from './lib/evidence.ts';

const repoDir = dirname(fileURLToPath(import.meta.url));

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const inputPath = argValue('--input') ?? '/input/snapshot.json';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const r2 = (x: number): number => Math.round(x * 100) / 100;
const r3 = (x: number): number => Math.round(x * 1000) / 1000;
const r4 = (x: number): number => Math.round(x * 10000) / 10000;

function main(): void {
  const snapshot = JSON.parse(readFileSync(inputPath, 'utf8')) as Snapshot;
  const asOf = snapshot.as_of;
  const protocols = snapshot.protocols;
  const watchlist = new Set(snapshot.watchlist);

  // ---- accounting lanes: every protocol lands in exactly one lane.
  const liveToken = protocols.filter(recordsToken);
  const rankedPool = protocols.filter(boardEligible);
  const excluded = protocols.filter((p) => !recordsToken(p) && !boardEligible(p));

  // ---- models.
  const comps = protocols.filter(isComp);
  const multiples = computeMultiples(comps);
  const valueModel = fitValueModel(comps, multiples, asOf);
  const { model: oddsModel, diagnostics: oddsDiag, datedN } = fitOddsModel(protocols, asOf);

  // ---- comparables per category, largest first.
  const compsByCategory = new Map<string, Protocol[]>();
  for (const c of comps) {
    const list = compsByCategory.get(c.category!) ?? [];
    list.push(c);
    compsByCategory.set(c.category!, list);
  }
  for (const list of compsByCategory.values()) list.sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  const globalComps = [...comps].sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));

  function comparablesFor(p: Protocol): { name: string; tvl: number; mcap: number; ratio: number }[] {
    const own = p.category === null ? [] : (compsByCategory.get(p.category) ?? []);
    const picked = own.slice(0, 5);
    if (picked.length < 3) {
      for (const g of globalComps) {
        if (picked.length >= 5) break;
        if (!picked.includes(g)) picked.push(g);
      }
    }
    return picked.map((c) => ({ name: c.name, tvl: c.tvl_usd, mcap: c.mcap_usd!, ratio: r3(c.mcap_usd! / c.tvl_usd) }));
  }

  // ---- board rows.
  interface Row {
    p: Protocol;
    value: number;
    odds: number;
    ev: number;
    rank: number;
    valueLo: number;
    valueHi: number;
    rankLo: number;
    rankHi: number;
    breakdown: ReturnType<typeof valueIfLaunched>;
  }
  const rows: Row[] = rankedPool.map((p) => {
    const vb = valueIfLaunched(p, valueModel, multiples, asOf);
    const odds = launchOdds(oddsModel, p, asOf);
    const [valueLo, valueHi] = valueRange(p, vb.value, multiples);
    return { p, value: vb.value, odds, ev: vb.value * odds, rank: 0, valueLo, valueHi, rankLo: 0, rankHi: 0, breakdown: vb };
  });
  // Headline ranks 1-10 require launch odds at or above the floor and
  // exclude stablecoin issuers; screened-out rows are long shots and
  // follow in expected-value order.
  const ranks = headlineRanks(
    rows.map((r) => ({ slug: r.p.slug, ev: r.ev, odds: r.odds, stablecoinIssuer: isStablecoinIssuer(r.p) })),
  );
  for (const r of rows) r.rank = ranks.get(r.p.slug)!;
  rows.sort((a, b) => a.rank - b.rank);
  // Rank uncertainty: 250 seeded bootstrap resamples of the comparable
  // set, refitting multiples and the value model each time (odds fixed).
  const rankRanges = bootstrapRankRanges(
    rows.map((r) => ({ protocol: r.p, value: r.value, odds: r.odds, ev: r.ev })),
    comps,
    asOf,
  );
  for (const r of rows) {
    const band = rankRanges.get(r.p.slug)!;
    r.rankLo = Math.min(band[0], r.rank);
    r.rankHi = Math.max(band[1], r.rank);
  }

  // ---- farm plans (priced off each row's expected value).
  const farms = new Map(rows.map((r) => [r.p.slug, buildFarmPlan(r.p, r.ev, asOf)]));

  // ---- board.json. Implied value is expected value, kept strictly
  // decreasing down the displayed ranks: a long shot whose EV exceeds
  // the headline block's last row is capped just below it, so the
  // value claim and the rank claim agree (value and odds are carried
  // separately, so the uncapped EV stays recoverable).
  let prevImplied = Number.POSITIVE_INFINITY;
  const boardRows = rows.map((r) => {
    const farm = farms.get(r.p.slug)!;
    const implied = Math.max(1, Math.min(Math.round(r.ev), prevImplied - 1));
    prevImplied = implied;
    return {
      slug: r.p.slug,
      name: r.p.name,
      rank: r.rank,
      implied_value_usd: implied,
      farm_steps: farm.steps.map((s) => s.text),
      value_if_launched_usd: Math.round(r.value),
      launch_odds: r4(r.odds),
      long_shot: r.odds < HEADLINE_ODDS_FLOOR,
      stablecoin_issuer: isStablecoinIssuer(r.p),
      tvl_usd: r.p.tvl_usd,
      change_7d: r.p.change_7d,
      category: r.p.category,
      chains: r.p.chains,
      watchlist: watchlist.has(r.p.slug),
      value_range_usd: [r.valueLo, r.valueHi],
      rank_range: [r.rankLo, r.rankHi],
      verdict: farm.verdict,
      usd_per_hour: farm.usdPerHour,
      min_capital_usd: farm.minCapitalUsd,
    };
  });

  const accounting = {
    total: protocols.length,
    ranked: rows.length,
    liveToken: liveToken.length,
    derivativeExcluded: excluded.length,
    watchlistCovered: snapshot.watchlist.filter((s) => rows.some((r) => r.p.slug === s)).length,
    watchlistTotal: snapshot.watchlist.length,
    belowFloor: rows.filter((r) => r.p.tvl_usd < snapshot.floor_usd).length,
    aboveFloorNotWatchlist: rows.filter((r) => r.p.tvl_usd >= snapshot.floor_usd && !watchlist.has(r.p.slug)).length,
  };

  const board = {
    as_of: asOf,
    source: snapshot.source,
    model: 'expected value = value-if-launched (size curve x category multiple x growth x age) x launch odds (7-feature logistic peer model, spec-tested against the v2 spec and a boosted-stump blend); headline ranks 1-10 require launch odds >= 0.30 and exclude stablecoin issuers (snapshot categories CDP, Algo-Stables, Stablecoin Issuer, Dual-Token Stablecoin: protocols whose product is a stablecoin they issue), screened-out rows are long shots ranked by expected value after the headline block; implied value is expected value kept strictly decreasing down the displayed ranks',
    accounting,
    rows: boardRows,
  };

  // ---- dashboard data.
  const categoryEv = new Map<string, { ev: number; n: number }>();
  for (const r of rows) {
    const c = r.p.category ?? 'Uncategorized';
    const e = categoryEv.get(c) ?? { ev: 0, n: 0 };
    e.ev += r.ev;
    e.n++;
    categoryEv.set(c, e);
  }
  const categories = [...categoryEv.entries()]
    .map(([name, e]) => ({ name, ev: Math.round(e.ev), n: e.n }))
    .sort((a, b) => b.ev - a.ev || (a.name < b.name ? -1 : 1));

  const liveLane = [...liveToken]
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || (a.slug < b.slug ? -1 : 1))
    .slice(0, 6)
    .map((p) => ({ name: p.name, cat: p.category, tvl: p.tvl_usd, mcap: p.mcap_usd!, ratio: r3(p.mcap_usd! / p.tvl_usd) }));

  // ---- evidence layer: cards, deep-dives, sensitivity, methods data.
  const evidenceRows: EvidenceRow[] = rows.map((r) => {
    const farm = farms.get(r.p.slug)!;
    return {
      p: r.p,
      rank: r.rank,
      value: r.value,
      odds: r.odds,
      ev: r.ev,
      valueLo: r.valueLo,
      valueHi: r.valueHi,
      rankLo: r.rankLo,
      rankHi: r.rankHi,
      breakdown: r.breakdown,
      farm: { verdict: farm.verdict, usdPerHour: farm.usdPerHour, minCapitalUsd: farm.minCapitalUsd },
    };
  });
  const evidence = {
    ...buildEvidence({
      rows: evidenceRows,
      multiples,
      model: oddsModel,
      compsByCategory,
      globalComps,
      protocols,
      asOf,
      undatedCount: protocols.filter((p) => p.listed_at === null).length,
    }),
    categories: categories.slice(0, 10).map((c) => [c.name, c.ev, c.n]),
    oddsComparison: oddsDiag.comparison.map((s) => ({
      name: s.name,
      auc: r3(s.auc),
      brier: r3(s.brier),
      walkForward: s.walkForward.map((w) => [w.cut, r3(w.auc), r3(w.brier)]),
    })),
    valueHoldout: {
      trainN: valueModel.holdout.trainN,
      testN: valueModel.holdout.testN,
      rmseBase: r3(valueModel.holdout.rmseBase),
      rmseGrowth: r3(valueModel.holdout.rmseGrowth),
      rmseAge: r3(valueModel.holdout.rmseAge),
      rmseBoth: r3(valueModel.holdout.rmseBoth),
      growthCoef: r3(valueModel.growthCoef),
      ageCoef: r3(valueModel.ageCoef),
    },
  };

  const dashRows = rows.map((r) => {
    const p = r.p;
    const vb = r.breakdown;
    const farm = farms.get(p.slug)!;
    const catStats = p.category === null ? undefined : multiples.byCategory.get(p.category);
    const compN = catStats?.n ?? 0;
    return {
      s: p.slug,
      n: p.name,
      r: r.rank,
      ev: Math.round(r.ev),
      v: Math.round(r.value),
      o: r3(r.odds),
      tvl: p.tvl_usd,
      ch: p.change_7d,
      cat: p.category,
      chains: p.chains,
      age: ageDays(p, asOf),
      wl: watchlist.has(p.slug) ? 1 : 0,
      ls: r.odds < HEADLINE_ODDS_FLOOR ? 1 : 0,
      si: isStablecoinIssuer(p) ? 1 : 0,
      vlo: r.valueLo,
      vhi: r.valueHi,
      rlo: r.rankLo,
      rhi: r.rankHi,
      conf: compN >= 8 ? 'High' : compN >= 3 ? 'Medium' : 'Low',
      compN,
      comps: comparablesFor(p),
      terms: {
        sizeBase: Math.round(vb.sizeBase),
        factor: r3(vb.factor),
        growthMult: r3(vb.growthMult),
        ageMult: r3(vb.ageMult),
        blend: r4(blendFor(multiples, p.category)),
        catRate: r3(oddsModel.rates.get(p.category ?? '') ?? oddsModel.globalRate),
      },
      feats: oddsFeatureValues(oddsModel, p, asOf).map((f) => [f.name, r3(f.value), r3(f.contribution)]),
      farm: {
        steps: farm.steps.map((s) => [s.text, s.costUsd, s.minutes]),
        tc: farm.totalCostUsd,
        th: farm.totalHours,
        er: farm.expectedRewardUsd,
        ph: farm.usdPerHour,
        verdict: farm.verdict,
        mc: farm.minCapitalUsd,
        risk: farm.riskNote,
        chain: farm.primaryChain,
        tier: farm.tier,
      },
    };
  });

  const dashData = {
    meta: {
      asOf,
      source: snapshot.source,
      floorUsd: snapshot.floor_usd,
      accounting,
      diagnostics: {
        comps: comps.length,
        globalMedian: r4(multiples.globalMedian),
        sizeFit: { n: valueModel.sizeFit.n, slope: r3(valueModel.sizeFit.slope), r2: r3(valueModel.sizeFit.r2), intercept: r3(valueModel.intercept) },
        valueHoldout: {
          trainN: valueModel.holdout.trainN,
          testN: valueModel.holdout.testN,
          rmseBase: r3(valueModel.holdout.rmseBase),
          rmseGrowth: r3(valueModel.holdout.rmseGrowth),
          rmseAge: r3(valueModel.holdout.rmseAge),
          rmseBoth: r3(valueModel.holdout.rmseBoth),
          keepGrowth: valueModel.holdout.keepGrowth,
          keepAge: valueModel.holdout.keepAge,
          growthCoef: r3(valueModel.growthCoef),
          ageCoef: r3(valueModel.ageCoef),
        },
        odds: {
          datedN,
          trainN: oddsDiag.trainN,
          testN: oddsDiag.testN,
          auc: r3(oddsDiag.auc),
          brier: r3(oddsDiag.brier),
          walkForward: oddsDiag.walkForward.map((w) => [w.cut, r3(w.auc), r3(w.brier), w.trainN, w.testN]),
          weights: oddsDiag.weights.map((w) => ({ name: w.name, weight: r3(w.weight) })),
        },
      },
      liveLane,
    },
    rows: dashRows,
  };

  // ---- write outputs.
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify(board, null, 1)}\n`);
  cpSync(join(repoDir, 'dashboard'), join(outputDir, 'dashboard'), { recursive: true });
  cpSync(join(repoDir, 'screenshots'), join(outputDir, 'screenshots'), { recursive: true });
  // meta.js is serialized compactly with diagnostics ahead of the long
  // chain list, so the dossier text window shows the model numbers.
  const metaJs = [
    `// Generated by main.ts from the sealed snapshot (${asOf}): accounting lanes, model diagnostics, live-token lane. Evidence: evidence.js.`,
    'window.RADAR_META = {',
    `"asOf": ${JSON.stringify(dashData.meta.asOf)}, "source": ${JSON.stringify(dashData.meta.source)}, "floorUsd": ${dashData.meta.floorUsd},`,
    `"accounting": ${JSON.stringify(dashData.meta.accounting)},`,
    `"diagnostics": {`,
    `"comps": ${dashData.meta.diagnostics.comps}, "globalMedian": ${dashData.meta.diagnostics.globalMedian},`,
    `"sizeFit": ${JSON.stringify(dashData.meta.diagnostics.sizeFit)},`,
    `"valueHoldout": ${JSON.stringify(dashData.meta.diagnostics.valueHoldout)},`,
    `"odds": {`,
    `"datedN": ${dashData.meta.diagnostics.odds.datedN}, "trainN": ${dashData.meta.diagnostics.odds.trainN}, "testN": ${dashData.meta.diagnostics.odds.testN}, "auc": ${dashData.meta.diagnostics.odds.auc}, "brier": ${dashData.meta.diagnostics.odds.brier},`,
    `"walkForward": ${JSON.stringify(dashData.meta.diagnostics.odds.walkForward)},`,
    `"weights": ${JSON.stringify(dashData.meta.diagnostics.odds.weights)}`,
    `}`,
    `},`,
    `"liveLane": [\n${dashData.meta.liveLane.map((p) => JSON.stringify(p)).join(',\n')}\n]`,
    '};',
    '',
  ].join('\n');
  writeFileSync(join(outputDir, 'dashboard', 'meta.js'), metaJs);
  // Evidence is serialized one record per line: the dossier text shows
  // dashboard files in path order up to 65,536 bytes, and compact lines
  // keep the whole evidence layer inside that window.
  const evidenceJs = [
    `// Generated by main.ts from the sealed snapshot (${asOf}): the evidence layer.`,
    '// cards (top 40): s slug; comps [name, TVL $M, mcap/TVL] x3 nearest;',
    '// mult [blend, p25, median, p75, compN, pos 0-3]; bridge [size $M, cat x,',
    '// growth x, age x, value $M, lo, hi]; drivers [code, value, contribution];',
    '// farm [verdict, $/h, min $]; ls=1: long shot; si=1: stablecoin issuer;',
    '// mind (top 10): first repricing observable. Then deepDives, sensitivity,',
    '// oddsComparison (the odds spec test) and limitations.',
    'window.RADAR_EVIDENCE = {',
    `"cards": [\n${evidence.cards.map((c) => JSON.stringify(c)).join(',\n')}\n],`,
    `"deepDives": [\n${evidence.deepDives.map((d) => JSON.stringify(d)).join(',\n')}\n],`,
    `"sensitivity": ${JSON.stringify(evidence.sensitivity)},`,
    `"multiples": [\n${evidence.multiples.map((m) => JSON.stringify(m)).join(',\n')}\n],`,
    `"categories": ${JSON.stringify(evidence.categories)},`,
    `"oddsComparison": ${JSON.stringify(evidence.oddsComparison)},`,
    `"valueHoldout": ${JSON.stringify(evidence.valueHoldout)},`,
    `"limitations": ${JSON.stringify(evidence.limitations)}`,
    '};',
    '',
  ].join('\n');
  writeFileSync(join(outputDir, 'dashboard', 'evidence.js'), evidenceJs);
  writeFileSync(
    join(outputDir, 'dashboard', 'rows.js'),
    `// Generated by main.ts from the sealed snapshot (${asOf}): one object per ranked\n// protocol (model terms, odds features, comparables, costed farm plan). The top-40\n// evidence cards and methods appendix are in evidence.js; the full board is board.json.\nwindow.RADAR_ROWS = ${JSON.stringify(dashData.rows)};\n`,
  );
  writeFileSync(join(outputDir, 'dossier.json'), buildDossier(outputDir, { text_max_bytes: 65536 }));

  console.log(`board rows: ${rows.length} (watchlist ${accounting.watchlistCovered}/${accounting.watchlistTotal})`);
  console.log(`accounting: ${accounting.ranked} ranked + ${accounting.liveToken} live + ${accounting.derivativeExcluded} excluded = ${accounting.total}`);
  console.log(`odds holdout: AUC ${oddsDiag.auc.toFixed(3)} Brier ${oddsDiag.brier.toFixed(3)} (train ${oddsDiag.trainN}, test ${oddsDiag.testN})`);
  for (const s of oddsDiag.comparison) console.log(`  spec ${s.name}: AUC ${s.auc.toFixed(3)} Brier ${s.brier.toFixed(3)}`);
  console.log(`sensitivity: global-only rho ${evidence.sensitivity.globalOnlyRho}, value-only rho ${evidence.sensitivity.valueOnlyRho}, threshold rho ${evidence.sensitivity.thresholdRho}, top40 below-half odds ${evidence.sensitivity.top40BelowHalf}`);
  console.log(`value holdout RMSE base ${valueModel.holdout.rmseBase.toFixed(3)} both ${valueModel.holdout.rmseBoth.toFixed(3)} (keepGrowth ${valueModel.holdout.keepGrowth}, keepAge ${valueModel.holdout.keepAge})`);
  console.log('top 10 (headline, odds floor 0.30, stablecoin issuers screened out):');
  for (const r of rows.slice(0, 10)) {
    console.log(`  #${r.rank} ${r.p.slug} EV $${(r.ev / 1e6).toFixed(1)}M value $${(r.value / 1e6).toFixed(1)}M odds ${r.odds.toFixed(2)}`);
  }
}

main();

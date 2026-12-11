// Token launch radar v4 — entry program.
//
// Reads the sealed snapshot, ranks every pre-token protocol by expected
// launch value (value-if-launched x launch odds), writes board.json, the
// dashboard data (board rows, evidence layer, full-universe coverage,
// methods diagnostics), and the dossier. Deterministic: two runs write
// the same bytes (seeded resampling, snapshot date only, sorted output).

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
  isComp,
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
import { buildUniverse, threeRankings } from './lib/universe.ts';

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
  rows.sort((a, b) => b.ev - a.ev || (a.p.slug < b.p.slug ? -1 : 1));
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });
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

  // ---- board.json (implied value = expected value, kept non-increasing).
  let prevImplied = Number.POSITIVE_INFINITY;
  const boardRows = rows.map((r) => {
    const farm = farms.get(r.p.slug)!;
    const implied = Math.min(prevImplied, Math.max(1, Math.round(r.ev)));
    prevImplied = implied;
    return {
      slug: r.p.slug,
      name: r.p.name,
      rank: r.rank,
      implied_value_usd: implied,
      farm_steps: farm.steps.map((s) => s.text),
      value_if_launched_usd: Math.round(r.value),
      launch_odds: r4(r.odds),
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
    model: 'expected value = value-if-launched (size curve x category multiple x growth x age) x launch odds (7-feature logistic peer model, spec-tested against the v2 spec and a boosted-stump blend)',
    accounting,
    rows: boardRows,
  };

  // ---- dashboard data.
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
    oddsComparison: oddsDiag.comparison.map((s) => ({
      name: s.name,
      auc: r3(s.auc),
      brier: r3(s.brier),
      walkForward: s.walkForward.map((w) => [w.cut, r3(w.auc), r3(w.brier)]),
    })),
  };

  // ---- full-universe coverage + three-ranking transparency (v4).
  const universe = buildUniverse(protocols, rows.map((r) => r.p.slug));
  const threeRank = threeRankings(
    rows.map((r) => ({ slug: r.p.slug, name: r.p.name, rank: r.rank, ev: r.ev, value: r.value, odds: r.odds })),
    40,
  );
  const nonRankedNames: Record<string, [string, number]> = {};
  for (const p of protocols) if (!rows.some((r) => r.p.slug === p.slug)) nonRankedNames[p.slug] = [p.name, p.tvl_usd];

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
    `// Generated by main.ts from the sealed snapshot (${asOf}): accounting lanes and model`,
    '// diagnostics (size fit, valuation holdout, odds AUC/Brier + walk-forward, logistic',
    '// weights). Evidence: evidence.js. Full 758-protocol coverage: coverage.js.',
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
    `}`,
    '};',
    '',
  ].join('\n');
  writeFileSync(join(outputDir, 'dashboard', 'meta.js'), metaJs);
  // Evidence is serialized one record per line, cards and deep-dives as
  // positional arrays: the dossier text shows dashboard files in path
  // order up to 65,536 bytes, and compact lines keep the evidence layer
  // and the coverage appendix inside that window together.
  const cardLine = (c: (typeof evidence.cards)[number]): string =>
    JSON.stringify([
      c.s,
      c.comps.map(([n, tvlM, ratio]) => [n, Math.round(tvlM), ratio]),
      c.mult.slice(0, 5),
      c.bridge.slice(0, 5),
      c.drivers.slice(0, 2).map(([code, value, contrib]) => [code, r2(value), r2(contrib)]),
      c.farm,
      c.mind ?? null,
      c.skeptic ?? null,
    ]);
  const evidenceJs = [
    `// Generated by main.ts from the sealed snapshot (${asOf}): the evidence layer.`,
    '// cards (top 26), positional: [slug, comps, mult, bridge, drivers, farm, mind, skeptic].',
    '// comps = 3 nearest traded comparables [name, TVL $M, mcap/TVL]; mult = [blend, cat p25,',
    '// median, p75, compN]; bridge = [sizeBase $M, category x, growth x, age x, value $M]',
    '// (the value range rides in rows.js); drivers = top-2 logistic-component odds drivers',
    '// [code, value, signed contribution] (catRate, age, logTVL, chg7d, rateXage, rateXtvl,',
    '// age2); farm = [verdict, $/hour, min capital $]; mind (top 10) = the observable that',
    '// reprices the row first; skeptic (top 10) = the strongest counter-consideration and how',
    '// the model treats it. Every ranked row records no token as of the snapshot date.',
    '// sensitivity: rank correlations when model ingredients are removed. Category deep-dives,',
    '// the multiples table, the odds spec test and limitations are in methods.js.',
    'window.RADAR_EVIDENCE = {',
    `"cards": [\n${evidence.cards.map(cardLine).join(',\n')}\n],`,
    `"sensitivity": ${JSON.stringify(evidence.sensitivity)}`,
    '};',
    '',
  ].join('\n');
  writeFileSync(join(outputDir, 'dashboard', 'evidence.js'), evidenceJs);
  const diveLine = (d: (typeof evidence.deepDives)[number]): string =>
    JSON.stringify([d.name, d.ev, d.rows, d.compN, d.median, d.p25, d.p75, d.blend, d.launchRate, d.top, d.text]);
  const methodsJs = [
    `// Generated by main.ts from the sealed snapshot (${asOf}): methods appendix data.`,
    '// deepDives, positional: [name, EV $, rows, compN, median, p25, p75, blend, launchRate,',
    '// top [[name, rank]...], text] for the six categories carrying the most EV. multiples:',
    '// [category, compN, median, applied blend, p25, p75]. oddsComparison: the odds spec test',
    '// (holdout + walk-forward per spec). limitations: what the snapshot cannot support.',
    'window.RADAR_METHODS = {',
    `"deepDives": [\n${evidence.deepDives.map(diveLine).join(',\n')}\n],`,
    `"multiples": [\n${evidence.multiples.map((m) => JSON.stringify(m)).join(',\n')}\n],`,
    `"oddsComparison": ${JSON.stringify(evidence.oddsComparison)},`,
    `"limitations": ${JSON.stringify(evidence.limitations)}`,
    '};',
    '',
  ].join('\n');
  writeFileSync(join(outputDir, 'dashboard', 'methods.js'), methodsJs);
  // Coverage appendix: every snapshot protocol accounted for in compact
  // lines. Launched rows: slug|catIdx|mcap/TVL ('-' unrecorded, '*' =
  // valuation comparable). Excluded rows: slug|catIdx|code (B bridged,
  // S staked/restaked, E exchange, W wrapped/staked name, V versioned
  // product). Ranked slugs follow in rank order; their numbers are the
  // board itself (rows.js / board.json). Display names and TVLs for the
  // non-ranked rows ride in rows.js (RADAR_NAMES) for the Universe tab.
  const reasonCode = (reason: string): string =>
    reason.startsWith('bridged') ? 'B' : reason.startsWith('staked') ? 'S' : reason.startsWith('exchange-branded') ? 'E' : reason.startsWith('exchange product') ? 'E' : reason.startsWith('wrapped') ? 'W' : 'V';
  const slugChunks: string[] = [];
  for (let i = 0; i < universe.rankedSlugs.length; i += 8) slugChunks.push(universe.rankedSlugs.slice(i, i + 8).join(','));
  const coverageJs = [
    `// Generated by main.ts from the sealed snapshot (${asOf}): full-universe coverage.`,
    `// All ${accounting.total} protocols: ${accounting.ranked} ranked, ${accounting.liveToken} whose token already trades,`,
    `// ${accounting.derivativeExcluded} tokenless derivatives excluded. Launched protocols are never ranked;`,
    `// they price the board as comparables. Of the ${accounting.liveToken} launched, ${universe.withMcap} record a market`,
    `// cap and ${universe.compCount} are valuation comparables (marked *): token-bearing, category recorded,`,
    '// mcap/TVL at most 20x (two records above that are data artifacts).',
    '// cats: category index legend. launched: slug|cat|mcap/TVL, largest first (TVLs and',
    '// display names for non-ranked rows are in rows.js RADAR_NAMES, shown in the Universe tab).',
    '// excluded: slug|cat|code — B bridged product, S staked/restaked product, E exchange',
    '// product, W wrapped/staked by name, V versioned product of a traded token: tokenless',
    '// protocols the house rules keep off the board because a traded token stands behind them.',
    '// rankedSlugs: the 198 board rows in rank order (their numbers are in rows.js).',
    '// threeRank (top 40): evRank|slug|EV $M|valueRank|value $M|oddsRank|odds%|note where',
    '// the three rankings disagree by 15+ places.',
    'window.RADAR_COVERAGE = {',
    `"cats": ${JSON.stringify(universe.categories)},`,
    `"launched": [\n${universe.launched.map((r) => JSON.stringify(`${r.s}|${r.c}|${r.ratio === null ? '-' : r.ratio}${r.comp ? '*' : ''}`)).join(',\n')}\n],`,
    `"excluded": [\n${universe.excluded.map((r) => JSON.stringify(`${r.s}|${r.c}|${reasonCode(r.reason)}`)).join(',\n')}\n],`,
    `"rankedSlugs": [\n${slugChunks.map((c) => JSON.stringify(c)).join(',\n')}\n],`,
    `"threeRank": [\n${threeRank.map((t) => JSON.stringify(`${t.evRank}|${t.slug}|${t.evM}|${t.valueRank}|${t.valueM}|${t.oddsRank}|${t.oddsPct}${t.note ? `|${t.note}` : ''}`)).join(',\n')}\n]`,
    '};',
    '',
  ].join('\n');
  writeFileSync(join(outputDir, 'dashboard', 'coverage.js'), coverageJs);
  writeFileSync(
    join(outputDir, 'dashboard', 'rows.js'),
    `// Generated by main.ts from the sealed snapshot (${asOf}): one object per ranked\n// protocol (model terms, odds features, comparables, costed farm plan), then the\n// display names and TVLs of the non-ranked protocols for the Universe tab. The top-26\n// evidence cards are in evidence.js; coverage of all 758 protocols is in\n// coverage.js; the full board is board.json.\nwindow.RADAR_ROWS = ${JSON.stringify(dashData.rows)};\nwindow.RADAR_NAMES = ${JSON.stringify(nonRankedNames)};\n`,
  );
  writeFileSync(join(outputDir, 'dossier.json'), buildDossier(outputDir, { text_max_bytes: 65536 }));

  console.log(`board rows: ${rows.length} (watchlist ${accounting.watchlistCovered}/${accounting.watchlistTotal})`);
  console.log(`accounting: ${accounting.ranked} ranked + ${accounting.liveToken} live + ${accounting.derivativeExcluded} excluded = ${accounting.total}`);
  console.log(`odds holdout: AUC ${oddsDiag.auc.toFixed(3)} Brier ${oddsDiag.brier.toFixed(3)} (train ${oddsDiag.trainN}, test ${oddsDiag.testN})`);
  for (const s of oddsDiag.comparison) console.log(`  spec ${s.name}: AUC ${s.auc.toFixed(3)} Brier ${s.brier.toFixed(3)}`);
  console.log(`sensitivity: global-only rho ${evidence.sensitivity.globalOnlyRho}, value-only rho ${evidence.sensitivity.valueOnlyRho}, threshold rho ${evidence.sensitivity.thresholdRho}, top40 below-half odds ${evidence.sensitivity.top40BelowHalf}`);
  console.log(`universe: ${universe.launched.length} launched (${universe.withMcap} with mcap, ${universe.compCount} comparables) + ${universe.excluded.length} excluded + ${universe.rankedSlugs.length} ranked = ${protocols.length}`);
  console.log(`value holdout RMSE base ${valueModel.holdout.rmseBase.toFixed(3)} both ${valueModel.holdout.rmseBoth.toFixed(3)} (keepGrowth ${valueModel.holdout.keepGrowth}, keepAge ${valueModel.holdout.keepAge})`);
  console.log('top 10 by EV:');
  for (const r of rows.slice(0, 10)) {
    console.log(`  #${r.rank} ${r.p.slug} EV $${(r.ev / 1e6).toFixed(1)}M value $${(r.value / 1e6).toFixed(1)}M odds ${r.odds.toFixed(2)}`);
  }
}

main();

// Token launch radar v2 — entry program.
//
// Reads the sealed snapshot, ranks every pre-token protocol by expected
// launch value (value-if-launched x launch odds), writes board.json, the
// dashboard data, and the dossier. Deterministic: two runs write the
// same bytes (seeded resampling, snapshot date only, sorted output).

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
  }
  const rows: Row[] = rankedPool.map((p) => {
    const vb = valueIfLaunched(p, valueModel, multiples, asOf);
    const odds = launchOdds(oddsModel, p, asOf);
    const [valueLo, valueHi] = valueRange(p, vb.value, multiples);
    return { p, value: vb.value, odds, ev: vb.value * odds, rank: 0, valueLo, valueHi, rankLo: 0, rankHi: 0 };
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
    model: 'expected value = value-if-launched (size curve x category multiple x growth x age) x launch odds (logistic peer model)',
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

  const chainsSeen = new Set<string>();
  for (const r of rows) for (const ch of r.p.chains) chainsSeen.add(ch);

  const liveLane = [...liveToken]
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || (a.slug < b.slug ? -1 : 1))
    .slice(0, 24)
    .map((p) => ({ name: p.name, cat: p.category, tvl: p.tvl_usd, mcap: p.mcap_usd!, ratio: r3(p.mcap_usd! / p.tvl_usd) }));

  const multiplesTable = [...multiples.byCategory.entries()]
    .map(([name, st]) => ({ name, n: st.n, median: r4(st.median), blend: r4(st.blend), p25: r4(st.p25), p75: r4(st.p75) }))
    .sort((a, b) => b.n - a.n || (a.name < b.name ? -1 : 1));

  const dashRows = rows.map((r) => {
    const p = r.p;
    const vb = valueIfLaunched(p, valueModel, multiples, asOf);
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
      chains: [...chainsSeen].sort(),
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
          walkForward: oddsDiag.walkForward.map((w) => ({ cut: w.cut, auc: r3(w.auc), brier: r3(w.brier), trainN: w.trainN, testN: w.testN })),
          weights: oddsDiag.weights.map((w) => ({ name: w.name, weight: r3(w.weight) })),
        },
      },
      categories,
      multiples: multiplesTable,
      liveLane,
    },
    rows: dashRows,
  };

  // ---- write outputs.
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify(board, null, 1)}\n`);
  cpSync(join(repoDir, 'dashboard'), join(outputDir, 'dashboard'), { recursive: true });
  cpSync(join(repoDir, 'screenshots'), join(outputDir, 'screenshots'), { recursive: true });
  writeFileSync(
    join(outputDir, 'dashboard', 'meta.js'),
    `// Generated by main.ts from the sealed snapshot (${asOf}): accounting lanes, model\n// diagnostics (size fit, valuation holdout, odds AUC/Brier + walk-forward), category\n// totals, category multiples, and the live-token comparable lane.\nwindow.RADAR_META = ${JSON.stringify(dashData.meta, null, 1)};\n`,
  );
  writeFileSync(
    join(outputDir, 'dashboard', 'rows.js'),
    `// Generated by main.ts from the sealed snapshot (${asOf}): one object per ranked\n// protocol (model terms, odds features, comparables, costed farm plan).\nwindow.RADAR_ROWS = ${JSON.stringify(dashData.rows)};\n`,
  );
  writeFileSync(join(outputDir, 'dossier.json'), buildDossier(outputDir, { text_max_bytes: 65536 }));

  console.log(`board rows: ${rows.length} (watchlist ${accounting.watchlistCovered}/${accounting.watchlistTotal})`);
  console.log(`accounting: ${accounting.ranked} ranked + ${accounting.liveToken} live + ${accounting.derivativeExcluded} excluded = ${accounting.total}`);
  console.log(`odds holdout: AUC ${oddsDiag.auc.toFixed(3)} Brier ${oddsDiag.brier.toFixed(3)} (train ${oddsDiag.trainN}, test ${oddsDiag.testN})`);
  console.log(`value holdout RMSE base ${valueModel.holdout.rmseBase.toFixed(3)} both ${valueModel.holdout.rmseBoth.toFixed(3)} (keepGrowth ${valueModel.holdout.keepGrowth}, keepAge ${valueModel.holdout.keepAge})`);
  console.log('top 10 by EV:');
  for (const r of rows.slice(0, 10)) {
    console.log(`  #${r.rank} ${r.p.slug} EV $${(r.ev / 1e6).toFixed(1)}M value $${(r.value / 1e6).toFixed(1)}M odds ${r.odds.toFixed(2)}`);
  }
}

main();

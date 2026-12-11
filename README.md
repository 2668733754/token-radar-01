# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/2668733754/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/2668733754/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A radar for pre-token DeFi protocols: which ones are most likely to launch a token, what that token would be worth if it launched today, and whether farming it is worth your time. Built for the make.fun bounty "Build the best token launch radar" from the sealed DefiLlama snapshot (758 protocols, as of 2026-11-14). Everything is computed from the snapshot at runtime — no hand-picked lists.

**Ranking key: expected value = value-if-launched × launch odds.** A protocol that would be worth $60M but probably never launches ranks below one worth $19M that almost certainly will.

## The board

The snapshot's 758 protocols split into three lanes, and every protocol lands in exactly one:

| Lane | Count | Meaning |
|---|---|---|
| Ranked | 198 | Records no token and is not a wrapped/staked/bridged product of one |
| Live token | 416 | Already trades — never ranked; these are the comparables that price the board |
| Derivative-excluded | 144 | Wrapped, staked, bridged or versioned products of tokens that already exist |

The 198 ranked rows cover the full 40-protocol house watchlist (TVL ≥ $50M, same exclusions), plus 138 eligible protocols below the floor and 20 above-floor protocols the watchlist leaves out (products listed under a parent protocol, e.g. Circle Gateway, Sentora Curator, Polymarket International). The watchlist is treated as a floor, never a ceiling.

Every one of the 758 is accounted for by name: the dashboard's **All protocols** tab lists all 758 with search and category/disposition filters — ranked rows with their EV, odds and value; the 416 launched protocols with category, TVL and mcap/TVL where the snapshot records a market cap (128 do; the 100 marked ★ are the valuation comparables, drawn as token-bearing protocols with a recorded category and mcap/TVL ≤ 20×); and the 144 excluded derivatives with their exclusion reason (bridged, staked/restaked, exchange, wrapped-by-name, or versioned product of a traded token). The same coverage ships as compact text in the dossier (`coverage.js`), so the separation can be checked without opening the dashboard.

Top 5 by expected value:

| # | Protocol | Expected value | Value if launched | Launch odds |
|---|---|---|---|---|
| 1 | Bittensor dTAO | $24.2M | $39.8M | 61% |
| 2 | USDD | $23.1M | $37.6M | 62% |
| 3 | Circle Gateway | $18.8M | $34.3M | 55% |
| 4 | BitFi Basis | $16.9M | $23.9M | 71% |
| 5 | OnRe | $16.8M | $30.5M | 55% |

The board's order is one of three rankings, and the dashboard shows all three side by side for the top 40: expected value (the board), value-if-launched alone, and launch odds alone, with a note wherever they disagree by 15+ places (e.g. Steakhouse Financial is #2 by value but #136 by odds at 24% — it stands on value; Polymarket International is #5 by odds at 89% but #24 by value). The primary board is never silently re-ranked; the three-rankings table exists so the reader can see exactly what each ingredient does.

## Value if launched

Each ranked protocol is priced as if its token launched today at the multiple its peers trade at. The model is fitted on 100 live-token comparables (recorded token, known market cap, same house eligibility rules, mcap/TVL ≤ 20× to drop two data artifacts; global median mcap/TVL 0.1708):

- **Size curve** — market cap grows sub-linearly with TVL: `log(mcap) = a + 0.439·log(TVL)`. The slope comes from a log-log fit on the 90 positive-cap comparables (R² 0.151); the intercept is refit jointly with the terms below. Big protocols are worth less per TVL dollar than small ones — the curve says by how much.
- **Category multiple** — each category's median mcap/TVL, shrunk toward the global median with weight k=8 (`blend = (n·median + 8·global)/(n+8)`), categories with fewer than 3 comparables fall back to the global median, and the blend is clamped to 0.05–0.80. Lending trades at 0.145×, Dexs at 0.270×, Cross Chain Bridge at 0.521×.
- **Growth and age terms** — 7-day TVL change (clamped) and protocol age, kept only because they improved held-out fit: on dated comparables (train 59 listed ≥365d, test 9 younger), log-RMSE went 1.607 (base) → 1.597 (+growth) → 1.596 (+age) → **1.588 (both)**. Fitted coefficients: growth +0.998, age −0.056/year.

## Launch odds

The board's odds are a blend: **0.7 × a 7-feature logistic regression + 0.3 × gradient-boosted stumps** over the same features, both implemented from scratch in TypeScript. The logistic (IRLS, L2 λ=3) uses the logit of the shrunk category token-rate (k=8), age in years, log₁₀ TVL, 7-day change, category-rate × age, category-rate × log₁₀ TVL, and age². The stump ensemble (80 trees, learning rate 0.08, minimum leaf 12) fits the logistic's residuals on the same 444 dated peers, labelled by whether the snapshot records a token.

The spec was chosen by an honest test — train on protocols listed ≥365 days ago (n=317), test on younger ones (n=127), plus walk-forward repeats at five age cuts:

| Spec | Holdout AUC | Brier | Walk-forward AUC (270/365/455/545/635d) |
|---|---|---|---|
| 5-feature logistic (v2) | 0.769 | 0.188 | 0.769 · 0.769 · 0.739 · 0.615 · 0.635 |
| 7-feature logistic | 0.772 | 0.186 | 0.775 · 0.779 · 0.745 · 0.630 · 0.644 |
| **Blend (board)** | **0.779** | **0.185** | 0.789 · 0.779 · 0.749 · 0.627 · 0.652 |

The blend beats both logistic specs on holdout AUC and Brier and degrades no walk-forward cut by more than 0.003 against the 7-feature logistic, so it is what the board uses (refit on all 444 dated peers). Per-row odds drivers shown in the dashboard are the logistic component's contributions — 70% of the blend, labelled as such. Standardized logistic weights: category-rate × size +0.59, age +0.48, category rate +0.25, size +0.25, age² +0.34, rate×age +0.11, 7d change −0.50 (hot money this week *lowers* launch odds once size, age and category are accounted for — the rate×size term carries what the raw category rate used to).

## Evidence layer

Every top-26 row carries an evidence card in the dashboard's detail drawer (and in the dossier text): its 3 nearest traded comparables by size, where its applied multiple sits against the category's p25/median/p75, the valuation bridge in numbers (size curve → category → growth → age → value, with the quartile range), its top-2 odds drivers with signed log-odds contributions, and its farm verdict in one line. Each top-10 card adds three honesty lines: the snapshot status ("no token recorded as of 2026-11-14" — the record the ranking rests on), the strongest counter-consideration a skeptic would raise and how the model treats it (USDD is itself a stablecoin whose issuer's governance token is a different claim; Bittensor dTAO sits under the traded TAO umbrella with subnet tokens already live — both stay ranked on the snapshot record and are flagged, not demoted on outside knowledge), and a "what would change our mind" observable — the concrete event that would reprice the row first. Six category deep-dives cover the categories carrying the most expected value (Dexs, RWA, Lending, Risk Curators, Basis Trading, Onchain Capital Allocator): comparable count, median multiple with IQR, dated-peer launch rate, the category's top-3 ranked protocols, and why the multiple is what it is. A methods appendix stress-tests the ranking: removing the category factor (global multiple only) gives Spearman ρ=0.968 against the board (34/40 top-40 overlap) — category calibration refines the order rather than inventing it; ranking by value alone gives ρ=0.762 (29/40), so the odds model does real work; thresholding odds (sub-0.5 at one-tenth weight) gives ρ=0.950 (26/40), and 14 of the top 40 carry sub-coin-flip odds and stand on value.

## Uncertainty

Every row carries two bands. The **value range** scales the point estimate by its category comparables' mcap/TVL quartiles (p25–p75). The **rank range** comes from 250 seeded bootstrap resamples of the comparable set, refitting the multiples and value model each time and re-ranking (odds held fixed): Bittensor dTAO's rank band is 1–15; the median row's band is ~49 ranks wide. The dashboard shows a per-row confidence chip with the comparable count behind it.

## Farm verdicts

Each row has a concrete farm plan: 8–11 steps, every step costed in dollars and minutes, shaped by the protocol's category (a lending loop is not a basis trade is not a bridge route), its TVL tier (minimum viable capital $250–$5,000) and its chains' gas reality, plus a category-specific risk note. The verdict assumes a launch allocates 5% of expected value to farmers, shared against competing capital of 2% of TVL over a 90-day window, net of step costs: ≥$20/h **farm**, $7–20/h **marginal**, below that **skip**. Current split: 70 farm / 49 marginal / 79 skip.

## The dashboard

`dashboard/` is a fully offline page (no external assets; charts are inline SVG): a "How to read this board" strip (what EV means, the watchlist-as-floor, what the verdicts assume, and the snapshot-date caveat); three charts over the same data — the expected-value distribution of all 198 rows, launch odds vs value-if-launched for the top 60 coloured by farm verdict, and expected value by category; the three-rankings table for the top 40; the sortable, filterable 198-row board with search, category/chain/verdict filters and a watchlist toggle; an **All protocols** tab covering all 758 snapshot protocols by disposition; a detail drawer per protocol with its evidence card (top 26), the full model breakdown (each term's value, the odds features' log-odds contributions), value and rank bands, and the costed farm steps; a methodology panel whose numbers are injected from the same computed data; the six category deep-dives; a methods appendix with the odds spec test, valuation holdout and ranking-sensitivity results; and the category multiples table.

## Running it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input ../kit/token-radar-01-kit/input/snapshot.json
```

Node 22+ standard library only (erasable TypeScript). The run is deterministic — two runs produce byte-identical `board.json`, dashboard data and `dossier.json` — and takes ~2 seconds. Outputs: `board.json` (198 ranked rows), `dashboard/` (page + generated `meta.js` diagnostics, `evidence.js` evidence layer, `coverage.js` full-universe coverage, `methods.js` appendix data and `rows.js` board data), `screenshots/`, `dossier.json`.

## Layout

- `main.ts` — entry: reads the snapshot, runs the models, writes all outputs
- `lib/model.ts` — eligibility (incl. exclusion reasons), comparables, valuation, odds blend, bootstrap
- `lib/evidence.ts` — evidence cards (incl. top-10 skeptic notes), category deep-dives, sensitivity, limitations
- `lib/universe.ts` — full-universe coverage (launched/excluded accounting) and the three-rankings comparison
- `lib/farm.ts` — costed farm plans and verdicts
- `dashboard/` — offline board UI (`index.html`, `app.css`, `app.js`, `render-charts.js`, `render-detail.js`, `methods-view.js`, `universe-view.js`; `meta.js`/`evidence.js`/`coverage.js`/`methods.js`/`rows.js` generated)
- `screenshots/` — board, detail and universe views rendered from the dashboard
- `vendor/makefun-board.ts` — house dossier builder (unmodified)

## Caveats

"Records no token" means the snapshot's DefiLlama record carries no token — a protocol may still have one the record misses (USDD is the standing example; it is ranked because its record shows none, and the board says so). No row is removed or demoted on outside knowledge; where the record is most contestable, the top-10 evidence cards say so in plain language. Implied values are this model's claims from one sealed snapshot, not predictions that any token will launch. Farm verdicts are estimates under the stated assumptions, not financial advice.

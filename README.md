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

Top 5 by expected value:

| # | Protocol | Expected value | Value if launched | Launch odds |
|---|---|---|---|---|
| 1 | USDD | $24.7M | $37.6M | 66% |
| 2 | Bittensor dTAO | $22.5M | $39.8M | 57% |
| 3 | Circle Gateway | $18.4M | $34.3M | 54% |
| 4 | Steakhouse Financial | $18.2M | $58.4M | 31% |
| 5 | OnRe | $17.6M | $30.5M | 58% |

## Value if launched

Each ranked protocol is priced as if its token launched today at the multiple its peers trade at. The model is fitted on 100 live-token comparables (recorded token, known market cap, same house eligibility rules, mcap/TVL ≤ 20× to drop two data artifacts; global median mcap/TVL 0.1708):

- **Size curve** — market cap grows sub-linearly with TVL: `log(mcap) = a + 0.439·log(TVL)`. The slope comes from a log-log fit on the 90 positive-cap comparables (R² 0.151); the intercept is refit jointly with the terms below. Big protocols are worth less per TVL dollar than small ones — the curve says by how much.
- **Category multiple** — each category's median mcap/TVL, shrunk toward the global median with weight k=8 (`blend = (n·median + 8·global)/(n+8)`), categories with fewer than 3 comparables fall back to the global median, and the blend is clamped to 0.05–0.80. Lending trades at 0.145×, Dexs at 0.270×, Cross Chain Bridge at 0.521×.
- **Growth and age terms** — 7-day TVL change (clamped) and protocol age, kept only because they improved held-out fit: on dated comparables (train 59 listed ≥365d, test 9 younger), log-RMSE went 1.607 (base) → 1.597 (+growth) → 1.596 (+age) → **1.588 (both)**. Fitted coefficients: growth +0.998, age −0.056/year.

## Launch odds

A from-scratch logistic regression (IRLS, L2 λ=10) over 444 dated peer protocols, labelled by whether the snapshot records a token. Features: logit of the shrunk category token-rate (k=5), age in years, log₁₀ TVL, 7-day change, and category-rate × age. Trained on protocols listed ≥365 days ago (n=317), tested on younger ones (n=127):

- **Holdout AUC 0.769, Brier 0.188**
- Walk-forward AUC by age cut: 270d 0.769 · 365d 0.769 · 455d 0.739 · 545d 0.615 · 635d 0.635 — the model is honest about where it weakens (older cuts leave a younger, harder test set).
- The board's odds come from the same specification refit on all 444 dated peers. Standardized weights: category rate +0.67, age +0.47, size +0.36, rate×age +0.40, 7d change −0.18 (hot money this week slightly *lowers* launch odds once size and age are accounted for).

## Uncertainty

Every row carries two bands. The **value range** scales the point estimate by its category comparables' mcap/TVL quartiles (p25–p75). The **rank range** comes from 250 seeded bootstrap resamples of the comparable set, refitting the multiples and value model each time and re-ranking (odds held fixed): USDD's rank band is 1–11; the median row's band is ~50 ranks wide. The dashboard shows a per-row confidence chip with the comparable count behind it.

## Farm verdicts

Each row has a concrete farm plan: 8–11 steps, every step costed in dollars and minutes, shaped by the protocol's category (a lending loop is not a basis trade is not a bridge route), its TVL tier (minimum viable capital $250–$5,000) and its chains' gas reality, plus a category-specific risk note. The verdict assumes a launch allocates 5% of expected value to farmers, shared against competing capital of 2% of TVL over a 90-day window, net of step costs: ≥$20/h **farm**, $7–20/h **marginal**, below that **skip**. Current split: 76 farm / 43 marginal / 79 skip.

## The dashboard

`dashboard/` is a fully offline page (no external assets; charts are inline SVG): the sortable, filterable 198-row board with search, category/chain/verdict filters and a watchlist toggle; a detail drawer per protocol with the full model breakdown (each term's value, the odds features' log-odds contributions), the named comparables pricing the row, value and rank bands, and the costed farm steps; a methodology panel whose numbers are injected from the same computed data; an expected-value-by-category chart; the category multiples table; and the live-token comparable lane.

## Running it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input ../kit/token-radar-01-kit/input/snapshot.json
```

Node 22+ standard library only (erasable TypeScript). The run is deterministic — two runs produce byte-identical `board.json`, dashboard data and `dossier.json` — and takes ~1.5 seconds. Outputs: `board.json` (198 ranked rows), `dashboard/` (page + generated `meta.js` diagnostics and `rows.js` board data), `screenshots/`, `dossier.json`.

## Layout

- `main.ts` — entry: reads the snapshot, runs the models, writes all outputs
- `lib/model.ts` — eligibility, comparables, valuation, odds model, bootstrap
- `lib/farm.ts` — costed farm plans and verdicts
- `dashboard/` — offline board UI (`index.html`, `app.css`, `app.js`; `meta.js`/`rows.js` generated)
- `screenshots/` — board, detail and filtered views rendered from the dashboard
- `vendor/makefun-board.ts` — house dossier builder (unmodified)

## Caveats

"Records no token" means the snapshot's DefiLlama record carries no token — a protocol may still have one the record misses (USDD is the standing example; it is ranked because its record shows none, and the board says so). Implied values are this model's claims from one sealed snapshot, not predictions that any token will launch. Farm verdicts are estimates under the stated assumptions, not financial advice.

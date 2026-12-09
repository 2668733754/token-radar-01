# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/2668733754/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/2668733754/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entry for make.fun's `token-radar-01`: a program that reads a sealed snapshot of every protocol DefiLlama tracks, ranks the ones that record no token by what their launch would be worth, and hands in a web dashboard with the ranked board, a detail view for each protocol, and a concrete farm plan per protocol.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

That writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` into `out/`. The program needs Node 22.18 or later, reads only the snapshot, and writes the same bytes on every run.

## How it ranks

`implied = TVL × 0.30 × growth × age × chains`, the same function for every row:

- **growth** — 1 + clamp(7-day TVL change, −60%, +150%) ÷ 100 × 0.6
- **age** — 0.65 + min(days listed, 1095) ÷ 1095 × 0.35 (unknown listing date counts as 365 days)
- **chains** — 1 + min(chain count, 5) × 0.03

The board covers the snapshot's whole 40-protocol watchlist (at or above $50M TVL, no token recorded, not a wrapped, staked or bridged product) plus the largest pre-token protocols below that floor. Protocols whose token already trades are set aside on the dashboard's Live tab and never ranked.

## What is in here

- `main.ts` — the entrypoint: reads the snapshot, builds the board, writes the outputs and the dossier
- `lib/model.ts` — the value model, board selection and farm plans
- `vendor/makefun-board.ts` — the kit's dossier library, unchanged
- `dashboard/` — the static page: sortable and filterable board, detail drawer with the model worked out step by step, and a farm plan per protocol
- `screenshots/` — the board, a protocol's detail view and a filtered view

An implied value is an estimate from the snapshot's own figures, not a price and not a prediction of whether or when a token launches. A protocol on the board records no token in DefiLlama's snapshot; it may still hold a token its record does not carry.

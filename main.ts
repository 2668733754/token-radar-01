// main.ts — token launch radar: read the sealed snapshot, rank the
// pre-token protocols by implied launch value, and write the board, the
// dashboard's data and the dossier.
//
// Run it from the repository root:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
// It reads only the snapshot, writes only into the output directory, uses
// the standard library alone, and writes the same bytes on every run.

import { readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import { buildBoard } from './lib/model.ts';
import type { Snapshot } from './lib/model.ts';

const repoRoot = dirname(fileURLToPath(import.meta.url));

function usageError(message: string): never {
  throw new Error(`main.ts: ${message}`);
}

function parseInputPath(argv: string[]): string {
  const at = argv.indexOf('--input');
  if (at === -1 || at + 1 >= argv.length) return '/input/snapshot.json';
  return argv[at + 1] as string;
}

function outputDir(): string {
  const dir = process.env.MAKEFUN_OUTPUT_DIR;
  if (dir === undefined || dir === '') return '/output';
  return dir;
}

function readSnapshot(path: string): Snapshot {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    usageError(`cannot read the snapshot at ${path}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw as string);
  } catch {
    usageError(`the snapshot at ${path} is not valid JSON`);
  }
  const snap = parsed as Snapshot;
  if (!Array.isArray(snap.protocols) || !Array.isArray(snap.watchlist)) {
    usageError('the snapshot has no protocols or watchlist array');
  }
  if (typeof snap.floor_usd !== 'number' || typeof snap.as_of !== 'string') {
    usageError('the snapshot has no floor_usd or as_of');
  }
  return snap;
}

/** The board must rank 1..N with implied values that never rise. */
function checkBoard(rows: { rank: number; implied_value_usd: number; farm_steps: string[] }[]): void {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] as { rank: number; implied_value_usd: number; farm_steps: string[] };
    if (row.rank !== i + 1) usageError(`board rank out of order at row ${i + 1}`);
    if (i > 0 && row.implied_value_usd > (rows[i - 1] as { implied_value_usd: number }).implied_value_usd) {
      usageError(`implied value rises at rank ${row.rank}`);
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      usageError(`row ${row.rank} has ${row.farm_steps.length} farm steps`);
    }
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) usageError(`row ${row.rank} has a farm step of ${len} characters`);
    }
  }
  // A board whose rows all carry the same value ranks nothing.
  if (rows.length > 1 && rows.every((r) => r.implied_value_usd === rows[0]?.implied_value_usd)) {
    usageError('every row has the same implied value');
  }
}

function main(): void {
  const snap = readSnapshot(parseInputPath(process.argv.slice(2)));
  const out = outputDir();
  const { rows, live } = buildBoard(snap);

  const watch = new Set(snap.watchlist);
  for (const slug of snap.watchlist) {
    if (!rows.some((r) => r.slug === slug)) usageError(`watchlist slug ${slug} is missing from the board`);
  }
  if (rows.length < 100) usageError(`the board has only ${rows.length} rows`);
  checkBoard(rows);

  const meta = {
    as_of: snap.as_of,
    floor_usd: snap.floor_usd,
    rows: rows.length,
    watchlist: snap.watchlist.length,
    live: live.length,
    model: 'implied = TVL x 0.30 x growth x age x chains',
  };

  mkdirSync(out, { recursive: true });
  mkdirSync(join(out, 'dashboard'), { recursive: true });
  mkdirSync(join(out, 'screenshots'), { recursive: true });

  writeFileSync(join(out, 'board.json'), `${JSON.stringify({ meta, rows }, null, 2)}\n`, 'utf8');
  writeFileSync(join(out, 'data.js'), `window.RADAR_DATA = ${JSON.stringify({ meta, rows, live })};\n`, 'utf8');

  cpSync(join(repoRoot, 'dashboard'), join(out, 'dashboard'), { recursive: true });
  cpSync(join(repoRoot, 'screenshots'), join(out, 'screenshots'), { recursive: true });

  const dossier = buildDossier(out, { text_max_bytes: 65536 });
  writeFileSync(join(out, 'dossier.json'), dossier);

  const total = rows.reduce((sum, r) => sum + r.implied_value_usd, 0);
  console.log(`token-radar-01: ${rows.length} rows, ${live.length} live, top ${rows[0]?.slug ?? 'none'}`);
  console.log(`total implied value: $${total.toLocaleString('en-US')}`);
  console.log(`dossier.json: ${dossier.length} bytes`);
}

main();

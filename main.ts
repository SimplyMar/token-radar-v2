// Premint Radar: token-radar-01 entry (Node 22, standard library only).
//
// Reads the sealed snapshot (/input/snapshot.json, or --input <file|dir>), runs the one model file
// dashboard/model.mjs, and writes to /output (or MAKEFUN_OUTPUT_DIR / --output):
//   board.json    the ranked board: rank, slug, name, implied_value_usd, farm_steps, plus the model's columns
//   data.js       the raw snapshot and the board's digest; the page refits the same model.mjs on it and
//                 shows whether its own recomputation equals this board, row for row
//   dashboard/    copied as is; screenshots/ copied as is
//   dossier.json  written last with the vendored make.fun library
//
//   mkdir out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardRows, buildRadar, digest, VERSION } from './dashboard/model.mjs';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`premint radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));

const radar = buildRadar(snapshot);
const rows = boardRows(radar);

/** The gate's rules, checked before anything is written: a board the gate would refuse stops the run. */
function boardIssue(): string | null {
  const slugs = new Set(rows.map((r) => r.slug));
  const known = new Set(snapshot.protocols.map((p: { slug: string }) => p.slug));
  const missing = snapshot.watchlist.filter((s: string) => !slugs.has(s));
  if (missing.length) return `watchlist slugs missing: ${missing.slice(0, 5).join(', ')}`;
  if (rows.length < 100 || rows.length > 4000) return `${rows.length} rows`;
  if (slugs.size !== rows.length) return 'a slug appears twice';
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!known.has(r.slug)) return `${r.slug} is not in the snapshot`;
    if (r.rank !== i + 1) return `row ${i} has rank ${r.rank}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) return `${r.slug} value ${r.implied_value_usd}`;
    if (i > 0 && r.implied_value_usd > rows[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a ${s.trim().length}-character step`;
  }
  if (rows[0]!.implied_value_usd === rows[rows.length - 1]!.implied_value_usd) return 'every row has the same value';
  return null;
}
const issue = boardIssue();
if (issue !== null) {
  process.stderr.write(`premint radar: the board would be refused: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
const seal = digest(rows);
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ model: VERSION, as_of: radar.asOf, digest: seal, rows })}\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR_INPUT=${JSON.stringify({ written_by: 'main.ts', model: VERSION, digest: seal, values: rows.map((r) => [r.slug, r.implied_value_usd]), snapshot })};\n`);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names = readdirSync(from).filter((n) => !n.startsWith('.') && statSync(join(from, n)).isFile()).sort();
  for (const n of names) copyFileSync(join(from, n), join(to, n));
  return names;
}
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`premint radar: screenshots/ holds ${shots.length} images: hand in 3\n`);
  process.exit(1);
}

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

const verdicts = rows.reduce((m: Record<string, number>, r) => ((m[r.verdict] = (m[r.verdict] ?? 0) + 1), m), {});
process.stdout.write(
  `premint radar ${VERSION}: ${snapshot.protocols.length} protocols, ${rows.length} ranked, watchlist ${snapshot.watchlist.length}/${snapshot.watchlist.length}, digest ${seal}\n` +
    `value terms kept: ${radar.value.kept.join(', ') || 'none'} (miss x${radar.value.loo.toFixed(2)} LOO, x${radar.value.wf.toFixed(2)} walk-forward); odds terms: ${radar.odds.kept.join(', ')}\n` +
    `verdicts: ${JSON.stringify(verdicts)}\n`,
);

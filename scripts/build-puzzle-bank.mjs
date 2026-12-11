/**
 * Builds src/data/puzzleBank.json from the public-domain Lichess puzzle database (CC0).
 *
 *   1. Download https://database.lichess.org/lichess_db_puzzle.csv.zst  (about 300 MB)
 *   2. node scripts/build-puzzle-bank.mjs path/to/lichess_db_puzzle.csv.zst
 *
 * It keeps a small, rating-balanced sample: high-quality puzzles (popular, well played, stable rating),
 * spread evenly over every tactical theme and 9 rating bands, so the in-app trainer always has fresh
 * puzzles near the player's level. Needs Node 22.15+ (built-in zstd). Deterministic: same input,
 * same output.
 */
import { createReadStream, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createZstdDecompress } from 'node:zlib';

const input = process.argv[2];
if (!input) {
  console.error('Usage: node scripts/build-puzzle-bank.mjs <lichess_db_puzzle.csv.zst>');
  process.exit(1);
}

// Order matters: it defines each theme's bit in the saved mask. Rarer themes come first so a puzzle
// with several themes is filed under the rarest one (that is its "primary" theme for sampling).
const THEMES = [
  'smotheredMate',
  'trappedPiece',
  'interference',
  'intermezzo',
  'skewer',
  'deflection',
  'attraction',
  'capturingDefender',
  'discoveredAttack',
  'xRayAttack',
  'pin',
  'fork',
  'backRankMate',
  'sacrifice',
  'quietMove',
  'defensiveMove',
  'hangingPiece',
  'mateIn3',
  'mateIn2',
  'mateIn1',
  'endgame',
];
// Lichess calls longer mates mateIn4 / mateIn5; fold them into "Mate in 3+".
const ALIAS = { mateIn4: 'mateIn3', mateIn5: 'mateIn3' };

const BANDS = [400, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2300, 4000];
const PER_BUCKET = 26;
const bandOf = (r) => {
  for (let i = 0; i < BANDS.length - 1; i++) if (r >= BANDS[i] && r < BANDS[i + 1]) return i;
  return -1;
};

// Seeded PRNG so reruns give the same bank.
let seed = 0x9e3779b9;
const rand = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const buckets = new Map(); // `${themeIdx}:${band}` -> { seen, rows[] }
let total = 0;
let eligible = 0;

const rl = createInterface({
  input: createReadStream(input).pipe(createZstdDecompress()),
  crlfDelay: Infinity,
});

let first = true;
for await (const line of rl) {
  if (first) {
    first = false; // header
    continue;
  }
  total++;
  const c = line.split(',');
  if (c.length < 8) continue;
  const [id, fen, moves, ratingS, devS, popS, playsS, themesS] = c;
  const rating = +ratingS;
  if (+popS < 90 || +playsS < 300 || +devS > 100) continue;
  const mv = moves.split(' ');
  if (mv.length < 2 || mv.length > 8) continue;
  const band = bandOf(rating);
  if (band < 0) continue;

  const names = new Set(themesS.split(' ').map((t) => ALIAS[t] ?? t));
  let mask = 0;
  let primary = -1;
  for (let i = 0; i < THEMES.length; i++) {
    if (names.has(THEMES[i])) {
      mask |= 1 << i;
      if (primary < 0) primary = i;
    }
  }
  if (primary < 0) continue;
  eligible++;

  const key = `${primary}:${band}`;
  let b = buckets.get(key);
  if (!b) buckets.set(key, (b = { seen: 0, rows: [] }));
  b.seen++;
  const row = [id, fen, moves, rating, mask];
  if (b.rows.length < PER_BUCKET) b.rows.push(row);
  else {
    const j = Math.floor(rand() * b.seen); // reservoir sampling
    if (j < PER_BUCKET) b.rows[j] = row;
  }
}

const puzzles = [...buckets.values()].flatMap((b) => b.rows).sort((a, b) => a[3] - b[3] || a[0].localeCompare(b[0]));
const out = { v: 1, source: 'Lichess puzzle database (CC0)', themes: THEMES, puzzles };
writeFileSync(new URL('../src/data/puzzleBank.json', import.meta.url), JSON.stringify(out));

const perTheme = THEMES.map((t, i) => `${t}:${puzzles.filter((p) => p[4] & (1 << i)).length}`).join(' ');
console.log(`read ${total.toLocaleString()} puzzles, ${eligible.toLocaleString()} eligible, kept ${puzzles.length}`);
console.log(perTheme);

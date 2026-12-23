// Builds bench/games.json from the CC0 Lichess database (player names removed).
// Usage: node bench/build-corpus.mjs lichess_db_standard_rated_2013-01.pgn.zst
import { readFileSync, writeFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';
import { Chess } from 'chess.js';

const text = zstdDecompressSync(readFileSync(process.argv[2])).toString('utf8');
const chunks = text.split(/\n\n(?=\[Event)/);
const tag = (g, n) => g.match(new RegExp(`\\[${n} "([^"]*)"\\]`))?.[1] ?? '';

// Fixed strata so ratings, lengths, openings and results all vary. First match in file order wins.
const elos = [[800, 1300], [1300, 1500], [1500, 1700], [1700, 1900], [1900, 2500]];
const lens = [[20, 44], [45, 69], [70, 79], [81, 109], [110, 200]];
const picked = [];
const usedEco = new Set();
function take(ok, id) {
  for (const g of chunks) {
    const we = +tag(g, 'WhiteElo'), be = +tag(g, 'BlackElo');
    if (!we || !be || Math.abs(we - be) > 300) continue;
    const eco = tag(g, 'ECO');
    if (usedEco.has(eco)) continue;
    const body = g.slice(g.lastIndexOf(']\n') + 2).trim();
    const plies = (body.match(/(?:^|\s)(?:O-O|[KQRBNa-h][^\s.{}]*\d)/g) ?? []).length;
    if (!ok((we + be) / 2, plies, tag(g, 'Result'), body)) continue;
    const ch = new Chess();
    try { ch.loadPgn(g); } catch { continue; }
    const n = ch.history().length;
    if (!ok((we + be) / 2, n, tag(g, 'Result'), body)) continue;
    usedEco.add(eco);
    const i = picked.length + 1;
    const pgn = `[Event "Bench ${id}"]\n[White "White${i}"]\n[Black "Black${i}"]\n[Result "${tag(g, 'Result')}"]\n[UTCDate "2013.01.${String((i % 28) + 1).padStart(2, '0')}"]\n[UTCTime "12:${String(i).padStart(2, '0')}:00"]\n[WhiteElo "${we}"]\n[BlackElo "${be}"]\n[ECO "${eco}"]\n[TimeControl "${tag(g, 'TimeControl')}"]\n\n${ch.history().map((s, k) => (k % 2 ? s : `${k / 2 + 1}. ${s}`)).join(' ')} ${tag(g, 'Result')}`;
    picked.push({ id, plies: n, eco, elo: Math.round((we + be) / 2), pgn });
    return;
  }
  throw new Error(`no game for ${id}`);
}
// The single-game benchmark: exactly 40 full moves, club level.
take((e, n) => e > 1550 && e < 1750 && n === 80, 'single-40-moves');
for (const [lo, hi] of elos) for (const [a, b] of lens) take((e, n) => e >= lo && e < hi && n >= a && n <= b, `e${lo}-l${a}`);
for (const r of ['1/2-1/2', '1-0', '0-1']) for (let k = 0; k < 5; k++) take((e, n, res) => res === r && n >= 40 && n <= 160 && e > 1200 + k * 180, `r${r[0]}${r[2]}-${k}`);
writeFileSync(new URL('./games.json', import.meta.url), JSON.stringify(picked, null, 1));
console.log(picked.length, picked.map((p) => `${p.eco}/${p.elo}/${p.plies}`).join(' '));

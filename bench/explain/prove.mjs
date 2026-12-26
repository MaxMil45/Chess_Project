// Works out the right answer for each test position without using any of the app's own code.
//   node bench/explain/prove.mjs <positions.json> <answers.json> [depth] [part/parts]
// Mates are proved by trying every legal defence. "No shorter mate" is proved by trying every legal attack.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const [, , inFile, outFile, depth = '20', part = '1/1'] = process.argv;
const [nth, parts] = part.split('/').map(Number);

const uci = (m) => m.from + m.to + (m.promotion ?? '');
const play = (fen, ...moves) => {
  const c = new Chess(fen);
  for (const m of moves) c.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
  return c;
};
const list = (c) => c.moves({ verbose: true }).map(uci);

// The internal move list is used only for speed; it holds the same legal moves as moves().
const memo = new Map();
const key = (c) => c.fen().split(' ').slice(0, 4).join(' ');

/** Can the side to move force mate within n of its own moves, against every defence? */
function forces(c, n) {
  if (n === 0) return false;
  const k = n > 1 ? `${n}|${key(c)}` : '';
  if (k && memo.has(k)) return memo.get(k);
  const moves = c._moves({ legal: true });
  let found = false;
  for (const m of moves) {
    c._makeMove(m);
    found = (n > 1 || c.isCheck()) && defenceFails(c, n - 1);
    c._undoMove();
    if (found) break;
  }
  if (k) memo.set(k, found);
  return found;
}

/** Is the side to move mated already, or mated within n more attacking moves whatever it plays? */
function defenceFails(c, n) {
  const moves = c._moves({ legal: true });
  if (moves.length === 0) return c.isCheck();
  if (n === 0) return false;
  for (const m of moves) {
    c._makeMove(m);
    const mated = forces(c, n);
    c._undoMove();
    if (!mated) return false;
  }
  return true;
}

/** Every first move that forces mate within n, each checked against all defences. */
const matingMoves = (fen, n) => list(new Chess(fen)).filter((m) => defenceFails(play(fen, m), n - 1));
/** Every legal answer to `check` after which there is no forced mate within n. */
const savingMoves = (fen, check, n) => {
  const after = play(fen, check);
  return list(after).filter((m) => !forces(play(after.fen(), m), n));
};

function startEngine() {
  const path = fileURLToPath(new URL('../../node_modules/stockfish/bin/stockfish-19-lite-single.js', import.meta.url));
  const p = spawn(process.execPath, [path], { stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '';
  let onLine = () => {};
  p.stdout.on('data', (d) => {
    buf += d;
    const lines = buf.split(/\r?\n/);
    buf = lines.pop();
    lines.forEach((l) => onLine(l));
  });
  return {
    analyse: (fen) =>
      new Promise((resolve) => {
        let last = null;
        onLine = (l) => {
          const s = l.match(/ score (cp|mate) (-?\d+)(?! (?:lower|upper)bound).* pv (.+)$/);
          if (s) last = { [s[1]]: Number(s[2]), line: s[3].trim().split(' ').slice(0, 10) };
          if (l.startsWith('bestmove')) resolve(last);
        };
        p.stdin.write(`ucinewgame\nposition fen ${fen}\ngo depth ${depth}\n`);
      }),
    stop: () => p.kill(),
  };
}

const NO_MATE_WITHIN = 2;
const engine = startEngine();
const out = [];
for (const p of JSON.parse(readFileSync(inFile, 'utf8')).filter((_, i) => i % parts === nth - 1)) {
  const t = Date.now();
  const before = p.fen;
  const after = play(before, p.played).fen();
  const a = { ...p, after };
  if (p.kind === 'allows-mate' || p.kind === 'misses-mate') {
    const from = p.kind === 'allows-mate' ? after : before;
    a.matingMoves = matingMoves(from, p.mateIn);
    a.noShorterMate = !forces(new Chess(from), p.mateIn - 1);
    a.proved = a.matingMoves.length > 0 && a.noShorterMate;
  }
  if (p.kind !== 'allows-mate') a.noMateForOpponentWithin = forces(new Chess(after), NO_MATE_WITHIN) ? 0 : NO_MATE_WITHIN;
  if (p.kind === 'control') a.noMissedMateWithin = forces(new Chess(before), NO_MATE_WITHIN) ? 0 : NO_MATE_WITHIN;
  if (p.kind === 'allows-mate') {
    a.alternativesThatAvoidMate = list(new Chess(before)).filter((m) => m !== p.played && !forces(play(before, m), Math.min(p.mateIn, 2)));
    a.alternativesCheckedTo = Math.min(p.mateIn, 2);
  }
  if (p.check) {
    a.legalAnswersToCheck = list(play(after, p.check));
    a.savingMoves = savingMoves(after, p.check, NO_MATE_WITHIN);
  }
  // Scores are from the side to move.
  a.engine = { depth: Number(depth), before: await engine.analyse(before), after: await engine.analyse(after) };
  out.push(a);
  console.log(p.id, p.kind, `${Date.now() - t}ms`, JSON.stringify({ proved: a.proved, first: a.matingMoves, saves: a.savingMoves, noMate: a.noMateForOpponentWithin, noMissed: a.noMissedMateWithin, before: a.engine.before, after: a.engine.after }));
}
engine.stop();
writeFileSync(outFile, '[\n' + out.map((a) => ' ' + JSON.stringify(a)).join(',\n') + '\n]\n');

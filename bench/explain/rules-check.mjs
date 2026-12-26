// Works out the facts behind rules-positions.json with chess.js and Stockfish, without the app's own code.
//   node bench/explain/rules-check.mjs <answers.json> [depth]
import { readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const [, , outFile, depth = '18'] = process.argv;
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const uci = (m) => m.from + m.to + (m.promotion ?? '');

/** Can the side to move force mate within n of its own moves? Every attack and every defence is tried. */
const forces = (c, n) =>
  c.moves({ verbose: true }).some((m) => {
    const after = new Chess(m.after);
    if (after.isCheckmate()) return true;
    return n > 1 && !after.isGameOver() && after.moves({ verbose: true }).every((d) => forces(new Chess(d.after), n - 1));
  });

/** One engine per call: at most two run at once. */
function analyse(fen) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [here('../../node_modules/stockfish/bin/stockfish-19-lite-single.js')], { stdio: ['pipe', 'pipe', 'ignore'] });
    let rest = '';
    let last = null;
    p.stdout.on('data', (d) => {
      const lines = (rest + d).split(/\r?\n/);
      rest = lines.pop();
      for (const l of lines) {
        const s = l.match(/ score (cp|mate) (-?\d+)(?! (?:lower|upper)bound).* pv (.+)$/);
        if (s) last = { [s[1]]: Number(s[2]), line: s[3].trim().split(' ').slice(0, 8) };
        if (l.startsWith('bestmove')) {
          p.kill();
          resolve(last);
        }
      }
    });
    p.stdin.write(`position fen ${fen}\ngo depth ${depth}\n`);
  });
}

async function facts(p) {
  const before = new Chess(p.fen);
  const wasCheck = before.inCheck();
  const side = before.turn();
  const m = before.move({ from: p.played.slice(0, 2), to: p.played.slice(2, 4), promotion: p.played[4] }); // throws if illegal
  const pieces = [...p.fen.split(' ')[0].toLowerCase()].filter((x) => 'nbrq'.includes(x)).reduce((n, x) => n + VALUE[x], 0);
  const f = {
    id: p.id, topic: p.topic, says: p.says, truth: p.truth, san: m.san, inCheckBefore: wasCheck,
    castling: [new Chess(p.fen).getCastlingRights(side), before.getCastlingRights(side)],
    pieceValueOnBoard: pieces, halfmoves: Number(before.fen().split(' ')[4]), checkmate: before.isCheckmate(),
  };
  if (p.piece) {
    f.captures = before.moves({ verbose: true }).filter((x) => x.to === p.piece).map((x) => ({
      san: x.san, matedWithinTwo: forces(new Chess(x.after), 2), uci: uci(x),
    }));
    for (const c of f.captures) c.engine = await analyse(new Chess(before.fen()).move(c.san).after);
  }
  // Scores are from the side to move.
  f.engine = { depth: Number(depth), before: await analyse(p.fen), after: before.isGameOver() ? null : await analyse(before.fen()) };
  return f;
}

const all = JSON.parse(readFileSync(here('rules-positions.json'), 'utf8'));
const out = [];
let next = 0;
const lane = async () => {
  while (next < all.length) {
    const i = next++;
    out[i] = await facts(all[i]);
  }
};
await Promise.all([lane(), lane()]);
writeFileSync(outFile, '[\n' + out.map((a) => ' ' + JSON.stringify(a)).join(',\n') + '\n]\n');
for (const a of out) {
  const s = (e) => (e ? `${JSON.stringify(e.cp ?? `M${e.mate}`)} ${e.line.slice(0, 5).join(' ')}` : '-');
  console.log(a.id, a.says, a.san, 'half', a.halfmoves, 'pcs', a.pieceValueOnBoard, a.checkmate ? '#' : '', JSON.stringify(a.castling.map((c) => (c.k ? 'K' : '') + (c.q ? 'Q' : ''))), '| before', s(a.engine.before), '| after', s(a.engine.after), a.captures ? a.captures.map((c) => `${c.san} mated2=${c.matedWithinTwo} ${s(c.engine)}`).join('; ') : '');
}

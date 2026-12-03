/**
 * Builds src/data/openingTree.json from the public-domain Lichess chess-openings dataset
 * (scripts/data/*.tsv, CC0): every named opening merged into ONE move tree (a DAG, so
 * transpositions share a node), with a local Stockfish 19 eval at EVERY position.
 *
 *   node scripts/build-opening-tree.mjs [depth=14]
 *
 * Output (compact arrays):
 *   nodes: [ evalCp(White POV), [[uci, childIdx], ...], nameIdx(-1 if unnamed) ]
 *   names: [ { e: eco, n: name, p: san pgn, l: plies, node, pe: eval of the position before the last move } ]
 */
import { Chess } from 'chess.js';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const require = createRequire(import.meta.url);
const enginePath = require('stockfish').findEngine('lite-single');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEPTH = Number(process.argv[2] ?? 14);
const WORKERS = Math.max(1, Math.min(8, os.cpus().length - 1));

const keyOf = (fen) => fen.split(' ').slice(0, 4).join(' ');

// ---- build the tree ------------------------------------------------------
const nodes = []; // { key, fen, c: Map<uci, idx>, name: -1 }
const byKey = new Map();
function getNode(fen) {
  const k = keyOf(fen);
  let i = byKey.get(k);
  if (i === undefined) {
    i = nodes.length;
    nodes.push({ key: k, fen, c: new Map(), name: -1, eval: 0 });
    byKey.set(k, i);
  }
  return i;
}
const rootIdx = getNode(new Chess().fen());

const names = [];
const pathsByName = [];
for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const rows = readFileSync(join(root, 'scripts', 'data', `${f}.tsv`), 'utf8').split(/\r?\n/).slice(1);
  for (const row of rows) {
    if (!row.trim()) continue;
    const [eco, name, pgn] = row.split('\t');
    const ch = new Chess();
    try { ch.loadPgn(pgn); } catch { console.warn('skip', eco, name); continue; }
    const hist = ch.history({ verbose: true });
    const replay = new Chess();
    let cur = rootIdx;
    const path = [rootIdx];
    for (const m of hist) {
      replay.move(m);
      const uci = `${m.from}${m.to}${m.promotion ?? ''}`;
      const child = getNode(replay.fen());
      nodes[cur].c.set(uci, child);
      cur = child;
      path.push(cur);
    }
    const nameIdx = names.length;
    names.push({ e: eco, n: name, p: pgn, l: hist.length, node: cur, pe: 0 });
    pathsByName.push(path);
    if (nodes[cur].name === -1) nodes[cur].name = nameIdx; // first (shortest-first order) name wins
  }
}
console.log(`${names.length} named openings -> ${nodes.length} unique positions (depth ${DEPTH}, ${WORKERS} engines)`);

// ---- engine pool ---------------------------------------------------------
function makeEngine() {
  const child = spawn(process.execPath, [enginePath], { stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '', handler = null;
  child.stdout.on('data', (c) => {
    buf += c.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); handler?.(line); }
  });
  const send = (s) => child.stdin.write(s + '\n');
  const waitFor = (pred) => new Promise((res) => { handler = (l) => { if (pred(l)) { handler = null; res(l); } }; });
  return {
    async init() { send('uci'); await waitFor((l) => l === 'uciok'); send('setoption name Hash value 16'); send('isready'); await waitFor((l) => l === 'readyok'); },
    async evalFen(fen) {
      const ch = new Chess(fen);
      if (ch.isCheckmate()) return ch.turn() === 'w' ? -3000 : 3000;
      if (ch.isGameOver()) return 0;
      const turn = fen.split(' ')[1];
      let cp = 0, mate = null;
      send(`position fen ${fen}`); send(`go depth ${DEPTH}`);
      await waitFor((l) => {
        const m = l.match(/score (cp|mate) (-?\d+)/);
        if (m && l.startsWith('info') && !/bound/.test(l)) { if (m[1] === 'cp') { cp = +m[2]; mate = null; } else mate = +m[2]; }
        return l.startsWith('bestmove');
      });
      let white = mate !== null ? (mate > 0 ? 3000 : -3000) : cp;
      return turn === 'b' ? -white : white;
    },
    quit() { send('quit'); },
  };
}

let next = 0, done = 0; const t0 = Date.now();
await Promise.all(Array.from({ length: WORKERS }, async () => {
  const eng = makeEngine(); await eng.init();
  while (true) {
    const i = next++; if (i >= nodes.length) break;
    nodes[i].eval = await eng.evalFen(nodes[i].fen);
    if (++done % 500 === 0) console.log(`  ${done}/${nodes.length} (${Math.round((Date.now() - t0) / 1000)}s)`);
  }
  eng.quit();
}));

// parent eval for each named line = eval of the position before its last move
names.forEach((n, i) => {
  const p = pathsByName[i];
  n.pe = nodes[p[Math.max(0, p.length - 2)]].eval;
});

const out = {
  depth: DEPTH,
  nodes: nodes.map((n) => [n.eval, [...n.c.entries()], n.name]),
  names,
};
writeFileSync(join(root, 'src', 'data', 'openingTree.json'), JSON.stringify(out));
console.log(`Wrote ${nodes.length} nodes, ${names.length} names in ${Math.round((Date.now() - t0) / 1000)}s`);

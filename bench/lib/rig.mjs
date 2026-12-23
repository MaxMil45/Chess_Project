// Runs the app's real analyzeGame() in Node against the same single-threaded WASM engine.
// Fixed-depth search on one thread does not depend on wall-clock time, so grades measured here are
// the grades the browser produces for the same sequence of searches.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const require = createRequire(import.meta.url);
const enginePath = require('stockfish').findEngine('lite-single');
globalThis.window ??= globalThis;

/** One engine process speaking UCI. analyze() mirrors StockfishController.analyze. */
export function createEngine({ hash = 32 } = {}) {
  const child = spawn(process.execPath, [enginePath], { stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '';
  let onLine = () => {};
  child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) onLine(l); } });
  const send = (s) => child.stdin.write(s + '\n');
  const until = (re) => new Promise((r) => { onLine = (l) => { if (re.test(l)) r(l); }; });
  let lastMulti = 1;
  const e = {
    log: [],
    send,
    async start() { let p = until(/^uciok/); send('uci'); await p; p = until(/^readyok/); send(`setoption name Hash value ${hash}`); send('isready'); await p; return e; },
    async clear() { e.log.push({ clear: true }); const p = until(/^readyok/); send('ucinewgame'); send('isready'); await p; },
    /** snapshots: also return the lines as they stood when each of these depths completed. */
    analyze({ fen, depth = 14, multipv = 3 }) {
      const turn = fen.split(' ')[1];
      if (multipv !== lastMulti) { send(`setoption name MultiPV value ${multipv}`); lastMulti = multipv; }
      const t0 = performance.now();
      return new Promise((res) => {
        const map = new Map(); const byDepth = {}; let nodes = 0;
        onLine = (l) => {
          if (l.startsWith('bestmove')) {
            const seen = new Set();
            const lines = [...map.values()].sort((a, b) => a.multipv - b.multipv).filter((x) => !seen.has(x.uciMove) && seen.add(x.uciMove));
            const ms = performance.now() - t0;
            e.log.push({ fen, depth, multipv, ms, nodes });
            const b = l.split(' ')[1];
            res({ bestMove: b === '(none)' ? null : b, lines, nodes, ms, byDepth });
            return;
          }
          if (!l.startsWith('info ')) return;
          const n = l.match(/\bnodes (\d+)/); if (n) nodes = +n[1];
          if (l.includes(' upperbound ') || l.includes(' lowerbound ')) return;
          const m = l.match(/\bdepth (\d+).*?\bmultipv (\d+).*?\bscore (cp|mate) (-?\d+).* pv (.+)$/);
          if (!m) return;
          const pv = m[5].split(' ');
          const ln = { multipv: +m[2], depth: +m[1], score: { type: m[3], value: turn === 'b' ? -m[4] : +m[4] }, pv, uciMove: pv[0] };
          map.set(ln.multipv, ln);
          byDepth[ln.depth] = { lines: [...map.values()].sort((a, b) => a.multipv - b.multipv), nodes };
        };
        send(`position fen ${fen}`);
        send(`go depth ${depth}`);
      });
    },
    quit() { send('quit'); child.kill(); },
  };
  return e;
}

/** Bundles src/features/review/analyzeGame.ts from `srcDir`, with the engine module replaced by globalThis.__engine. */
export async function loadGrader(srcDir) {
  srcDir = resolve(srcDir);
  const b = await rolldown({
    input: join(srcDir, 'features/review/analyzeGame.ts'),
    platform: 'node',
    logLevel: 'silent',
    transform: { define: { __STOCKFISH_VERSION__: '"bench"', 'import.meta.env.BASE_URL': '"/"', 'import.meta.env.PROD': 'true' } },
    plugins: [{
      name: 'bench',
      resolveId(id, from) {
        if (/engine\/(stockfishController|positionSearch)$/.test(id)) return `\0${id.split('/').pop()}`;
        if (id.endsWith('?url')) return `\0url:${resolve(from, '..', id.slice(0, -4))}`;
      },
      load(id) {
        if (id === '\0stockfishController') return 'export const stockfishEngine = { analyze: (r) => globalThis.__engine.analyze(r), stop() {} };';
        if (id === '\0positionSearch') return 'export const withEngine = (o, fn) => globalThis.__withEngine(o, fn);';
        if (id.startsWith('\0url:')) return { code: `export default ${JSON.stringify(pathToFileURL(id.slice(5)).href)};`, moduleType: 'js' };
      },
    }],
  });
  const dir = mkdtempSync(join(tmpdir(), 'kf-grader-'));
  await b.write({ dir, format: 'esm', entryFileNames: 'grader.mjs' });
  const real = globalThis.__realFetch ??= globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    if (!String(u).startsWith('file:')) return real(u, o);
    const buf = readFileSync(fileURLToPath(String(u)));
    return new Response(buf);
  };
  return import(pathToFileURL(join(dir, 'grader.mjs')).href);
}
export const loadGames = () => JSON.parse(readFileSync(new URL('../games.json', import.meta.url), 'utf8'));

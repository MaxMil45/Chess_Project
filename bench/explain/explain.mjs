// Sends each position through the app's own review: the real grader, explainer and coach card, with the
// engine file the app ships, at the app's standard depth. Writes what a player would read.
//   node bench/explain/explain.mjs <positions.json> <results.json> [part/parts]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const [, , inFile, outFile, part = '1/1'] = process.argv;
const [nth, parts] = part.split('/').map(Number);
const root = fileURLToPath(new URL('../..', import.meta.url));
const DEPTH = 12;

// The app fetches its opening tree; here it comes from disk.
globalThis.fetch = async (url) => {
  const file = root + decodeURIComponent(String(url).replace(/^.*?\/src\//, '/src/').split('?')[0]);
  return new Response(readFileSync(file));
};
// Nothing here runs in a browser. Bundling packages for one made two first runs trip over the same folder.
const noBundles = { name: 'no-bundles', configResolved: (c) => { for (const env of [c, ...Object.values(c.environments)]) env.optimizeDeps.include = []; } };
const vite = await createServer({
  root, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true }, plugins: [noBundles],
});
const load = (p) => vite.ssrLoadModule(p);
const { analyzeGame, parseGame } = await load('/src/features/review/analyzeGame.ts');
const { parseInfoLine, sortedLines, positionCommand } = await load('/src/engine/uci.ts');
const { ReviewCoachCard } = await load('/src/features/review/ReviewCoachCard.tsx');
const { explainConsequences } = await load('/src/analysis/consequences.ts');
const { loadOpeningTree } = await load('/src/data/openingTree.ts');
await loadOpeningTree();

const script = fileURLToPath(new URL('../../node_modules/stockfish/bin/stockfish-19-lite-single.js', import.meta.url));
if (!existsSync(script)) throw new Error('Run npm ci first.');
const engine = spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'ignore'] });
let onLine = () => {};
let rest = '';
engine.stdout.on('data', (d) => {
  const lines = (rest + d).split(/\r?\n/);
  rest = lines.pop();
  lines.forEach((l) => onLine(l));
});
const send = (s) => engine.stdin.write(`${s}\n`);
send('setoption name Hash value 32');
const search = (fen, depth, multipv, history) =>
  new Promise((resolve) => {
    const last = new Map();
    onLine = (l) => {
      const info = l.startsWith('info ') ? parseInfoLine(l, fen.split(' ')[1]) : null;
      if (info) last.set(info.multipv, info);
      if (l.startsWith('bestmove')) resolve(sortedLines(last));
    };
    send(`setoption name MultiPV value ${multipv}`);
    send(positionCommand(fen, history));
    send(`go depth ${depth}`);
  });
const withEngine = (_lease, work) => {
  send('ucinewgame');
  return work({ search, ready: async () => true });
};
const words = (html) =>
  html.replace(/<svg.*?<\/svg>/gs, '').replace(/<\/(p|li|div|h3)>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\n\s*\n+/g, '\n').trim();

const out = [];
for (const p of JSON.parse(readFileSync(inFile, 'utf8')).filter((_, i) => i % parts === nth - 1)) {
  const start = new Chess(p.fen);
  start.setHeader('Result', '*');
  start.move({ from: p.played.slice(0, 2), to: p.played.slice(2, 4), promotion: p.played[4] });
  const [move] = await analyzeGame(parseGame(start.pgn()), { depth: DEPTH, isCancelled: () => false, onProgress: () => {}, withEngine });
  const nothing = () => {};
  const card = words(renderToStaticMarkup(createElement(ReviewCoachCard, {
    activeMove: move, activeEval: move.evalAfter ?? null, bestPreview: null, canShowBest: true, showExplain: false,
    onToggleExplain: nothing, onToggleBest: nothing, onNext: nothing, canNext: false, userColor: move.color,
    onWatchRefutation: nothing, onWatchBestLine: nothing, onTryIt: nothing, onSavePuzzle: nothing, scanning: false, hasGame: true, isAtStart: false,
  }))).split('\n').filter((l) => !/^\s*(Explain|Best|Next|Why it fails|Best line)/.test(l));
  const told = explainConsequences({ fen: move.fenBefore, playedUci: move.uci, replyPv: move.replyPv, bestUci: move.bestMoveUci });
  out.push({
    id: p.id, played: move.san, classification: move.classification, sentence: move.reason ?? null, tags: move.tags,
    motif: move.tacticalMotif, continuation: told.line, marks: told.risks.map((r) => ({ text: r.text, arrows: r.arrows })),
    best: move.bestMoveSan, bestPv: move.bestPv, replyPv: move.replyPv, evalAfter: move.evalAfter, card,
  });
}
engine.kill();
await vite.close();
writeFileSync(outFile, '[\n' + out.map((a) => ' ' + JSON.stringify(a)).join(',\n') + '\n]\n');
process.exit(0);

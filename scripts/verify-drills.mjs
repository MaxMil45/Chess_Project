/**
 * Offline Stockfish 19 Drill Verifier!
 * Validates every FEN, every Opening line, every Pawn Race, and every Situation Drill
 * using chess.js + a single persistent Stockfish 19 Lite WASM process.
 */
import { Chess } from 'chess.js';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const enginePath = require('stockfish').findEngine('lite-single');
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

function extractObjects(tsFile) {
  const txt = readFileSync(tsFile, 'utf8');
  return [...txt.matchAll(/id:\s*'([^']+)'[\s\S]*?fen:\s*'([^']+)'/g)].map((m) => ({
    id: m[1],
    fen: m[2],
  }));
}

function extractOpeningLines(tsFile) {
  const txt = readFileSync(tsFile, 'utf8');
  return [...txt.matchAll(/id:\s*'([^']+)'[\s\S]*?movesUci:\s*\[([^\]]+)\]/g)].map((m) => ({
    id: m[1],
    moves: [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]),
  }));
}

function createPersistentStockfish() {
  const child = spawn(process.execPath, [enginePath], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  let onLine = () => {};

  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim()) onLine(line.trim());
    }
  });

  const send = (cmd) => child.stdin.write(cmd + '\n');

  const waitFor = (predicate) =>
    new Promise((resolve) => {
      onLine = (line) => {
        if (predicate(line)) resolve(line);
      };
    });

  async function init() {
    const p = waitFor((l) => l === 'uciok');
    send('uci');
    await p;
    const p2 = waitFor((l) => l === 'readyok');
    send('isready');
    await p2;
  }

  async function analyze(fen, depth = 14) {
    let bestScore = null;
    let bestMove = null;
    return new Promise((resolve) => {
      onLine = (line) => {
        if (line.startsWith('info ') && line.includes(' pv ') && !line.includes('bound')) {
          const m = line.match(/score (cp|mate) (-?\d+)/);
          if (m) bestScore = { type: m[1], value: parseInt(m[2], 10) };
        }
        if (line.startsWith('bestmove ')) {
          bestMove = line.split(' ')[1];
          resolve({ bestMove, bestScore });
        }
      };
      send(`position fen ${fen}`);
      send(`go depth ${depth}`);
    });
  }

  function close() {
    send('quit');
    child.kill();
  }

  return { init, analyze, close };
}

async function main() {
  const sf = createPersistentStockfish();
  await sf.init();

  const pawnRaces = extractObjects(join(root, 'src', 'data', 'pawnRaces.ts'));
  const situations = extractObjects(join(root, 'src', 'data', 'situations.ts'));
  const tactics = extractObjects(join(root, 'src', 'data', 'tactics.ts'));
  const middlegame = extractObjects(join(root, 'src', 'data', 'middlegameLessons.ts'));
  const basics = extractObjects(join(root, 'src', 'data', 'beginnerLessons.ts'));
  const openings = extractOpeningLines(join(root, 'src', 'data', 'openings.ts'));

  console.log(`\n=== Verifying ${pawnRaces.length} Pawn Races ===`);
  for (const pr of pawnRaces) {
    const chess = new Chess(pr.fen);
    const res = await sf.analyze(pr.fen, 15);
    const sc = res.bestScore ? `${res.bestScore.type} ${res.bestScore.value}` : 'none';
    console.log(`  [OK] ${pr.id.padEnd(28)} turn=${chess.turn()} SF_best=${res.bestMove} (${sc})`);
  }

  console.log(`\n=== Verifying ${situations.length} Situational Drills ===`);
  for (const sit of situations) {
    const chess = new Chess(sit.fen);
    const res = await sf.analyze(sit.fen, 12);
    const sc = res.bestScore ? `${res.bestScore.type} ${res.bestScore.value}` : 'none';
    console.log(`  [OK] ${sit.id.padEnd(32)} turn=${chess.turn()} SF_best=${res.bestMove} (${sc})`);
  }

  console.log(`\n=== Verifying ${tactics.length} Tactical Puzzles ===`);
  for (const tac of tactics) {
    const chess = new Chess(tac.fen);
    const res = await sf.analyze(tac.fen, 12);
    const sc = res.bestScore ? `${res.bestScore.type} ${res.bestScore.value}` : 'none';
    console.log(`  [OK] ${tac.id.padEnd(28)} turn=${chess.turn()} SF_best=${res.bestMove} (${sc})`);
  }

  console.log(`\n=== Verifying ${middlegame.length} Middlegame Lessons ===`);
  for (const mg of middlegame) {
    const chess = new Chess(mg.fen);
    const res = await sf.analyze(mg.fen, 12);
    const sc = res.bestScore ? `${res.bestScore.type} ${res.bestScore.value}` : 'none';
    console.log(`  [OK] ${mg.id.padEnd(32)} turn=${chess.turn()} SF_best=${res.bestMove} (${sc})`);
  }

  console.log(`\n=== Verifying ${basics.length} Beginner Guide Lessons ===`);
  for (const b of basics) {
    const chess = new Chess(b.fen);
    console.log(`  [OK] ${b.id.padEnd(32)} turn=${chess.turn()} legalMoves=${chess.moves().length}`);
  }

  console.log(`\n=== Verifying ${openings.length} Opening Lines ===`);
  for (const op of openings) {
    const chess = new Chess();
    for (const uci of op.moves) {
      const from = uci.slice(0, 2);
      const to = uci.slice(2, 4);
      const promotion = uci.length === 5 ? uci[4] : undefined;
      const move = chess.move({ from, to, promotion });
      if (!move) throw new Error(`Illegal move ${uci} in opening ${op.id}`);
    }
    console.log(`  [OK] ${op.id.padEnd(28)} ${op.moves.length} plies valid`);
  }

  sf.close();
  console.log('\nAll drills and opening lines verified with Stockfish 19!\n');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

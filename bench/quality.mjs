#!/usr/bin/env node
// Runs a grader over the whole corpus in Node and stores every graded move.
//   node bench/quality.mjs <srcDir> <out.json> [--order fwd|rev|shuffle] [--fresh] [--procs 6] [--engines 1]
// Games are split over processes; within a process the engine's hash carries over from game to game,
// exactly as in the app. --fresh starts a new engine for each game instead.
import { fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createEngine, loadGames, loadGrader } from './lib/rig.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
const [src, out] = args;
const order = opt('order', 'fwd'), fresh = args.includes('--fresh'), procs = +opt('procs', 6), depth = +opt('depth', 12);

if (process.env.KF_SHARD) {
  const k = +process.env.KF_SHARD;
  const g = await loadGrader(src);
  let list = loadGames().map((x, i) => ({ ...x, i }));
  if (order === 'rev') list.reverse();
  if (order === 'shuffle') list.sort((a, b) => ((a.i * 7919) % 41) - ((b.i * 7919) % 41));
  list = list.filter((_, n) => n % procs === k - 1);
  const width = +opt('engines', 1);
  let pool = [];
  const reset = async () => { pool.forEach((e) => e.quit()); pool = await Promise.all(Array.from({ length: width }, () => createEngine().start())); };
  await reset();
  for (const game of list) {
    if (fresh) await reset();
    pool.forEach((e) => (e.log.length = 0));
    globalThis.__engine = pool[0]; // the original grader talks to one engine directly
    const idle = [...pool], waiting = [];
    // Same contract as src/engine/positionSearch.ts: an engine of its own, starting from a clean slate.
    globalThis.__withEngine = async (_lease, fn) => {
      const e = idle.pop() ?? (await new Promise((r) => waiting.push(r)));
      await e.clear();
      try { return await fn({ ready: async () => true, search: async (fen, d, multipv) => (await e.analyze({ fen, depth: d, multipv })).lines }); }
      finally { const w = waiting.shift(); w ? w(e) : idle.push(e); }
    };
    const parsed = g.parseGame(game.pgn);
    const t0 = performance.now();
    const moves = await g.analyzeGame(parsed, { depth, baseSeconds: parsed.baseSeconds, isCancelled: () => false, onProgress() {}, engines: width });
    process.send({ id: game.id, i: game.i, ms: performance.now() - t0, moves, searches: pool.flatMap((e) => e.log.slice()) });
  }
  pool.forEach((e) => e.quit());
  process.exit(0);
}
const results = [];
await Promise.all(Array.from({ length: procs }, (_, k) => new Promise((res, rej) => {
  const c = fork(new URL(import.meta.url), args, { env: { ...process.env, KF_SHARD: String(k + 1) } });
  c.on('message', (m) => { results.push(m); process.stdout.write('.'); });
  c.on('exit', (code) => (code ? rej(new Error(`shard ${k} exited ${code}`)) : res()));
})));
results.sort((a, b) => a.i - b.i);
writeFileSync(out, JSON.stringify(results));
console.log(`\n${results.length} games -> ${out}, ${(results.reduce((t, r) => t + r.ms, 0) / 1000).toFixed(1)} s summed over games`);

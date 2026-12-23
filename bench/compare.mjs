#!/usr/bin/env node
// node bench/compare.mjs a.json b.json ... : pairwise disagreement between graded corpora.
import { readFileSync } from 'node:fs';
const acc = (d) => (d <= 0 ? 100 : Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * d) - 3.1669)));
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const SERIOUS = new Set(['mistake', 'blunder', 'miss']);
export function compare(A, B) {
  let n = 0, grade = 0, best = 0, serious = 0, tag = 0; const dAcc = [], dWin = [], signed = [];
  const byId = new Map(B.map((g) => [g.id, g]));
  for (const a of A) {
    const b = byId.get(a.id); if (!b) continue;
    a.moves.forEach((m, i) => {
      const o = b.moves[i]; n++;
      if (m.classification !== o.classification) grade++;
      if (m.bestMoveUci !== o.bestMoveUci) best++;
      if (SERIOUS.has(m.classification) !== SERIOUS.has(o.classification)) serious++;
      if ((m.tags ?? []).join() !== (o.tags ?? []).join()) tag++;
      dWin.push(Math.abs((m.winProbAfter ?? 0) - (o.winProbAfter ?? 0)));
    });
    for (const c of ['w', 'b']) {
      const f = (g) => avg(g.moves.filter((m) => m.color === c).map((m) => acc(m.accuracyDrop ?? 0)));
      dAcc.push(Math.abs(f(a) - f(b))); signed.push(f(b) - f(a));
    }
  }
  return { moves: n, 'grade %': (grade / n) * 100, 'serious flip %': (serious / n) * 100, 'best move %': (best / n) * 100, 'tags %': (tag / n) * 100, 'win% MAE': avg(dWin), 'accuracy MAE': avg(dAcc), 'accuracy max': Math.max(...dAcc), 'accuracy bias': avg(signed) };
}
if (import.meta.main ?? process.argv[1]?.endsWith('compare.mjs')) {
  const files = process.argv.slice(2);
  const data = files.map((f) => JSON.parse(readFileSync(f, 'utf8')));
  const rows = {};
  for (let i = 0; i < files.length; i++) for (let j = i + 1; j < files.length; j++) {
    const r = compare(data[i], data[j]);
    rows[`${files[i].split(/[\\/]/).pop()} vs ${files[j].split(/[\\/]/).pop()}`] = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, +v.toFixed(3)]));
  }
  console.table(rows);
}

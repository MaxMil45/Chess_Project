// R&D: work and simulated makespan of a graded corpus. node bench/an.mjs file...
import { readFileSync } from 'node:fs';
const span = (jobs, w) => { const t = Array(w).fill(0); for (const j of jobs) { let k = 0; for (let i = 1; i < w; i++) if (t[i] < t[k]) k = i; t[k] += j; } return Math.max(...t); };
const rows = {};
for (const f of process.argv.slice(2)) {
  const D = JSON.parse(readFileSync(f)); let nodes = 0, s8 = 0, s3 = 0, s12 = 0, max = 0, one = 0, all = [];
  for (const g of D) {
    const chunks = [0];
    for (const x of g.searches) { if (x.clear) { if (chunks.at(-1)) chunks.push(0); continue; } chunks[chunks.length - 1] += x.nodes; nodes += x.nodes; }
    all.push(...chunks);
    const L = [...chunks].sort((a, b) => b - a);
    s8 += span(chunks, 8); s12 += span(chunks, 12); s3 += span(chunks, 3); max += L[0]; if (g.i === 0) one = span(chunks, 8);
  }
  rows[f.split(/[\\/]/).pop()] = { 'Mnodes': +(nodes / 1e6).toFixed(0), 'game w3': +(s3 / 1e6).toFixed(0), 'game w8': +(s8 / 1e6).toFixed(0), 'w12': +(s12 / 1e6).toFixed(0), 'winf': +(max / 1e6).toFixed(0), 'batch w8': +(span(all, 8) / 1e6).toFixed(0), 'game0 w8': +(one / 1e6).toFixed(2) };
}
console.table(rows);

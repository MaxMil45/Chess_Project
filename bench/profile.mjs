#!/usr/bin/env node
// R&D: CPU profile of opening a reviewed game. node bench/profile.mjs <dist (unminified)>
import { readFileSync } from 'node:fs';
import { launch, sleep } from './lib/chrome.mjs';
import { serve } from './lib/server.mjs';
import { INPAGE } from './lib/inpage.mjs';
import { PROFILES } from './lib/profiles.mjs';
const profile = PROFILES.laptop, dir = process.argv[2];
const srv = await serve(dir, { ...profile }); const browser = await launch();
const rows = readFileSync(new URL('./results/raw/library.json', import.meta.url), 'utf8');
const mk = async (hash) => { const page = await browser.page(profile); await page.send('Page.addScriptToEvaluateOnNewDocument', { source: INPAGE }); await page.goto(`${srv.url}/${hash}`); return page; };
let page = await mk(''); await sleep(2500);
await page.eval(`new Promise((res) => { const o = indexedDB.open('KnightForgeChessDB'); o.onsuccess = () => { const d = o.result; const t = d.transaction('reviewedGames', 'readwrite'); for (const r of ${rows}) t.objectStore('reviewedGames').put(r); t.oncomplete = () => res(1); }; })`);
await page.close(); page = await mk('#review'); await sleep(2500);
await page.eval(`[...document.querySelectorAll('[role=tab]')].find((b)=>/^My games \\(20/.test(b.textContent.trim())).click()`); await sleep(1000);
await page.send('Profiler.enable'); await page.send('Profiler.setSamplingInterval', { interval: 100 }); await page.send('Profiler.start');
await page.eval(`performance.mark('a')`);
const [x, y] = await page.eval(`(__kf.arm('open', () => document.querySelector('section[aria-label="Game recap"]')), __kf.at([...document.querySelectorAll('button[aria-label^="Remove game"]')][0].previousElementSibling))`);
await page.click(x, y); console.log('ms', await page.waitFor('__kf.results.open')); 
const { profile: p } = await page.send('Profiler.stop');
const self = new Map(), total = new Map(), byId = new Map(p.nodes.map((n) => [n.id, n]));
const parent = new Map(); p.nodes.forEach((n) => (n.children ?? []).forEach((c) => parent.set(c, n.id)));
p.samples.forEach((id, i) => { const dt = p.timeDeltas[i] / 1000; const k = (n) => `${n.callFrame.functionName || '(anon)'}:${n.callFrame.lineNumber}`;
  self.set(k(byId.get(id)), (self.get(k(byId.get(id))) ?? 0) + dt); const seen = new Set(); for (let n = id; n; n = parent.get(n)) { const f = k(byId.get(n)); if (!seen.has(f)) { seen.add(f); total.set(f, (total.get(f) ?? 0) + dt); } } });
for (const [t, m] of [['self', self], ['total', total]]) console.log(t, [...m].sort((a, b) => b[1] - a[1]).slice(0, 45).map(([k, v]) => `${v.toFixed(1)} ${k}`).join(' | '));
await browser.close(); process.exit();

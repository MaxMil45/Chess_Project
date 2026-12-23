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
const ev=[]; browser.on((m)=>{ if(m.method==='Tracing.dataCollected') ev.push(...m.params.value); }); await browser.send('Tracing.start',{transferMode:'ReportEvents',traceConfig:{includedCategories:['devtools.timeline','blink','disabled-by-default-blink.debug','disabled-by-default-blink.debug.layout','devtools.timeline.stack','loading','cc','blink.debug.layout']}});
await page.eval(`performance.mark('a')`);
const [x, y] = await page.eval(`(__kf.arm('open', () => document.querySelector('section[aria-label="Game recap"]')), __kf.at([...document.querySelectorAll('button[aria-label^="Remove game"]')][0].previousElementSibling))`);
await page.click(x, y); console.log('ms', await page.waitFor('__kf.results.open')); 
const doneP = new Promise((r) => browser.on((m) => m.method === 'Tracing.tracingComplete' && r()));
await sleep(300); await browser.send('Tracing.end'); await doneP;
const agg = {}; for (const e of ev) if (e.dur) { const a = (agg[e.name] ??= { n: 0, ms: 0, max: 0 }); a.n++; a.ms += e.dur / 1000; a.max = Math.max(a.max, e.dur / 1000); }
console.table(Object.fromEntries(Object.entries(agg).sort((a, b) => b[1].ms - a[1].ms).slice(0, 40).map(([k, v]) => [k, { n: v.n, ms: +v.ms.toFixed(1), max: +v.max.toFixed(1) }])));
for (const e of ev) if (/^(UpdateLayoutTree|Layout)$/.test(e.name) && e.dur > 3000) console.log(e.name, e.dur / 1000, JSON.stringify(e.args).slice(0, 400));
const inv = {}; for (const e of ev) if (/Invalidat|ScheduleStyle/.test(e.name)) { const d = e.args.data ?? {}; const k = `${e.name} ${d.nodeName ?? ''} ${d.reason ?? ''} ${d.extraData ?? ''} ${d.changedClass ?? d.changedAttribute ?? d.changedPseudo ?? ''}`.slice(0, 150); inv[k] = (inv[k] ?? 0) + 1; }
console.log(Object.entries(inv).sort((a, b) => b[1] - a[1]).slice(0, 50).map(([k, v]) => v + ' ' + k).join('\n'));
await browser.close(); process.exit();

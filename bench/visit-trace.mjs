import { launch, sleep } from './lib/chrome.mjs'; import { serve } from './lib/server.mjs'; import { INPAGE } from './lib/inpage.mjs'; import { PROFILES } from './lib/profiles.mjs';
const profile = PROFILES[process.argv[3] ?? 'laptop']; const srv = await serve(process.argv[2], { ...profile }); const browser = await launch();
for (let k = 0; k < 3; k++) {
  const page = await browser.page(profile); await page.send('Page.addScriptToEvaluateOnNewDocument', { source: INPAGE });
  const ev = []; const off = browser.on((m) => { if (m.method === 'Tracing.dataCollected') ev.push(...m.params.value); });
  await browser.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'loading', 'blink.user_timing', 'v8'] } });
  await page.goto(`${srv.url}/`); const u = await page.waitFor('__kf.usableAt'); 
  const res = await page.eval(`JSON.stringify(performance.getEntriesByType('resource').filter(r=>r.startTime<${u}).map(r=>[r.name.split('/').pop(),Math.round(r.startTime),Math.round(r.responseStart),Math.round(r.responseEnd)]))`);
  const nav = await page.eval(`(()=>{const n=performance.getEntriesByType('navigation')[0]; return JSON.stringify([n.requestStart,n.responseStart,n.responseEnd,n.domInteractive].map(Math.round))})()`);
  await sleep(500); const d = new Promise((r) => browser.on((m) => m.method === 'Tracing.tracingComplete' && r())); await browser.send('Tracing.end'); await d;
  const s = ev.find((e) => e.name === 'navigationStart' && /127|localhost/.test(JSON.stringify(e.args)))?.ts ?? ev.filter((e) => e.name === 'navigationStart').pop().ts;
  console.log(k, 'usable', Math.round(u), 'nav', nav, res);
  const tid = ev.find((e) => e.name === 'ParseHTML')?.tid;
  console.log(ev.filter((e) => e.dur > 1200 && e.tid === tid && /^(EvaluateScript|FunctionCall|Layout|UpdateLayoutTree|ParseHTML|Paint|v8.compile|v8.evaluateModule|v8.compileModule|ParseAuthorStyleSheet|RunMicrotasks|Commit|PrePaint|MajorGC|MinorGC|FireAnimationFrame|TimerFire|FireIdleCallback)/.test(e.name) && e.ts - s > 0 && (e.ts - s) / 1000 < u + 40).sort((a, b) => a.ts - b.ts).map((e) => `${Math.round((e.ts - s) / 1000)}+${(e.dur / 1000).toFixed(0)} ${e.name} ${(e.args?.data?.url ?? e.args?.data?.styleSheetUrl ?? '').split('/').pop()}`).join(' | '));
  await sleep(1500); await page.close();
}
await browser.close(); process.exit();

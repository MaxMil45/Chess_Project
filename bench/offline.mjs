#!/usr/bin/env node
// Checks the service worker: works offline after one visit, and picks up a new build on the visit after next.
//   node bench/offline.mjs <old dist> <new dist>
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, sleep } from './lib/chrome.mjs';
import { serve } from './lib/server.mjs';
import { INPAGE } from './lib/inpage.mjs';
import { PROFILES } from './lib/profiles.mjs';
const [oldDist, newDist] = process.argv.slice(2);
const live = join(mkdtempSync(join(tmpdir(), 'kf-live-')), 'd');
const put = (d) => { rmSync(live, { recursive: true, force: true }); cpSync(d, live, { recursive: true }); };
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', name, info); };
put(oldDist);
let srv = await serve(live, { ...PROFILES.laptop });
const port = new URL(srv.url).port;
const browser = await launch();
const visit = async (hash = '', wait = 5000) => {
  const page = await browser.page(PROFILES.laptop); const errors = [];
  browser.on((m) => { if (m.sessionId === page.sessionId && m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text); });
  await page.send('Runtime.enable'); await page.send('Page.addScriptToEvaluateOnNewDocument', { source: INPAGE });
  await page.goto(`${srv.url}/${hash}`); await sleep(wait);
  const r = JSON.parse(await page.eval(`JSON.stringify({ html: document.documentElement.outerHTML.match(/assets\\/index-[^" ]+\\.js/)?.[0], text: document.querySelector('main')?.textContent.length ?? 0, crash: /Something went wrong|failed to load/i.test(document.body.textContent) })`));
  return { page, ...r, errors };
};
const { readFileSync } = await import('node:fs');
const main = (d) => readFileSync(join(d, 'index.html'), 'utf8').match(/assets\/index-[^" ]+\.js/)[0];
let v = await visit('', 9000); check('first visit', v.html === main(oldDist) && v.text > 100, v.html);
console.log('First visit (compressed body bytes):', srv.log.reduce((sum, r) => sum + r.bytes, 0));
console.log('Home usable (ms):', await v.page.eval('__kf.usableAt'));
await v.page.send('Network.clearBrowserCache'); // only the worker's cache should be needed for training
await v.page.close();
srv.close(); // offline
v = await visit('', 2500); check('offline: Home', v.html === main(oldDist) && v.text > 100, v.html);
for (const tab of ['Review', 'Openings', 'Train', 'Play', 'Stats', 'Settings']) {
  await v.page.eval(`document.querySelector('nav button[title="${tab}"]').click()`); await sleep(700);
  const content = await v.page.eval("document.querySelector('main').textContent");
  const ready = tab === 'Train' ? content.includes('Lichess puzzles')
    : tab === 'Openings' ? content.includes('Full Opening Library') : content.length > 60;
  check(`offline: ${tab}`, ready && !/went wrong|failed to load|could not load/i.test(content), content.slice(0, 160));
}
await v.page.close();
put(newDist);
srv = await serve(live, { ...PROFILES.laptop, port: Number(port) });
v = await visit('', 6000); check('after a deploy: first load still starts', v.text > 100 && !v.crash, v.html); await v.page.close();
await sleep(1000); // let Chrome release the last client and activate any waiting worker
v = await visit('', 4000); check('after a deploy: next load is the new build', v.html === main(newDist) && v.text > 100, v.html);
const keys = await v.page.eval('caches.keys()');
check('only the current static cache remains', keys.filter((k) => k.startsWith('knightforge-static-')).length === 1, keys);
await v.page.close();
await browser.close(); srv.close(); process.exit(failed ? 1 : 0);

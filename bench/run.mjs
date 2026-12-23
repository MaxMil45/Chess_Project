#!/usr/bin/env node
// KnightForge performance benchmark. See docs/PERFORMANCE.md.
//   node bench/run.mjs --build before=bench/baseline/dist --build after=dist
//        [--scenario review,open,...] [--profile laptop,phone] [--runs 5] [--out file.json]
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { launch, sleep } from './lib/chrome.mjs';
import { serve } from './lib/server.mjs';
import { INPAGE } from './lib/inpage.mjs';
import { PROFILES, cpuMeter, memoryMb, pin } from './lib/profiles.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
const builds = args.flatMap((a, i) => (a === '--build' ? [args[i + 1].split('=')] : []));
if (!builds.length) builds.push(['after', 'dist']);
const RUNS = Number(opt('runs', 5));
const games = JSON.parse(readFileSync(new URL('./games.json', import.meta.url), 'utf8'));
const RAW = new URL('./results/raw/', import.meta.url);
mkdirSync(RAW, { recursive: true });

const SF = JSON.parse(readFileSync(new URL('../node_modules/stockfish/package.json', import.meta.url), 'utf8')).version;
// The smallest page that still does what every page must: fetch HTML, fetch one script, paint, react to a click.
const EMPTY = '<!doctype html><title>empty</title><body><b style="font-size:40px">0</b><script type="module" src="/empty.js"></script>';
const EMPTY_JS = `const b=document.querySelector('b');let n=0;b.onclick=()=>{b.textContent=String(++n)};requestAnimationFrame(()=>{const c=new MessageChannel();c.port1.onmessage=()=>{window.__t=performance.now()};c.port2.postMessage(0)})`;
const GAME = games[0];
const BATCH = games.slice(1, 21);
const MIDGAME = 'r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N2N2/PP2BPPP/R1BQ1RK1 w - - 0 9';
const library = () => {
  const f = new URL('library.json', RAW);
  if (!existsSync(f)) throw new Error('Run the batch scenario on the baseline first: it writes the shared library fixture.');
  return JSON.parse(readFileSync(f, 'utf8'));
};

const chesscomMock = (list) => {
  const base = 'https://api.chess.com/pub/player/benchuser/games';
  const month = `${base}/2013/01`;
  const out = list.map((g, i) => {
    const t = (n) => g.pgn.match(new RegExp(`\\[${n} "([^"]*)"\\]`))?.[1];
    const r = t('Result');
    return { url: `https://www.chess.com/game/live/${1000 + i}`, pgn: g.pgn, rules: 'chess', rated: true, time_class: 'blitz', time_control: t('TimeControl'), end_time: 1357000000 + i * 3600,
      white: { username: i % 2 ? 'other' : 'benchuser', rating: +t('WhiteElo'), result: r === '1-0' ? 'win' : r === '0-1' ? 'resigned' : 'agreed' },
      black: { username: i % 2 ? 'benchuser' : 'other', rating: +t('BlackElo'), result: r === '0-1' ? 'win' : r === '1-0' ? 'resigned' : 'agreed' } };
  });
  return (url) => (url.endsWith('/archives') ? { archives: [month] } : url === month ? { games: out } : null);
};

async function open(browser, srv, profile, { hash = '', storage = {}, mock } = {}) {
  const page = await browser.page(profile);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `${INPAGE}; if (location.protocol==='https:') { const s=${JSON.stringify(storage)}; for (const k in s) if (localStorage.getItem(k)===null) localStorage.setItem(k, s[k]); }` });
  if (mock) {
    await page.send('Fetch.enable', { patterns: [{ urlPattern: 'https://api.chess.com/*' }] });
    browser.on((m) => {
      if (m.method !== 'Fetch.requestPaused' || m.sessionId !== page.sessionId) return;
      const body = mock(m.params.request.url);
      void page.send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: body ? 200 : 404, responseHeaders: [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(body ?? {})).toString('base64') });
    });
  }
  await page.goto(`${srv.url}/${hash}`);
  return page;
}
const clickOn = async (page, js) => {
  await page.waitFor(`Boolean(${js})`);
  const [x, y] = await page.eval(`__kf.at(${js})`);
  await page.click(x, y);
};
const measured = async (page, name, cond, js, type = 'click') => {
  await page.waitFor(`Boolean(${js})`);
  const [x, y] = await page.eval(`(__kf.arm(${JSON.stringify(name)}, () => ${cond}, '${type}'), __kf.at(${js}))`);
  await page.click(x, y);
  return page.waitFor(`__kf.results[${JSON.stringify(name)}]`);
};
/** Puts saved games into the app's own database, whatever schema version it has. */
const seed = async (page, rows) => {
  await page.waitFor('__kf.usableAt || document.querySelector("nav button")');
  await sleep(500);
  await page.eval(`new Promise((res, rej) => { const o = indexedDB.open('KnightForgeChessDB'); o.onsuccess = () => { const d = o.result; const t = d.transaction('reviewedGames', 'readwrite'); for (const r of ${JSON.stringify(rows)}) t.objectStore('reviewedGames').put(r); t.oncomplete = () => { d.close(); res(1); }; t.onerror = () => rej(t.error); }; o.onerror = () => rej(o.error); })`);
};
const readLibrary = (page) => page.eval(`new Promise((res) => { const o = indexedDB.open('KnightForgeChessDB'); o.onsuccess = () => { const d = o.result; const q = d.transaction('reviewedGames').objectStore('reviewedGames').getAll(); q.onsuccess = () => { d.close(); res(q.result); }; }; })`);
const openPgnPane = async (page, profile) => {
  if (profile.mobile) { await clickOn(page, `__kf.button('Games')`); await sleep(400); }
  await clickOn(page, `[...document.querySelectorAll('[role=tab]')].find((b)=>__kf.visible(b)&&b.textContent.trim()==='Paste PGN')`);
};
const pastePgn = (page, pgn) => page.eval(`(() => { const t=[...document.querySelectorAll('textarea')].find(__kf.visible); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t, ${JSON.stringify(pgn)}); t.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
const RECAP = `document.querySelector('section[aria-label="Game recap"]')`;

const scenarios = {
  // 1. Fresh profile, Review tab open and settled for 3 s, paste, click. Ends when the recap is painted.
  async review({ browser, srv, profile }) {
    const page = await open(browser, srv, profile, { hash: '#review' });
    await openPgnPane(page, profile);
    await pastePgn(page, GAME.pgn);
    await sleep(3000);
    const used = await cpuMeter(browser);
    await page.eval(`__kf.arm('firstGrade', () => document.querySelector('[data-graded]') || [...document.querySelectorAll('button')].some((b) => /^Stop \\((?!0\\/)/.test(b.textContent.trim())))`);
    const ms = await measured(page, 'review', RECAP, `__kf.button('Analyse this game')`);
    const cpu = await used();
    const firstGrade = await page.eval(`__kf.results.firstGrade ?? null`);
    return { ms, firstGradeMs: firstGrade, cpuSec: cpu, memMb: await memoryMb(browser) };
  },
  // 3. "Analyse my last 20 games" with Chess.com mocked. Ends at the "Analysed 20 new games" message.
  async batch({ browser, srv, profile, build }) {
    const page = await open(browser, srv, profile, { hash: '#review/progress', storage: { 'kf-chesscom-user': 'benchuser' }, mock: chesscomMock(BATCH) });
    await clickOn(page, `[...document.querySelectorAll('button')].find((b)=>__kf.visible(b)&&/Last\\s*20/.test(b.textContent))`);
    await sleep(3000);
    const used = await cpuMeter(browser);
    const ms = await measured(page, 'batch', `document.body.textContent.includes('Analysed 20 new games')`, `__kf.button('Analyse my last')`);
    const cpu = await used();
    const mem = await memoryMb(browser);
    const f = new URL('library.json', RAW);
    if (build === 'before' && !existsSync(f)) writeFileSync(f, JSON.stringify(await readLibrary(page)));
    return { ms, cpuSec: cpu, memMb: mem };
  },
  // 2. Library of 20 saved reviews: click one in "My games", ends when its recap is painted.
  async open({ browser, srv, profile }) {
    let page = await open(browser, srv, profile);
    await seed(page, library());
    await page.close();
    const out = [];
    for (let i = 0; i < 3; i++) {
      page = await open(browser, srv, profile, { hash: '#review' });
      if (profile.mobile) { await clickOn(page, `__kf.button('Games')`); await sleep(400); }
      await clickOn(page, `[...document.querySelectorAll('[role=tab]')].find((b)=>__kf.visible(b)&&/^My games \\(20/.test(b.textContent.trim()))`);
      await sleep(1500);
      out.push(await measured(page, 'open', RECAP, `[...document.querySelectorAll('button[aria-label^="Remove game"]')].filter(__kf.visible)[${i * 2}].previousElementSibling`));
      await page.close();
    }
    return { ms: median(out) };
  },
  // 4. Play tab, fixed non-book middlegame, engine lines switched on. "Useful" = depth 10 or more
  //    (the shallowest depth the app itself offers for grading). cold = switched on as soon as the page allows.
  async engine({ browser, srv, profile }) {
    const storage = { 'kf-playground-board': JSON.stringify({ startFen: MIDGAME, moves: [], cursor: 0 }) };
    const out = {};
    for (const mode of ['cold', 'warm']) {
      const page = await open(browser, srv, profile, { hash: '#playground', storage });
      const btn = `[...document.querySelectorAll('button[aria-pressed]')].find((b)=>__kf.visible(b)&&/^(On|Off)$/.test(b.textContent.trim()))`;
      await page.waitFor(`Boolean(${btn})`);
      if (mode === 'warm') await sleep(3000);
      const depth = (n) => `(()=>{const p=[...document.querySelectorAll('p')].find((p)=>/^Depth \\d+/.test(p.textContent)); return p && +p.textContent.slice(6) >= ${n};})()`;
      await page.eval(`(__kf.arm('any', () => ${depth(1)}), 1)`);
      out[mode === 'cold' ? 'coldMs' : 'ms'] = await measured(page, 'useful', depth(10), btn);
      out[mode === 'cold' ? 'coldAnyMs' : 'anyMs'] = await page.eval('__kf.results.any');
      // Also from the start of the page load: a page that is ready sooner can be clicked sooner, while the engine is still starting.
      if (mode === 'cold') out.coldFromLoadMs = await page.eval('__kf.results.usefulAt');
      await page.close();
    }
    return out;
  },
  // 5. Navigation start to the first frame where the Home screen's main action can be clicked.
  async visit({ browser, srv, profile }) {
    let page = await open(browser, srv, profile);
    srv.log.length = 0;
    const first = await page.waitFor('__kf.usableAt');
    await sleep(6000);
    const kb = Math.round(srv.log.reduce((s, r) => s + r.bytes, 0) / 1024);
    const fcp = await page.eval(`performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null`);
    await seed(page, library());
    await page.close();
    const reps = [], fcps = [];
    for (let i = 0; i < 3; i++) {
      page = await open(browser, srv, profile);
      reps.push(await page.waitFor('__kf.usableAt'));
      fcps.push(await page.eval(`new Promise(r=>setTimeout(()=>r(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null),300))`));
      await sleep(1000);
      await page.close();
    }
    return { ms: first, firstFcp: fcp, repeatMs: median(reps), repeatFcp: median(fcps), firstKb: kb };
  },
  // 6. Click each tab; ends when the new view has replaced the old one (loading spinner does not count).
  async tabs({ browser, srv, profile }) {
    let page = await open(browser, srv, profile);
    await seed(page, library());
    await page.close();
    page = await open(browser, srv, profile);
    await page.waitFor('__kf.usableAt');
    await sleep(3000);
    const out = {};
    for (const pass of ['first', 'again']) {
      for (const t of ['Openings', 'Train', 'Play', 'Review', 'Stats', 'Settings', 'Home']) {
        await page.eval(`(window.__prev = document.querySelector('main').firstElementChild, 1)`);
        out[`${pass}:${t}`] = await measured(page, 'tab', `(()=>{const m=document.querySelector('main'); const c=[...m.children].find((e)=>e.style.display!=='none'&&!e.hidden); const spin=c&&c.childElementCount===1&&c.firstElementChild.classList.contains('animate-spin'); return c && c!==window.__prev && !spin && c.textContent.length>20 && document.querySelector('nav [aria-current=page]')?.title==='${t}';})()`, `document.querySelector('nav button[title="${t}"]')`);
        await page.eval(`(window.__prev=null,1)`);
        await sleep(700);
      }
    }
    const med = (p) => median(Object.entries(out).filter(([k]) => k.startsWith(p)).map(([, v]) => v));
    return { ms: med('again'), firstMs: med('first'), detail: out };
  },
  // 7. Real mouse input on the Play board. seen = first frame in which the piece has visibly moved.
  async move({ browser, srv, profile }) {
    const page = await open(browser, srv, profile, { hash: '#playground' });
    await page.waitFor(`document.querySelector('cg-board piece')`);
    await sleep(2000);
    const at = (sq) => page.eval(`(()=>{const r=document.querySelector('cg-board').getBoundingClientRect(); const s=r.width/8; return [r.x+(${sq.charCodeAt(0) - 97}+.5)*s, r.y+(8-${sq[1]}+.5)*s];})()`);
    const seq = [['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3'], ['b8', 'c6'], ['f1', 'c4'], ['f8', 'c5'], ['c2', 'c3'], ['g8', 'f6'], ['d2', 'd3'], ['d7', 'd6']];
    const click = [], drag = [], settle = [];
    for (const [i, [a, b]] of seq.entries()) {
      const A = await at(a), B = await at(b);
      const isDrag = i % 2 === 1;
      await page.eval(`(()=>{ window.__mv=null; const el=[...document.querySelectorAll('cg-board piece')].find((p)=>p.cgKey==='${a}');
        const list=document.querySelectorAll('[data-ply],main button').length;
        addEventListener('${isDrag ? 'mouseup' : 'mousedown'}', ()=>0, {once:true,capture:true});
        const go=(e)=>{ if(${isDrag} ? false : Math.hypot(e.clientX-${B[0]},e.clientY-${B[1]})>5) return; removeEventListener('${isDrag ? 'mouseup' : 'mousedown'}',go,true); const t0=e.timeStamp; const r0=el.getBoundingClientRect(); const res={};
          const isAt=()=>{const p=[...document.querySelectorAll('cg-board piece')].find((p)=>p.cgKey==='${b}'&&!p.classList.contains('ghost')); return p;};
          const tick=()=>{ const p=isAt(); const c=new MessageChannel(); const r=p&&p.getBoundingClientRect(); const moved=p&&(${isDrag}||Math.hypot(r.x-r0.x,r.y-r0.y)>1); const there=p&&Math.hypot(r.x+r.width/2-${B[0]},r.y+r.height/2-${B[1]})<1.5;
            c.port1.onmessage=()=>{const t=performance.now()-t0; if(moved&&!res.seen) res.seen=t; if(there&&!res.there) {res.there=t;} if(res.there) window.__mv=res; else requestAnimationFrame(tick);}; c.port2.postMessage(0); };
          requestAnimationFrame(tick); };
        addEventListener('${isDrag ? 'mouseup' : 'mousedown'}', go, true); return 1; })()`);
      if (isDrag) {
        await page.mouse('mouseMoved', ...A); await page.mouse('mousePressed', ...A);
        for (let k = 1; k <= 6; k++) { await page.mouse('mouseMoved', A[0] + ((B[0] - A[0]) * k) / 6, A[1] + ((B[1] - A[1]) * k) / 6); await sleep(20); }
        await sleep(60);
        await page.mouse('mouseReleased', ...B);
      } else { await page.click(...A); await sleep(150); await page.click(...B); }
      const r = await page.waitFor('window.__mv', 10_000);
      (isDrag ? drag : click).push(r.seen); if (!isDrag) settle.push(r.there);
      await sleep(400);
    }
    return { ms: median(click), dragMs: median(drag), arrivedMs: median(settle) };
  },
  // 8. CPU time of every Chrome process over 10 idle seconds, as % of one core.
  async idle({ browser, srv, profile }) {
    const out = {};
    let page = await open(browser, srv, profile);
    await seed(page, library());
    await page.close();
    await sleep(25_000); // Chrome's own start-up work must not be charged to the app
    for (const [name, hash] of [['blank', 'empty.html'], ['home', ''], ['review', '#review'], ['play', '#playground']]) {
      page = await open(browser, srv, profile, { hash });
      if (name === 'review') {
        if (profile.mobile) { await clickOn(page, `__kf.button('Games')`); await sleep(400); }
        await clickOn(page, `[...document.querySelectorAll('[role=tab]')].find((b)=>__kf.visible(b)&&/^My games \\(20/.test(b.textContent.trim()))`);
        await measured(page, 'open', RECAP, `[...document.querySelectorAll('button[aria-label^="Remove game"]')].filter(__kf.visible)[0].previousElementSibling`);
      }
      await sleep(8000);
      const used = await cpuMeter(browser); const t = performance.now();
      await sleep(10_000);
      out[name] = ((await used()) / ((performance.now() - t) / 1000)) * 100;
      out[`${name}Mem`] = await memoryMb(browser);
      await page.close();
    }
    return { ms: (out.home + out.review + out.play) / 3, ...out };
  },
  // The cost with none of our code: an empty page, one DOM change per click, and the bare engine.
  async floor({ browser, srv, profile }) {
    const out = {};
    let page = await open(browser, srv, profile, { hash: 'empty.html' });
    await page.waitFor(`performance.getEntriesByName('first-contentful-paint')[0]`);
    out.emptyFirst = await page.waitFor('window.__t');
    await page.close();
    const reps = [];
    for (let i = 0; i < 3; i++) { page = await open(browser, srv, profile, { hash: 'empty.html' }); reps.push(await page.waitFor('window.__t')); await sleep(300); await page.close(); }
    out.emptyRepeat = median(reps);
    // A repeat visit served from the service worker needs no network, so its floor is the page without latency.
    const { rttMs } = srv.net; srv.net.rttMs = 0; reps.length = 0;
    for (let i = 0; i < 5; i++) { page = await open(browser, srv, profile, { hash: 'empty.html' }); reps.push(await page.waitFor('window.__t')); await sleep(300); await page.close(); }
    out.emptyNoNetwork = median(reps); srv.net.rttMs = rttMs;
    page = await open(browser, srv, profile, { hash: 'empty.html' });
    await page.waitFor('window.__t'); await sleep(500);
    const taps = [];
    for (let i = 0; i < 10; i++) { taps.push(await measured(page, 'tap', `document.querySelector('b').textContent==='${i + 1}'`, `document.querySelector('b')`)); await sleep(150 + i * 7); }
    out.click = median(taps);
    const bare = (mode) => page.eval(`(async()=>{ const v=${JSON.stringify(srv.engine)}; const mk=()=>{const w=new Worker(v); let cb; w.onmessage=(e)=>cb&&cb(String(e.data)); const go=(cmds,re)=>new Promise(r=>{const lines=[];cb=(l)=>{lines.push(l); if(re.test(l)) r(lines);}; cmds.forEach(c=>w.postMessage(c));}); return {w,go};};
      const t0=performance.now(); const e=mk(); await e.go(['uci'],/^uciok/); await e.go(['setoption name Hash value 32','isready'],/^readyok/); const boot=performance.now()-t0;
      await e.go(['setoption name MultiPV value 3','isready'],/^readyok/);
      const t1=performance.now(); await e.go(['position fen ${MIDGAME}','go depth 18'],/ depth 10 .*multipv 3 /); const d10=performance.now()-t1; e.w.terminate(); return {boot,d10}; })()`);
    Object.assign(out, await bare());
    const list = new URL('searches.json', RAW);
    if (existsSync(list) && args.includes('--engine-floor')) {
      const searches = JSON.parse(readFileSync(list, 'utf8'));
      for (const n of [1, 2, 4, 6, 8, 10, 12, 14, 16, 20]) {
        if (profile.cores && n > profile.cores * 2) continue;
        // n copies of the engine each replay the same searches: throughput = n * work / wall time.
        const r = await page.eval(`(async()=>{ const v=${JSON.stringify(srv.engine)}; const S=${JSON.stringify(searches)};
          const mk=async()=>{const w=new Worker(v); let cb; w.onmessage=(e)=>cb&&cb(String(e.data)); const go=(cmds,re)=>new Promise(r=>{cb=(l)=>{if(re.test(l)) r();}; cmds.forEach(c=>w.postMessage(c));}); await go(['uci'],/^uciok/); await go(['setoption name Hash value 32','setoption name MultiPV value 2','isready'],/^readyok/); return {w,go};};
          const es=await Promise.all(Array.from({length:${n}},mk)); const t=performance.now();
          await Promise.all(es.map(async(e)=>{ for(const s of S) await e.go(['position fen '+s.fen,'go depth '+s.depth],/^bestmove/); })); const ms=performance.now()-t; es.forEach(e=>e.w.terminate()); return ms; })()`);
        out[`engines${n}`] = r;
        console.log(profile.name, n, 'engines', Math.round(r), 'ms, throughput x', (n * out.engines1 / r).toFixed(2));
      }
    }
    await page.close();
    return out;
  },
};

export const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

const outFile = opt('out', `bench/results/raw/run-${Date.now()}.json`);
const all = [];
for (const pname of opt('profile', 'laptop,phone').split(',')) {
  const profile = PROFILES[pname];
  for (const sname of opt('scenario', Object.keys(scenarios).filter((k) => k !== 'floor').join(',')).split(',')) {
    for (let run = 0; run < RUNS; run++) {
      // Alternate which build goes first so heat and background load do not favour one.
      for (const [build, dir] of run % 2 ? [...builds].reverse() : builds) {
        const srv = await serve(dir, { ...profile, extra: { '/empty.html': EMPTY, '/empty.js': EMPTY_JS } });
        srv.engine = `/stockfish/${SF}/stockfish-19-lite-single.js`;
        const browser = await launch();
        try {
          pin(browser, profile.affinity);
          const r = await scenarios[sname]({ browser, srv, profile, build });
          all.push({ profile: pname, scenario: sname, build, run, ...r });
          console.log(pname, sname, build, run, JSON.stringify(r, (k, v) => (k === 'detail' ? undefined : typeof v === 'number' ? +v.toFixed(1) : v)));
        } catch (e) { console.error(pname, sname, build, run, 'FAILED', e.message); process.exitCode = 1; all.push({ profile: pname, scenario: sname, build, run, error: e.message }); }
        await browser.close();
        srv.close();
        writeFileSync(outFile, JSON.stringify(all, null, 1));
      }
    }
  }
}
console.log('\nmedian [min..max]');
const groups = Map.groupBy(all.filter((r) => !r.error), (r) => `${r.profile} ${r.scenario} ${r.build}`);
for (const [k, rows] of groups) {
  const keys = Object.keys(rows[0]).filter((x) => typeof rows[0][x] === 'number' && x !== 'run');
  console.log(k.padEnd(26), keys.map((x) => { const v = rows.map((r) => r[x]).filter((n) => n !== null); return `${x} ${median(v).toFixed(1)} [${Math.min(...v).toFixed(1)}..${Math.max(...v).toFixed(1)}]`; }).join('  '));
}
process.exit();

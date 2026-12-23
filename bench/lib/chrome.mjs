// Minimal Chrome DevTools Protocol client. No dependencies: Node 22+ has WebSocket built in.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ profileDir } = {}) {
  if (!CHROME) throw new Error('Chrome not found. Set CHROME_PATH.');
  const own = !profileDir;
  profileDir ??= mkdtempSync(join(tmpdir(), 'kf-chrome-'));
  const proc = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, `--ignore-certificate-errors-spki-list=${globalThis.__kfSpki ?? ''}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-component-update', '--disable-sync',
    '--disable-background-networking', '--disable-default-apps', '--mute-audio', '--window-size=1366,768', 'about:blank',
  ], { stdio: 'ignore' });
  const portFile = join(profileDir, 'DevToolsActivePort');
  for (let i = 0; i < 200 && !(existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n')); i++) await sleep(50);
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p?.reject(new Error(`${p.method}: ${m.error.message}`)); else p?.resolve(m.result);
    } else for (const l of listeners) l(m);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject, method });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const browser = {
    pid: proc.pid,
    profileDir,
    send,
    on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    async close() {
      await send('Browser.close').catch(() => {});
      await new Promise((r) => { if (proc.exitCode !== null) r(); else { proc.once('exit', r); setTimeout(() => { proc.kill(); r(); }, 5000); } });
      await sleep(150);
      if (own) try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* temp dir */ }
    },
    async page(profile) { return openPage(browser, profile); },
  };
  return browser;
}

async function openPage(browser, profile) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p) => browser.send(m, p, sessionId);
  const workers = [];
  const off = browser.on(async (m) => {
    if (m.method !== 'Target.attachedToTarget' || m.sessionId !== sessionId) return;
    const s = m.params.sessionId;
    workers.push({ s, type: m.params.targetInfo.type });
    if (profile.workerCpu > 1) await browser.send('Emulation.setCPUThrottlingRate', { rate: profile.workerCpu }, s).catch((e) => { page.workerThrottleError = e.message; });
    await browser.send('Runtime.runIfWaitingForDebugger', {}, s).catch(() => {});
  });
  const page = {
    send, sessionId, targetId, workers,
    async goto(url) { await send('Page.navigate', { url }); },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    async waitFor(expression, timeout = 3_600_000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        try { const v = await page.eval(expression); if (v) return v; } catch { /* navigating */ }
        await sleep(25);
      }
      throw new Error(`Timed out: ${expression}`);
    },
    async mouse(type, x, y) {
      await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
    },
    async click(x, y) { await page.mouse('mouseMoved', x, y); await page.mouse('mousePressed', x, y); await page.mouse('mouseReleased', x, y); },
    async close() { off(); await browser.send('Target.closeTarget', { targetId }).catch(() => {}); },
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: profile.workerCpu > 1, flatten: true });
  if (profile.width) await send('Emulation.setDeviceMetricsOverride', { width: profile.width, height: profile.height, deviceScaleFactor: profile.dpr ?? 1, mobile: Boolean(profile.mobile) });
  if (profile.cpu > 1) await send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
  if (profile.cores) await send('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: profile.cores });
  return page;
}

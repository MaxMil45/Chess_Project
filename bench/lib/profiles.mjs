// Fixed before the first measurement. Do not tune these to a result.
import { execFileSync } from 'node:child_process';

export const PROFILES = {
  // The machine as it is: a normal laptop on home broadband.
  laptop: { name: 'laptop', width: 1366, height: 768, cpu: 1, rttMs: 30, mbps: 50 },
  // Chrome's CPU throttle slows only the main thread, never Web Workers, so on its own it would leave
  // the engine at full laptop speed. The whole browser is therefore also pinned to 4 slow cores.
  phone: { name: 'phone', width: 390, height: 844, mobile: true, dpr: 2, cpu: 2.5, cores: 4, rttMs: 100, mbps: 10, affinity: 0xf000 },
};

const ps = (cmd) => execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).trim();

/** Pins every process of this Chrome (children started later inherit it). Windows only. */
export function pin(browser, mask) {
  if (!mask) return true;
  if (process.platform !== 'win32') { console.warn('phone profile: core pinning needs Windows; the engine will run at full speed'); return false; }
  const dir = browser.profileDir.replace(/\\/g, '/').split('/').pop();
  ps(`Get-CimInstance Win32_Process -Filter "name='chrome.exe' or name='msedge.exe'" | ? { $_.CommandLine -like '*${dir}*' } | % { try { (Get-Process -Id $_.ProcessId).ProcessorAffinity = ${mask} } catch {} }`);
  return true;
}

/** Private memory of all processes of this Chrome, in MB. */
export async function memoryMb(browser) {
  if (process.platform !== 'win32') return null;
  const { processInfo } = await browser.send('SystemInfo.getProcessInfo');
  const n = ps(`(Get-Process -Id ${processInfo.map((p) => p.id).join(',')} -ErrorAction SilentlyContinue | Measure-Object PrivateMemorySize64 -Sum).Sum`);
  return Math.round(Number(n) / 1048576);
}

/** Starts a CPU meter. Calling the result gives seconds used since; processes that exited meanwhile are ignored. */
export async function cpuMeter(browser) {
  const read = async () => new Map((await browser.send('SystemInfo.getProcessInfo')).processInfo.map((p) => [p.id, p.cpuTime]));
  const start = await read();
  return async () => {
    let used = 0;
    for (const [id, t] of await read()) used += t - (start.get(id) ?? 0);
    return used;
  };
}

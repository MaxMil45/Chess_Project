// Runs in the page before the app. Times are taken inside the page, from the real input event's own
// timestamp to the frame after the condition became true, so harness overhead is not counted.
export const INPAGE = `(() => {
  const kf = (window.__kf = {});
  const painted = () => new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => r(performance.now()); c.port2.postMessage(0); }));
  kf.painted = painted;
  kf.when = (cond) => new Promise((resolve) => {
    const check = () => { let ok = false; try { ok = cond(); } catch {} if (ok) { mo.disconnect(); painted().then(resolve); return true; } return false; };
    const mo = new MutationObserver(check);
    if (!check()) mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  // arm(name, cond, type): measures from the next real input event of that type to cond painted.
  kf.results = {};
  kf.arm = (name, cond, type = 'click') => {
    delete kf.results[name];
    window.addEventListener(type, (e) => { const t0 = e.timeStamp; kf.when(cond).then((t1) => { kf.results[name] = t1 - t0; kf.results[name + 'At'] = t1; }); }, { capture: true, once: true });
  };
  kf.visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  kf.button = (text) => [...document.querySelectorAll('button')].find((b) => kf.visible(b) && (b.textContent.trim().startsWith(text) || b.title === text));
  kf.at = (el) => { el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  kf.usable = () => { const m = document.querySelector('main'); if (!m) return false; const h = document.querySelector('#start-title') ?? m.querySelector('section[aria-label="What to do next"] button'); return kf.visible(h); };
  if (location.protocol === 'https:') kf.when(kf.usable).then((t) => { kf.usableAt = t; });
})();`;

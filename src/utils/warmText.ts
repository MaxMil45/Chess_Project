/**
 * Lays out short samples of text off screen, one per idle moment. The first use of a font at a new size
 * or weight, or of a symbol that needs a fallback font, costs several milliseconds each. Paid while the
 * page is idle, the first screen that shows them does not have to wait. Returns a function that stops it.
 */
export function warmText(samples: { className: string; text: string }[]): () => void {
  if (!window.requestIdleCallback) return () => {};
  let id = 0;
  const next = (i: number) => {
    if (i >= samples.length) return;
    id = window.requestIdleCallback(() => {
      const el = document.createElement('div');
      el.className = samples[i].className;
      el.textContent = samples[i].text;
      el.setAttribute('aria-hidden', 'true');
      el.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;contain:content';
      document.body.append(el);
      void el.offsetWidth;
      el.remove();
      next(i + 1);
    });
  };
  next(0);
  return () => window.cancelIdleCallback(id);
}

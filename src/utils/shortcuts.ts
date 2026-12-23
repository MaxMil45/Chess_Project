/**
 * True when a page-wide keyboard shortcut should stay out of the way: someone is typing, using the
 * board or a slider with the keyboard, pressing a focused button, or another handler took the key.
 */
export function shortcutBlocked(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return true;
  const el = e.target instanceof Element ? e.target : null;
  if (!el) return false;
  if (el.closest('input, textarea, select, [contenteditable="true"]')) return true;
  if (el.closest('[aria-roledescription="chess board"], [role="slider"]')) return true;
  return (e.key === ' ' || e.key === 'Enter') && !!el.closest('button, a, summary');
}

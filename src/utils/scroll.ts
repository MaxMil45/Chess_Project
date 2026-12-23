/**
 * Scrolls `list` just enough to show `row`. Unlike scrollIntoView it never moves the page itself,
 * which on phones would drag the board off the screen.
 */
export function keepRowInView(list: HTMLElement | null | undefined, row: HTMLElement | null) {
  if (!list || !row) return;
  const box = list.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  if (r.top < box.top) list.scrollTop -= box.top - r.top;
  else if (r.bottom > box.bottom) list.scrollTop += r.bottom - box.bottom;
}

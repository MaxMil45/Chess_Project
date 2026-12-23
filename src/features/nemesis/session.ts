import type { MistakeTag, NemesisCard } from '../../types/chess';

export const isDue = (card: NemesisCard, now = Date.now()) => card.dueAt <= now;

/** The next card to practise: due cards first in due order, never the one just finished. */
export function nextDueCard(
  cards: NemesisCard[],
  justDoneId: string | null,
  tag: MistakeTag | null = null,
  now = Date.now()
): NemesisCard | null {
  const pool = cards
    .filter((c) => c.id !== justDoneId && isDue(c, now) && (!tag || c.tags?.includes(tag)))
    .sort((a, b) => a.dueAt - b.dueAt);
  return pool[0] ?? null;
}

/** When the earliest card comes back, or null if nothing is scheduled. */
export function nextReviewAt(cards: NemesisCard[], now = Date.now()): number | null {
  const later = cards.map((c) => c.dueAt).filter((t) => t > now);
  return later.length ? Math.min(...later) : null;
}

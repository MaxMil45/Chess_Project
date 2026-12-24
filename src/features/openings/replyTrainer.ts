/**
 * Progress for single opening positions ("they just played X, what do you play?"): spaced repetition,
 * your own move choices, and the shape of the repertoire tree. What the moves are comes from trainerPrep.ts.
 */
import type { Color, ReplyCardRow, ReplyDeckRef } from '../../types/chess';
import { getCards, getChoices, putCard, putChoice } from './replyStore';

export interface RepEdge {
  uci: string;
  san: string;
  child: RepNode | null;
}

export interface RepNode {
  /** Position key (FEN without move counters) so transpositions share progress. */
  key: string;
  /** True when it is YOUR move here. */
  mine: boolean;
  /** Mine: exactly one edge (your move). Theirs: each reply you are prepared for. */
  edges: RepEdge[];
  /** Mine only: other sound book moves you could play instead. */
  alternatives: { uci: string }[];
}

export const fenKey = (fen: string): string => fen.split(' ').slice(0, 4).join(' ');
export const cardKey = (color: Color, fen: string) => `${color}|${fenKey(fen)}`;

export function moveLabel(ucisBefore: string[], san: string): string {
  const moveNo = Math.floor(ucisBefore.length / 2) + 1;
  return ucisBefore.length % 2 === 0 ? `${moveNo}.${san}` : `${moveNo}...${san}`;
}

// ───────────────────────── choices (moves you prefer over ours) ─────────────────────────

export function loadChoices(): Record<string, string> {
  return getChoices();
}

export function saveChoice(color: Color, fen: string, uci: string | null): Record<string, string> {
  return putChoice(cardKey(color, fen), uci);
}

// ───────────────────────── spaced repetition ─────────────────────────

export type CardRecord = ReplyCardRow;

const DAY_MS = 24 * 60 * 60 * 1000;
const BOX_DAYS = [0, 1, 3, 7, 14, 30];

export function loadCardProgress(): Record<string, CardRecord> {
  return getCards();
}

/**
 * Leitner boxes: right from memory moves up a box, a miss or a hint drops back to box 0 (due now).
 * Repeating a position before it is due keeps its box, so "known" takes two different days.
 */
export function recordCardResult(id: string, fromMemory: boolean, deck?: ReplyDeckRef, now = Date.now()): Record<string, CardRecord> {
  const prev = getCards()[id];
  const early = fromMemory && !!prev && prev.due > now;
  const box = !fromMemory ? 0 : early ? prev.box : Math.min(BOX_DAYS.length - 1, (prev?.box ?? 0) + 1);
  return putCard({
    id,
    box,
    due: early ? prev.due : now + BOX_DAYS[box] * DAY_MS,
    seen: (prev?.seen ?? 0) + 1,
    right: (prev?.right ?? 0) + (fromMemory ? 1 : 0),
    lastWrong: !fromMemory,
    last: now,
    deck: deck ?? prev?.deck,
  });
}

/** Puts positions back into today's practice, e.g. the ones you got wrong in real games. Past results are kept. */
export function scheduleCards(ids: string[], deck: ReplyDeckRef): Record<string, CardRecord> {
  const now = Date.now();
  for (const id of new Set(ids)) {
    const prev = getCards()[id];
    putCard({
      id,
      box: 0,
      due: now,
      seen: prev?.seen ?? 0,
      right: prev?.right ?? 0,
      lastWrong: true,
      last: prev?.last ?? now,
      deck: prev?.deck ?? deck,
    });
  }
  return getCards();
}

export type CardStatus = 'new' | 'learning' | 'known' | 'review';

export function cardStatus(rec: CardRecord | undefined, now = Date.now()): CardStatus {
  if (!rec || rec.seen === 0) return 'new';
  if (rec.box >= 1 && rec.due <= now) return 'review';
  return rec.box >= 2 ? 'known' : 'learning';
}

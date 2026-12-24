/**
 * Persistence for the opening trainer. Progress lives in Dexie (so it is included in the backup/export);
 * a small in-memory cache keeps the trainer's code synchronous. Call `initReplyStore()` before reading.
 */
import { db } from '../../db/database';
import type { Color, ReplyCardRow, ReplyChoiceRow, ReplyDeckRef } from '../../types/chess';

const LEGACY_CARDS = 'kf-reply-cards-v1';
const LEGACY_CHOICES = 'kf-reply-choices-v1';

let cards: Record<string, ReplyCardRow> = {};
let choices: Record<string, string> = {};
let ready: Promise<void> | null = null;

function legacy<T>(key: string): T | null {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? 'null');
    return raw && typeof raw === 'object' ? (raw as T) : null;
  } catch {
    return null;
  }
}

export function initReplyStore(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      try {
        const [cardRows, choiceRows] = await Promise.all([db.replyCards.toArray(), db.replyChoices.toArray()]);
        cards = Object.fromEntries(cardRows.map((r) => [r.id, r]));
        choices = Object.fromEntries(choiceRows.map((r) => [r.id, r.uci]));

        // One-time move of anything saved by the first version (localStorage) into Dexie.
        const oldCards = legacy<Record<string, Omit<ReplyCardRow, 'id'>>>(LEGACY_CARDS);
        const oldChoices = legacy<Record<string, string>>(LEGACY_CHOICES);
        if (oldCards) {
          const rows = Object.entries(oldCards)
            .filter(([id]) => !cards[id])
            .map(([id, r]) => ({ ...r, id }) as ReplyCardRow);
          if (rows.length) {
            await db.replyCards.bulkPut(rows);
            for (const r of rows) cards[r.id] = r;
          }
        }
        if (oldChoices) {
          const rows: ReplyChoiceRow[] = Object.entries(oldChoices)
            .filter(([id]) => !choices[id])
            .map(([id, uci]) => ({ id, uci }));
          if (rows.length) {
            await db.replyChoices.bulkPut(rows);
            for (const r of rows) choices[r.id] = r.uci;
          }
        }
        try {
          localStorage.removeItem(LEGACY_CARDS);
          localStorage.removeItem(LEGACY_CHOICES);
        } catch {
          /* ignore */
        }
      } catch (error) {
        console.error('Reply trainer storage unavailable; progress will not be saved.', error);
        ready = null;
      }
    })();
  }
  return ready;
}

export const getCards = (): Record<string, ReplyCardRow> => cards;
export const getChoices = (): Record<string, string> => choices;

/** Clears the in-memory cache (used after Reset All Data). */
export function resetReplyStore(): void {
  cards = {};
  choices = {};
  ready = null;
}

/** Reloads the in-memory cache from Dexie (used after Restore Backup). */
export function reloadReplyStore(): Promise<void> {
  cards = {};
  choices = {};
  ready = null;
  return initReplyStore();
}

export function putCard(row: ReplyCardRow): Record<string, ReplyCardRow> {
  cards = { ...cards, [row.id]: row };
  void db.replyCards.put(row).catch((e) => console.error('Could not save reply progress', e));
  return cards;
}

export function putChoice(id: string, uci: string | null): Record<string, string> {
  const next = { ...choices };
  if (uci) next[id] = uci;
  else delete next[id];
  choices = next;
  const write: Promise<unknown> = uci ? db.replyChoices.put({ id, uci }) : db.replyChoices.delete(id);
  void write.catch((e: unknown) => console.error('Could not save repertoire choice', e));
  return choices;
}

// ───────── "due today" summary for the dashboard ─────────

export interface DueSummary {
  total: number;
  /** The opening with the most due positions. */
  top: { deck: ReplyDeckRef; count: number } | null;
}

export async function replyDueSummary(now = Date.now()): Promise<DueSummary> {
  try {
    const due = await db.replyCards.where('due').belowOrEqual(now).toArray();
    const byDeck = new Map<string, { deck: ReplyDeckRef; count: number }>();
    for (const r of due) {
      if (!r.deck) continue;
      const k = `${r.deck.color}|${r.deck.ucis.join(' ')}`;
      const cur = byDeck.get(k);
      if (cur) cur.count += 1;
      else byDeck.set(k, { deck: r.deck, count: 1 });
    }
    const top = [...byDeck.values()].sort((a, b) => b.count - a.count)[0] ?? null;
    return { total: due.length, top };
  } catch {
    return { total: 0, top: null };
  }
}

// ───────── hand-off from other tabs to the Openings page ─────────

export interface ReplyLaunch {
  deck: ReplyDeckRef;
  /** What is due in this opening, or exactly the position in `deck.ucis`. */
  mode: 'review' | 'position';
}

let pending: ReplyLaunch | null = null;
export const setPendingReplyLaunch = (l: ReplyLaunch | null) => {
  pending = l;
};
export const takePendingReplyLaunch = (): ReplyLaunch | null => {
  const p = pending;
  pending = null;
  return p;
};

export type { Color };

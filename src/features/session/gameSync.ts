/** Reads the linked account's new games in the background and analyses them. Lives outside React, so leaving Home does not restart it. */
import type { DefaultAccount } from '../../store/useAppStore';

export interface SyncState {
  running: boolean;
  done: number;
  total: number;
  error: string;
}

const FIRST = 40;
const LATER = 20;
const EVERY_MS = 5 * 60_000;

let state: SyncState = { running: false, done: 0, total: 0, error: '' };
let abort: AbortController | null = null;
/** Account and time of the last sync that finished. */
let last = { who: '', at: 0 };
const listeners = new Set<() => void>();

const set = (patch: Partial<SyncState>) => {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
};

export const subscribeSync = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const syncState = (): SyncState => state;

/** Also frees the engines for the exercise on the board. Finished games are already saved. */
export function stopSync(): void {
  abort?.abort();
  abort = null;
  if (state.running) set({ running: false });
}

export async function syncGames(account: DefaultAccount, force = false): Promise<void> {
  const who = `${account.site}:${account.username.toLowerCase()}`;
  if (state.running || (!force && last.who === who && Date.now() - last.at < EVERY_MS)) return;
  const ac = new AbortController();
  abort = ac;
  set({ running: true, done: 0, total: 0, error: '' });
  const { ChessComError, fetchRecentGames } = await import('../review/chesscom');
  try {
    const [{ db }, { analyseAndSaveAll, metaFromImported }] = await Promise.all([import('../../db/database'), import('../review/library')]);
    const have = new Set((await db.reviewedGames.toCollection().primaryKeys()) as string[]);
    const limit = have.size < FIRST ? FIRST : LATER;
    const games =
      account.site === 'lichess'
        ? await (await import('../review/lichess')).fetchLichessGames(account.username, { limit, signal: ac.signal })
        : await fetchRecentGames(account.username, { limit, months: 6, signal: ac.signal });
    const todo = games.filter((g) => !have.has(g.id));
    if (ac.signal.aborted) return;
    set({ total: todo.length });
    if (todo.length > 0) await analyseAndSaveAll(todo.map(metaFromImported), 12, () => ac.signal.aborted, (done) => abort === ac && set({ done }));
    if (!ac.signal.aborted) {
      last = { who, at: Date.now() };
      if (games.length === 0) set({ error: 'No games found for this account.' });
    }
  } catch (e) {
    if (ac.signal.aborted) return;
    set({ error: e instanceof ChessComError ? e.message : 'Could not read your games right now. Everything saved so far still works.' });
  } finally {
    if (abort === ac) {
      abort = null;
      set({ running: false });
    }
  }
}

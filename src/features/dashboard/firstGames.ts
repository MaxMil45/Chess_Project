/** First visit: before the username is kept, check that it has public games, and say what to do when it has not. */
import type { AccountSite, DefaultAccount } from '../../store/useAppStore';
import type { ImportedGame } from '../review/chesscom';

/** With fewer games than this the first session would be mostly generic puzzles. */
export const ENOUGH_GAMES = 5;

export type FirstGamesResult =
  | { kind: 'ok'; games: number }
  | { kind: 'few'; games: number }
  | { kind: 'none' }
  | { kind: 'not-found' }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

export const siteName = (site: AccountSite) => (site === 'lichess' ? 'Lichess' : 'Chess.com');

async function fetchFew(account: DefaultAccount, signal?: AbortSignal): Promise<ImportedGame[]> {
  // The same public addresses the background reading uses, asked for only a handful of games.
  if (account.site === 'lichess') return (await import('../review/lichess')).fetchLichessGames(account.username, { limit: ENOUGH_GAMES, signal });
  return (await import('../review/chesscom')).fetchRecentGames(account.username, { limit: ENOUGH_GAMES, months: 6, signal });
}

export async function checkAccount(
  account: DefaultAccount,
  deps: { fetchGames?: typeof fetchFew; online?: () => boolean; signal?: AbortSignal } = {}
): Promise<FirstGamesResult> {
  const online = deps.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  if (!online()) return { kind: 'offline' };
  try {
    const games = await (deps.fetchGames ?? fetchFew)(account, deps.signal);
    if (games.length === 0) return { kind: 'none' };
    return games.length < ENOUGH_GAMES ? { kind: 'few', games: games.length } : { kind: 'ok', games: games.length };
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    const message = (e as Error).message || '';
    if ((e as { status?: number }).status === 404 || /^No .* player/.test(message)) return { kind: 'not-found' };
    if (!online() || /Could not reach/.test(message)) return { kind: 'offline' };
    return { kind: 'error', message: message || `Could not read games from ${siteName(account.site)} right now.` };
  }
}

/** What to tell the player, in the app's own plain words. */
export function firstGamesMessage(result: FirstGamesResult, account: DefaultAccount): string {
  const site = siteName(account.site);
  switch (result.kind) {
    case 'not-found':
      return `No ${site} player is called “${account.username}”. Check the spelling, or try the other site.`;
    case 'none':
      return `“${account.username}” has no public games on ${site} in the last six months. Play a game there and come back, or start with one of the choices below.`;
    case 'offline':
      return `Your games are read from ${site}, so this needs an internet connection. Try again once you are online.`;
    case 'few':
      return `Only ${result.games} game${result.games === 1 ? '' : 's'} found, so your first sessions are mostly puzzles. Each game you play adds moments of your own.`;
    case 'error':
      return result.message;
    case 'ok':
      return '';
  }
}

export interface FirstVisitInput {
  hasAccount: boolean;
  mistakes: number;
  reviewed: number;
  openingsDue: number;
  activeDays: number;
  solved: number;
}

/** Someone with no account and nothing saved at all. Anyone with any saved progress is a returning player. */
export const isFirstVisit = (i: FirstVisitInput) =>
  !i.hasAccount && i.mistakes === 0 && i.reviewed === 0 && i.openingsDue === 0 && i.activeDays === 0 && i.solved === 0;

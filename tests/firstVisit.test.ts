import { describe, expect, it } from 'vitest';
import { ChessComError, type ImportedGame } from '../src/features/review/chesscom';
import { checkAccount, firstGamesMessage, isFirstVisit, type FirstVisitInput } from '../src/features/dashboard/firstGames';

const account = { site: 'chesscom' as const, username: 'test_pawn_42' };
const games = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `g${i}` }) as ImportedGame);
const online = () => true;

describe('first visit', () => {
  const fresh: FirstVisitInput = { hasAccount: false, mistakes: 0, reviewed: 0, openingsDue: 0, activeDays: 0, solved: 0 };

  it('starts with your own games only when nothing is saved yet', () => {
    expect(isFirstVisit(fresh)).toBe(true);
  });

  it('never shows a returning player the first screen', () => {
    for (const change of [{ hasAccount: true }, { mistakes: 1 }, { reviewed: 1 }, { openingsDue: 1 }, { activeDays: 1 }, { solved: 1 }]) {
      expect(isFirstVisit({ ...fresh, ...change })).toBe(false);
    }
  });

  it('keeps the name when it has enough games, or a few', async () => {
    expect(await checkAccount(account, { online, fetchGames: async () => games(5) })).toEqual({ kind: 'ok', games: 5 });
    const few = await checkAccount(account, { online, fetchGames: async () => games(2) });
    expect(few).toEqual({ kind: 'few', games: 2 });
    expect(firstGamesMessage(few, account)).toMatch(/Only 2 games/);
  });

  it('says clearly when no games are found', async () => {
    const r = await checkAccount(account, { online, fetchGames: async () => [] });
    expect(r.kind).toBe('none');
    expect(firstGamesMessage(r, account)).toMatch(/no public games on Chess\.com/);
  });

  it('tells a wrong name apart from a lost connection', async () => {
    const wrong = await checkAccount(account, {
      online,
      fetchGames: async () => {
        throw new ChessComError('No Chess.com player with that username.', 404);
      },
    });
    expect(wrong.kind).toBe('not-found');
    expect(firstGamesMessage(wrong, account)).toContain('test_pawn_42');

    const lichessWrong = await checkAccount(
      { site: 'lichess', username: 'test_pawn_42' },
      { online, fetchGames: async () => Promise.reject(new ChessComError('No Lichess player with that username.')) }
    );
    expect(lichessWrong.kind).toBe('not-found');

    const cut = await checkAccount(account, {
      online,
      fetchGames: async () => Promise.reject(new ChessComError('Could not reach Chess.com. Check your internet connection and try again.')),
    });
    expect(cut.kind).toBe('offline');
  });

  it('does not ask the server at all when offline', async () => {
    let asked = false;
    const r = await checkAccount(account, {
      online: () => false,
      fetchGames: async () => {
        asked = true;
        return games(5);
      },
    });
    expect(r.kind).toBe('offline');
    expect(asked).toBe(false);
    expect(firstGamesMessage(r, account)).toMatch(/internet connection/);
  });

  it('passes other errors on in the site’s own words', async () => {
    const r = await checkAccount(account, {
      online,
      fetchGames: async () => Promise.reject(new ChessComError('Chess.com is rate limiting requests. Wait a minute and retry.', 429)),
    });
    expect(r).toEqual({ kind: 'error', message: 'Chess.com is rate limiting requests. Wait a minute and retry.' });
  });
});

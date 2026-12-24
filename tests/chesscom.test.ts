import { afterEach, expect, test, vi } from 'vitest';
import { currentMonthArchiveUrl, fetchRecentGames } from '../src/features/review/chesscom';

const OLD_MONTH = 'https://api.chess.com/pub/player/tester/games/2020/01';
const oldGame = {
  url: 'https://www.chess.com/game/live/1',
  pgn: '1. e4 e5',
  rules: 'chess',
  rated: true,
  time_class: 'blitz',
  time_control: '300',
  end_time: 1_577_900_000,
  white: { username: 'tester', result: 'win' },
  black: { username: 'other', result: 'resigned' },
};

/** The archive list lacks the current month, which answers with `status`. */
function stubApi(status: number) {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/games/archives')) return Response.json({ archives: [OLD_MONTH] });
    if (url === currentMonthArchiveUrl('tester')) return Response.json({ games: [] }, { status });
    return Response.json({ games: [oldGame] });
  });
}

afterEach(() => vi.unstubAllGlobals());

test.each([
  [404, 0],
  [200, 0],
  [403, 1],
  [429, 1],
])('current month answering %i reports incomplete %i time(s) and keeps older games', async (status, calls) => {
  stubApi(status);
  const onIncomplete = vi.fn();
  const games = await fetchRecentGames('tester', { onIncomplete });
  expect(games.map((g) => g.id)).toEqual([oldGame.url]);
  expect(onIncomplete).toHaveBeenCalledTimes(calls);
});

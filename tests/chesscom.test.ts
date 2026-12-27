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

const month = currentMonthArchiveUrl('tester');
const pgnOf = (link: string, end: string, extra = '') =>
  `[Event "Live Chess"]\n[White "tester"]\n[Black "on_time"]\n[Result "1-0"]\n[WhiteElo "800"]\n[BlackElo "810"]\n[TimeControl "600"]\n[Termination "tester won by resignation"]\n[EndDate "2026.01.02"]\n[EndTime "${end}"]\n[Link "${link}"]\n${extra}\n1. e4 {[%clk 0:09:58]} 1... e5 1-0\n`;
const A = 'https://www.chess.com/game/live/aaaa-1';
const B = 'https://www.chess.com/game/live/bbbb-2';
const C = 'https://www.chess.com/game/live/cccc-3';
const jsonGame = (n: number, link: string, end: string) => ({
  ...oldGame,
  url: `https://www.chess.com/game/live/${n}`,
  pgn: pgnOf(link, end),
  end_time: Date.parse(`2026-01-02T${end}Z`) / 1000,
});
/** Chess.com's own header style. */
const stamp = (msAgo: number) => {
  const [, d, m, y, t] = new Date(Date.now() - msAgo).toUTCString().match(/(\d+) (\w+) (\d+) ([\d:]+)/)!;
  return { 'Last-Modified': `Sunday, ${d}-${m}-${y} ${t} GMT+0000` };
};

function stubMonth(json: { games: unknown[]; age: number }, pgn: { text: string; age: number; status?: number }) {
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url);
    if (url.endsWith('/games/archives')) return Response.json({ archives: [month] });
    if (url === `${month}/pgn`) return new Response(pgn.text, { status: pgn.status ?? 200, headers: stamp(pgn.age) });
    return Response.json({ games: json.games }, { headers: stamp(json.age) });
  });
  return urls;
}

function stubStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
}

test('an old copy of this month is topped up from the PGN download, without duplicates', async () => {
  stubStorage();
  const onStale = vi.fn();
  const first = jsonGame(1, A, '10:00:00');
  const text = [pgnOf(C, '12:00:00', '[Variant "Chess960"]'), pgnOf(B, '11:00:00'), pgnOf(A, '10:00:00')].join('\n\n');
  stubMonth({ games: [first], age: 20 * 60_000 }, { text, age: 0 });
  const games = await fetchRecentGames('tester', { onStale });
  expect(games.map((g) => g.id)).toEqual([B, first.url]);
  expect(games[0]).toMatchObject({ result: 'win', how: 'resigned', userColor: 'w', timeClass: 'rapid', whiteElo: 800, black: 'on_time' });
  expect(games[0].endTime).toBe(Date.parse('2026-01-02T11:00:00Z'));
  expect(games[0].pgn).toContain('%clk');
  expect(onStale).not.toHaveBeenCalled();

  // Once the archive catches up, the game keeps the id it was saved under.
  stubMonth({ games: [first, jsonGame(2, B, '11:00:00')], age: 0 }, { text: '', age: 0 });
  expect((await fetchRecentGames('tester')).map((g) => g.id)).toEqual([B, first.url]);
});

test('a current copy does not load the PGN download', async () => {
  const urls = stubMonth({ games: [jsonGame(1, A, '10:00:00')], age: 0 }, { text: '', age: 0 });
  await fetchRecentGames('tester');
  expect(urls.some((u) => u.endsWith('/pgn'))).toBe(false);
});

test.each([200, 429])('two old copies, or a failed download (%i), are reported and still list the games', async (status) => {
  const onStale = vi.fn();
  stubMonth({ games: [jsonGame(1, A, '10:00:00')], age: 20 * 60_000 }, { text: '', age: 10 * 60_000, status });
  expect(await fetchRecentGames('tester', { onStale })).toHaveLength(1);
  expect(onStale).toHaveBeenCalledTimes(1);
});

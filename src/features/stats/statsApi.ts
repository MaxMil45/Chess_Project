/** Chess.com public data: profile, all-time stats, and the full game archive. */
import type { ArchiveGame, Color } from '../../types/chess';
import { db } from '../../db/database';
import {
  DRAW_RESULTS,
  currentMonthArchiveUrl,
  getJson,
  openingFromEco,
  validUsername,
  ChessComError,
  type RawGame,
} from '../review/chesscom';

const API = 'https://api.chess.com/pub/player';

interface RatingSide {
  last?: { rating: number; date: number };
  best?: { rating: number; date: number; game?: string };
  record?: { win: number; loss: number; draw: number; time_per_move?: number; timeout_percent?: number };
}

export interface ChessComStats {
  chess_daily?: RatingSide;
  chess_rapid?: RatingSide;
  chess_blitz?: RatingSide;
  chess_bullet?: RatingSide;
  fide?: number;
  tactics?: { highest?: { rating: number; date: number }; lowest?: { rating: number; date: number } };
  puzzle_rush?: { best?: { total_attempts: number; score: number } };
}

export interface ChessComProfile {
  username: string;
  name?: string;
  title?: string;
  followers?: number;
  country?: string;
  location?: string;
  joined?: number;
  last_online?: number;
  url?: string;
}

const base = (u: string) => `${API}/${encodeURIComponent(u.trim().toLowerCase())}`;

export function checkUsername(name: string): string {
  if (!validUsername(name)) throw new ChessComError('Enter a valid Chess.com username.');
  return name.trim().toLowerCase();
}

export const fetchProfile = (u: string, signal?: AbortSignal) =>
  getJson<ChessComProfile>(base(checkUsername(u)), signal);
export const fetchStats = (u: string, signal?: AbortSignal) =>
  getJson<ChessComStats>(`${base(checkUsername(u))}/stats`, signal);

/** The family part of an opening name, e.g. "Sicilian Defense Najdorf Variation" -> "Sicilian Defense". */
export function openingFamily(name?: string): string | undefined {
  if (!name) return undefined;
  const m = name.match(/^(.*?\b(?:Defense|Defence|Opening|Game|Gambit|Attack|System|Countergambit))\b/);
  return (m ? m[1] : name.split(' ').slice(0, 3).join(' ')).trim();
}

function toArchiveGame(g: RawGame, user: string, month: string): ArchiveGame | null {
  if (g.rules !== 'chess') return null;
  const color: Color = g.white.username.toLowerCase() === user ? 'w' : 'b';
  const mine = color === 'w' ? g.white : g.black;
  const theirs = color === 'w' ? g.black : g.white;
  const result = mine.result === 'win' ? 'win' : DRAW_RESULTS.has(mine.result) ? 'draw' : 'loss';
  return {
    id: g.url,
    user,
    month,
    endTime: g.end_time * 1000,
    timeClass: g.time_class,
    rated: g.rated,
    color,
    result,
    how: result === 'win' ? theirs.result : mine.result,
    myElo: mine.rating,
    oppElo: theirs.rating,
    opponent: theirs.username,
    opening: openingFamily(openingFromEco(g.eco)),
  };
}

const monthOf = (url: string) => url.split('/').slice(-2).join('/');

/**
 * Downloads every monthly archive that isn't stored yet (the latest two months are always
 * refreshed). Past months never change, so later syncs only fetch what's new.
 */
export async function syncArchive(
  username: string,
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal
): Promise<void> {
  const user = checkUsername(username);
  const { archives = [] } = await getJson<{ archives?: string[] }>(`${base(user)}/games/archives`, signal);
  const archiveRe = new RegExp(
    `^https://api\\.chess\\.com/pub/player/${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/games/\\d{4}/\\d{2}$`,
    'i'
  );
  const sorted = archives.filter((u): u is string => typeof u === 'string' && archiveRe.test(u)).sort();
  const thisMonth = currentMonthArchiveUrl(user);
  const speculativeThisMonth = !sorted.some((u) => u.toLowerCase() === thisMonth.toLowerCase());
  const allUrls = speculativeThisMonth ? [...sorted, thisMonth] : sorted;

  const have = new Set((await db.archiveMonths.where('user').equals(user).toArray()).map((m) => m.key));
  const recent = new Set(allUrls.slice(-2));
  const todo = allUrls.filter((url) => recent.has(url) || !have.has(`${user}/${monthOf(url)}`));
  onProgress(0, todo.length);
  for (let i = 0; i < todo.length; i++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const url = todo[i];
    const month = monthOf(url);
    const isSpeculative = speculativeThisMonth && url === thisMonth;
    let data: { games?: RawGame[] };
    try {
      data = await getJson<{ games?: RawGame[] }>(url, signal, {
        cache: recent.has(url) ? 'no-store' : 'default',
        retries: isSpeculative ? 0 : 1,
      });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      if (isSpeculative) {
        onProgress(i + 1, todo.length);
        continue;
      }
      throw e;
    }
    const rows = (data.games ?? [])
      .map((g) => toArchiveGame(g, user, month))
      .filter((g): g is ArchiveGame => g !== null);
    await db.archiveGames.bulkPut(rows);
    await db.archiveMonths.put({ key: `${user}/${month}`, user, fetchedAt: Date.now() });
    onProgress(i + 1, todo.length);
  }
}

export async function loadArchive(username: string): Promise<ArchiveGame[]> {
  const user = checkUsername(username);
  return db.archiveGames.where('user').equals(user).sortBy('endTime');
}

/**
 * Imports games from Chess.com's free public API (https://www.chess.com/news/view/published-data-api).
 * No login, no premium. The only thing sent is the username you type.
 */
import type { Color } from '../../types/chess';

export interface ImportedGame {
  id: string;
  url: string;
  pgn: string;
  white: string;
  black: string;
  whiteElo?: number;
  blackElo?: number;
  userColor: Color;
  result: 'win' | 'loss' | 'draw';
  /** How the game ended, e.g. "resigned", "checkmated", "timeout". */
  how: string;
  timeClass: string;
  timeControl: string;
  endTime: number; // ms
  rated: boolean;
  opening?: string;
  /** Chess.com's own accuracy for you, when that game was reviewed there. */
  accuracy?: number;
  source?: 'chesscom' | 'lichess';
}

const API = 'https://api.chess.com/pub/player';
export const DRAW_RESULTS = new Set([
  'agreed',
  'repetition',
  'stalemate',
  'insufficient',
  '50move',
  'timevsinsufficient',
]);

export class ChessComError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export function validUsername(name: string): boolean {
  return /^[A-Za-z0-9_-]{2,25}$/.test(name.trim());
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function getJson<T>(
  url: string,
  signal?: AbortSignal,
  opts: { cache?: RequestCache; retries?: number } = {}
): Promise<T> {
  const cache = opts.cache ?? 'no-store';
  const maxRetries = opts.retries ?? 1;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { signal, cache, headers: { Accept: 'application/json' } });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      if (attempt < maxRetries) {
        await sleep(600 * (attempt + 1), signal);
        continue;
      }
      throw new ChessComError('Could not reach Chess.com. Check your internet connection and try again.');
    }

    if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
      const retryAfter = Number(res.headers.get('Retry-After'));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 3000) : 900;
      await sleep(waitMs, signal);
      continue;
    }

    if (res.status === 404) throw new ChessComError('No Chess.com player with that username.', 404);
    if (res.status === 429) throw new ChessComError('Chess.com is rate limiting requests. Wait a minute and retry.', 429);
    if (!res.ok) throw new ChessComError(`Chess.com returned an error (${res.status}).`, res.status);
    return (await res.json()) as T;
  }

  throw new ChessComError('Could not reach Chess.com. Please try again.');
}

export function openingFromEco(url?: string): string | undefined {
  if (!url) return undefined;
  const slug = url.split('/').pop() ?? '';
  // "Modern-Defense-3.Nc3-Bg7-4.Nf3" -> "Modern Defense"
  const name = slug.split(/-\d+\.(?:\.\.)?/)[0].replace(/-/g, ' ').trim();
  return name || undefined;
}

export interface RawPlayer {
  username: string;
  rating?: number;
  result: string;
}
export interface RawGame {
  url: string;
  pgn?: string;
  rules: string;
  rated: boolean;
  time_class: string;
  time_control: string;
  end_time: number;
  eco?: string;
  accuracies?: { white: number; black: number };
  white: RawPlayer;
  black: RawPlayer;
}

function toImported(g: RawGame, username: string): ImportedGame | null {
  if (g.rules !== 'chess' || !g.pgn) return null;
  const me = username.toLowerCase();
  const userColor: Color = g.white.username.toLowerCase() === me ? 'w' : 'b';
  const mine = userColor === 'w' ? g.white : g.black;
  const theirs = userColor === 'w' ? g.black : g.white;
  const result = mine.result === 'win' ? 'win' : DRAW_RESULTS.has(mine.result) ? 'draw' : 'loss';
  return {
    id: g.url,
    url: g.url,
    pgn: g.pgn,
    white: g.white.username,
    black: g.black.username,
    whiteElo: g.white.rating,
    blackElo: g.black.rating,
    userColor,
    result,
    how: result === 'win' ? theirs.result : mine.result,
    timeClass: g.time_class,
    timeControl: g.time_control,
    endTime: g.end_time * 1000,
    rated: g.rated,
    opening: openingFromEco(g.eco),
    accuracy: g.accuracies ? g.accuracies[userColor === 'w' ? 'white' : 'black'] : undefined,
  };
}

export function currentMonthArchiveUrl(username: string): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${API}/${encodeURIComponent(username.trim().toLowerCase())}/games/${y}/${m}`;
}

/** Most recent standard-chess games, newest first. Reads the latest `months` monthly archives. */
export async function fetchRecentGames(
  username: string,
  opts: {
    months?: number;
    limit?: number;
    signal?: AbortSignal;
    /** Called when this month's games could not be loaded, so the result may lack the newest ones. */
    onIncomplete?: () => void;
  } = {}
): Promise<ImportedGame[]> {
  const name = username.trim();
  if (!validUsername(name)) throw new ChessComError('Enter a valid Chess.com username.');
  const { archives = [] } = await getJson<{ archives?: string[] }>(
    `${API}/${encodeURIComponent(name.toLowerCase())}/games/archives`,
    opts.signal
  );

  // Validate every archive URL returned by the API so unexpected payloads never redirect fetches.
  const archiveRe = new RegExp(
    `^https://api\\.chess\\.com/pub/player/${name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/games/\\d{4}/\\d{2}$`,
    'i'
  );
  const validArchives = archives.filter((u): u is string => typeof u === 'string' && archiveRe.test(u));

  // Sort chronologically so slice(-N) always picks the newest months.
  const sorted = [...validArchives].sort();
  const months = sorted.slice(-(opts.months ?? 2)).reverse();

  // Chess.com can cache `/games/archives` for hours; probe the current UTC month
  // directly if it isn't listed yet so brand-new games on a new month still load.
  const thisMonth = currentMonthArchiveUrl(name);
  const probeThisMonth = !months.some((u) => u.toLowerCase() === thisMonth.toLowerCase());
  const urlsToFetch = probeThisMonth ? [thisMonth, ...months] : months;

  const limit = opts.limit ?? 60;
  const seen = new Set<string>();
  const out: ImportedGame[] = [];

  for (let i = 0; i < urlsToFetch.length; i++) {
    const url = urlsToFetch[i];
    const isSpeculative = probeThisMonth && i === 0;
    let data: { games?: RawGame[] };
    try {
      data = await getJson<{ games?: RawGame[] }>(url, opts.signal, {
        cache: 'no-store',
        retries: isSpeculative ? 0 : 1,
      });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      if (isSpeculative) {
        // 404 only means no games this month yet.
        if (!(e instanceof ChessComError && e.status === 404)) opts.onIncomplete?.();
        continue;
      }
      throw e;
    }

    for (const g of data.games ?? []) {
      const game = toImported(g, name);
      if (game && !seen.has(game.id)) {
        seen.add(game.id);
        out.push(game);
      }
    }
    if (out.length >= limit) break;
  }

  out.sort((a, b) => b.endTime - a.endTime);
  return out.slice(0, limit);
}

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

interface RequestOptions {
  cache?: RequestCache;
  retries?: number;
}

export async function getJson<T>(url: string, signal?: AbortSignal, opts: RequestOptions = {}): Promise<T> {
  return (await (await request(url, signal, opts)).json()) as T;
}

async function request(url: string, signal?: AbortSignal, opts: RequestOptions = {}): Promise<Response> {
  const cache = opts.cache ?? 'no-store';
  const maxRetries = opts.retries ?? 1;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { signal, cache, headers: { Accept: url.endsWith('/pgn') ? '*/*' : 'application/json' } });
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
    return res;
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

/** A copy older than this may lack a game that has just finished. */
const FRESH_MS = 30_000;
const PGN_IDS_KEY = 'kf-chesscom-pgn-ids';
const MAX_PGN_IDS = 2000;

const pgnTag = (pgn: string, name: string) => pgn.match(new RegExp(`\\[${name} "([^"]*)"\\]`))?.[1];

/** When Chess.com last confirmed this copy. Its dates are not in a form Date.parse reads the same everywhere. */
function confirmedAt(res: Response): number {
  const times = ['Last-Modified', 'Expires'].map((name) => {
    const m = res.headers.get(name)?.match(/(\d{1,2})[- ]([A-Za-z]{3})[- ](\d{4}) (\d\d:\d\d:\d\d)/);
    return m ? Date.parse(`${m[1]} ${m[2]} ${m[3]} ${m[4]} GMT`) || 0 : 0;
  });
  return Math.max(...times);
}

const ENDINGS: [RegExp, string][] = [
  [/checkmate/, 'checkmated'],
  [/resignation/, 'resigned'],
  [/on time/, 'timeout'],
  [/abandoned/, 'abandoned'],
  [/repetition/, 'repetition'],
  [/timeout vs/, 'timevsinsufficient'],
  [/insufficient/, 'insufficient'],
  [/50-move/, '50move'],
  [/stalemate/, 'stalemate'],
  [/agreement/, 'agreed'],
];

function timeClassOf(control: string): string {
  if (control.includes('/')) return 'daily';
  const [base, increment = 0] = control.split('+').map(Number);
  const seconds = base + 40 * increment;
  return seconds < 180 ? 'bullet' : seconds < 600 ? 'blitz' : 'rapid';
}

/** One game of the monthly PGN download, in the shape the JSON archive uses. */
function rawFromPgn(pgn: string): RawGame | null {
  const url = pgnTag(pgn, 'Link');
  const white = pgnTag(pgn, 'White');
  const black = pgnTag(pgn, 'Black');
  const score = pgnTag(pgn, 'Result');
  const end = Date.parse(`${pgnTag(pgn, 'EndDate')?.replace(/\./g, '-')}T${pgnTag(pgn, 'EndTime')}Z`);
  if (!url || !white || !black || !end || !['1-0', '0-1', '1/2-1/2'].includes(score ?? '')) return null;
  // The players' names come first in "name won by resignation", so read only what follows them.
  const termination = (pgnTag(pgn, 'Termination') ?? '').replace(/^\S+ won/, '');
  const draw = score === '1/2-1/2';
  const ending = ENDINGS.find(([re]) => re.test(termination))?.[1] ?? (draw ? 'agreed' : 'resigned');
  const timeControl = pgnTag(pgn, 'TimeControl') ?? '';
  return {
    url,
    pgn,
    rules: pgnTag(pgn, 'Variant') ? 'variant' : 'chess',
    // The download does not say. Nearly every game is rated, and the JSON archive corrects it later.
    rated: true,
    time_class: timeClassOf(timeControl),
    time_control: timeControl,
    end_time: end / 1000,
    eco: pgnTag(pgn, 'ECOUrl'),
    white: { username: white, rating: Number(pgnTag(pgn, 'WhiteElo')) || undefined, result: score === '1-0' ? 'win' : ending },
    black: { username: black, rating: Number(pgnTag(pgn, 'BlackElo')) || undefined, result: score === '0-1' ? 'win' : ending },
  };
}

function readPgnIds(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(PGN_IDS_KEY) ?? '[]');
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * One monthly archive. Chess.com's servers can keep resending the copy made by an earlier load for about half
 * an hour, whatever the request says, so games finished since then are missing. The PGN download of the same
 * month is stored separately there, so when this month's archive is an old copy, newer games are taken from it.
 *
 * The two name a game differently: the JSON has a numbered address, while the PGN has the address in its Link
 * tag. A game first seen in the PGN keeps that address as its id, so it is not analysed or listed twice.
 */
export async function fetchMonth(
  url: string,
  signal?: AbortSignal,
  opts: RequestOptions & { onStale?: (confirmedAt: number) => void } = {}
): Promise<RawGame[]> {
  const res = await request(url, signal, opts);
  let confirmed = confirmedAt(res);
  const known = readPgnIds();
  const knownSet = new Set(known);
  const links = new Set<string>();
  const games = (((await res.json()) as { games?: RawGame[] }).games ?? []).map((g) => {
    const link = g.pgn && pgnTag(g.pgn, 'Link');
    if (!link) return g;
    links.add(link);
    return knownSet.has(link) ? { ...g, url: link } : g;
  });

  const [year, month] = url.split('/').slice(-2).map(Number);
  const now = new Date();
  const isThisMonth = year === now.getUTCFullYear() && month === now.getUTCMonth() + 1;
  if (!isThisMonth || Date.now() - confirmed < FRESH_MS) return games;

  try {
    const pgnRes = await request(`${url}/pgn`, signal, { cache: 'no-store', retries: 0 });
    const newer = (await pgnRes.text())
      .split(/\r?\n(?=\[Event ")/)
      .map((pgn) => rawFromPgn(pgn.trim()))
      .filter((g): g is RawGame => g !== null && !links.has(g.url));
    confirmed = Math.max(confirmed, confirmedAt(pgnRes));
    games.push(...newer);
    const added = newer.map((g) => g.url).filter((id) => !knownSet.has(id));
    if (added.length > 0) {
      try {
        localStorage.setItem(PGN_IDS_KEY, JSON.stringify([...known, ...added].slice(-MAX_PGN_IDS)));
      } catch {
        /* ignore storage errors */
      }
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    // The archive that did load is still worth showing.
  }
  if (Date.now() - confirmed >= FRESH_MS) opts.onStale?.(confirmed);
  return games;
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
    /** Called when Chess.com only had old copies of this month, last confirmed at this time (0 if unknown). */
    onStale?: (confirmedAt: number) => void;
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
    let month: RawGame[];
    try {
      month = await fetchMonth(url, opts.signal, {
        cache: 'no-store',
        retries: isSpeculative ? 0 : 1,
        onStale: opts.onStale,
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

    for (const g of month) {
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

/**
 * Imports games from Lichess's free public API (https://lichess.org/api#tag/Games/operation/apiGamesUser).
 * No login or API token needed for public games.
 */
import type { Color } from '../../types/chess';
import { ChessComError, type ImportedGame } from './chesscom';

export function validLichessUsername(name: string): boolean {
  return /^[A-Za-z0-9_-]{2,30}$/.test(name.trim());
}

interface LichessNdjsonGame {
  id: string;
  rated: boolean;
  variant: string;
  speed: string;
  status: string;
  createdAt: number;
  lastMoveAt?: number;
  pgn?: string;
  winner?: 'white' | 'black';
  clock?: { initial: number; increment: number };
  opening?: { eco?: string; name?: string };
  players: {
    white?: { user?: { name: string }; rating?: number };
    black?: { user?: { name: string }; rating?: number };
  };
}

function toImported(g: LichessNdjsonGame, username: string): ImportedGame | null {
  if (g.variant !== 'standard' || !g.pgn) return null;
  const whiteName = g.players.white?.user?.name ?? 'Anonymous';
  const blackName = g.players.black?.user?.name ?? 'Anonymous';
  const me = username.toLowerCase();
  const userColor: Color = whiteName.toLowerCase() === me ? 'w' : 'b';
  const result: 'win' | 'loss' | 'draw' = !g.winner
    ? 'draw'
    : (g.winner === 'white' && userColor === 'w') || (g.winner === 'black' && userColor === 'b')
    ? 'win'
    : 'loss';

  const tc = g.clock ? `${g.clock.initial}+${g.clock.increment}` : g.speed;
  const url = `https://lichess.org/${g.id}`;
  return {
    id: url,
    url,
    pgn: g.pgn,
    white: whiteName,
    black: blackName,
    whiteElo: g.players.white?.rating,
    blackElo: g.players.black?.rating,
    userColor,
    result,
    how: g.status,
    timeClass: g.speed,
    timeControl: tc,
    endTime: g.lastMoveAt ?? g.createdAt,
    rated: g.rated,
    opening: g.opening?.name,
    source: 'lichess',
  };
}

export async function fetchLichessGames(
  username: string,
  opts: { limit?: number; signal?: AbortSignal } = {}
): Promise<ImportedGame[]> {
  const name = username.trim();
  if (!validLichessUsername(name)) throw new ChessComError('Enter a valid Lichess username.');

  const max = opts.limit ?? 40;
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(
    name
  )}?max=${max}&pgnInJson=true&clocks=true&opening=true&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence`;

  let res: Response | null = null;
  for (let attempt = 0; attempt <= 1; attempt++) {
    try {
      res = await fetch(url, {
        signal: opts.signal,
        cache: 'no-store',
        headers: { Accept: 'application/x-ndjson' },
      });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      if (attempt === 0) {
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => {
            opts.signal?.removeEventListener('abort', onAbort);
            resolve();
          }, 700);
          const onAbort = () => {
            window.clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          };
          opts.signal?.addEventListener('abort', onAbort, { once: true });
        });
        continue;
      }
      throw new ChessComError('Could not reach Lichess. Check your internet connection and try again.');
    }

    if ((res.status === 429 || res.status >= 500) && attempt === 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          opts.signal?.removeEventListener('abort', onAbort);
          resolve();
        }, 1000);
        const onAbort = () => {
          window.clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        opts.signal?.addEventListener('abort', onAbort, { once: true });
      });
      continue;
    }
    break;
  }

  if (!res) throw new ChessComError('Could not reach Lichess. Check your internet connection and try again.');
  if (res.status === 404) throw new ChessComError('No Lichess player with that username.', 404);
  if (res.status === 429) throw new ChessComError('Lichess is rate limiting requests. Wait a minute and retry.');
  if (!res.ok) throw new ChessComError(`Lichess returned an error (${res.status}).`);

  const text = await res.text();
  const out: ImportedGame[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as LichessNdjsonGame;
      const g = toImported(parsed, name);
      if (g) out.push(g);
    } catch {
      /* skip malformed line */
    }
  }
  out.sort((a, b) => b.endTime - a.endTime);
  return out;
}

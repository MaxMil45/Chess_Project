/**
 * What real players choose in a position, from the free Lichess opening explorer, filtered by rating.
 * Lichess requires a (free, scope-less) personal API token for this endpoint; the user pastes it in Settings.
 * Results are cached in memory for the session.
 */
export interface Bracket {
  id: string;
  label: string;
  ratings: string;
}

export const BRACKETS: Bracket[] = [
  { id: 'beginner', label: 'Under 1200', ratings: '0,1000' },
  { id: 'club', label: '1200–1600', ratings: '1200,1400' },
  { id: 'strong', label: '1600–2000', ratings: '1600,1800' },
  { id: 'expert', label: '2000+', ratings: '2000,2200,2500' },
];

export interface HumanMove {
  uci: string;
  san: string;
  total: number;
  /** Share of games in this position (0-100). */
  pct: number;
  white: number;
  draws: number;
  black: number;
}

export interface HumanData {
  total: number;
  moves: HumanMove[];
}

export type ExplorerResult =
  | { ok: true; data: HumanData }
  | { ok: false; reason: 'no-token' | 'rate-limited' | 'offline' };

const TOKEN_KEY = 'kf-lichess-token';
const BRACKET_KEY = 'kf-human-bracket';
const LICHESS_TOKEN_RE = /^lip_[A-Za-z0-9]{10,128}$/;

export const isValidLichessToken = (t: string): boolean => LICHESS_TOKEN_RE.test(t.trim());

export const getLichessToken = (): string => {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
};
export const setLichessToken = (t: string): boolean => {
  const clean = t.trim();
  try {
    if (!clean) {
      localStorage.removeItem(TOKEN_KEY);
      cache.clear();
      return true;
    }
    if (!LICHESS_TOKEN_RE.test(clean)) return false;
    localStorage.setItem(TOKEN_KEY, clean);
    return true;
  } catch {
    return false;
  }
};
export const getBracketId = (): string => {
  try {
    return localStorage.getItem(BRACKET_KEY) ?? 'club';
  } catch {
    return 'club';
  }
};
export const setBracketId = (id: string): void => {
  try {
    localStorage.setItem(BRACKET_KEY, id);
  } catch {
    /* ignore storage errors */
  }
};

const cache = new Map<string, HumanData>();

/** The explorer reports castling as king-takes-rook (e1h1); the rest of the app uses e1g1. */
function normaliseUci(uci: string, san: string): string {
  if (san.startsWith('O-O-O')) return uci.slice(0, 2) + (uci[1] === '1' ? 'c1' : 'c8');
  if (san.startsWith('O-O')) return uci.slice(0, 2) + (uci[1] === '1' ? 'g1' : 'g8');
  return uci;
}

export async function fetchHuman(fen: string, bracketId: string): Promise<ExplorerResult> {
  const bracket = BRACKETS.find((b) => b.id === bracketId) ?? BRACKETS[1];
  const key = `${bracket.id}|${fen.split(' ').slice(0, 4).join(' ')}`;
  const hit = cache.get(key);
  if (hit) return { ok: true, data: hit };
  const token = getLichessToken();
  if (!token || !LICHESS_TOKEN_RE.test(token)) return { ok: false, reason: 'no-token' };
  const url =
    `https://explorer.lichess.ovh/lichess?variant=standard&speeds=blitz,rapid,classical` +
    `&ratings=${bracket.ratings}&moves=8&topGames=0&recentGames=0&fen=${encodeURIComponent(fen)}`;
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      credentials: 'omit',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) return { ok: false, reason: 'no-token' };
    if (res.status === 429) return { ok: false, reason: 'rate-limited' };
    if (!res.ok) return { ok: false, reason: 'offline' };
    const raw = (await res.json()) as {
      white: number;
      draws: number;
      black: number;
      moves: { uci: string; san: string; white: number; draws: number; black: number }[];
    };
    const total = raw.white + raw.draws + raw.black;
    const data: HumanData = {
      total,
      moves: raw.moves.map((m) => {
        const t = m.white + m.draws + m.black;
        return {
          uci: normaliseUci(m.uci, m.san),
          san: m.san,
          total: t,
          pct: total ? (t / total) * 100 : 0,
          white: m.white,
          draws: m.draws,
          black: m.black,
        };
      }),
    };
    cache.set(key, data);
    return { ok: true, data };
  } catch {
    return { ok: false, reason: 'offline' };
  }
}

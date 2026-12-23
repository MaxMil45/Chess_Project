/**
 * The bundled puzzle bank: ~4,800 puzzles from the public-domain Lichess puzzle database (CC0),
 * rating-balanced across 21 themes (built offline by scripts/build-puzzle-bank.mjs). Loaded lazily;
 * nothing is fetched at runtime.
 *
 * Lichess convention: `fen` is the position BEFORE the opponent's move; `moves[0]` is that opponent
 * move, then the solver's moves alternate with the opponent's replies.
 */

import puzzleBankUrl from './puzzleBank.json?url';

export interface BankPuzzle {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  /** Theme ids this puzzle belongs to (see THEME_INFO). */
  themes: string[];
  /** The rarest theme: the one this puzzle counts towards on the radar. */
  primary: string;
}

export interface ThemeInfo {
  label: string;
  /** One-line "what to look for" shown on the radar and under the puzzle once it is done. */
  tip: string;
  /** Short plain-English name used in sentences. */
  short?: string;
}

export const THEME_INFO: Record<string, ThemeInfo> = {
  smotheredMate: { label: 'Smothered Mate', tip: 'A knight checks a king boxed in by its own pieces. Look for queen sacrifices that force the king into the corner.' },
  trappedPiece: { label: 'Trapped Piece', tip: 'A piece with no safe square can be won. Count its escape squares and attack it with something cheaper.' },
  interference: { label: 'Interference', tip: 'Drop a piece between two enemy pieces that protect each other, cutting the link.' },
  intermezzo: { label: 'Zwischenzug', tip: 'Before the obvious recapture, look for an in-between check or threat that changes everything.' },
  skewer: { label: 'Skewer', tip: 'Attack a valuable piece so that when it moves, a piece behind it falls.' },
  deflection: { label: 'Deflection', tip: 'Lure a defender away from the square or piece it is guarding.' },
  attraction: { label: 'Attraction', tip: 'Force an enemy piece, often the king, onto a square where it can be hit.' },
  capturingDefender: { label: 'Removing the Defender', tip: 'Capture or chase the piece that is guarding the real target.' },
  discoveredAttack: { label: 'Discovered Attack', tip: 'Move a piece out of the way so the piece behind it attacks, ideally with check.' },
  xRayAttack: { label: 'X-Ray', tip: 'A piece attacks through an enemy piece to the square or piece behind it.' },
  pin: { label: 'Pin', tip: 'A piece cannot move without exposing something more valuable behind it. Pile up on it.' },
  fork: { label: 'Fork', tip: 'One piece attacks two targets at once. Knights and pawns are the sneakiest forkers.' },
  backRankMate: { label: 'Back-Rank Mate', tip: 'A king trapped behind its own pawns is mated by a rook or queen on the first rank.' },
  sacrifice: { label: 'Sacrifice', tip: 'Give up material for a bigger gain: a mating attack, a winning endgame, or more material back.' },
  quietMove: { label: 'Quiet Move', tip: 'No check, no capture, but the move creates an unstoppable threat. Ask what your opponent can no longer do.' },
  defensiveMove: { label: 'Defensive Move', tip: 'Find the only move that stops the threat. Look at every check and capture your opponent has.' },
  hangingPiece: { label: 'Hanging Piece', tip: 'An undefended or under-defended piece. Check what is protected before every move.' },
  mateIn3: { label: 'Mate in 3+', short: 'long mates', tip: 'Start with checks, then restrict the king. Count the flight squares after each move.' },
  mateIn2: { label: 'Mate in 2', short: 'mates in 2', tip: 'List every check. The winning move often takes away the last escape square.' },
  mateIn1: { label: 'Mate in 1', short: 'mates in 1', tip: 'Look at every check. One of them leaves the king with no moves.' },
  endgame: { label: 'Endgame', tip: 'Activate your king, make a passed pawn, and count tempi before you push.' },
};

export const themeLabel = (id: string) => THEME_INFO[id]?.label ?? id;

interface RawBank {
  v: number;
  themes: string[];
  puzzles: [string, string, string, number, number][];
}

export interface PuzzleBank {
  count: number;
  /** All puzzles, sorted by rating. */
  puzzles: BankPuzzle[];
  themeIds: string[];
  byId: Map<string, BankPuzzle>;
  /**
   * A random puzzle near `target` rating. Widens the window if nothing fits and avoids ids in
   * `exclude`. `themes` (any-of) restricts by primary theme. Puzzles in `lastSeen` (id to time of the
   * last try) only come back once nothing new is left near this level, longest ago first.
   */
  pick(opts: {
    target: number;
    spread?: number;
    themes?: string[];
    exclude?: Set<string>;
    lastSeen?: Map<string, number>;
  }): BankPuzzle | null;
  /** How many puzzles each theme has (primary theme). */
  countByTheme: Map<string, number>;
}

let cache: Promise<PuzzleBank> | null = null;

export function loadPuzzleBank(): Promise<PuzzleBank> {
  if (!cache) {
    cache = fetch(puzzleBankUrl)
      .then((response) => {
        if (!response.ok) throw new Error(`Puzzle bank request failed (${response.status}).`);
        return response.json() as Promise<RawBank>;
      })
      .then(buildBank);
    cache.catch(() => {
      cache = null; // allow a retry
    });
  }
  return cache;
}

/** Beyond this many times the usual spread, repeating an old puzzle beats a new one at the wrong level. */
const MAX_FRESH_WIDEN = 2;

export function buildBank(raw: RawBank): PuzzleBank {
  const ids = raw.themes;
  const puzzles: BankPuzzle[] = raw.puzzles.map(([id, fen, moves, rating, mask]) => {
    const themes: string[] = [];
    for (let i = 0; i < ids.length; i++) if (mask & (1 << i)) themes.push(ids[i]);
    return { id, fen, moves: moves.split(' '), rating, themes, primary: themes[0] };
  });
  puzzles.sort((a, b) => a.rating - b.rating);

  const byId = new Map(puzzles.map((p) => [p.id, p]));
  const countByTheme = new Map<string, number>();
  for (const p of puzzles) countByTheme.set(p.primary, (countByTheme.get(p.primary) ?? 0) + 1);

  // First index with rating >= r (puzzles are sorted by rating).
  const lowerBound = (r: number) => {
    let lo = 0;
    let hi = puzzles.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (puzzles[mid].rating < r) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  return {
    count: puzzles.length,
    puzzles,
    themeIds: ids,
    byId,
    countByTheme,
    pick({ target, spread = 120, themes, exclude, lastSeen }) {
      const want = themes && themes.length ? new Set(themes) : null;
      let repeats: BankPuzzle[] | null = null;
      for (let widen = 1; widen <= 64; widen *= 2) {
        const w = spread * widen;
        const from = lowerBound(target - w);
        const to = lowerBound(target + w + 1);
        const pool: BankPuzzle[] = [];
        for (let i = from; i < to; i++) {
          const p = puzzles[i];
          if (exclude?.has(p.id)) continue;
          if (want && !want.has(p.primary)) continue;
          pool.push(p);
        }
        if (pool.length === 0) continue;
        const fresh = lastSeen ? pool.filter((p) => !lastSeen.has(p.id)) : pool;
        if (fresh.length > 0) return fresh[Math.floor(Math.random() * fresh.length)];
        repeats ??= pool;
        if (widen >= MAX_FRESH_WIDEN) break;
      }
      if (repeats) {
        const seenAt = (p: BankPuzzle) => lastSeen?.get(p.id) ?? 0;
        return repeats.reduce((oldest, p) => (seenAt(p) < seenAt(oldest) ? p : oldest));
      }
      // Everything seen: forget the exclusion list rather than run dry.
      if (exclude && exclude.size > 0) return this.pick({ target, spread, themes, lastSeen });
      return null;
    },
  };
}

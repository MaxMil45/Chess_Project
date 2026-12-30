import type { PuzzleAttempt } from '../../types/chess';
import { Chess } from 'chess.js';
import { THEME_INFO, type BankPuzzle, type PuzzleBank } from '../../data/puzzleBank';

const positions = new WeakMap<BankPuzzle, string>();

// Compare the position the solver sees, after the setup move, ignoring move counters.
function position(p: BankPuzzle): string {
  const cached = positions.get(p);
  if (cached) return cached;
  const board = new Chess(p.fen);
  board.move(p.moves[0]);
  const key = board.fen().split(' ').slice(0, 4).join(' ');
  positions.set(p, key);
  return key;
}

export function freshScore(bank: PuzzleBank, attempts: PuzzleAttempt[]) {
  const byTheme = new Map<string, { solved: number; total: number }>();
  let solved = 0;
  let total = 0;
  if (!attempts.some(row => typeof row.freshSolved === 'boolean')) return { solved, total, byTheme };
  const used = new Set<string>();
  for (const row of attempts) {
    const puzzle = bank.byId.get(row.puzzleId);
    if (!puzzle) continue;
    const key = position(puzzle);
    if (used.has(key)) continue;
    used.add(key);
    if (typeof row.freshSolved !== 'boolean' || row.mode !== 'train') continue;
    const theme = byTheme.get(puzzle.primary) ?? { solved: 0, total: 0 };
    byTheme.set(puzzle.primary, theme);
    total++;
    theme.total++;
    if (row.freshSolved && row.solved) {
      solved++;
      theme.solved++;
    }
  }
  return { solved, total, byTheme };
}

export function freshPuzzle(bank: PuzzleBank, current: BankPuzzle, seen: Set<string>) {
  return selectFresh(bank, [current.primary], current.rating, position(current), seen);
}

// Reviewed games name mates more loosely than the puzzle bank does.
const MATES: Record<string, string[]> = {
  Checkmate: ['mateIn1', 'mateIn2', 'mateIn3', 'backRankMate', 'smotheredMate'],
  'Mate in 2+': ['mateIn2', 'mateIn3'],
};

export function afterReview(bank: PuzzleBank, motif: string, fen: string, rating: number, seen: Set<string>) {
  const themes = MATES[motif] ?? Object.keys(THEME_INFO).filter(key => THEME_INFO[key].label === motif);
  // "Best move" names no idea to repeat.
  if (themes.length === 0) return undefined;
  return selectFresh(bank, themes, rating, new Chess(fen).fen().split(' ').slice(0, 4).join(' '), seen);
}

function selectFresh(bank: PuzzleBank, themes: string[], rating: number, original: string, seen: Set<string>) {
  const used = new Set([original]);
  for (const id of seen) {
    const p = bank.byId.get(id);
    if (p) used.add(position(p));
  }
  const distance = (p: BankPuzzle) => Math.abs(p.rating - rating);
  const candidates = bank.puzzles.filter(p => themes.includes(p.primary) && !seen.has(p.id));
  return candidates.sort((a, b) => distance(a) - distance(b)).find(p => !used.has(position(p)));
}

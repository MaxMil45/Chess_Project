import type { ActiveTab, AnalyzedMove, Color, MistakeTag } from '../../types/chess';
import { isSerious } from './gameStats';

export interface PracticeLink {
  tab: ActiveTab;
  label: string;
  /** What in this game makes it worth doing. */
  why: string;
  /** Puzzle theme to open Tactics with. */
  theme?: string;
}

const BY_TAG: Partial<Record<MistakeTag, Omit<PracticeLink, 'why'> & { what: string }>> = {
  'hung-piece': { tab: 'tactics', theme: 'hangingPiece', label: 'Hanging piece puzzles', what: 'left something undefended' },
  'missed-win': { tab: 'tactics', theme: 'fork', label: 'Fork puzzles', what: 'missed a way to win material' },
  'missed-mate': { tab: 'tactics', theme: 'mateIn2', label: 'Mate in 2 puzzles', what: 'missed a mate' },
  'allowed-mate': { tab: 'tactics', theme: 'defensiveMove', label: 'Defensive move puzzles', what: 'allowed a mate' },
  'missed-forcing': { tab: 'tactics', label: 'Mixed puzzles', what: 'missed a check or capture' },
  'king-safety': { tab: 'middlegame', label: 'Middlegame lessons', what: 'loosened your king' },
  'piece-activity': { tab: 'middlegame', label: 'Middlegame lessons', what: 'let your pieces fall behind in activity' },
  'pawn-structure': { tab: 'middlegame', label: 'Middlegame lessons', what: 'weakened your pawns' },
  'bad-trade': { tab: 'middlegame', label: 'Middlegame lessons', what: 'made a trade that helped your opponent' },
  'missed-plan': { tab: 'middlegame', label: 'Middlegame lessons', what: 'missed the plan' },
  positional: { tab: 'middlegame', label: 'Middlegame lessons', what: 'made a positional slip' },
};

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/** Up to two places in the app that train what went wrong in this game, most frequent first. */
export function practiceFor(moves: AnalyzedMove[], userColor: Color): PracticeLink[] {
  const serious = moves.filter((m) => m.color === userColor && isSerious(m));
  const counts = new Map<MistakeTag, number>();
  for (const m of serious) for (const t of m.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);

  const links: PracticeLink[] = [];
  for (const [tag, n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    const target = BY_TAG[tag];
    if (!target || links.some((l) => l.label === target.label)) continue;
    const { what, ...link } = target;
    links.push({ ...link, why: `You ${what} ${times(n)}.` });
  }
  const endgame = serious.filter((m) => m.phase === 'endgame').length;
  if (endgame > 0) {
    links.splice(1, 0, {
      tab: 'situations',
      label: 'Play endgame positions',
      why: `${endgame} of your mistakes came in the endgame.`,
    });
  }
  return links.slice(0, 2);
}

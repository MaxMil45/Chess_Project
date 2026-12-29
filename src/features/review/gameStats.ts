import { reviewMoveNumber } from '../../utils/reviewMoveNumber';
import type { AnalyzedMove, Color, GamePhase, MistakeTag, ReviewedGame } from '../../types/chess';
import { computeAverageAccuracy } from '../../engine/moveClassifier';

export const PHASES: GamePhase[] = ['opening', 'middlegame', 'endgame'];

export const TAG_LABEL: Record<MistakeTag, string> = {
  'hung-piece': 'Hung a piece',
  'missed-win': 'Missed winning material',
  'missed-mate': 'Missed a mate',
  'allowed-mate': 'Allowed a mate',
  'missed-forcing': 'Missed a check/capture',
  'time-trouble': 'Error in time trouble',
  'king-safety': 'King safety slip',
  'piece-activity': 'Passive piece / activity',
  'pawn-structure': 'Pawn structure / break',
  'bad-trade': 'Unfavorable trade',
  'missed-plan': 'Missed a better plan',
  positional: 'Positional slip',
};

export const TAG_TIP: Record<MistakeTag, string> = {
  'hung-piece': 'Before every move ask: what can my opponent capture afterward?',
  'missed-win': 'Scan every capture and threat before playing a quiet move.',
  'missed-mate': 'Look at all checks first. They are the shortest path to a win.',
  'allowed-mate': 'Check your king’s safety and your opponent’s checks before each move.',
  'missed-forcing': 'Make a habit of listing checks, captures and threats for both sides.',
  'time-trouble': 'Spend less time early on easy moves so you keep a buffer late.',
  'king-safety': 'Castle early and avoid pushing pawns in front of your castled king without a concrete reason.',
  'piece-activity': 'Ask which of your pieces is doing the least, then improve that one.',
  'pawn-structure': 'Avoid creating isolated or doubled pawns needlessly, and look for central pawn breaks (c4/c5/d5/e5/f4).',
  'bad-trade': 'Don’t trade just to trade. Keep your active pieces and bishop pair unless the trade clearly helps you.',
  'missed-plan': 'Before moving, ask "what is my opponent threatening?" (prophylaxis) and compare their plan with yours.',
  positional: 'Compare piece activity, king safety, and pawn breaks with the engine’s choice.',
};

export interface PhaseStat {
  moves: number;
  errors: number; // inaccuracy + mistake + blunder
  serious: number; // mistake + blunder
  accuracy: number | null;
}

export interface GameSummary {
  accuracy: { w: number | null; b: number | null };
  counts: Record<
    'brilliant' | 'great' | 'best' | 'excellent' | 'good' | 'book' | 'inaccuracy' | 'mistake' | 'miss' | 'blunder',
    number
  >;
  phases: Record<GamePhase, PhaseStat>;
  tags: Partial<Record<MistakeTag, number>>;
  /** Your biggest errors, worst first. */
  keyMoments: AnalyzedMove[];
  weakestPhase: GamePhase | null;
}

export const isError = (m: AnalyzedMove) =>
  m.classification === 'inaccuracy' ||
  m.classification === 'mistake' ||
  m.classification === 'blunder' ||
  m.classification === 'miss';

const MISSED: MistakeTag[] = ['missed-mate', 'missed-win', 'missed-forcing'];

/** The opponent's reply that shows what was wrong. Null when the mistake was a chance not taken. */
export function exposingReply(m: AnalyzedMove): [string, string] | null {
  const uci = m.replyPv?.[0];
  if (!uci || !isError(m) || m.tags?.some((t) => MISSED.includes(t))) return null;
  return [uci.slice(0, 2), uci.slice(2, 4)];
}

/** Errors worth turning into a puzzle. */
export const isSerious = (m: AnalyzedMove) =>
  m.classification === 'mistake' ||
  m.classification === 'blunder' ||
  (m.classification === 'miss' && (m.winProbDrop ?? 0) >= 10);

const accDrop = (m: AnalyzedMove) => m.accuracyDrop ?? m.winProbDrop;

export function summarize(moves: AnalyzedMove[], userColor: Color): GameSummary {
  const drops = (c: Color) =>
    moves.filter((m) => m.color === c && accDrop(m) !== undefined).map((m) => accDrop(m)!);
  const wd = drops('w');
  const bd = drops('b');
  const mine = moves.filter((m) => m.color === userColor);

  const counts = {
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    book: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
  };
  for (const m of mine) {
    if (m.classification && m.classification in counts) {
      counts[m.classification as keyof typeof counts]++;
    }
  }

  const phases = {} as Record<GamePhase, PhaseStat>;
  for (const p of PHASES) {
    const inPhase = mine.filter((m) => m.phase === p);
    const d = inPhase.filter((m) => accDrop(m) !== undefined).map((m) => accDrop(m)!);
    phases[p] = {
      moves: inPhase.length,
      errors: inPhase.filter(isError).length,
      serious: inPhase.filter(isSerious).length,
      accuracy: d.length ? computeAverageAccuracy(d) : null,
    };
  }

  const tags: Partial<Record<MistakeTag, number>> = {};
  for (const m of mine) for (const t of m.tags ?? []) tags[t] = (tags[t] ?? 0) + 1;

  const keyMoments = mine
    .filter((m) => isError(m) && (m.winProbDrop ?? 0) >= 6)
    .sort((a, b) => (b.winProbDrop ?? 0) - (a.winProbDrop ?? 0))
    .slice(0, 6);

  let weakestPhase: GamePhase | null = null;
  let worst = 0;
  for (const p of PHASES) {
    const score = phases[p].serious * 2 + phases[p].errors;
    if (score > worst) {
      worst = score;
      weakestPhase = p;
    }
  }

  return {
    accuracy: {
      w: wd.length ? computeAverageAccuracy(wd) : null,
      b: bd.length ? computeAverageAccuracy(bd) : null,
    },
    counts,
    phases,
    tags,
    keyMoments,
    weakestPhase,
  };
}

/** The player's move that cost the most, if any cost enough to matter. */
export function turningMove(moves: AnalyzedMove[], userColor: Color): AnalyzedMove | null {
  return (
    moves
      .filter((m) => m.color === userColor && (isSerious(m) || (m.winProbDrop ?? 0) >= 12))
      .sort((a, b) => (b.winProbDrop ?? 0) - (a.winProbDrop ?? 0))[0] ?? null
  );
}

/** One-line headline for the game's turning point. */
export function turningPoint(moves: AnalyzedMove[], userColor: Color): string | null {
  const worst = turningMove(moves, userColor);
  if (!worst) return null;
  const n = reviewMoveNumber(worst);
  const before = Math.round(worst.winProbBefore ?? 50);
  const after = Math.round(worst.winProbAfter ?? 50);
  const verb = before >= 60 ? 'You were doing well, then' : before <= 40 ? 'You were struggling, and' : 'The game was balanced, then';
  return `${verb} move ${n} (${worst.san}) cut your winning chances from ${before}% to ${after}%.`;
}

export interface Patterns {
  games: number;
  record: { win: number; loss: number; draw: number };
  accuracy: number | null;
  phases: Record<GamePhase, { errors: number; serious: number; moves: number }>;
  tags: Partial<Record<MistakeTag, number>>;
  openings: { name: string; games: number; score: number }[];
}

/** Habits across every saved game, to show what to work on. */
export function aggregatePatterns(games: ReviewedGame[]): Patterns {
  const record = { win: 0, loss: 0, draw: 0 };
  const phases = {
    opening: { errors: 0, serious: 0, moves: 0 },
    middlegame: { errors: 0, serious: 0, moves: 0 },
    endgame: { errors: 0, serious: 0, moves: 0 },
  } as Patterns['phases'];
  const tags: Patterns['tags'] = {};
  const accs: number[] = [];
  const opens = new Map<string, { games: number; pts: number }>();

  for (const g of games) {
    if (g.result !== 'unknown') record[g.result]++;
    const mine = g.moves.filter((m) => m.color === g.userColor);
    const d = mine.filter((m) => accDrop(m) !== undefined).map((m) => accDrop(m)!);
    if (d.length) accs.push(computeAverageAccuracy(d));
    for (const m of mine) {
      const ph = phases[m.phase ?? 'middlegame'];
      ph.moves++;
      if (isError(m)) ph.errors++;
      if (isSerious(m)) ph.serious++;
      for (const t of m.tags ?? []) tags[t] = (tags[t] ?? 0) + 1;
    }
    if (g.opening && g.result !== 'unknown') {
      const o = opens.get(g.opening) ?? { games: 0, pts: 0 };
      o.games++;
      o.pts += g.result === 'win' ? 1 : g.result === 'draw' ? 0.5 : 0;
      opens.set(g.opening, o);
    }
  }

  return {
    games: games.length,
    record,
    accuracy: accs.length ? Math.round((accs.reduce((a, b) => a + b, 0) / accs.length) * 10) / 10 : null,
    phases,
    tags,
    openings: [...opens.entries()]
      .map(([name, o]) => ({ name, games: o.games, score: o.pts / o.games }))
      .sort((a, b) => b.games - a.games)
      .slice(0, 6),
  };
}

import { reviewMoveNumber } from '../../utils/reviewMoveNumber';
/**
 * Looks across your recent analysed games: estimates your rating, spots habits
 * (like never castling) and turns what it finds into a training plan.
 */
import { Chess } from 'chess.js';
import type { ActiveTab, AnalyzedMove, Color, GamePhase, MistakeTag, ReviewedGame } from '../../types/chess';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { isError, isSerious, PHASES, TAG_LABEL } from './gameStats';

// ---------- rating estimate ----------

export interface RatingEstimate {
  rating: number;
  low: number;
  high: number;
  games: number;
  /** Rating implied by results against the opponents' ratings (needs rated opponents). */
  fromResults: number | null;
  /** Rating implied by how accurately you played (average centipawn loss). */
  fromPlay: number | null;
  acpl: number | null;
  avgOpponent: number | null;
  record: { win: number; draw: number; loss: number };
}

/** Average centipawn loss across your non-book moves. */
export function averageCpLoss(games: ReviewedGame[]): number | null {
  let total = 0;
  let n = 0;
  for (const g of games) {
    g.moves.forEach((m, i) => {
      if (m.color !== g.userColor || m.classification === 'book') return;
      const loss = m.cpLoss ?? fallbackCpLoss(g.moves, i);
      if (loss === null) return;
      total += Math.min(300, loss);
      n++;
    });
  }
  return n >= 10 ? total / n : null;
}

const whiteCp = (m: AnalyzedMove): number | null => {
  const e = m.evalAfter;
  if (!e) return null;
  return e.type === 'mate' ? (e.value > 0 ? 1000 : e.value < 0 ? -1000 : 0) : Math.max(-1000, Math.min(1000, e.value));
};

/** For games saved before centipawn loss was recorded. */
function fallbackCpLoss(moves: AnalyzedMove[], i: number): number | null {
  const after = whiteCp(moves[i]);
  const before = i === 0 ? 0 : whiteCp(moves[i - 1]);
  if (after === null || before === null) return null;
  const diff = moves[i].color === 'w' ? before - after : after - before;
  return Math.max(0, diff);
}

/**
 * Rough fit of published average-centipawn-loss figures by rating (about 95 at 1200,
 * 45 at 1800, 22 at 2400): rating = 817 * ln(413 / ACPL).
 */
export function ratingFromAcpl(acpl: number): number {
  return Math.max(300, Math.min(2800, 817 * Math.log(413 / Math.max(acpl, 4))));
}

export function estimateRating(games: ReviewedGame[]): RatingEstimate | null {
  if (games.length === 0) return null;
  const record = { win: 0, draw: 0, loss: 0 };
  const opp: number[] = [];
  for (const g of games) {
    if (g.result === 'unknown') continue;
    record[g.result]++;
    const oe = g.userColor === 'w' ? g.blackElo : g.whiteElo;
    if (oe) opp.push(oe);
  }
  const known = record.win + record.draw + record.loss;
  const acpl = averageCpLoss(games);
  const fromPlay = acpl === null ? null : Math.round(ratingFromAcpl(acpl));

  let fromResults: number | null = null;
  let avgOpponent: number | null = null;
  if (opp.length >= 3) {
    avgOpponent = Math.round(opp.reduce((a, b) => a + b, 0) / opp.length);
    const score = (record.win + record.draw / 2 + 0.5) / (known + 1); // lightly smoothed
    const p = Math.max(0.05, Math.min(0.95, score));
    fromResults = Math.round(avgOpponent + 400 * Math.log10(p / (1 - p)));
  }

  let rating: number;
  if (fromResults !== null && fromPlay !== null) {
    const w = Math.min(0.6, known / 20);
    rating = fromResults * w + fromPlay * (1 - w);
  } else {
    rating = fromResults ?? fromPlay ?? 0;
  }
  if (!rating) return null;
  const spread = Math.max(120, Math.min(400, 420 / Math.sqrt(fromPlay === null ? known : games.length)));
  return {
    rating: Math.round(rating / 10) * 10,
    low: Math.round((rating - spread) / 10) * 10,
    high: Math.round((rating + spread) / 10) * 10,
    games: games.length,
    fromResults,
    fromPlay,
    acpl: acpl === null ? null : Math.round(acpl),
    avgOpponent,
    record,
  };
}

// ---------- habits ----------

export type Habit = 'no-castle' | 'undeveloped' | 'early-queen' | 'pawn-pushing';

export const HABIT_LABEL: Record<Habit, string> = {
  'no-castle': 'Not castling early',
  undeveloped: 'Leaving pieces undeveloped',
  'early-queen': 'Bringing the queen out early',
  'pawn-pushing': 'Too many pawn moves in the opening',
};

const HOME: Record<Color, string[]> = {
  w: ['b1', 'g1', 'c1', 'f1'],
  b: ['b8', 'g8', 'c8', 'f8'],
};

/** Opening habits visible from the first ten moves of one game. */
export function detectHabits(game: ReviewedGame): Habit[] {
  const mine = game.moves.filter((m) => m.color === game.userColor);
  const habits: Habit[] = [];

  if (mine.length >= 12 && !mine.slice(0, 12).some((m) => m.san.startsWith('O-O'))) habits.push('no-castle');

  if (mine.length >= 10) {
    const fen = mine[9].fenAfter;
    const board = new Chess(fen);
    const stuck = HOME[game.userColor].filter((sq) => {
      const p = board.get(sq as never);
      return p && p.color === game.userColor && (p.type === 'n' || p.type === 'b');
    }).length;
    if (stuck >= 3) habits.push('undeveloped');
  }

  if (mine.length >= 8 && mine.slice(0, 8).filter((m) => m.san.startsWith('Q')).length >= 2) habits.push('early-queen');

  if (mine.length >= 10 && mine.slice(0, 10).filter((m) => /^[a-h]/.test(m.san)).length >= 7) habits.push('pawn-pushing');

  return habits;
}

// ---------- puzzles from games ----------

export function gamePuzzleMotif(move: Pick<AnalyzedMove, 'tacticalMotif' | 'tags'>) {
  return move.tacticalMotif ?? (move.tags?.includes('missed-mate') ? 'Checkmate' : 'Best move');
}

export interface PuzzleSource {
  game: ReviewedGame;
  move: AnalyzedMove;
}

/** Positions where you went seriously wrong, newest games first, one per position. */
export function collectPuzzleSources(games: ReviewedGame[], tags?: MistakeTag[]): PuzzleSource[] {
  const seen = new Set<string>();
  const out: PuzzleSource[] = [];
  for (const game of games) {
    for (const move of game.moves) {
      if (move.color !== game.userColor || !isSerious(move)) continue;
      if (!move.bestMoveUci || move.bestMoveUci === move.uci) continue;
      if (tags && !(move.tags ?? []).some((t) => tags.includes(t))) continue;
      const key = move.fenBefore.split(' ').slice(0, 4).join(' ');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ game, move });
    }
  }
  return out;
}

// ---------- middlegame diagnostics (Aimchess-style) ----------

export interface MiddlegameDiagnostics {
  /** Average player Win% at move 10, 20, and 30 across games that reached that move. */
  trajectory: { move: number; avgWin: number; sample: number }[];
  /** Games where you reached >= 72% win chance and converted to a win. */
  capitalization: { won: number; total: number };
  /** Games where you fell into a worse spot (20%–40% win chance) and saved a draw or win. */
  resilience: { saved: number; total: number };
  /** Move window where your first serious mistake (>= 12% drop) occurred in each game. */
  firstErrorWindows: { label: string; count: number }[];
  /** Most frequent mistake tags specifically in the middlegame. */
  middlegameTags: [MistakeTag, number][];
  middlegameErrorCount: number;
}

export function computeMiddlegameDiagnostics(games: ReviewedGame[]): MiddlegameDiagnostics {
  const checkpoints = [10, 20, 30];
  const sums = new Map<number, { total: number; count: number }>(
    checkpoints.map((m) => [m, { total: 0, count: 0 }])
  );

  const capitalization = { won: 0, total: 0 };
  const resilience = { saved: 0, total: 0 };
  const windows = [
    { label: 'Moves 1–10', min: 1, max: 10, count: 0 },
    { label: 'Moves 11–20', min: 11, max: 20, count: 0 },
    { label: 'Moves 21–30', min: 21, max: 30, count: 0 },
    { label: 'Moves 31+', min: 31, max: Infinity, count: 0 },
  ];
  const midTags: Partial<Record<MistakeTag, number>> = {};
  let middlegameErrorCount = 0;

  for (const g of games) {
    const mine = g.moves.filter((m) => m.color === g.userColor);
    const winAt = (m: AnalyzedMove): number | null => {
      if (m.winProbAfter !== undefined) return m.winProbAfter;
      if (m.evalAfter) return evalToPlayerWinPercent(m.evalAfter, g.userColor);
      return null;
    };

    for (const targetMove of checkpoints) {
      const mv = mine.find((m) => reviewMoveNumber(m) === targetMove);
      if (mv) {
        const w = winAt(mv);
        if (w !== null) {
          const entry = sums.get(targetMove)!;
          entry.total += w;
          entry.count += 1;
        }
      }
    }

    let reachedWinning = false;
    let reachedWorse = false;
    let recordedFirstError = false;

    for (const m of mine) {
      const w = winAt(m);
      if (w !== null) {
        if (w >= 72) reachedWinning = true;
        if (w >= 20 && w <= 40) reachedWorse = true;
      }
      if (!recordedFirstError && (m.winProbDrop ?? 0) >= 12) {
        recordedFirstError = true;
        const moveNum = reviewMoveNumber(m);
        const bucket = windows.find((b) => moveNum >= b.min && moveNum <= b.max);
        if (bucket) bucket.count += 1;
      }
      if ((m.phase ?? 'middlegame') === 'middlegame' && isError(m)) {
        middlegameErrorCount += 1;
        for (const t of m.tags ?? []) {
          midTags[t] = (midTags[t] ?? 0) + 1;
        }
      }
    }

    if (g.result === 'unknown') continue;
    if (reachedWinning) {
      capitalization.total += 1;
      if (g.result === 'win') capitalization.won += 1;
    }
    if (reachedWorse) {
      resilience.total += 1;
      if (g.result !== 'loss') resilience.saved += 1;
    }
  }

  return {
    trajectory: checkpoints
      .map((move) => {
        const s = sums.get(move)!;
        return { move, avgWin: s.count ? Math.round(s.total / s.count) : 50, sample: s.count };
      })
      .filter((t) => t.sample > 0),
    capitalization,
    resilience,
    firstErrorWindows: windows.map(({ label, count }) => ({ label, count })),
    middlegameTags: (Object.entries(midTags) as [MistakeTag, number][])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5),
    middlegameErrorCount,
  };
}

// ---------- training plan ----------

export type PlanAction =
  | { kind: 'puzzles'; label: string; tags?: MistakeTag[]; count: number }
  | { kind: 'course'; label: string; courseName: string }
  | { kind: 'tab'; label: string; tab: ActiveTab };

export interface PlanItem {
  id: string;
  title: string;
  evidence: string;
  advice: string;
  actions: PlanAction[];
  weight: number;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function buildPlan(games: ReviewedGame[]): PlanItem[] {
  const n = games.length;
  if (n === 0) return [];
  const items: PlanItem[] = [];

  const mine = games.flatMap((g) => g.moves.filter((m) => m.color === g.userColor));
  const tagCount: Partial<Record<MistakeTag, number>> = {};
  for (const m of mine) if (isError(m)) for (const t of m.tags ?? []) tagCount[t] = (tagCount[t] ?? 0) + 1;
  const c = (t: MistakeTag) => tagCount[t] ?? 0;
  const puzzlesFor = (tags: MistakeTag[]) => collectPuzzleSources(games, tags).length;

  const hung = c('hung-piece');
  if (hung >= 2) {
    items.push({
      id: 'hung',
      title: 'Stop leaving pieces undefended',
      evidence: `${TAG_LABEL['hung-piece']} ${plural(hung, 'time')} in your last ${plural(n, 'game')}.`,
      advice: 'Before every move ask: what can my opponent capture afterwards? Train your eye on loose pieces.',
      actions: [
        { kind: 'puzzles', label: 'Practise my hung-piece positions', tags: ['hung-piece'], count: puzzlesFor(['hung-piece']) },
        { kind: 'tab', label: 'Vision Gym', tab: 'vision' },
      ],
      weight: hung * 3,
    });
  }

  const tactics = c('missed-win') + c('missed-forcing') + c('missed-mate');
  if (tactics >= 2) {
    items.push({
      id: 'tactics',
      title: 'Spot tactics and forcing moves',
      evidence: `You missed a winning capture, check or mate ${plural(tactics, 'time')}.`,
      advice: 'List every check, capture and threat for both sides before settling on a quiet move.',
      actions: [
        {
          kind: 'puzzles',
          label: 'Practise my missed tactics',
          tags: ['missed-win', 'missed-forcing', 'missed-mate'],
          count: puzzlesFor(['missed-win', 'missed-forcing', 'missed-mate']),
        },
        { kind: 'tab', label: 'Tactics Trainer', tab: 'tactics' },
      ],
      weight: tactics * 2.5,
    });
  }

  if (c('allowed-mate') >= 1) {
    items.push({
      id: 'king-safety',
      title: 'Watch your king’s safety',
      evidence: `${plural(c('allowed-mate'), 'move')} allowed a forced checkmate.`,
      advice: 'Check what checks your opponent has against your king before every move.',
      actions: [
        { kind: 'puzzles', label: 'Practise those positions', tags: ['allowed-mate'], count: puzzlesFor(['allowed-mate']) },
      ],
      weight: c('allowed-mate') * 4,
    });
  }

  if (c('time-trouble') >= 2) {
    items.push({
      id: 'clock',
      title: 'Manage your clock',
      evidence: `${plural(c('time-trouble'), 'mistake')} came with very little time left.`,
      advice: 'Play the easy opening moves quicker to save time for the critical positions. Try the timed Clutch tier in Situations.',
      actions: [{ kind: 'tab', label: 'Situations (Clutch tier)', tab: 'situations' }],
      weight: c('time-trouble') * 2,
    });
  }

  // Middlegame positional concepts (King safety, piece activity, pawn structure, bad trades, missed plans)
  const positionalTags: MistakeTag[] = [
    'king-safety',
    'piece-activity',
    'pawn-structure',
    'bad-trade',
    'missed-plan',
    'positional',
  ];
  const midPosCount = positionalTags.reduce((sum, t) => sum + c(t), 0);
  if (midPosCount >= 2) {
    const topPosTag = positionalTags
      .map((t) => [t, c(t)] as const)
      .sort((a, b) => b[1] - a[1])[0][0];
    items.push({
      id: 'middlegame-plans',
      title: 'Build clear middlegame plans',
      evidence: `${plural(midPosCount, 'positional slip')} across your last ${plural(n, 'game')} (most often: ${TAG_LABEL[topPosTag]}).`,
      advice:
        'Before moving in the middlegame, run the 5-step checklist: opponent’s threat, loose pieces, king safety, worst-placed piece, and pawn breaks.',
      actions: [
        { kind: 'tab', label: 'Middlegame Academy', tab: 'middlegame' },
        {
          kind: 'puzzles',
          label: 'Drill my positional slips',
          tags: positionalTags,
          count: puzzlesFor(positionalTags),
        },
      ],
      weight: midPosCount * 2.2,
    });
  }

  // Advantage capitalization check (winning games thrown away)
  const diag = computeMiddlegameDiagnostics(games);
  if (diag.capitalization.total >= 2 && diag.capitalization.won / diag.capitalization.total < 0.65) {
    const blown = diag.capitalization.total - diag.capitalization.won;
    items.push({
      id: 'capitalization',
      title: 'Convert winning positions cleanly',
      evidence: `You reached a winning position in ${plural(diag.capitalization.total, 'game')}, but let ${blown} slip away.`,
      advice:
        'When ahead, stop attacking wildly — trade queens/active pieces, neutralize your opponent’s counterplay, and convert patiently.',
      actions: [
        { kind: 'tab', label: 'Middlegame Academy', tab: 'middlegame' },
        { kind: 'tab', label: 'Endgame Conversion', tab: 'situations' },
      ],
      weight: blown * 3.5,
    });
  }

  const habitCount = new Map<Habit, number>();
  for (const g of games) for (const h of detectHabits(g)) habitCount.set(h, (habitCount.get(h) ?? 0) + 1);
  const habitAdvice: Record<Habit, string> = {
    'no-castle': 'Aim to castle by move 8-10 so your king is safe and your rooks join the game.',
    undeveloped: 'Get your knights and bishops out before attacking. Every move in the opening should develop a piece or fight for the center.',
    'early-queen': 'Bring the queen out later. It gets chased around and costs you tempo.',
    'pawn-pushing': 'Pawn moves are not development. Move a pawn only to claim the center or open lines for pieces.',
  };
  for (const [h, count] of habitCount) {
    if (count < Math.max(2, Math.ceil(n * 0.3))) continue;
    items.push({
      id: `habit-${h}`,
      title: HABIT_LABEL[h],
      evidence: `Seen in ${count} of your last ${plural(n, 'game')}.`,
      advice: habitAdvice[h],
      actions: [
        { kind: 'tab', label: 'Beginner Guide', tab: 'basics' },
        { kind: 'tab', label: 'Opening courses', tab: 'openings' },
      ],
      weight: count * 2,
    });
  }

  // Which phase leaks the most?
  const phase: Record<GamePhase, { moves: number; errors: number }> = {
    opening: { moves: 0, errors: 0 },
    middlegame: { moves: 0, errors: 0 },
    endgame: { moves: 0, errors: 0 },
  };
  for (const m of mine) {
    const ph = phase[m.phase ?? 'middlegame'];
    ph.moves++;
    if (isSerious(m) || m.classification === 'inaccuracy') ph.errors++;
  }
  let worst: GamePhase | null = null;
  let worstRate = 0;
  for (const p of PHASES) {
    if (phase[p].moves < 15) continue;
    const rate = phase[p].errors / phase[p].moves;
    if (rate > worstRate) {
      worstRate = rate;
      worst = p;
    }
  }
  if (worst && worstRate >= 0.12) {
    const pct = Math.round(worstRate * 100);
    const tab: ActiveTab = worst === 'opening' ? 'openings' : worst === 'endgame' ? 'pawn-races' : 'middlegame';
    items.push({
      id: `phase-${worst}`,
      title: `Strengthen your ${worst}`,
      evidence: `${pct}% of your ${worst} moves were inaccuracies or worse.`,
      advice:
        worst === 'opening'
          ? 'Learn one solid setup as White and one defence as Black in the Openings courses.'
          : worst === 'endgame'
          ? 'Pawn races and king-and-pawn endings are the fastest endgame wins to learn.'
          : 'Work through "Find the Plan" drills in Middlegame Academy, then spar key structures in Situations.',
      actions:
        worst === 'middlegame'
          ? [
              { kind: 'tab', label: 'Middlegame Academy', tab: 'middlegame' },
              { kind: 'tab', label: 'Spar Situations', tab: 'situations' },
            ]
          : [{ kind: 'tab', label: worst === 'opening' ? 'Opening courses' : 'Pawn Races', tab }],
      weight: pct / 3,
    });
  }

  // An opening that keeps going badly.
  const opens = new Map<string, { games: number; pts: number }>();
  for (const g of games) {
    if (g.result === 'unknown' || !g.opening) continue;
    const key = g.opening.split(':')[0];
    const o = opens.get(key) ?? { games: 0, pts: 0 };
    o.games++;
    o.pts += g.result === 'win' ? 1 : g.result === 'draw' ? 0.5 : 0;
    opens.set(key, o);
  }
  const bad = [...opens.entries()].filter(([, o]) => o.games >= 2 && o.pts / o.games <= 0.35).sort((a, b) => b[1].games - a[1].games)[0];
  if (bad) {
    items.push({
      id: 'opening-score',
      title: `Study the ${bad[0]}`,
      evidence: `You scored ${Math.round((bad[1].pts / bad[1].games) * 100)}% in ${plural(bad[1].games, 'game')} with it.`,
      advice: 'Open its course, see every variation, and save the lines you want to drill.',
      actions: [{ kind: 'course', label: `Open ${bad[0]} course`, courseName: bad[0] }],
      weight: bad[1].games * 2,
    });
  }

  return items.sort((a, b) => b.weight - a.weight).slice(0, 5);
}

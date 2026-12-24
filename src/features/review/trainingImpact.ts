/**
 * Checks whether kinds of mistakes you have practised appear less often in real games
 * played afterwards compared with games played before.
 *
 * Pure calculation (no database or React). Designed to stay honest:
 * - Compares rates per 100 comparable non-book moves (plus per game) so game length
 *   and missing endgames/clocks do not distort the picture.
 * - Requires at least MIN_GAMES_PER_SIDE comparable games and MIN_OPPORTUNITIES_PER_SIDE
 *   comparable moves on BOTH sides; below that, reports "insufficient" ("not enough games yet").
 *   Fewer than 5 games / 40 moves per side is dominated by single-game luck (one bad game or
 *   short trap swings the rate wildly), while 5+ games per side is the smallest window where
 *   multi-game rates begin to settle and stays reachable for a club player importing 10–20 games.
 * - Calls a change only when it is unlikely to be luck: a practical deadband, and a standard score of
 *   at least MIN_Z_SCORE that allows for some games being much worse than others. In simulated players
 *   whose play did not change, it says "rarer" 1 to 3% of the time (see the tests).
 * - Uses descriptive wording only (never claims causation).
 */
import type {
  AnalyzedMove,
  DrillProgress,
  MistakeTag,
  NemesisCard,
  PuzzleAttempt,
  ReviewedGame,
} from '../../types/chess';
import { SITUATION_DRILLS } from '../../data/situations';
import { isError } from './gameStats';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Minimum comparable games needed on EACH side (before and after training). */
export const MIN_GAMES_PER_SIDE = 5;

/** Minimum comparable non-book moves needed on EACH side (before and after training). */
export const MIN_OPPORTUNITIES_PER_SIDE = 40;

/** Minimum absolute rate change (mistakes per 100 comparable moves) to call a change. */
export const MIN_RATE_DIFF_PER_100 = 0.5;

/** Minimum relative change (15%) when baseline rate > 0. */
export const MIN_RELATIVE_CHANGE = 0.15;

/** Minimum standard score, the usual 95% level, so that luck is seldom called a change. */
export const MIN_Z_SCORE = 1.96;

export type TrainingAreaId =
  | 'hung-piece'
  | 'tactics'
  | 'king-safety'
  | 'positional'
  | 'endgame'
  | 'time-trouble';

export type ImpactStatus = 'rarer' | 'steady' | 'more-common' | 'insufficient';

export interface PeriodStats {
  games: number;
  opportunities: number;
  mistakes: number;
  /** Mistakes per 100 comparable moves, or null when opportunities === 0. */
  per100Moves: number | null;
  /** Mistakes per comparable game, or null when games === 0. */
  perGame: number | null;
  /** Moves and mistakes of each comparable game. */
  byGame: { opportunities: number; mistakes: number }[];
}

export interface TrainingSummary {
  /** Timestamp (ms) when qualifying training for this area first reached threshold. */
  trainedAt: number;
  practisedCards: number;
  puzzleAttempts: number;
  drills: number;
}

export interface AreaImpact {
  id: TrainingAreaId;
  label: string;
  /** Short description of what counts as a comparable opportunity for this area. */
  opportunityLabel: string;
  training: TrainingSummary;
  before: PeriodStats;
  after: PeriodStats;
  status: ImpactStatus;
  /** after.per100Moves - before.per100Moves (negative = rarer), null if insufficient. */
  diffPer100: number | null;
  /** (after - before) / before when before > 0, null if insufficient or before === 0. */
  relativeChange: number | null;
  /** Two-rate z-score, reduced when mistakes bunch up in a few games (negative = rarer), null if insufficient. */
  zScore: number | null;
  /** True when compared games span more than one time control (e.g. blitz and rapid). */
  mixedTimeControls: boolean;
}

export interface TrainingImpactInput {
  games: ReviewedGame[];
  nemesisCards: NemesisCard[];
  puzzleAttempts: PuzzleAttempt[];
  drillProgress: DrillProgress[];
}

export interface TrainingImpactReport {
  areas: AreaImpact[];
  totalAnalysedGames: number;
  anyMixedTimeControls: boolean;
}

const ENDGAME_SITUATION_IDS = new Set(
  SITUATION_DRILLS.filter(
    (d) =>
      d.category === 'Endgame Conversion' ||
      d.structureTag.includes('Endgame') ||
      d.structureTag.includes('Basic Mate')
  ).map((d) => d.id)
);

interface AreaDefinition {
  id: TrainingAreaId;
  label: string;
  opportunityLabel: string;
  tags: MistakeTag[];
  puzzleThemes: string[];
  minPuzzles: number;
  matchDrill?: (d: DrillProgress) => boolean;
  gameEligible?: (g: ReviewedGame) => boolean;
  isOpportunity: (m: AnalyzedMove) => boolean;
  isMistake: (m: AnalyzedMove) => boolean;
}

const isNonBookUserMove = (m: AnalyzedMove, userColor: ReviewedGame['userColor']) =>
  m.color === userColor && m.classification !== 'book';

const hasAnyTag = (m: AnalyzedMove, tags: MistakeTag[]) =>
  Boolean(m.tags && m.tags.some((t) => tags.includes(t)));

const TACTICAL_PUZZLE_THEMES = [
  'fork',
  'pin',
  'skewer',
  'discoveredAttack',
  'capturingDefender',
  'deflection',
  'attraction',
  'interference',
  'intermezzo',
  'xRayAttack',
  'trappedPiece',
  'sacrifice',
  'mateIn1',
  'mateIn2',
  'mateIn3',
  'smotheredMate',
  'backRankMate',
];

const AREA_DEFS: AreaDefinition[] = [
  {
    id: 'hung-piece',
    label: 'Hung pieces',
    opportunityLabel: 'non-book moves',
    tags: ['hung-piece'],
    puzzleThemes: ['hangingPiece'],
    minPuzzles: 3,
    isOpportunity: (m) => m.classification !== 'book',
    isMistake: (m) => isError(m) && hasAnyTag(m, ['hung-piece']),
  },
  {
    id: 'tactics',
    label: 'Missed tactics & mates',
    opportunityLabel: 'non-book moves',
    tags: ['missed-win', 'missed-forcing', 'missed-mate'],
    puzzleThemes: TACTICAL_PUZZLE_THEMES,
    minPuzzles: 5,
    isOpportunity: (m) => m.classification !== 'book',
    isMistake: (m) => isError(m) && hasAnyTag(m, ['missed-win', 'missed-forcing', 'missed-mate']),
  },
  {
    id: 'king-safety',
    label: 'King safety & mate threats',
    opportunityLabel: 'non-book moves',
    tags: ['allowed-mate', 'king-safety'],
    puzzleThemes: ['defensiveMove', 'backRankMate'],
    minPuzzles: 3,
    isOpportunity: (m) => m.classification !== 'book',
    isMistake: (m) => isError(m) && hasAnyTag(m, ['allowed-mate', 'king-safety']),
  },
  {
    id: 'positional',
    label: 'Middlegame & positional slips',
    opportunityLabel: 'non-book moves',
    tags: ['piece-activity', 'pawn-structure', 'bad-trade', 'missed-plan', 'positional'],
    puzzleThemes: [],
    minPuzzles: Infinity,
    matchDrill: (d) => d.module === 'middlegame' && d.attempts > 0,
    isOpportunity: (m) => m.classification !== 'book',
    isMistake: (m) =>
      isError(m) &&
      hasAnyTag(m, ['piece-activity', 'pawn-structure', 'bad-trade', 'missed-plan', 'positional']),
  },
  {
    id: 'endgame',
    label: 'Endgame mistakes',
    opportunityLabel: 'endgame moves',
    tags: [],
    puzzleThemes: ['endgame'],
    minPuzzles: 3,
    matchDrill: (d) =>
      d.attempts > 0 &&
      (d.module === 'pawn-races' || (d.module === 'situations' && ENDGAME_SITUATION_IDS.has(d.drillId))),
    isOpportunity: (m) => m.classification !== 'book' && m.phase === 'endgame',
    isMistake: (m) => isError(m) && m.phase === 'endgame',
  },
  {
    id: 'time-trouble',
    label: 'Time-trouble errors',
    opportunityLabel: 'moves in timed games',
    tags: ['time-trouble'],
    puzzleThemes: [],
    minPuzzles: Infinity,
    matchDrill: (d) => d.module === 'situations' && d.completedTiers.includes(4),
    gameEligible: (g) => g.moves.some((m) => m.color === g.userColor && m.clockSec !== undefined),
    isOpportunity: (m) => m.classification !== 'book',
    isMistake: (m) => isError(m) && hasAnyTag(m, ['time-trouble']),
  },
];

/**
 * When a saved My Mistakes card was actually practised, or null if it has never been reviewed.
 * Falls back cleanly for older cards created before `firstTrainedAt` was stored.
 */
export function cardTrainedAt(card: NemesisCard): number | null {
  const reviews = (card.reps ?? 0) + (card.lapses ?? 0);
  if (reviews <= 0) return null;
  if (typeof card.firstTrainedAt === 'number' && Number.isFinite(card.firstTrainedAt) && card.firstTrainedAt > 0) {
    return card.firstTrainedAt;
  }
  if (typeof card.lastTrainedAt === 'number' && Number.isFinite(card.lastTrainedAt) && card.lastTrainedAt > 0) {
    return card.lastTrainedAt;
  }
  const inferred = card.dueAt - Math.round((card.intervalDays ?? 0) * DAY_MS);
  if (Number.isFinite(inferred) && inferred > 0) {
    return Number.isFinite(card.createdAt) && card.createdAt > 0
      ? Math.max(card.createdAt, inferred)
      : inferred;
  }
  return Number.isFinite(card.createdAt) && card.createdAt > 0 ? card.createdAt : null;
}

function drillTrainedAt(drill: DrillProgress): number | null {
  const ts =
    typeof drill.firstPlayedAt === 'number' && Number.isFinite(drill.firstPlayedAt) && drill.firstPlayedAt > 0
      ? drill.firstPlayedAt
      : drill.lastPlayedAt;
  return Number.isFinite(ts) && ts > 0 ? ts : null;
}

function summarizeTraining(
  def: AreaDefinition,
  cards: NemesisCard[],
  puzzles: PuzzleAttempt[],
  drills: DrillProgress[]
): TrainingSummary | null {
  const qualifyingTimes: number[] = [];

  let practisedCards = 0;
  if (def.tags.length > 0) {
    for (const c of cards) {
      if (!c.tags || !c.tags.some((t) => def.tags.includes(t))) continue;
      const t = cardTrainedAt(c);
      if (t !== null) {
        practisedCards++;
        qualifyingTimes.push(t);
      }
    }
  }

  let matchingDrills = 0;
  if (def.matchDrill) {
    for (const d of drills) {
      if (!def.matchDrill(d)) continue;
      const t = drillTrainedAt(d);
      if (t !== null) {
        matchingDrills++;
        qualifyingTimes.push(t);
      }
    }
  }

  let matchingPuzzleTimes: number[] = [];
  if (def.puzzleThemes.length > 0) {
    const themeSet = new Set(def.puzzleThemes);
    matchingPuzzleTimes = puzzles
      .filter((p) => Number.isFinite(p.at) && p.at > 0 && p.themes.some((th) => themeSet.has(th)))
      .map((p) => p.at)
      .sort((a, b) => a - b);
    // Anchor at the Nth puzzle so one stray puzzle months earlier does not mark the split.
    if (matchingPuzzleTimes.length >= def.minPuzzles) {
      qualifyingTimes.push(matchingPuzzleTimes[def.minPuzzles - 1]);
    }
  }

  if (qualifyingTimes.length === 0) return null;

  return {
    trainedAt: Math.min(...qualifyingTimes),
    practisedCards,
    puzzleAttempts:
      matchingPuzzleTimes.length >= def.minPuzzles || practisedCards > 0 || matchingDrills > 0
        ? matchingPuzzleTimes.length
        : 0,
    drills: matchingDrills,
  };
}

function tallyPeriod(games: ReviewedGame[], def: AreaDefinition): PeriodStats {
  let comparableGames = 0;
  let opportunities = 0;
  let mistakes = 0;
  const byGame: PeriodStats['byGame'] = [];

  for (const g of games) {
    if (def.gameEligible && !def.gameEligible(g)) continue;
    let gameOpp = 0;
    let gameErr = 0;
    for (const m of g.moves) {
      if (!isNonBookUserMove(m, g.userColor)) continue;
      if (!def.isOpportunity(m)) continue;
      gameOpp++;
      if (def.isMistake(m)) gameErr++;
    }
    if (gameOpp === 0) continue;
    comparableGames++;
    opportunities += gameOpp;
    mistakes += gameErr;
    byGame.push({ opportunities: gameOpp, mistakes: gameErr });
  }

  return {
    games: comparableGames,
    opportunities,
    mistakes,
    per100Moves: opportunities > 0 ? (mistakes / opportunities) * 100 : null,
    perGame: comparableGames > 0 ? mistakes / comparableGames : null,
    byGame,
  };
}

/**
 * How much more the mistakes vary from game to game than chance alone explains (1 = no more).
 * One terrible game holds many mistakes at once, so counting each as separate evidence overstates it.
 */
function dispersion(periods: PeriodStats[]): number {
  let chi = 0;
  let games = 0;
  for (const p of periods) {
    const rate = p.mistakes / p.opportunities;
    if (rate > 0) {
      for (const g of p.byGame) {
        const expected = rate * g.opportunities;
        chi += (g.mistakes - expected) ** 2 / expected;
      }
    }
    games += p.games;
  }
  return Math.max(1, chi / (games - periods.length));
}

function hasMixedTimeControls(games: ReviewedGame[]): boolean {
  const classes = new Set<string>();
  for (const g of games) {
    const tc = g.timeClass?.trim().toLowerCase();
    if (tc) classes.add(tc);
  }
  return classes.size > 1;
}

const STATUS_ORDER: Record<ImpactStatus, number> = {
  rarer: 0,
  'more-common': 1,
  steady: 2,
  insufficient: 3,
};

/** Evaluates before-vs-after mistake rates across every area the player has trained. */
export function evaluateTrainingImpact(input: TrainingImpactInput): TrainingImpactReport {
  const validGames = input.games.filter((g) => Number.isFinite(g.playedAt) && g.playedAt > 0);
  const areas: AreaImpact[] = [];

  for (const def of AREA_DEFS) {
    const training = summarizeTraining(def, input.nemesisCards, input.puzzleAttempts, input.drillProgress);
    if (!training) continue;

    const beforeGames = validGames.filter((g) => g.playedAt < training.trainedAt);
    const afterGames = validGames.filter((g) => g.playedAt >= training.trainedAt);

    const before = tallyPeriod(beforeGames, def);
    const after = tallyPeriod(afterGames, def);

    const enoughData =
      before.games >= MIN_GAMES_PER_SIDE &&
      after.games >= MIN_GAMES_PER_SIDE &&
      before.opportunities >= MIN_OPPORTUNITIES_PER_SIDE &&
      after.opportunities >= MIN_OPPORTUNITIES_PER_SIDE;

    let status: ImpactStatus = 'insufficient';
    let diffPer100: number | null = null;
    let relativeChange: number | null = null;
    let zScore: number | null = null;

    if (enoughData && before.per100Moves !== null && after.per100Moves !== null) {
      diffPer100 = after.per100Moves - before.per100Moves;
      relativeChange = before.per100Moves > 0 ? diffPer100 / before.per100Moves : null;
      const pooled = (before.mistakes + after.mistakes) / (before.opportunities + after.opportunities);
      if (pooled === 0) {
        zScore = 0;
        status = 'steady';
      } else {
        const se = Math.sqrt(dispersion([before, after]) * pooled * (1 / before.opportunities + 1 / after.opportunities));
        zScore = se > 0 ? (after.mistakes / after.opportunities - before.mistakes / before.opportunities) / se : 0;
        const enoughDiff = Math.abs(diffPer100) >= MIN_RATE_DIFF_PER_100;
        const enoughRel = relativeChange === null ? true : Math.abs(relativeChange) >= MIN_RELATIVE_CHANGE;
        const aboveNoise = Math.abs(zScore) >= MIN_Z_SCORE;
        if (enoughDiff && enoughRel && aboveNoise) {
          status = diffPer100 < 0 ? 'rarer' : 'more-common';
        } else {
          status = 'steady';
        }
      }
    }

    const usedGames = [...beforeGames, ...afterGames].filter((g) => {
      if (def.gameEligible && !def.gameEligible(g)) return false;
      return g.moves.some((m) => isNonBookUserMove(m, g.userColor) && def.isOpportunity(m));
    });

    areas.push({
      id: def.id,
      label: def.label,
      opportunityLabel: def.opportunityLabel,
      training,
      before,
      after,
      status,
      diffPer100,
      relativeChange,
      zScore,
      mixedTimeControls: hasMixedTimeControls(usedGames),
    });
  }

  areas.sort((a, b) => {
    const orderDiff = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
    if (orderDiff !== 0) return orderDiff;
    const gamesDiff = b.before.games + b.after.games - (a.before.games + a.after.games);
    if (gamesDiff !== 0) return gamesDiff;
    return b.training.trainedAt - a.training.trainedAt;
  });

  return {
    areas,
    totalAnalysedGames: validGames.length,
    anyMixedTimeControls: areas.some((a) => a.status !== 'insufficient' && a.mixedTimeControls),
  };
}

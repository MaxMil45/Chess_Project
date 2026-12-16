import type { Color, EngineLine, EvalScore, MoveClassification } from '../types/chess';

/** Current analysis & classification model version (v2 = Chess.com Expected Points aligned). */
export const ANALYSIS_VERSION = 2;

/**
 * Standard Expected Points / Win-Probability logistic curve (matching Lichess & Chess.com's
 * +100cp ≈ 59%, +200cp ≈ 68%, +300cp ≈ 75%, +500cp ≈ 86% Expected Points model).
 * Rating-neutral so move labels stay consistent with Chess.com regardless of PGN Elo headers.
 * Returns White's expected score in [0, 100].
 */
export function evalToWhiteWinPercent(score: EvalScore): number {
  if (score.type === 'mate') {
    if (score.value > 0) return 100;
    if (score.value < 0) return 0;
    return 50;
  }
  const cp = Math.max(-1500, Math.min(1500, score.value));
  const raw = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
  return Math.max(0, Math.min(100, raw));
}

export function evalToPlayerWinPercent(score: EvalScore, playerColor: Color): number {
  const whitePct = evalToWhiteWinPercent(score);
  return playerColor === 'w' ? whitePct : 100 - whitePct;
}

/**
 * Formats an EvalScore for UI display (e.g. "+1.4", "-0.3", "M4").
 */
export function formatEvalScore(score: EvalScore | null): string {
  if (!score) return '0.0';
  if (score.type === 'mate') {
    const sign = score.value > 0 ? '+' : '-';
    return `${sign}M${Math.abs(score.value)}`;
  }
  const pawns = score.value / 100;
  if (Math.abs(pawns) < 0.05) return '0.0';
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

/**
 * Computes sharpness ("knife-edge index") from MultiPV lines:
 * how much Expected Points (Win%) you lose if you play the 2nd-best move instead of the best move.
 */
export function computeSharpness(lines: EngineLine[], sideToMove: Color): number {
  if (lines.length < 2) return 0;
  const best = evalToPlayerWinPercent(lines[0].score, sideToMove);
  const second = evalToPlayerWinPercent(lines[1].score, sideToMove);
  return Math.max(0, Math.round(best - second));
}

function mateAgainstPlies(score: EvalScore | undefined, color: Color | undefined): number | null {
  if (!score || !color || score.type !== 'mate') return null;
  const losing = color === 'w' ? score.value < 0 : score.value > 0;
  return losing ? Math.abs(score.value) : null;
}

export interface ClassifyMoveParams {
  winProbBefore: number;
  winProbAfter: number;
  playedUci: string;
  bestUci: string;
  sharpness: number;
  evalBefore?: EvalScore;
  evalAfter?: EvalScore;
  playerColor?: Color;
  cpLoss?: number;
  legalMovesCount?: number;
  isSimpleRecapture?: boolean;
  winProbSecond?: number;
}

/**
 * Chess.com Expected Points aligned deterministic move classification:
 * - Best: engine #1 move (0% expected points lost) or tied within 0.25% & <= 10cp
 * - Excellent: 0% – 2% expected points lost
 * - Good: 2% – 5%
 * - Inaccuracy: 5% – 10%
 * - Mistake: 10% – 20%
 * - Blunder: > 20%
 * - Great (!): only good move in a non-trivial position (>= 15% gap to #2, not forced,
 *   not a routine recapture, and #2 isn't already easily winning)
 */
export function classifyMove(params: ClassifyMoveParams): {
  classification: MoveClassification;
  drop: number;
} {
  const {
    winProbBefore,
    winProbAfter,
    playedUci,
    bestUci,
    sharpness,
    evalBefore,
    evalAfter,
    playerColor,
    cpLoss,
    legalMovesCount,
    isSimpleRecapture,
    winProbSecond,
  } = params;

  // Playing Stockfish's #1 choice always counts as 0 expected-points loss (eliminates horizon noise).
  const isEngineTop = Boolean(bestUci && playedUci === bestUci);
  const drop = isEngineTop ? 0 : Math.max(0, winProbBefore - winProbAfter);

  const mateBefore = mateAgainstPlies(evalBefore, playerColor);
  const mateAfter = mateAgainstPlies(evalAfter, playerColor);
  const fasterMateAgainst =
    !isEngineTop && mateBefore !== null && mateAfter !== null && mateAfter < mateBefore;

  // Don't label a random move in a dead-lost position "Best" just because the sigmoid is flat.
  const isExactBest =
    isEngineTop ||
    (!fasterMateAgainst && drop <= 0.25 && (cpLoss === undefined || cpLoss <= 10));

  // Great move (!): finding the only good move in a critical non-trivial position.
  const eligibleForGreat =
    (isExactBest || (!fasterMateAgainst && drop <= 1.0 && (cpLoss === undefined || cpLoss <= 15))) &&
    sharpness >= 15 &&
    winProbBefore >= 25 &&
    (legalMovesCount === undefined || legalMovesCount >= 2) &&
    !isSimpleRecapture &&
    (winProbSecond === undefined || winProbSecond < 80);

  if (eligibleForGreat) {
    return { classification: 'great', drop };
  }

  if (isExactBest) return { classification: 'best', drop };
  if (fasterMateAgainst) {
    return { classification: mateBefore! - mateAfter! >= 2 ? 'inaccuracy' : 'good', drop };
  }
  if (drop <= 2.0) return { classification: 'excellent', drop };
  if (drop <= 5.0) return { classification: 'good', drop };
  if (drop <= 10.0) return { classification: 'inaccuracy', drop };
  if (drop <= 20.0) return { classification: 'mistake', drop };
  return { classification: 'blunder', drop };
}

export function getClassificationMeta(c?: MoveClassification): {
  symbol: string;
  label: string;
  color: string;
  bg: string;
} {
  switch (c) {
    case 'brilliant':
      return { symbol: '!!', label: 'Brilliant', color: '#26c2a3', bg: 'rgba(38,194,163,0.2)' };
    case 'great':
      return { symbol: '!', label: 'Great Move', color: '#5c9ce6', bg: 'rgba(92,156,230,0.18)' };
    case 'best':
      return { symbol: '★', label: 'Best', color: '#81b64c', bg: 'rgba(129,182,76,0.18)' };
    case 'excellent':
      return { symbol: '👍', label: 'Excellent', color: '#96bc4b', bg: 'rgba(150,188,75,0.14)' };
    case 'miss':
      return { symbol: '✕', label: 'Miss', color: '#ee6b6e', bg: 'rgba(238,107,110,0.18)' };
    case 'good':
      return { symbol: '✓', label: 'Good', color: '#96bc4b', bg: 'rgba(150,188,75,0.12)' };
    case 'book':
      return { symbol: '📖', label: 'Book', color: '#c4a46c', bg: 'rgba(196,164,108,0.15)' };
    case 'inaccuracy':
      return { symbol: '?!', label: 'Inaccuracy', color: '#f7c631', bg: 'rgba(247,198,49,0.16)' };
    case 'mistake':
      return { symbol: '?', label: 'Mistake', color: '#e68a2e', bg: 'rgba(230,138,46,0.18)' };
    case 'blunder':
      return { symbol: '??', label: 'Blunder', color: '#e04f4f', bg: 'rgba(224,79,79,0.2)' };
    default:
      return { symbol: '', label: '', color: '#a1a1aa', bg: 'transparent' };
  }
}

/**
 * Per-move accuracy from Expected Points (Win%) loss:
 * accuracy = 103.1668 * exp(-0.04354 * drop) - 3.1669, clamped to [0, 100].
 * Best and Book moves pass drop = 0 -> 100% accuracy.
 */
export function moveAccuracyFromDrop(winProbDrop: number): number {
  const drop = Math.max(0, winProbDrop);
  if (drop === 0) return 100;
  const raw = 103.1668 * Math.exp(-0.04354 * drop) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

export function computeAverageAccuracy(drops: number[]): number {
  if (drops.length === 0) return 100;
  const total = drops.reduce((sum, d) => sum + moveAccuracyFromDrop(d), 0);
  return Math.round((total / drops.length) * 10) / 10;
}


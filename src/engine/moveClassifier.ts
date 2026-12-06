import type { Color, EngineLine, EvalScore, MoveClassification } from '../types/chess';

/**
 * Lichess's deterministic centipawn-to-win-probability sigmoid.
 * Returns White's expected win% in [0, 100].
 */
export function evalToWhiteWinPercent(score: EvalScore, rating?: number): number {
  if (score.type === 'mate') {
    if (score.value > 0) return 100;
    if (score.value < 0) return 0;
    return 50;
  }
  const cp = Math.max(-1500, Math.min(1500, score.value));
  const raw = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * ratingScale(rating) * cp)) - 1);
  return Math.max(0, Math.min(100, raw));
}

/**
 * The cp->win% curve above is fitted to strong players. Club players convert and throw away
 * advantages far more often, so the same centipawn lead is worth less to them. Softening the
 * curve for lower ratings stops 400cp swings from being called blunders when, at that level,
 * the game is still very much alive. 1.0 at 2300+, down to 0.5 at 400.
 */
export function ratingScale(rating?: number): number {
  if (!rating || !Number.isFinite(rating)) return 1;
  return Math.max(0.5, Math.min(1, 0.5 + ((rating - 400) / 1900) * 0.5));
}

export function evalToPlayerWinPercent(score: EvalScore, playerColor: Color, rating?: number): number {
  const whitePct = evalToWhiteWinPercent(score, rating);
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
 * how much Win% you lose if you play the 2nd-best move instead of the best move.
 */
export function computeSharpness(lines: EngineLine[], sideToMove: Color): number {
  if (lines.length < 2) return 0;
  const best = evalToPlayerWinPercent(lines[0].score, sideToMove);
  const second = evalToPlayerWinPercent(lines[1].score, sideToMove);
  return Math.max(0, Math.round(best - second));
}

/**
 * Pure deterministic move classification based on Win% delta and sharpness.
 */
export function classifyMove(params: {
  winProbBefore: number;
  winProbAfter: number;
  playedUci: string;
  bestUci: string;
  sharpness: number;
}): { classification: MoveClassification; drop: number } {
  const { winProbBefore, winProbAfter, playedUci, bestUci, sharpness } = params;
  const drop = Math.max(0, winProbBefore - winProbAfter);

  const top = playedUci === bestUci || drop <= 0.4;
  // Only-move / knife-edge find!
  if ((top || drop <= 1.2) && sharpness >= 12 && winProbBefore >= 20) {
    return { classification: 'great', drop };
  }
  if (top) return { classification: 'best', drop };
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
      return { symbol: '!', label: 'Great Only-Move', color: '#5c9ce6', bg: 'rgba(92,156,230,0.18)' };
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
 * Lichess-style deterministic per-move accuracy from Win% loss:
 * accuracy = 103.1668 * exp(-0.04354 * drop) - 3.1669, clamped to [0, 100].
 */
export function moveAccuracyFromDrop(winProbDrop: number): number {
  const drop = Math.max(0, winProbDrop);
  const raw = 103.1668 * Math.exp(-0.04354 * drop) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

export function computeAverageAccuracy(drops: number[]): number {
  if (drops.length === 0) return 100;
  const total = drops.reduce((sum, d) => sum + moveAccuracyFromDrop(d), 0);
  return Math.round((total / drops.length) * 10) / 10;
}


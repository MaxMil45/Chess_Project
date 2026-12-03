import { Chess } from 'chess.js';
import type { Color } from '../types/chess';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

export interface PassedPawnGeometry {
  square: string;
  color: Color;
  fileIdx: number; // 0..7
  rank: number; // 1..8
  promoSquare: string;
  temposToQueen: number;
  squareBox: {
    minFile: number;
    maxFile: number;
    minRank: number;
    maxRank: number;
  };
  enemyKingInsideSquare: boolean;
  keySquares: string[];
}

export interface OppositionInfo {
  type: 'direct' | 'diagonal' | 'distant' | 'none';
  holder: Color | null; // Side who DOES NOT have to move holds opposition
  whiteKing: string;
  blackKing: string;
  fileDist: number;
  rankDist: number;
}

export interface PawnGeometryAnalysis {
  passedPawns: PassedPawnGeometry[];
  opposition: OppositionInfo | null;
  fastestWhiteTempo: number | null;
  fastestBlackTempo: number | null;
  raceSummary: string;
}

export function sqToCoords(sq: string): { file: number; rank: number } {
  return {
    file: sq.charCodeAt(0) - 97,
    rank: parseInt(sq[1], 10),
  };
}

export function coordsToSq(file: number, rank: number): string | null {
  if (file < 0 || file > 7 || rank < 1 || rank > 8) return null;
  return `${FILES[file]}${rank}`;
}

/**
 * Pure deterministic King & Pawn endgame geometry engine:
 * - Passed pawn detection
 * - Dynamic Rule of the Square (including 2nd/7th rank double-push adjustment & turn tempo)
 * - Key / Critical squares in front of pawns
 * - Direct, diagonal, and distant opposition parity
 * - Raw race tempo estimator
 */
export function analyzePawnGeometry(fen: string): PawnGeometryAnalysis {
  const chess = new Chess(fen);
  const board = chess.board();
  const turn = chess.turn() as Color;

  const whitePawns: { file: number; rank: number; sq: string }[] = [];
  const blackPawns: { file: number; rank: number; sq: string }[] = [];
  let whiteKing: { file: number; rank: number; sq: string } | null = null;
  let blackKing: { file: number; rank: number; sq: string } | null = null;

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = board[r][f];
      if (!cell) continue;
      const rank = 8 - r;
      const sq = `${FILES[f]}${rank}`;
      if (cell.type === 'p') {
        if (cell.color === 'w') whitePawns.push({ file: f, rank, sq });
        else blackPawns.push({ file: f, rank, sq });
      } else if (cell.type === 'k') {
        if (cell.color === 'w') whiteKing = { file: f, rank, sq };
        else blackKing = { file: f, rank, sq };
      }
    }
  }

  const passedPawns: PassedPawnGeometry[] = [];

  const checkPassed = (
    pawn: { file: number; rank: number; sq: string },
    color: Color
  ) => {
    const enemies = color === 'w' ? blackPawns : whitePawns;
    const isBlockedByEnemyPawn = enemies.some((ep) => {
      if (Math.abs(ep.file - pawn.file) > 1) return false;
      return color === 'w' ? ep.rank > pawn.rank : ep.rank < pawn.rank;
    });
    if (isBlockedByEnemyPawn) return;

    // Effective steps to queen (accounting for initial 2-square jump)
    let stepsToQueen = color === 'w' ? 8 - pawn.rank : pawn.rank - 1;
    const canDoubleJump =
      (color === 'w' && pawn.rank === 2) || (color === 'b' && pawn.rank === 7);
    if (canDoubleJump) {
      // Check if intermediate & target squares are empty
      const step1 = coordsToSq(pawn.file, color === 'w' ? 3 : 6);
      const step2 = coordsToSq(pawn.file, color === 'w' ? 4 : 5);
      if (step1 && step2 && !chess.get(step1 as any) && !chess.get(step2 as any)) {
        stepsToQueen -= 1;
      }
    }

    // Rule of the square side length:
    // If the pawn's side is to move, the box is stepsToQueen squares wide/tall from promo rank
    // Wait: geometrically, if pawn is on rank r (or effectively r+1 if on 2nd rank),
    // distance to promotion is D. Enemy king needs max(|kf - pf|, |kr - promoRank|) <= D
    // when enemy is to move, or <= D - 1 when pawn side is to move.
    const effectiveDist = stepsToQueen;
    const boxRadius = turn === color ? Math.max(0, effectiveDist - 1) : effectiveDist;

    const promoRank = color === 'w' ? 8 : 1;
    const minFile = Math.max(0, pawn.file - boxRadius);
    const maxFile = Math.min(7, pawn.file + boxRadius);
    const minRank = color === 'w' ? Math.max(1, 8 - boxRadius) : 1;
    const maxRank = color === 'w' ? 8 : Math.min(8, 1 + boxRadius);

    const enemyKing = color === 'w' ? blackKing : whiteKing;
    let enemyKingInsideSquare = false;
    if (enemyKing) {
      const chebyshev = Math.max(
        Math.abs(enemyKing.file - pawn.file),
        Math.abs(enemyKing.rank - promoRank)
      );
      enemyKingInsideSquare = chebyshev <= boxRadius;
    }

    // Key squares for non-rook pawns
    const keySquares: string[] = [];
    if (pawn.file > 0 && pawn.file < 7) {
      const keyRanks: number[] = [];
      if (color === 'w') {
        if (pawn.rank <= 4) keyRanks.push(pawn.rank + 2);
        else if (pawn.rank === 5) keyRanks.push(6, 7);
        else if (pawn.rank === 6) keyRanks.push(7);
      } else {
        if (pawn.rank >= 5) keyRanks.push(pawn.rank - 2);
        else if (pawn.rank === 4) keyRanks.push(3, 2);
        else if (pawn.rank === 3) keyRanks.push(2);
      }
      for (const kr of keyRanks) {
        for (const df of [-1, 0, 1]) {
          const ksq = coordsToSq(pawn.file + df, kr);
          if (ksq) keySquares.push(ksq);
        }
      }
    }

    passedPawns.push({
      square: pawn.sq,
      color,
      fileIdx: pawn.file,
      rank: pawn.rank,
      promoSquare: `${FILES[pawn.file]}${promoRank}`,
      temposToQueen: stepsToQueen,
      squareBox: { minFile, maxFile, minRank, maxRank },
      enemyKingInsideSquare,
      keySquares,
    });
  };

  whitePawns.forEach((p) => checkPassed(p, 'w'));
  blackPawns.forEach((p) => checkPassed(p, 'b'));

  // Opposition analysis
  let opposition: OppositionInfo | null = null;
  if (whiteKing && blackKing) {
    const fileDist = Math.abs(whiteKing.file - blackKing.file);
    const rankDist = Math.abs(whiteKing.rank - blackKing.rank);
    let type: OppositionInfo['type'] = 'none';

    if ((fileDist === 0 && rankDist === 2) || (rankDist === 0 && fileDist === 2)) {
      type = 'direct';
    } else if (fileDist === 2 && rankDist === 2) {
      type = 'diagonal';
    } else if (fileDist % 2 === 0 && rankDist % 2 === 0 && fileDist + rankDist > 2) {
      type = 'distant';
    }

    opposition = {
      type,
      holder: type === 'none' ? null : turn === 'w' ? 'b' : 'w',
      whiteKing: whiteKing.sq,
      blackKing: blackKing.sq,
      fileDist,
      rankDist,
    };
  }

  const whitePassed = passedPawns.filter((p) => p.color === 'w');
  const blackPassed = passedPawns.filter((p) => p.color === 'b');
  const fastestWhiteTempo =
    whitePassed.length > 0 ? Math.min(...whitePassed.map((p) => p.temposToQueen)) : null;
  const fastestBlackTempo =
    blackPassed.length > 0 ? Math.min(...blackPassed.map((p) => p.temposToQueen)) : null;

  let raceSummary = 'No active passed-pawn race yet.';
  if (fastestWhiteTempo !== null && fastestBlackTempo !== null) {
    const wEffective = turn === 'w' ? fastestWhiteTempo - 0.5 : fastestWhiteTempo;
    const bEffective = turn === 'b' ? fastestBlackTempo - 0.5 : fastestBlackTempo;
    if (wEffective < bEffective) {
      raceSummary = `White queens first by ~${Math.ceil(bEffective - wEffective)} tempo (W: ${fastestWhiteTempo} vs B: ${fastestBlackTempo}).`;
    } else if (bEffective < wEffective) {
      raceSummary = `Black queens first by ~${Math.ceil(wEffective - bEffective)} tempo (B: ${fastestBlackTempo} vs W: ${fastestWhiteTempo}).`;
    } else {
      raceSummary = `Dead-heat race (${fastestWhiteTempo} vs ${fastestBlackTempo}) — check promotion checks or king interference!`;
    }
  } else if (fastestWhiteTempo !== null) {
    const runner = whitePassed.find((p) => p.temposToQueen === fastestWhiteTempo)!;
    raceSummary = runner.enemyKingInsideSquare
      ? `White's ${runner.square}-pawn (${fastestWhiteTempo} moves) — Black's king is INSIDE the square.`
      : `White's ${runner.square}-pawn (${fastestWhiteTempo} moves) — Black's king is OUTSIDE the square!`;
  } else if (fastestBlackTempo !== null) {
    const runner = blackPassed.find((p) => p.temposToQueen === fastestBlackTempo)!;
    raceSummary = runner.enemyKingInsideSquare
      ? `Black's ${runner.square}-pawn (${fastestBlackTempo} moves) — White's king is INSIDE the square.`
      : `Black's ${runner.square}-pawn (${fastestBlackTempo} moves) — White's king is OUTSIDE the square!`;
  }

  return {
    passedPawns,
    opposition,
    fastestWhiteTempo,
    fastestBlackTempo,
    raceSummary,
  };
}

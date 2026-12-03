import { Chess } from 'chess.js';
import type { Color } from '../types/chess';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

const PIECE_VALUES: Record<string, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

export interface LoosePieceAlert {
  square: string;
  color: Color;
  piece: string;
  reason: 'undefended' | 'underdefended';
}

export interface BoardVisionAnalysis {
  squareControl: Record<string, { white: number; black: number }>;
  loosePieces: LoosePieceAlert[];
  whitePawnIslands: number;
  blackPawnIslands: number;
  isolatedPawns: string[];
  doubledPawns: string[];
  structureTags: string[];
}

/**
 * Pure deterministic Board Vision X-Ray (zero AI):
 * - Computes attacker/defender counts for every square
 * - Detects loose/undefended pieces
 * - Identifies pawn structure motifs (IQP, pawn islands, isolated/doubled pawns)
 */
export function analyzeBoardVision(fen: string): BoardVisionAnalysis {
  const chess = new Chess(fen);
  const board = chess.board();
  const squareControl: Record<string, { white: number; black: number }> = {};

  for (let r = 1; r <= 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = `${FILES[f]}${r}`;
      const wCount = chess.attackers(sq as any, 'w').length;
      const bCount = chess.attackers(sq as any, 'b').length;
      squareControl[sq] = { white: wCount, black: bCount };
    }
  }

  const loosePieces: LoosePieceAlert[] = [];
  const whiteFiles = new Set<number>();
  const blackFiles = new Set<number>();
  const whiteFileCounts = Array(8).fill(0);
  const blackFileCounts = Array(8).fill(0);
  const pawnList: { sq: string; color: Color; file: number; rank: number }[] = [];

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = board[r][f];
      if (!cell) continue;
      const rank = 8 - r;
      const sq = `${FILES[f]}${rank}`;

      if (cell.type === 'p') {
        pawnList.push({ sq, color: cell.color, file: f, rank });
        if (cell.color === 'w') {
          whiteFiles.add(f);
          whiteFileCounts[f]++;
        } else {
          blackFiles.add(f);
          blackFileCounts[f]++;
        }
      }

      if (cell.type !== 'k') {
        const defenders = cell.color === 'w' ? squareControl[sq].white : squareControl[sq].black;
        const attackers = cell.color === 'w' ? squareControl[sq].black : squareControl[sq].white;
        if (attackers > 0 && defenders === 0) {
          loosePieces.push({
            square: sq,
            color: cell.color,
            piece: cell.type,
            reason: 'undefended',
          });
        } else if (attackers > defenders) {
          loosePieces.push({
            square: sq,
            color: cell.color,
            piece: cell.type,
            reason: 'underdefended',
          });
        } else if (attackers > 0) {
          // Check if attacked by a strictly lower-value piece
          const attackerSqs = chess.attackers(sq as any, cell.color === 'w' ? 'b' : 'w');
          const hasLowerAttacker = attackerSqs.some((asq) => {
            const ap = chess.get(asq as any);
            return ap && PIECE_VALUES[ap.type] < PIECE_VALUES[cell.type];
          });
          if (hasLowerAttacker) {
            loosePieces.push({
              square: sq,
              color: cell.color,
              piece: cell.type,
              reason: 'underdefended',
            });
          }
        }
      }
    }
  }

  const countIslands = (files: Set<number>): number => {
    let islands = 0;
    let inIsland = false;
    for (let f = 0; f < 8; f++) {
      if (files.has(f)) {
        if (!inIsland) {
          islands++;
          inIsland = true;
        }
      } else {
        inIsland = false;
      }
    }
    return islands;
  };

  const whitePawnIslands = countIslands(whiteFiles);
  const blackPawnIslands = countIslands(blackFiles);

  const isolatedPawns: string[] = [];
  const doubledPawns: string[] = [];

  for (const p of pawnList) {
    const friendlyFiles = p.color === 'w' ? whiteFiles : blackFiles;
    const friendlyCounts = p.color === 'w' ? whiteFileCounts : blackFileCounts;
    const hasLeft = p.file > 0 && friendlyFiles.has(p.file - 1);
    const hasRight = p.file < 7 && friendlyFiles.has(p.file + 1);
    if (!hasLeft && !hasRight) {
      isolatedPawns.push(p.sq);
    }
    if (friendlyCounts[p.file] > 1) {
      doubledPawns.push(p.sq);
    }
  }

  const structureTags: string[] = [];
  // Detect IQP (isolated d-pawn)
  if (
    isolatedPawns.some((sq) => sq.startsWith('d')) &&
    pawnList.length >= 8
  ) {
    structureTags.push('Isolated Queen Pawn (IQP)');
  }
  if (whitePawnIslands >= 3 || blackPawnIslands >= 3) {
    structureTags.push('Fragmented Pawn Islands');
  }
  if (doubledPawns.length > 0) {
    structureTags.push('Doubled Pawns');
  }

  // Count non-pawn pieces
  let nonPawnCount = 0;
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const c = board[r][f];
      if (c && c.type !== 'p' && c.type !== 'k') nonPawnCount++;
    }
  }
  if (nonPawnCount === 0) {
    structureTags.push('Pure King & Pawn Endgame');
  } else if (nonPawnCount <= 4) {
    structureTags.push('Endgame');
  }

  return {
    squareControl,
    loosePieces,
    whitePawnIslands,
    blackPawnIslands,
    isolatedPawns,
    doubledPawns,
    structureTags,
  };
}

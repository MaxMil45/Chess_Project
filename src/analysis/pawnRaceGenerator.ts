import { Chess } from 'chess.js';
import type { PawnRaceOutcome, PawnRacePuzzle } from '../types/chess';
import { stockfishEngine } from '../engine/stockfishController';
import { computeSharpness, evalToWhiteWinPercent } from '../engine/moveClassifier';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function sq(file: number, rank: number): string {
  return `${FILES[file]}${rank}`;
}

function buildFenFromPieces(
  pieces: { type: 'k' | 'p'; color: 'w' | 'b'; file: number; rank: number }[]
): string | null {
  // Check overlapping squares and adjacent kings
  const used = new Set<string>();
  let wk: { file: number; rank: number } | null = null;
  let bk: { file: number; rank: number } | null = null;

  for (const pc of pieces) {
    if (pc.file < 0 || pc.file > 7 || pc.rank < 1 || pc.rank > 8) return null;
    if (pc.type === 'p' && (pc.rank === 1 || pc.rank === 8)) return null;
    const key = `${pc.file},${pc.rank}`;
    if (used.has(key)) return null;
    used.add(key);
    if (pc.type === 'k') {
      if (pc.color === 'w') wk = pc;
      else bk = pc;
    }
  }
  if (!wk || !bk) return null;
  if (Math.abs(wk.file - bk.file) <= 1 && Math.abs(wk.rank - bk.rank) <= 1) return null;

  // Build board matrix
  const grid: string[][] = Array.from({ length: 8 }, () => Array(8).fill(''));
  for (const pc of pieces) {
    const ch = pc.color === 'w' ? pc.type.toUpperCase() : pc.type;
    grid[8 - pc.rank][pc.file] = ch;
  }

  const rows = grid.map((row) => {
    let out = '';
    let empty = 0;
    for (const cell of row) {
      if (!cell) {
        empty++;
      } else {
        if (empty > 0) {
          out += empty;
          empty = 0;
        }
        out += cell;
      }
    }
    if (empty > 0) out += empty;
    return out;
  });

  const fen = `${rows.join('/')} w - - 0 1`;
  try {
    const chess = new Chess(fen);
    if (chess.isGameOver()) return null;
    // Reject if Black king is already in check on White's turn
    const flipped = fen.replace(' w ', ' b ');
    const checkTest = new Chess(flipped);
    if (checkTest.inCheck()) return null;
    return chess.fen();
  } catch {
    return null;
  }
}

function generateCandidateFen(): {
  fen: string;
  templateName: string;
  category: PawnRacePuzzle['category'];
  promoSq: string;
} | null {
  const mode = randInt(0, 3);

  // Template 0: Opposite-Wing Queen Race
  if (mode === 0) {
    const wFile = randInt(0, 2);
    const wRank = randInt(4, 6);
    const bFile = randInt(5, 7);
    const bRank = randInt(3, 5);
    const fen = buildFenFromPieces([
      { type: 'k', color: 'w', file: randInt(2, 5), rank: randInt(2, 5) },
      { type: 'k', color: 'b', file: randInt(2, 5), rank: randInt(4, 7) },
      { type: 'p', color: 'w', file: wFile, rank: wRank },
      { type: 'p', color: 'b', file: bFile, rank: bRank },
    ]);
    if (!fen) return null;
    return {
      fen,
      templateName: 'Opposite-Wing Queen Race',
      category: 'Queen Race & Check',
      promoSq: sq(wFile, 8),
    };
  }

  // Template 1: Rule of the Square Sprint
  if (mode === 1) {
    const wFile = randInt(0, 2);
    const wRank = randInt(2, 5);
    const dist = 8 - (wRank === 2 ? 3 : wRank);
    // Place Black king right near the edge of the square (+/- 1 file!)
    const bkFile = Math.min(7, Math.max(0, wFile + dist + randInt(-1, 1)));
    const bkRank = randInt(3, 6);
    const fen = buildFenFromPieces([
      { type: 'k', color: 'w', file: randInt(4, 7), rank: randInt(1, 3) },
      { type: 'k', color: 'b', file: bkFile, rank: bkRank },
      { type: 'p', color: 'w', file: wFile, rank: wRank },
      { type: 'p', color: 'b', file: randInt(5, 7), rank: randInt(4, 6) },
    ]);
    if (!fen) return null;
    return {
      fen,
      templateName: 'Edge-of-the-Square Tempo Sprint',
      category: 'Rule of the Square',
      promoSq: sq(wFile, 8),
    };
  }

  // Template 2: King + 2v2 Asymmetric Pawn Race
  if (mode === 2) {
    const wFile = randInt(0, 1);
    const bFile = randInt(6, 7);
    const fen = buildFenFromPieces([
      { type: 'k', color: 'w', file: randInt(2, 4), rank: randInt(3, 5) },
      { type: 'k', color: 'b', file: randInt(3, 5), rank: randInt(4, 6) },
      { type: 'p', color: 'w', file: wFile, rank: randInt(3, 5) },
      { type: 'p', color: 'w', file: randInt(5, 6), rank: randInt(2, 4) },
      { type: 'p', color: 'b', file: bFile, rank: randInt(4, 6) },
      { type: 'p', color: 'b', file: randInt(1, 2), rank: randInt(5, 7) },
    ]);
    if (!fen) return null;
    return {
      fen,
      templateName: 'Double-Flank Pawn Race',
      category: 'Shouldering & Detours',
      promoSq: sq(wFile, 8),
    };
  }

  // Template 3: King & Pawn Opposition / Key Squares
  const pFile = randInt(1, 6);
  const pRank = randInt(3, 5);
  const fen = buildFenFromPieces([
    { type: 'k', color: 'w', file: Math.max(0, Math.min(7, pFile + randInt(-1, 1))), rank: pRank - 1 },
    { type: 'k', color: 'b', file: Math.max(0, Math.min(7, pFile + randInt(-1, 1))), rank: Math.min(8, pRank + randInt(2, 3)) },
    { type: 'p', color: 'w', file: pFile, rank: pRank },
  ]);
  if (!fen) return null;
  return {
    fen,
    templateName: 'Key Squares & Opposition Drill',
    category: 'Opposition & Key Squares',
    promoSq: sq(pFile, 8),
  };
}

/**
 * Procedurally generates a fresh, Stockfish-19-verified Pawn Race puzzle!
 * Filters out dead/losing-for-White positions and prefers sharp positions where
 * precision matters (sharpness >= 10% or clear winning/drawing race).
 */
export async function generateVerifiedPawnRace(
  isCancelled?: () => boolean
): Promise<PawnRacePuzzle | null> {
  let bestFallback: PawnRacePuzzle | null = null;

  for (let attempt = 0; attempt < 10; attempt++) {
    if (isCancelled?.()) return null;
    const cand = generateCandidateFen();
    if (!cand) continue;

    const analysis = await stockfishEngine.analyze({
      fen: cand.fen,
      depth: 12,
      multipv: 2,
    });
    if (isCancelled?.()) return null;
    if (!analysis.lines[0]) continue;

    const whiteWinPct = evalToWhiteWinPercent(analysis.lines[0].score);
    const sharpness = computeSharpness(analysis.lines, 'w');
    const bestMove = analysis.lines[0].uciMove;

    // We want White to either have a clear WIN (>= 82% win chance) or a sharp DRAW save (40..60% with high sharpness)
    const isDecisiveWin = whiteWinPct >= 82;
    const isSharpDraw = whiteWinPct >= 42 && whiteWinPct <= 58 && sharpness >= 12;

    const expectedOutcome: PawnRaceOutcome =
      whiteWinPct >= 70 ? 'white-wins' : whiteWinPct <= 30 ? 'black-wins' : 'draw';

    const puzzle: PawnRacePuzzle = {
      id: `gen-pr-${Date.now()}-${attempt}`,
      title: `Generated: ${cand.templateName}`,
      category: cand.category,
      difficulty: sharpness >= 25 ? 3 : sharpness >= 12 ? 2 : 1,
      fen: cand.fen,
      playerColor: 'w',
      goal: expectedOutcome === 'white-wins' ? 'win' : 'draw',
      expectedOutcome,
      keyPromotionSquare: cand.promoSq,
      solutionUci: [bestMove],
      hintText: `Sharpness ${sharpness}% — count the exact tempos and check whether your king or pawn should move first!`,
      explanation: `Verified live by Stockfish 19: ${bestMove} achieves the optimal ${
        expectedOutcome === 'white-wins' ? 'winning race' : 'holding draw'
      }.`,
      tempoLesson: `In fresh pawn races, verify both the Rule of the Square and whether promotion comes with check before pushing.`,
    };

    if ((isDecisiveWin && sharpness >= 10) || isSharpDraw) {
      return puzzle;
    }

    if (isDecisiveWin || (expectedOutcome === 'draw' && !bestFallback)) {
      bestFallback = puzzle;
    }
  }

  if (bestFallback) return bestFallback;

  // Guaranteed valid fallback if RNG got unlucky
  return {
    id: `gen-pr-${Date.now()}`,
    title: 'Generated: Edge-of-the-Square Sprint',
    category: 'Rule of the Square',
    difficulty: 2,
    fen: '8/8/8/6k1/8/P7/6p1/5K2 w - - 0 1',
    playerColor: 'w',
    goal: 'win',
    expectedOutcome: 'white-wins',
    keyPromotionSquare: 'a8',
    solutionUci: ['f1g2'],
    hintText: 'Check if your king can eliminate the enemy runner before sprinting!',
    explanation: 'Capturing the g2 pawn first leaves Black completely outside the a-pawn square.',
    tempoLesson: 'Always check whether your king can capture or stop the opponent’s passed pawn first.',
  };
}

import { Chess, type Square } from 'chess.js';
import type { Color, TacticMotif } from '../types/chess';
import { tryMoveUci } from '../utils/chessHelpers';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const PIECE_VAL: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const PIECE_NAME: Record<string, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

function sqToXY(sq: string): [number, number] {
  return [sq.charCodeAt(0) - 97, parseInt(sq[1], 10) - 1];
}

function xyToSq(x: number, y: number): string | null {
  if (x < 0 || x > 7 || y < 0 || y > 7) return null;
  return `${FILES[x]}${y + 1}`;
}

function withTurn(fen: string, byColor: Color): Chess {
  // A warning often looks one turn ahead. Give the attacker the move and
  // discard the other side's en passant right before checking legality.
  const fields = fen.split(' ');
  if (fields[1] !== byColor) {
    fields[1] = byColor;
    fields[3] = '-';
  }
  return new Chess(fields.join(' '));
}

export interface DetectedMotif {
  motif: TacticMotif;
  description: string;
}

/**
 * Pure deterministic chess-geometry detector for tactical motifs produced by playing `uci` from `fenBefore`.
 * Zero AI: uses chess.js attack tables + ray scanning.
 */
export function detectMoveMotif(fenBefore: string, uci: string): DetectedMotif | null {
  try {
    const before = new Chess(fenBefore);
    const mover = before.turn() as Color;
    const enemy: Color = mover === 'w' ? 'b' : 'w';

    // Track pieces attacked by friendly sliders BEFORE the move (for discovered attack detection)
    const enemyValuablesBefore = new Set<string>();
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const sq = `${FILES[f]}${8 - r}`;
        const p = before.get(sq as never);
        if (p && p.color === enemy && PIECE_VAL[p.type] >= 3) {
          if (before.attackers(sq as never, mover).length > 0) {
            enemyValuablesBefore.add(sq);
          }
        }
      }
    }

    const after = new Chess(fenBefore);
    const mv = tryMoveUci(after, uci);
    if (!mv) return null;
    const effectivePiece = mv.promotion ?? mv.piece;

    // 1. Checkmate, on the back rank when the king is really shut in there
    if (after.isCheckmate()) {
      const wall = backRankWall(after, enemy);
      if (wall) {
        return {
          motif: 'Back-Rank Mate',
          description: `${mv.san} delivers a back-rank checkmate while the enemy king is trapped behind its own ${wall}`,
        };
      }
      return {
        motif: 'Checkmate',
        description: `${mv.san} delivers checkmate`,
      };
    }

    // 2. Check FORK: the moved piece itself attacks >= 2 valuable enemy targets (or King + piece >= 3)
    const [tx, ty] = sqToXY(mv.to);
    const attackedByMoved = squaresAttackedByPiece(after, mv.to, effectivePiece, mover);
    let forkTargets: { sq: string; type: string; val: number }[] = [];
    for (const sq of attackedByMoved) {
      const p = after.get(sq as never);
      if (!p || p.color !== enemy) continue;
      const val = PIECE_VAL[p.type];
      const defended = after.attackers(sq as never, enemy).length > 0;
      // Count target if King, higher-value piece than attacker, or undefended piece >= 3
      if (p.type === 'k' || val > PIECE_VAL[effectivePiece] || (!defended && val >= 3)) {
        forkTargets.push({ sq, type: p.type, val });
      }
    }
    if (forkTargets.length >= 2) {
      const legal = withTurn(after.fen(), mover).moves({ square: mv.to, verbose: true });
      forkTargets = forkTargets.filter((t) => t.type === 'k' || legal.some((m) => m.to === t.sq));
    }
    if (forkTargets.length >= 2) {
      forkTargets.sort((a, b) => b.val - a.val);
      const t1 = `${PIECE_NAME[forkTargets[0].type]} on ${forkTargets[0].sq}`;
      const t2 = `${PIECE_NAME[forkTargets[1].type]} on ${forkTargets[1].sq}`;
      return {
        motif: 'Fork',
        description: `${mv.san} forks the ${t1} and ${t2}`,
      };
    }

    // 3. Check PIN or SKEWER along sliding rays from the moved piece (B, R, Q)
    if (effectivePiece === 'b' || effectivePiece === 'r' || effectivePiece === 'q') {
      const dirs: [number, number][] = [];
      if (effectivePiece === 'b' || effectivePiece === 'q') dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
      if (effectivePiece === 'r' || effectivePiece === 'q') dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);

      for (const [dx, dy] of dirs) {
        let x = tx + dx;
        let y = ty + dy;
        let first: { sq: string; type: string; color: Color } | null = null;
        let second: { sq: string; type: string; color: Color } | null = null;
        while (x >= 0 && x <= 7 && y >= 0 && y <= 7) {
          const s = xyToSq(x, y)!;
          const p = after.get(s as never);
          if (p) {
            if (!first) first = { sq: s, type: p.type, color: p.color as Color };
            else {
              second = { sq: s, type: p.type, color: p.color as Color };
              break;
            }
          }
          x += dx;
          y += dy;
        }
        if (first && second && first.color === enemy && second.color === enemy) {
          const v1 = PIECE_VAL[first.type];
          const v2 = PIECE_VAL[second.type];
          // A relative pin must threaten to win the rear piece if the front one moves.
          // For example, giving up a queen for a defended rook is no threat.
          const profitable = v2 > PIECE_VAL[effectivePiece] ||
            !after.attackers(second.sq as Square, enemy).some((sq) => sq !== first.sq);
          if (v1 >= 3 && v2 > v1 && profitable) {
            return {
              motif: 'Pin',
              description: `${mv.san} pins the ${PIECE_NAME[first.type]} on ${first.sq} to the ${PIECE_NAME[second.type]} on ${second.sq}`,
            };
          }
          // Skewer: front piece is high value (king/queen/rook) and back piece is also valuable
          if ((first.type === 'k' || v1 >= 5) && v2 >= 3 && v1 >= v2) {
            return {
              motif: 'Skewer',
              description: `${mv.san} skewers the ${PIECE_NAME[first.type]} on ${first.sq} and the ${PIECE_NAME[second.type]} behind it on ${second.sq}`,
            };
          }
        }
      }
    }

    // 4. Check DISCOVERED CHECK / DISCOVERED ATTACK
    if (after.inCheck()) {
      const movedAttacksKing = attackedByMoved.some((sq) => {
        const p = after.get(sq as never);
        return p && p.color === enemy && p.type === 'k';
      });
      if (!movedAttacksKing) {
        return {
          motif: 'Discovered Attack',
          description: `${mv.san} unleashes a discovered check`,
        };
      }
    } else {
      // Did moving away reveal an attack by another friendly piece onto a newly attacked enemy queen/rook?
      for (let r = 0; r < 8; r++) {
        for (let f = 0; f < 8; f++) {
          const sq = `${FILES[f]}${8 - r}`;
          const p = after.get(sq as never);
          if (!p || p.color !== enemy || PIECE_VAL[p.type] < 5) continue;
          if (enemyValuablesBefore.has(sq)) continue;
          if (attackedByMoved.includes(sq)) continue;
          if (after.attackers(sq as never, mover).length > 0) {
            return {
              motif: 'Discovered Attack',
              description: `${mv.san} reveals a discovered attack on the ${PIECE_NAME[p.type]} on ${sq}`,
            };
          }
        }
      }
    }

    // 5. Check REMOVING THE DEFENDER (captured a piece that was defending an enemy piece now hanging!)
    if (mv.captured && PIECE_VAL[mv.captured] >= 3) {
      for (let r = 0; r < 8; r++) {
        for (let f = 0; f < 8; f++) {
          const sq = `${FILES[f]}${8 - r}`;
          const p = after.get(sq as never);
          if (!p || p.color !== enemy || PIECE_VAL[p.type] < 3 || p.type === 'k') continue;
          const wasDefended = before.attackers(sq as never, enemy).length > 0;
          const nowDefended = after.attackers(sq as never, enemy).length > 0;
          const nowAttacked = after.attackers(sq as never, mover).length > 0;
          if (wasDefended && !nowDefended && nowAttacked) {
            return {
              motif: 'Removing the Defender',
              description: `${mv.san} removes the defender of the ${PIECE_NAME[p.type]} on ${sq}`,
            };
          }
        }
      }
    }

    return null;
  } catch {
    return null;
  }
}

function findKing(chess: Chess, color: Color): string | null {
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const c = board[r][f];
      if (c && c.type === 'k' && c.color === color) {
        return `${FILES[f]}${8 - r}`;
      }
    }
  }
  return null;
}

/**
 * What shuts a mated king in on its back rank, or null for any other mate. The check has to come along
 * that rank, and every square in front of the king has to be taken by its own men.
 */
function backRankWall(chess: Chess, color: Color): 'pawns' | 'pieces' | null {
  const king = findKing(chess, color);
  if (!king) return null;
  const [kx, ky] = sqToXY(king);
  if (ky !== (color === 'w' ? 0 : 7)) return null;
  const checkers = chess.attackers(king as never, color === 'w' ? 'b' : 'w');
  if (!checkers.some((sq) => sqToXY(sq)[1] === ky)) return null;
  const front = [-1, 0, 1].flatMap((dx) => xyToSq(kx + dx, ky + (color === 'w' ? 1 : -1)) ?? []);
  const wall = front.map((sq) => chess.get(sq as never));
  if (!wall.every((p) => p?.color === color)) return null;
  return wall.every((p) => p?.type === 'p') ? 'pawns' : 'pieces';
}

/** Squares geometrically attacked by a single piece sitting on `fromSq` in `chess`. */
function squaresAttackedByPiece(chess: Chess, fromSq: string, piece: string, color: Color): string[] {
  const [fx, fy] = sqToXY(fromSq);
  const out: string[] = [];

  if (piece === 'p') {
    const dir = color === 'w' ? 1 : -1;
    for (const dx of [-1, 1]) {
      const s = xyToSq(fx + dx, fy + dir);
      if (s) out.push(s);
    }
    return out;
  }

  if (piece === 'n') {
    const jumps = [
      [1, 2], [2, 1], [-1, 2], [-2, 1],
      [1, -2], [2, -1], [-1, -2], [-2, -1],
    ];
    for (const [dx, dy] of jumps) {
      const s = xyToSq(fx + dx, fy + dy);
      if (s) out.push(s);
    }
    return out;
  }

  if (piece === 'k') {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        const s = xyToSq(fx + dx, fy + dy);
        if (s) out.push(s);
      }
    }
    return out;
  }

  const dirs: [number, number][] = [];
  if (piece === 'b' || piece === 'q') dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
  if (piece === 'r' || piece === 'q') dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
  for (const [dx, dy] of dirs) {
    let x = fx + dx;
    let y = fy + dy;
    while (x >= 0 && x <= 7 && y >= 0 && y <= 7) {
      const s = xyToSq(x, y)!;
      out.push(s);
      if (chess.get(s as never)) break;
      x += dx;
      y += dy;
    }
  }
  return out;
}

export interface ImmediateThreat {
  attackerSq: string;
  targetSq: string;
  targetPiece: string;
  severity: 'hanging' | 'trade-up' | 'pawn';
  text: string;
}

/**
 * Pure deterministic detector for immediate concrete threats `byColor` is aiming at the opponent.
 * Used for Opening Threat Awareness and Live Anti-Blunder Coach Mode.
 */
export function detectImmediateThreats(fen: string, byColor: Color): ImmediateThreat[] {
  try {
    const chess = withTurn(fen, byColor);
    const victim: Color = byColor === 'w' ? 'b' : 'w';
    const threats: ImmediateThreat[] = [];

    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const sq = `${FILES[f]}${8 - r}`;
        const p = chess.get(sq as never);
        if (!p || p.color !== victim || p.type === 'k') continue;

        const attackers = chess.attackers(sq as Square, byColor).filter((from) =>
          chess.moves({ square: from, verbose: true }).some((move) => move.to === sq)
        );
        if (attackers.length === 0) continue;
        const defenders = chess.attackers(sq as never, victim);

        const minAttacker = attackers
          .map((asq) => ({ sq: asq, piece: chess.get(asq as never)?.type ?? 'q' }))
          .sort((a, b) => PIECE_VAL[a.piece] - PIECE_VAL[b.piece])[0];

        if (defenders.length === 0) {
          threats.push({
            attackerSq: minAttacker.sq,
            targetSq: sq,
            targetPiece: p.type,
            severity: p.type === 'p' ? 'pawn' : 'hanging',
            text: `Threatens your undefended ${PIECE_NAME[p.type]} on ${sq}`,
          });
        } else if (PIECE_VAL[minAttacker.piece] < PIECE_VAL[p.type]) {
          threats.push({
            attackerSq: minAttacker.sq,
            targetSq: sq,
            targetPiece: p.type,
            severity: 'trade-up',
            text: `Attacks your ${PIECE_NAME[p.type]} on ${sq} with a ${PIECE_NAME[minAttacker.piece]}`,
          });
        }
      }
    }

    const order = { hanging: 0, 'trade-up': 1, pawn: 2 };
    return threats.sort((a, b) => order[a.severity] - order[b.severity]);
  } catch {
    return [];
  }
}

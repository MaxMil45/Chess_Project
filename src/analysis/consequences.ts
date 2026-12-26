/**
 * What a move leaves behind: squares nobody can guard any more, pieces that lost their defender, lines
 * opened towards the king. Compares the board before and after the move, so every sentence is about
 * squares and pieces that are really there. Deterministic, no AI.
 */
import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type { Color } from '../types/chess';
import { computeMaterialDiff, tryMoveUci } from '../utils/chessHelpers';
import { explainGoodMove } from './positionalCoach';

export interface MoveToExplain {
  fen: string;
  playedUci: string;
  /** The engine's line after the move, starting with the opponent's reply. */
  replyPv?: string[];
  /** Leave out while the player can still try again: it gives the answer away. */
  bestUci?: string;
}

/** From one square to another. */
export type Arrow = [Square, Square];

export interface Risk {
  text: string;
  /** What to mark on the position after the move. */
  squares: Square[];
  arrows: Arrow[];
}

type AddRisk = (weight: number, text: string, squares: Square[], arrows?: Arrow[]) => void;

export interface Consequences {
  /** Most important first, at most three. */
  risks: Risk[];
  /** The likely continuation in SAN, starting with the opponent's reply. */
  line: string | null;
  /** What the better move does. */
  better: { san: string; text: string } | null;
}

const NAME: Record<PieceSymbol, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const MAX_RISKS = 3;

const sq = (x: number, y: number) => `${'abcdefgh'[x]}${y + 1}` as Square;
const xy = (s: string): [number, number] => [s.charCodeAt(0) - 97, Number(s[1]) - 1];
const onBoard = (x: number, y: number) => x >= 0 && x < 8 && y >= 0 && y < 8;
const ALL_SQUARES = Array.from({ length: 64 }, (_, i) => sq(i % 8, Math.floor(i / 8)));
const list = (items: string[], word = 'and') =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${word} ${items[items.length - 1]}`;

function pawnsOf(chess: Chess, color: Color): [number, number][] {
  return ALL_SQUARES.filter((s) => {
    const p = chess.get(s);
    return p?.type === 'p' && p.color === color;
  }).map(xy);
}

/** Whether a pawn on a neighbouring file is still far enough back to guard this square, now or later. */
function pawnCanGuard(pawns: [number, number][], square: string, color: Color): boolean {
  const [x, y] = xy(square);
  return pawns.some(([px, py]) => Math.abs(px - x) === 1 && (color === 'w' ? py < y : py > y));
}

const kingSquare = (chess: Chess, color: Color) =>
  ALL_SQUARES.find((s) => {
    const p = chess.get(s);
    return p?.type === 'k' && p.color === color;
  });

/** How many squares a bishop can move to, ignoring pins. */
function bishopReach(chess: Chess, from: Square, color: Color): number {
  let n = 0;
  const [x, y] = xy(from);
  for (const dx of [-1, 1]) {
    for (const dy of [-1, 1]) {
      for (let i = 1; onBoard(x + dx * i, y + dy * i); i++) {
        const there = chess.get(sq(x + dx * i, y + dy * i));
        if (there?.color === color) break;
        n++;
        if (there) break;
      }
    }
  }
  return n;
}

const KNIGHT_JUMPS = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const knightJumps = (from: string) => {
  const [x, y] = xy(from);
  return KNIGHT_JUMPS.filter(([dx, dy]) => onBoard(x + dx, y + dy)).map(([dx, dy]) => sq(x + dx, y + dy));
};

/** The shortest way for an enemy knight to reach the square in one or two jumps. */
function knightRoute(chess: Chess, square: Square, enemy: Color): Square[] | null {
  const color: Color = enemy === 'w' ? 'b' : 'w';
  const ownMan = (s: Square) => chess.get(s)?.color === enemy;
  const pawnHits = (s: Square) => chess.attackers(s, color).some((a) => chess.get(a)!.type === 'p');
  const knights = ALL_SQUARES.filter((s) => chess.get(s)?.type === 'n' && ownMan(s));
  const direct = knights.find((s) => knightJumps(s).includes(square));
  if (direct) return [direct, square];
  for (const from of knights) {
    const via = knightJumps(from).find((s) => !ownMan(s) && !pawnHits(s) && knightJumps(s).includes(square));
    if (via) return [from, via, square];
  }
  return null;
}

const steps = (route: Square[]): Arrow[] => route.slice(1).map((s, i) => [route[i], s]);

/** One arrow per direction, to the farthest square, so arrows along one line do not pile up. */
function rays(from: Square, squares: Square[]): Arrow[] {
  const [fx, fy] = xy(from);
  const reach = (s: Square) => Math.max(Math.abs(xy(s)[0] - fx), Math.abs(xy(s)[1] - fy));
  const farthest = new Map<string, Square>();
  for (const s of squares) {
    const dir = `${Math.sign(xy(s)[0] - fx)},${Math.sign(xy(s)[1] - fy)}`;
    const old = farthest.get(dir);
    if (!old || reach(s) > reach(old)) farthest.set(dir, s);
  }
  return [...farthest.values()].map((s) => [from, s]);
}

export function explainConsequences({ fen, playedUci, replyPv = [], bestUci }: MoveToExplain): Consequences {
  const none: Consequences = { risks: [], line: null, better: null };
  let before: Chess;
  try {
    before = new Chess(fen);
  } catch {
    return none;
  }
  const color = before.turn();
  const enemy: Color = color === 'w' ? 'b' : 'w';
  const after = new Chess(fen);
  const played = tryMoveUci(after, playedUci);
  if (!played) return none;

  // The engine's line: what the opponent plays, where their pieces land, and whether material goes.
  const future = new Chess(after.fen());
  const sans: string[] = [];
  const landings = new Map<string, { san: string; arrows: Arrow[] }>();
  let taken: string | null = null; // the enemy move in the line that takes the piece just moved
  let still = true;
  const trails = new Map<string, Arrow[]>(); // how the enemy piece now on a square got there
  let settled = future.fen();
  for (const [i, uci] of replyPv.slice(0, 6).entries()) {
    const mv = tryMoveUci(future, uci);
    if (!mv) break;
    if (i < 4) sans.push(mv.san);
    if (still && mv.color === enemy && mv.captured && mv.to === played.to) taken = mv.san;
    if (mv.from === played.to || mv.to === played.to) still = false;
    if (mv.color === enemy && mv.piece !== 'p') {
      const arrows: Arrow[] = [...(trails.get(mv.from) ?? []), [mv.from, mv.to]];
      trails.delete(mv.from);
      trails.set(mv.to, arrows);
      if (!mv.captured && !landings.has(mv.to)) landings.set(mv.to, { san: mv.san, arrows });
    } else {
      trails.delete(mv.to);
    }
    if (i % 2 === 1) settled = future.fen();
  }
  const swing = (computeMaterialDiff(settled).diff - computeMaterialDiff(fen).diff) * (color === 'w' ? 1 : -1);

  const found: (Risk & { weight: number })[] = [];
  const add: AddRisk = (weight, text, squares, arrows = []) => found.push({ weight, text, squares, arrows });
  const to = played.to as Square;
  const mover = NAME[played.piece];

  // The reply hits the piece that just moved with something cheaper, so it has to move again.
  const reply = replyPv[0] ? tryMoveUci(new Chess(after.fen()), replyPv[0]) : null;
  if (reply && played.piece !== 'p' && played.piece !== 'k' && !reply.captured && VALUE[reply.piece] < VALUE[played.piece]) {
    const hit = new Chess(after.fen());
    tryMoveUci(hit, replyPv[0]);
    // A pinned piece has nowhere to go, so moving it again is no advice.
    const canLeave = hit.moves({ square: to, verbose: true }).some((m) => {
      const gone = new Chess(m.after);
      return m.to !== reply.to && gone.attackers(m.to, enemy).length === 0;
    });
    if (canLeave && hit.attackers(to, enemy).includes(reply.to as Square)) {
      add(90, `${reply.san} attacks your ${mover} on ${to} with a ${NAME[reply.piece]}. You have to move it again, which hands your opponent a free move.`, [to], [[reply.from, reply.to], [reply.to, to]]);
    }
  }

  // Pieces that have just lost their last defender while something attacks them.
  for (const s of ALL_SQUARES) {
    const p = after.get(s);
    if (!p || p.color !== color || p.type === 'k' || s === to) continue;
    const attackers = after.attackers(s, enemy);
    if (attackers.length === 0 || after.attackers(s, color).length > 0) continue;
    const guarded = before.attackers(s, color).length > 0;
    if (!guarded && before.attackers(s, enemy).length > 0) continue; // it was already loose
    const by = `their ${NAME[after.get(attackers[0])!.type]} on ${attackers[0]}`;
    add(
      80 + VALUE[p.type],
      guarded
        ? `The ${mover} was guarding your ${NAME[p.type]} on ${s}. Now nothing protects it, and ${by} attacks it.`
        : `It lets ${by} attack your ${NAME[p.type]} on ${s}, which nothing protects.`,
      [s],
      [[attackers[0], s]]
    );
  }

  const rights = (f: string) => [...(f.split(' ')[2] ?? '')].some((c) => (color === 'w' ? 'KQ' : 'kq').includes(c));
  if (played.piece === 'k' && !played.san.startsWith('O-O') && rights(fen)) {
    add(75, 'Moving the king means you can never castle in this game, so it stays in the middle where files open up, and your rooks take longer to connect.', [to]);
  }

  // Lines that now reach the squares around your king.
  const king = kingSquare(after, color);
  if (king && played.piece !== 'k') {
    const [kx, ky] = xy(king);
    const opened = new Map<Square, Square[]>();
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if ((dx === 0 && dy === 0) || !onBoard(kx + dx, ky + dy)) continue;
        const s = sq(kx + dx, ky + dy);
        const old = before.attackers(s, enemy);
        for (const from of after.attackers(s, enemy)) {
          const type = after.get(from)!.type;
          if (old.includes(from) || (type !== 'b' && type !== 'r' && type !== 'q')) continue;
          opened.set(from, [...(opened.get(from) ?? []), s]);
        }
      }
    }
    for (const [from, squares] of opened) {
      add(70, `It opens a line towards your king: their ${NAME[after.get(from)!.type]} on ${from} now reaches ${list(squares)}, right next to it.`, squares, rays(from, squares));
    }
  }

  // A bishop shut in behind its own men.
  for (const s of ALL_SQUARES) {
    const p = after.get(s);
    if (p?.type !== 'b' || p.color !== color || s === to) continue;
    const was = bishopReach(before, s, color);
    const now = bishopReach(after, s, color);
    if (now <= 2 && was - now >= 3) {
      add(35, `It blocks your own bishop on ${s}, which goes from ${was} squares to ${now === 0 ? 'none' : `only ${now}`}.`, [s, to]);
    }
  }

  // A pawn that Stockfish's line goes on to win. An immediate capture is already in the main explanation.
  const hitters = after.attackers(to, enemy);
  if (played.piece === 'p' && taken && hitters.length > 0 && !replyPv[0].slice(2).startsWith(to)) {
    const who = hitters.map((a) => `${NAME[after.get(a)!.type]} on ${a}`);
    add(
      88,
      `The pawn on ${to} is now a target: their ${list(who)} ${who.length > 1 ? 'attack' : 'attacks'} it, and Stockfish’s line goes on to take it with ${taken}.`,
      [to],
      hitters.map((a) => [a, to])
    );
  }

  // When material is lost at once, long-term pawn weaknesses are beside the point.
  if (played.piece === 'p' && !played.promotion && swing > -2) {
    pawnRisks({ before, after, played, color, enemy, king, landings, add });
  }

  // Nothing a move leaves behind matters when the reply is checkmate.
  if (future.isCheckmate() && future.turn() === color) found.length = 0;

  const best = bestUci && bestUci !== playedUci ? tryMoveUci(new Chess(fen), bestUci) : null;
  const phase = ALL_SQUARES.reduce((n, s) => {
    const p = before.get(s);
    return p && p.type !== 'p' && p.type !== 'k' ? n + VALUE[p.type] : n;
  }, 0) <= 24 ? 'endgame' : 'middlegame';
  const idea = best ? explainGoodMove(fen, bestUci!, color, phase) : null;

  return {
    risks: found.sort((a, b) => b.weight - a.weight).slice(0, MAX_RISKS).map(({ text, squares, arrows }) => ({ text, squares, arrows })),
    line: sans.length > 1 ? sans.join(' ') : null,
    better: best && idea ? { san: best.san, text: idea } : null,
  };
}

/** Pawns never move back, so what a pawn move gives up is given up for the rest of the game. */
function pawnRisks(c: {
  before: Chess;
  after: Chess;
  played: { san: string; from: string; to: string };
  color: Color;
  enemy: Color;
  king: Square | undefined;
  landings: Map<string, { san: string; arrows: Arrow[] }>;
  add: AddRisk;
}) {
  const { before, after, played, color, enemy, king, landings, add } = c;
  const { san } = played;
  const to = played.to as Square;
  const oldPawns = pawnsOf(before, color);
  const pawns = pawnsOf(after, color);
  const enemyPawns = pawnsOf(after, enemy);
  const [toX, toY] = xy(to);
  const lost = (s: string) => pawnCanGuard(oldPawns, s, color) && !pawnCanGuard(pawns, s, color);

  /** An enemy knight, or a bishop on this colour, that could one day use the square. */
  const hasVisitor = (x: number, y: number) =>
    ALL_SQUARES.some((s) => {
      const p = after.get(s);
      if (p?.color !== enemy) return false;
      const [px, py] = xy(s);
      return p.type === 'n' || (p.type === 'b' && (px + py) % 2 === (x + y) % 2);
    });

  const enemyQueen = ALL_SQUARES.some((s) => after.get(s)?.type === 'q' && after.get(s)?.color === enemy);
  const unsupported = new Set<string>();
  const holes: { square: Square; weight: number; proof: string; arrows: Arrow[] }[] = [];
  for (const y of color === 'w' ? [2, 3] : [5, 4]) {
    for (let x = 0; x < 8; x++) {
      const s = sq(x, y);
      if (s === to || !lost(s)) continue;
      const own = after.get(s);
      if (own?.color === color) {
        if (own.type !== 'p') continue;
        unsupported.add(s);
        add(50, `Your pawn on ${s} can no longer be protected by another pawn. From now on a piece has to stay behind to guard it.`, [s]);
        continue;
      }
      const visit = landings.get(s);
      const attacker = after.attackers(s, enemy).find((a) => after.get(a)!.type !== 'p' && after.get(a)!.type !== 'k');
      const knight = knightRoute(after, s, enemy);
      const nearKing = king && enemyQueen ? Math.max(Math.abs(xy(king)[0] - x), Math.abs(xy(king)[1] - y)) <= 2 : false;
      const [weight, proof, arrows]: [number, string, Arrow[]] = visit
        ? [85, ` Stockfish expects exactly that: ${visit.san}.`, visit.arrows]
        : knight?.length === 2
        ? [62, ` Their knight on ${knight[0]} can jump to ${s} right away.`, steps(knight)]
        : attacker
        ? [58, ` Their ${NAME[after.get(attacker)!.type]} on ${attacker} already aims at ${s}.`, [[attacker, s]]]
        : knight
        ? [52, ` Their knight on ${knight[0]} is two jumps from ${s}.`, steps(knight)]
        : [40, '', []];
      // Without anyone to use it, a hole is only worth mentioning next to the king.
      if (!proof && !nearKing && (x === 0 || x === 7 || !hasVisitor(x, y))) continue;
      holes.push({ square: s, weight: weight + (nearKing ? 5 : 0), proof, arrows });
    }
  }
  if (holes.length > 0) {
    holes.sort((a, b) => b.weight - a.weight);
    const top = holes.slice(0, 3);
    const names = top.map((h) => h.square).sort();
    const files = king ? top.some((h) => Math.abs(xy(king)[0] - xy(h.square)[0]) <= 1 && Math.abs(xy(king)[1] - xy(h.square)[1]) <= 3) : false;
    add(
      top[0].weight,
      `Pawns cannot move back. After ${san}, none of your pawns can guard ${list(names, 'or')} any more, so enemy pieces can settle there without a pawn chasing them away${
        files ? ', close to your king' : ''
      }.${top[0].proof}`,
      top.map((h) => h.square),
      top[0].arrows
    );
  }

  // An advanced pawn that its neighbours can no longer help, unless it is on its way to queen.
  const passed = !enemyPawns.some(([x, y]) => Math.abs(x - toX) <= 1 && (color === 'w' ? y > toY : y < toY));
  const advanced = color === 'w' ? toY >= 3 : toY <= 4;
  const attackedBy = after.attackers(to, enemy);
  if (!passed && advanced && !pawnCanGuard(pawns, to, color) && attackedBy.length > 0) {
    const a = attackedBy[0];
    add(55, `The pawn on ${to} has run ahead of your other pawns, so none of them can support it, and their ${NAME[after.get(a)!.type]} on ${a} attacks it.`, [to], [[a, to]]);
  }

  const onFile = (ps: [number, number][], x: number) => ps.filter(([px]) => px === x).length;
  const file = to[0];
  if (played.from[0] !== file) {
    if (onFile(pawns, toX) > 1 && onFile(pawns, toX) > onFile(oldPawns, toX)) {
      add(45, `You now have doubled pawns on the ${file}-file. The front one blocks the back one, and neither can protect the other.`, pawns.filter(([x]) => x === toX).map(([x, y]) => sq(x, y)));
    }
    const isolated = (ps: [number, number][], x: number) => onFile(ps, x) > 0 && onFile(ps, x - 1) + onFile(ps, x + 1) === 0;
    for (const [x, y] of pawns) {
      if (!isolated(pawns, x) || isolated(oldPawns, x) || unsupported.has(sq(x, y))) continue;
      add(44, `Your pawn on ${sq(x, y)} is now isolated: there is no pawn on either side to protect it, so it needs a piece to guard it.`, [sq(x, y)]);
      break;
    }
  }
}

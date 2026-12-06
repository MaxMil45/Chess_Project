/**
 * Teaching helpers for the Learn section: plain-English reasons for book moves, a "what is still to
 * bring out" checklist, step-by-step lessons built from the opening tree, and spot-the-move questions.
 * Everything is deterministic (chess.js + the book) - no AI.
 */
import { Chess } from 'chess.js';
import type { Color } from '../../types/chess';
import type { ChildInfo, NameEntry, OpeningTree } from '../../data/openingTree';
import { tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { SOUND_TOLERANCE_CP } from './openingStats';

const PIECE: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const CENTRE = new Set(['d4', 'e4', 'd5', 'e5']);
const HOME: Record<Color, { n: string[]; b: string[] }> = {
  w: { n: ['b1', 'g1'], b: ['c1', 'f1'] },
  b: { n: ['b8', 'g8'], b: ['c8', 'f8'] },
};

const sideName = (c: Color) => (c === 'w' ? 'White' : 'Black');
export { sideName };

/** Squares (with enemy pieces on them) that the piece on `square` attacks, and centre squares it covers. */
function reach(fen: string, square: string, color: Color): { targets: string[]; centre: string[] } {
  try {
    const parts = fen.split(' ');
    parts[1] = color;
    parts[3] = '-';
    const ch = new Chess(parts.join(' '));
    const ms = ch.moves({ square: square as never, verbose: true });
    const targets: string[] = [];
    const centre: string[] = [];
    for (const m of ms) {
      if (m.captured) targets.push(`${PIECE[m.captured]} on ${m.to}`);
      if (CENTRE.has(m.to) && m.piece !== 'p') centre.push(m.to);
    }
    return { targets, centre };
  } catch {
    return { targets: [], centre: [] };
  }
}

export interface MoveExplanation {
  san: string;
  text: string;
  /** Short label such as "Develops a knight" for chips. */
  headline: string;
}

/** Why a book move is played, in plain words. */
export function explainBookMove(fenBefore: string, uci: string): MoveExplanation {
  const chess = new Chess(fenBefore);
  const mv = tryMoveUci(chess, uci);
  if (!mv) return { san: uci, text: '', headline: '' };
  const color = mv.color as Color;
  const piece = mv.piece;
  const { targets, centre } = reach(chess.fen(), mv.to, color);
  const ply = fenBefore.split(' ')[5] ? (Number(fenBefore.split(' ')[5]) - 1) * 2 + (color === 'b' ? 1 : 0) : 0;
  const bits: string[] = [];
  let headline = '';
  const file = mv.from[0];
  const rankDiff = Math.abs(Number(mv.to[1]) - Number(mv.from[1]));

  if (mv.flags.includes('k') || mv.flags.includes('q')) {
    headline = 'Castles';
    bits.push(
      `Castles ${mv.flags.includes('k') ? 'short' : 'long'}: the king hides behind its pawns and the rook leaves the corner to join the game.`
    );
  } else if (piece === 'p') {
    if (mv.captured) {
      headline = 'Pawn takes';
      bits.push(`Takes the ${PIECE[mv.captured]} on ${mv.to}${'cd'.includes(file) || 'ef'.includes(file) ? ' and opens the centre' : ''}.`);
    } else if ('de'.includes(file) && rankDiff === 2) {
      headline = 'Claims the centre';
      bits.push(
        `Claims space in the centre. It also opens lines: ${
          file === 'e' ? `the queen and the ${color === 'w' ? 'f1' : 'f8'} bishop` : `the queen and the ${color === 'w' ? 'c1' : 'c8'} bishop`
        } can now come out.`
      );
    } else if ('de'.includes(file)) {
      headline = 'Supports the centre';
      bits.push(`A quieter central pawn move: it keeps the centre solid and frees the bishop behind it.`);
    } else if (file === 'c') {
      headline = 'Fights for the centre';
      bits.push(
        rankDiff === 2
          ? `Challenges the d-pawn's square from the side without committing a central pawn.`
          : `Prepares a pawn on d${color === 'w' ? '4' : '5'} and gives the queen a retreat square.`
      );
    } else if (file === 'b' || file === 'g') {
      headline = 'Prepares a fianchetto';
      bits.push(`Prepares to place the bishop on the long diagonal (${file === 'g' ? 'then castle short' : 'a queenside fianchetto'}).`);
    } else if (file === 'f') {
      headline = 'Flank pawn';
      bits.push(`Opens the f-file but loosens the king's cover, so it needs a clear plan behind it.`);
    } else {
      headline = 'Gains space';
      bits.push(`Gains space on the wing${file === 'a' || file === 'h' ? ' and can give the rook a file later' : ''}.`);
    }
    if (targets.length) bits.push(`It attacks the ${targets[0]}.`);
  } else if (piece === 'n' || piece === 'b') {
    const home = (piece === 'n' ? HOME[color].n : HOME[color].b).includes(mv.from);
    if (home) {
      headline = `Develops a ${PIECE[piece]}`;
      bits.push(`Brings the ${PIECE[piece]} out from its starting square so it can join the fight.`);
    } else {
      headline = `Repositions the ${PIECE[piece]}`;
      bits.push(`Moves the ${PIECE[piece]} to a more active square.`);
    }
    if (mv.captured) bits.push(`It takes the ${PIECE[mv.captured]} on ${mv.to}.`);
    else if (targets.length) bits.push(`From ${mv.to} it hits the ${targets.slice(0, 2).join(' and the ')}.`);
    if (centre.length) bits.push(`It also eyes the centre (${centre.slice(0, 2).join(', ')}).`);
  } else if (piece === 'q') {
    headline = 'Queen out';
    bits.push(`Brings the queen into play${mv.captured ? ` and takes the ${PIECE[mv.captured]}` : ''}.`);
    if (ply <= 8 && !mv.captured) bits.push(`Early queen moves are risky: minor pieces can chase her, so only do this when the book says so.`);
  } else if (piece === 'r') {
    headline = 'Activates the rook';
    bits.push(`Puts the rook on the ${mv.to[0]}-file${mv.captured ? ` and takes the ${PIECE[mv.captured]}` : ''}.`);
  } else if (piece === 'k') {
    headline = 'King move';
    bits.push(`Moves the king, which gives up the right to castle — normally only done for a concrete reason.`);
  }

  if (mv.san.includes('+')) bits.push(`It gives check.`);
  return { san: mv.san, text: bits.join(' '), headline };
}

export interface ChecklistItem {
  label: string;
  done: boolean;
}

/** What is still to "bring out" for one side: minor pieces off their start squares, and castling. */
export function developmentChecklist(fen: string, color: Color): ChecklistItem[] {
  const ch = new Chess(fen);
  const items: ChecklistItem[] = [];
  const home = HOME[color];
  const add = (type: 'n' | 'b', sq: string) => {
    const p = ch.get(sq as never);
    const still = !!p && p.type === type && p.color === color;
    items.push({ label: `${PIECE[type][0].toUpperCase()}${PIECE[type].slice(1)} (${sq})`, done: !still });
  };
  for (const sq of home.n) add('n', sq);
  for (const sq of home.b) add('b', sq);
  const kingSq = color === 'w' ? 'e1' : 'e8';
  const king = ch.get(kingSq as never);
  const rights = fen.split(' ')[2] ?? '';
  const canStill = color === 'w' ? /[KQ]/.test(rights) : /[kq]/.test(rights);
  const castled = !king || king.type !== 'k' || king.color !== color;
  items.push({ label: castled ? 'King castled' : canStill ? 'Castle' : 'Castle (rights lost)', done: castled });
  return items;
}

export interface Alt {
  uci: string;
  san: string;
  name: string | null;
  delta: number;
  size: number;
}

export interface LessonStep {
  ply: number;
  uci: string;
  san: string;
  color: Color;
  mine: boolean;
  fenBefore: string;
  fenAfter: string;
  headline: string;
  text: string;
  /** Other book moves available in the same position (best first). */
  alternatives: Alt[];
  /** Opening name reached by this move, if it is a named position. */
  name: NameEntry | null;
}

const soundOf = (kids: ChildInfo[]) => {
  const sound = kids.filter((c) => c.delta >= -SOUND_TOLERANCE_CP);
  return sound.length ? sound : kids.slice(0, 1);
};

/**
 * A lesson is the whole opening played from move 1: the moves already chosen (`baseUcis`) followed by
 * the best book move for you and the most common sound reply for the opponent.
 */
export function buildLesson(tree: OpeningTree, baseUcis: string[], color: Color, maxPlies = 16): LessonStep[] {
  const ucis = [...baseUcis];
  let node = tree.walk(ucis);
  while (node !== null && ucis.length < maxPlies) {
    const kids = tree.children(node);
    if (kids.length === 0) break;
    const mine = tree.turnAt(node) === color;
    const pick = mine ? kids[0] : [...soundOf(kids)].sort((a, b) => b.size - a.size)[0];
    ucis.push(pick.uci);
    node = pick.node;
  }

  const steps: LessonStep[] = [];
  const chess = new Chess();
  let cur: number | null = 0;
  for (const uci of ucis) {
    const fenBefore = chess.fen();
    const mover = chess.turn() as Color;
    const kids: ChildInfo[] = cur !== null ? tree.children(cur) : [];
    const ex = explainBookMove(fenBefore, uci);
    const mv = tryMoveUci(chess, uci);
    if (!mv) break;
    const hit = kids.find((k) => k.uci === uci);
    cur = hit ? hit.node : null;
    steps.push({
      ply: steps.length + 1,
      uci,
      san: mv.san,
      color: mover,
      mine: mover === color,
      fenBefore,
      fenAfter: chess.fen(),
      headline: ex.headline,
      text: ex.text,
      alternatives: kids
        .filter((k) => k.uci !== uci)
        .slice(0, 5)
        .map((k) => ({ uci: k.uci, san: uciToSan(fenBefore, k.uci), name: k.name?.n ?? null, delta: k.delta, size: k.size })),
      name: hit?.name ?? null,
    });
  }
  return steps;
}

export interface Question {
  fen: string;
  color: Color;
  lastMove: [string, string] | null;
  /** The opponent's move that created the position. */
  theirSan: string;
  theirName: string | null;
  moveNumber: number;
  /** Every book move that counts as correct. */
  accepted: Alt[];
  best: Alt;
  why: MoveExplanation;
  checklist: ChecklistItem[];
  path: string[];
}

/** A random "they just played this - what do you bring out?" position from below `baseUcis`. */
export function makeQuestion(tree: OpeningTree, baseUcis: string[], color: Color, avoidFen?: string): Question | null {
  for (let attempt = 0; attempt < 40; attempt++) {
    const path = [...baseUcis];
    let node = tree.walk(path);
    if (node === null) return null;
    const target = Math.max(baseUcis.length + 1, 2 + Math.floor(Math.random() * 9));
    let guard = 0;
    while (path.length < target + 2 && guard++ < 30) {
      const kids = tree.children(node);
      if (kids.length === 0) break;
      const pool = soundOf(kids);
      const weights = pool.map((c) => Math.sqrt(c.size + 1));
      let r = Math.random() * weights.reduce((a, b) => a + b, 0);
      let pick = pool[pool.length - 1];
      for (let i = 0; i < pool.length; i++) {
        r -= weights[i];
        if (r <= 0) {
          pick = pool[i];
          break;
        }
      }
      path.push(pick.uci);
      node = pick.node;
      if (path.length >= target && tree.turnAt(node) === color && path.length > baseUcis.length) break;
    }
    if (tree.turnAt(node) !== color || path.length === 0 || tree.children(node).length === 0) continue;

    const chess = new Chess();
    let last: [string, string] | null = null;
    let theirSan = '';
    let fenBeforeLast = chess.fen();
    for (const u of path) {
      fenBeforeLast = chess.fen();
      const m = tryMoveUci(chess, u);
      if (!m) break;
      last = [m.from, m.to];
      theirSan = m.san;
    }
    const fen = chess.fen();
    if (fen === avoidFen) continue;
    const kids = tree.children(node);
    const accepted = kids
      .filter((c) => c.delta >= -SOUND_TOLERANCE_CP)
      .map((c) => ({ uci: c.uci, san: uciToSan(fen, c.uci), name: c.name?.n ?? null, delta: c.delta, size: c.size }));
    if (accepted.length === 0) continue;
    const lastNode = tree.walk(path);
    void fenBeforeLast;
    return {
      fen,
      color,
      lastMove: last,
      theirSan,
      theirName: lastNode !== null ? tree.nameAt(lastNode)?.n ?? null : null,
      moveNumber: Math.floor(path.length / 2) + 1,
      accepted,
      best: accepted[0],
      why: explainBookMove(fen, accepted[0].uci),
      checklist: developmentChecklist(fen, color),
      path,
    };
  }
  return null;
}

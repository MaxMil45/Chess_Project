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
import { detectImmediateThreats, detectMoveMotif } from '../../analysis/tacticalMotifs';
import { findPlaybook, OPENING_PLAYBOOKS, type PlaybookVariation } from './playbooks';
import { matchOpeningQuery } from './openingSearch';
import { getOpeningInfo } from '../../data/openingEncyclopedia';
import { stockfishEngine } from '../../engine/stockfishController';

export interface OpeningGuide {
  plan: string;
  watchOut: string;
}

/** Curated strategic plans and traps for the core openings (pure text, zero AI). */
export const OPENING_GUIDES: Record<string, OpeningGuide> = {
  'Italian Game': {
    plan: 'Control the center with c3 + d4 (or d3), aim your light-squared bishop at f7, and castle quickly.',
    watchOut: 'Watch out for ...Nd4?! traps (take on d4, never Nxe5??) and ...Nxe4 central fork tricks.',
  },
  'Ruy Lopez': {
    plan: 'Pressure the c6 knight defending e5, castle early, then build a big center with c3 and d4.',
    watchOut: 'Don’t forget to protect e4 after ...Nf6; play O-O or Re1 before expanding.',
  },
  'Four Knights Game': {
    plan: 'Develop all four knights toward the center cleanly, then contest the center with d4 or Bb5.',
    watchOut: 'Watch out for the Halloween Gambit (Nxe5?!) and symmetric ...Nd4/Bb5 pins.',
  },
  'Scotch Game': {
    plan: 'Open the center on move 3 with d4 to gain fast piece activity and central space.',
    watchOut: 'After 3...exd4 4.Nxd4, keep track of ...Qh4 or ...Bc5 pressure against e4 and d4.',
  },
  'Vienna Game': {
    plan: 'Support e4 with Nc3 first, keeping the f2-f4 pawn break ready to launch a kingside attack.',
    watchOut: 'Against 2...Nf6 3.f4, always meet 3...d5! accurately — don’t get caught with an exposed king.',
  },
  'Queen\'s Gambit': {
    plan: 'Challenge Black’s d5 pawn immediately with c4, aiming for central control and open c-file pressure.',
    watchOut: 'If Black clings to the c4 pawn with ...b5?, undermine it immediately with a4!.',
  },
  'London System': {
    plan: 'Build the rock-solid d4-e3-c3 pyramid, plant a knight on e5, and attack the kingside.',
    watchOut: 'When Black plays ...Qb6 attacking b2, don’t panic — often Nc3 or Qb3 gives strong counterplay.',
  },
  'Sicilian Defense': {
    plan: 'Trade your flank c-pawn for White’s central d-pawn, fight along the half-open c-file, and counterattack.',
    watchOut: 'Don’t neglect development or castling — White’s kingside attacks arrive fast in open Sicilians.',
  },
  'Caro-Kann Defense': {
    plan: 'Support ...d5 with ...c6, get your light-squared bishop outside the pawn chain (...Bf5), then strike with ...c5.',
    watchOut: 'Never lock your c8 bishop behind ...e6 before developing it (unless playing the Tartakower/Exchange).',
  },
  'French Defense': {
    plan: 'Build a sturdy ...e6/...d5 chain, then relentlessly undermine White’s d4 pawn base with ...c5 and ...Qb6.',
    watchOut: 'Your c8 light-squared bishop can get trapped behind e6 — plan ...Bd7-b5 or ...b6-Ba6 to activate it.',
  },
  'Queen\'s Gambit Declined': {
    plan: 'Hold the d5 stronghold with ...e6, castle cleanly, then free your position with ...c5 or ...e5.',
    watchOut: 'Watch the classic Elephant Trap motif if White gets greedy on d5 while your f6 knight is pinned.',
  },
  'Slav Defense': {
    plan: 'Defend d5 with ...c6 so your c8 bishop stays free to develop to f5 or g4 before playing ...e6.',
    watchOut: 'If you capture ...dxc4, be ready for White’s e4 push unless you counterattack the center quickly.',
  },
  'King\'s Indian Defense': {
    plan: 'Fianchetto the g7 bishop, castle early, then counterstrike White’s broad center with ...e5 and a ...f5 pawn storm.',
    watchOut: 'Don’t wait passively if White closes the center with d5 — launch ...f5-f4 before White breaks through on the queenside.',
  },
  'Scandinavian Defense': {
    plan: 'Challenge e4 on move 1 with ...d5, put the queen safely on a5 or d6, and build a solid ...c6/...e6 fortress.',
    watchOut: 'Don’t keep moving your queen around the board early — develop your minor pieces and castle.',
  },
  'Petrov\'s Defense': {
    plan: 'Counterattack White’s e4 pawn right away with 2...Nf6 to neutralize sharp Italian/Ruy Lopez attacks.',
    watchOut: 'After 3.Nxe5, ALWAYS kick the knight with 3...d6! first — never copy with 3...Nxe4?? (4.Qe2!).',
  },
  'Nimzo-Indian Defense': {
    plan: 'Pin White’s c3 knight with ...Bb4 to control e4 and damage White’s queenside pawn structure.',
    watchOut: 'If you trade your dark-squared bishop for the c3 knight, keep the position closed so White’s bishop pair stays quiet.',
  },
  'Englund Gambit': {
    plan: 'Sacrifice the e-pawn on move 1 (1.d4 e5 2.dxe5 Nc6 3.Nf3 Qe7) to pile up on e5 and unleash the ...Qb4+ triple fork the instant White plays Bf4.',
    watchOut: 'If White knows 5.Bd2 Qxb2 6.Nc3 Bb4 7.Rb1 Qa3, stay sharp — keep your queen safe and watch out for Nd5 forks on c7.',
  },
  'Budapest Defense': {
    plan: 'Meet 1.d4 Nf6 2.c4 with 2...e5! to lure White’s pawn forward, attack it with ...Ng4, and generate fast tactical pressure.',
    watchOut: 'Don’t neglect kingside castling while hunting the e5 pawn back.',
  },
  'Evans Gambit': {
    plan: 'Sacrifice the b4 pawn in the Italian Game to gain massive central tempo with c3 and d4 and open diagonals at Black’s king.',
    watchOut: 'Keep the initiative roaring — trading queens lets Black’s extra pawn decide the endgame.',
  },
  'Smith-Morra Gambit': {
    plan: 'Offer the c3 pawn against the Sicilian for blazing rapid development, open c- and d-files, and direct attacks on f7.',
    watchOut: 'Never let Black comfortably finish development and consolidate their extra pawn.',
  },
  'English Opening': {
    plan: 'Control d5 from the flank with 1.c4, fianchetto on g2, and expand on the queenside.',
    watchOut: 'Stay alert for central ...d5 or ...e5 breaks that transpose into reversed Sicilian battles.',
  },
};

export function findOpeningGuide(name: string | null | undefined): OpeningGuide | null {
  if (!name) return null;
  const family = name.split(':')[0].trim();
  if (OPENING_GUIDES[family]) return OPENING_GUIDES[family];
  for (const [k, v] of Object.entries(OPENING_GUIDES)) {
    if (family.toLowerCase().includes(k.toLowerCase())) return v;
  }
  return null;
}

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

export interface CoachArrow {
  from: string;
  to: string;
  color: string;
}

export interface MoveExplanation {
  san: string;
  text: string;
  /** Short label such as "Develops a knight" for chips. */
  headline: string;
  /** Visual coach arrows illustrating targets, threats, or tactics for this move. */
  arrows: CoachArrow[];
}

/** Squares of enemy pieces/pawns (and King) directly attacked by the moved piece on `sq`. */
function attackedTargetSquares(fenAfter: string, sq: string, color: Color): { sq: string; piece: string; undefended: boolean }[] {
  try {
    const parts = fenAfter.split(' ');
    parts[1] = color;
    parts[3] = '-';
    const ch = new Chess(parts.join(' '));
    const enemy: Color = color === 'w' ? 'b' : 'w';
    const ms = ch.moves({ square: sq as never, verbose: true });
    const out: { sq: string; piece: string; undefended: boolean }[] = [];
    for (const m of ms) {
      if (!m.captured) continue;
      const defenders = ch.attackers(m.to as never, enemy).length;
      out.push({ sq: m.to, piece: m.captured, undefended: defenders === 0 });
    }
    return out;
  } catch {
    return [];
  }
}

/** Why a book move is played, in plain words — including opponent threats stopped, gambits & tactical motifs! */
export function explainBookMove(fenBefore: string, uci: string): MoveExplanation {
  const chess = new Chess(fenBefore);
  const moverBefore = chess.turn() as Color;
  const enemyBefore: Color = moverBefore === 'w' ? 'b' : 'w';
  const threatsBefore = detectImmediateThreats(fenBefore, enemyBefore);
  const motif = detectMoveMotif(fenBefore, uci);

  const mv = tryMoveUci(chess, uci);
  if (!mv) return { san: uci, text: '', headline: '', arrows: [] };
  const color = mv.color as Color;
  const piece = mv.piece;
  const fenAfter = chess.fen();
  const threatsAfter = detectImmediateThreats(fenAfter, enemyBefore);
  const afterTargets = new Set(threatsAfter.map((t) => t.targetSq));
  const stoppedThreats = threatsBefore.filter((t) => !afterTargets.has(t.targetSq));

  const { targets, centre } = reach(fenAfter, mv.to, color);
  const directTargets = attackedTargetSquares(fenAfter, mv.to, color);
  const ply = fenBefore.split(' ')[5] ? (Number(fenBefore.split(' ')[5]) - 1) * 2 + (color === 'b' ? 1 : 0) : 0;
  const bits: string[] = [];
  const arrows: CoachArrow[] = [];
  let headline = '';
  const file = mv.from[0];
  const rankDiff = Math.abs(Number(mv.to[1]) - Number(mv.from[1]));

  // Call out concrete threat defense FIRST — that's what learners actually need!
  if (stoppedThreats.length > 0 && !mv.captured) {
    const t = stoppedThreats[0];
    bits.push(`Defends your ${PIECE[t.targetPiece]} on ${t.targetSq} from the opponent’s immediate threat.`);
    arrows.push({ from: mv.to, to: t.targetSq, color: '#38bdf8' });
  }

  // Detect early pawn gambit (offering an undefended pawn in the first 6 plies).
  const isPawnGambit =
    piece === 'p' &&
    !mv.captured &&
    ply <= 6 &&
    chess.attackers(mv.to as never, enemyBefore).length > 0 &&
    chess.attackers(mv.to as never, color).length === 0;

  if (mv.flags.includes('k') || mv.flags.includes('q')) {
    headline = 'Castles';
    bits.push(
      `Castles ${mv.flags.includes('k') ? 'short' : 'long'}: the king hides behind its pawns and the rook leaves the corner to join the game.`
    );
  } else if (isPawnGambit) {
    headline = 'Gambit pawn offer';
    bits.push(
      `Offers the ${mv.to} pawn as a gambit to rip open lines, disrupt the opponent’s plan, and gain fast piece activity.`
    );
    for (const t of directTargets.slice(0, 2)) {
      arrows.push({ from: mv.to, to: t.sq, color: '#81b64c' });
    }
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
      bits.push(`Opens the f-file to attack or challenge the centre — play energetically to justify loosening the king's side.`);
    } else {
      headline = 'Gains space';
      bits.push(`Gains space on the wing${file === 'a' || file === 'h' ? ' and can give the rook a file later' : ''}.`);
    }
    if (targets.length) bits.push(`It attacks the ${targets[0]}.`);
    for (const t of directTargets.slice(0, 2)) {
      arrows.push({ from: mv.to, to: t.sq, color: '#81b64c' });
    }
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
    for (const t of directTargets.slice(0, 2)) {
      arrows.push({ from: mv.to, to: t.sq, color: t.undefended ? '#f59e0b' : '#81b64c' });
    }
  } else if (piece === 'q') {
    const givesCheck = mv.san.includes('+') || mv.san.includes('#');
    const undefTargets = directTargets.filter((t) => t.undefended);
    if (givesCheck && undefTargets.length > 0) {
      headline = 'Queen check & fork!';
      bits.push(
        `Checks the king while attacking the undefended ${undefTargets
          .slice(0, 2)
          .map((t) => `${PIECE[t.piece]} on ${t.sq}`)
          .join(' and ')}!`
      );
      for (const t of undefTargets.slice(0, 2)) {
        arrows.push({ from: mv.to, to: t.sq, color: '#f59e0b' });
      }
    } else if (targets.length > 0) {
      headline = 'Active queen threat';
      bits.push(
        `Activates the queen${mv.captured ? ` to capture the ${PIECE[mv.captured]}` : ''} and puts direct pressure on the ${targets.slice(0, 2).join(' and the ')}.`
      );
      for (const t of directTargets.slice(0, 2)) {
        arrows.push({ from: mv.to, to: t.sq, color: t.undefended ? '#f59e0b' : '#81b64c' });
      }
    } else {
      headline = 'Queen out';
      bits.push(`Brings the queen into play${mv.captured ? ` and takes the ${PIECE[mv.captured]}` : ''} to connect your pieces and prepare tactical pressure.`);
    }
  } else if (piece === 'r') {
    headline = 'Activates the rook';
    bits.push(`Puts the rook on the ${mv.to[0]}-file${mv.captured ? ` and takes the ${PIECE[mv.captured]}` : ''}.`);
  } else if (piece === 'k') {
    headline = 'King move';
    bits.push(`Moves the king, which gives up the right to castle — normally only done for a concrete reason.`);
  }

  if (motif && motif.motif !== 'Checkmate') {
    bits.push(`${motif.description}.`);
  }
  if (mv.san.includes('#')) bits.push(`Checkmate!`);
  else if (mv.san.includes('+') && !headline.includes('check')) bits.push(`It gives check.`);
  return { san: mv.san, text: bits.join(' '), headline, arrows };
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
  /** Visual Coach arrows highlighting targets, forks, or threats on this step. */
  arrows: CoachArrow[];
  /** Other book moves available in the same position (best first). */
  alternatives: Alt[];
  /** Opening name reached by this move, if it is a named position. */
  name: NameEntry | null;
}

const soundOf = (kids: ChildInfo[]) => {
  const sound = kids.filter((c) => c.delta >= -SOUND_TOLERANCE_CP);
  return sound.length ? sound : kids.slice(0, 1);
};

/** Converts a full UCI sequence from Move 1 into rich LessonSteps with optional curated Coach notes. */
export function buildStepsFromUcis(
  tree: OpeningTree,
  ucis: string[],
  color: Color,
  curatedNotes?: PlaybookVariation['notes']
): LessonStep[] {
  const noteByPly = new Map(curatedNotes?.map((n) => [n.ply, n]) ?? []);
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
    const ply = steps.length + 1;
    const curated = noteByPly.get(ply);
    steps.push({
      ply,
      uci,
      san: mv.san,
      color: mover,
      mine: mover === color,
      fenBefore,
      fenAfter: chess.fen(),
      headline: curated?.headline ?? ex.headline,
      text: curated?.coach ?? ex.text,
      arrows: curated?.arrows ?? ex.arrows,
      alternatives: kids
        .filter((k) => k.uci !== uci)
        .slice(0, 5)
        .map((k) => ({ uci: k.uci, san: uciToSan(fenBefore, k.uci), name: k.name?.n ?? null, delta: k.delta, size: k.size })),
      name: hit?.name ?? null,
    });
  }
  return steps;
}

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
  return buildStepsFromUcis(tree, ucis, color);
}

export interface VariationLine {
  id: string;
  title: string;
  subtitle: string;
  tag: 'Main Line' | 'Trap' | 'Declined' | 'Sideline' | 'Refutation';
  ucis: string[];
  steps: LessonStep[];
  /** 1-based ply where this variation diverges from the main line (null for the main line). */
  branchPly: number | null;
  /** Book popularity of the opponent's first reply after the opening setup. */
  opponentPopularity: number;
  source?: 'engine';
}

export interface VariationDeck {
  name: string;
  eco: string;
  color: Color;
  baseUcis: string[];
  summary: string;
  plan: string;
  watchOut: string;
  curated: boolean;
  variations: VariationLine[];
  generatedContinuation?: boolean;
}

/** Fill short or terminal book entries with labelled Stockfish continuations so they can teach a real line. */
export async function extendShortDeck(
  tree: OpeningTree,
  deck: VariationDeck,
  minPlies = 10,
  isCancelled?: () => boolean
): Promise<VariationDeck> {
  const extended: VariationLine[] = [];
  let generatedAny = false;

  for (const variation of deck.variations) {
    if (isCancelled?.()) return deck;
    if (variation.steps.length >= minPlies) {
      extended.push(variation);
      continue;
    }

    const fen = variation.steps.at(-1)?.fenAfter ?? new Chess().fen();
    const analysis = await stockfishEngine.analyze({ fen, depth: 12, multipv: 4 });
    if (isCancelled?.()) return deck;
    const candidates: VariationLine[] = [];
    const seen = new Set<string>();

    for (const line of analysis.lines) {
      if (candidates.length >= 4) break;
      const chess = new Chess(fen);
      const continuation: string[] = [];
      for (const uci of line.pv) {
        const move = tryMoveUci(chess, uci);
        if (!move) break;
        continuation.push(uci);
        if (variation.ucis.length + continuation.length >= minPlies) break;
      }
      if (continuation.length === 0) continue;
      const ucis = [...variation.ucis, ...continuation];
      const key = ucis.join(' ');
      if (seen.has(key)) continue;
      seen.add(key);
      const steps = buildStepsFromUcis(tree, ucis, deck.color);
      candidates.push({
        ...variation,
        id: `${variation.id}:engine:${continuation[0]}`,
        title: candidates.length === 0 ? `${variation.title} · suggested line` : `Alternative continuation ${candidates.length + 1}`,
        subtitle: 'The opening book ends here. This local Stockfish continuation gives you more moves to study; it is not established opening theory.',
        tag: candidates.length === 0 ? variation.tag : 'Sideline',
        ucis,
        steps,
        source: 'engine',
      });
    }

    if (candidates.length > 0) {
      generatedAny = true;
      extended.push(...candidates);
    } else {
      extended.push(variation);
    }
  }

  return generatedAny ? { ...deck, variations: extended, generatedContinuation: true } : deck;
}

/** Put variations opponents choose most often first; ties keep the deck's teaching order. */
export function orderVariationsForLearning(variations: VariationLine[]): VariationLine[] {
  return variations
    .map((variation, index) => ({ variation, index }))
    .sort((a, b) => b.variation.opponentPopularity - a.variation.opponentPopularity || a.index - b.index)
    .map(({ variation }) => variation);
}

function firstDivergencePly(a: string[], b: string[]): number | null {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return i + 1;
  }
  return a.length === b.length ? null : len + 1;
}

/** Builds a playable multi-variation deck from Move 1 for ANY opening (curated playbook if available, else smart tree extraction). */
export function buildVariationDeck(
  tree: OpeningTree,
  baseUcis: string[],
  color: Color,
  openingName?: string,
  maxVariations = 8
): VariationDeck {
  // Resolve canonical opening name & ECO from tree if not provided.
  let resolvedName = openingName?.trim() ?? '';
  let resolvedEco = '';
  if (!resolvedName || !resolvedEco) {
    for (let i = baseUcis.length; i >= 1; i--) {
      const n = tree.walk(baseUcis.slice(0, i));
      const entry = n !== null ? tree.nameAt(n) : null;
      if (entry) {
        if (!resolvedName) resolvedName = entry.n;
        if (!resolvedEco) resolvedEco = entry.e;
        break;
      }
    }
  }

  // 1. Check for a rich curated Playbook (e.g. Englund Gambit, Italian, Caro-Kann, London, Vienna).
  const playbook = findPlaybook(resolvedName, baseUcis, color);
  if (playbook) {
    const mainUcis = playbook.variations[0]?.ucis ?? [];
    const openingNode = tree.walk(playbook.baseUcis);
    const variations: VariationLine[] = playbook.variations.map((v, idx) => ({
      id: v.id,
      title: v.title,
      subtitle: v.subtitle,
      tag: v.tag,
      ucis: v.ucis,
      steps: buildStepsFromUcis(tree, v.ucis, color, v.notes),
      branchPly: idx === 0 ? null : firstDivergencePly(mainUcis, v.ucis),
      opponentPopularity: openingNode === null ? 0 : tree.children(openingNode).find((child) => child.uci === v.ucis[playbook.baseUcis.length])?.size ?? 0,
    }));
    return {
      name: playbook.name,
      eco: playbook.eco,
      color: playbook.color,
      baseUcis: playbook.baseUcis,
      summary: playbook.summary,
      plan: playbook.plan,
      watchOut: playbook.watchOut,
      curated: true,
      variations,
    };
  }

  // 2. Automatic Variation Deck from the opening tree: branch on opponent replies from `baseUcis`.
  const maxPlies = Math.max(14, baseUcis.length + 8);
  const collected: { ucis: string[]; tag: VariationLine['tag']; label?: string }[] = [];
  const seenKey = new Set<string>();

  const finishLine = (prefix: string[]): string[] => {
    const ucis = [...prefix];
    let node = tree.walk(ucis);
    while (node !== null && ucis.length < maxPlies) {
      const kids = tree.children(node);
      if (kids.length === 0) break;
      const mine = tree.turnAt(node) === color;
      const pick = mine ? kids[0] : [...soundOf(kids)].sort((a, b) => b.size - a.size)[0];
      ucis.push(pick.uci);
      node = pick.node;
    }
    return ucis;
  };

  const addLine = (ucis: string[], tag: VariationLine['tag'], label?: string) => {
    const key = ucis.join(' ');
    if (seenKey.has(key) || ucis.length === 0) return;
    seenKey.add(key);
    collected.push({ ucis, tag, label });
  };

  // Main line first.
  const mainLine = finishLine(baseUcis);
  addLine(mainLine, 'Main Line');

  // BFS/walk along the main line and baseUcis looking for opponent's alternative replies.
  // Start branching at `Math.max(baseUcis.length, 1)` so every variation stays inside the chosen opening!
  const branchStart = Math.max(baseUcis.length, 1);
  const queue: string[][] = [mainLine];
  const visitedNodes = new Set<string>();

  while (queue.length > 0 && collected.length < maxVariations) {
    const line = queue.shift()!;
    for (let plyIdx = branchStart; plyIdx < line.length && collected.length < maxVariations; plyIdx++) {
      const prefix = line.slice(0, plyIdx);
      const prefixKey = prefix.join(' ');
      if (visitedNodes.has(prefixKey)) continue;
      const node = tree.walk(prefix);
      if (node === null) continue;
      // Only branch on OPPONENT'S moves (so you practice responding to everything they throw at you!)
      if (tree.turnAt(node) === color) continue;
      visitedNodes.add(prefixKey);

      const kids = [...tree.children(node)].sort((a, b) => b.size - a.size);
      const playedUci = line[plyIdx];
      const fenAtBranch = buildStepsFromUcis(tree, prefix, color).at(-1)?.fenAfter ?? new Chess().fen();

      for (const alt of kids) {
        if (alt.uci === playedUci) continue;
        if (collected.length >= maxVariations) break;
        // Skip bizarre 1-line dead ends if we already have solid branches, unless the opening is small.
        if (alt.size === 0 && collected.length >= 3) continue;
        const altLine = finishLine([...prefix, alt.uci]);
        // Only keep branches where the player actually has at least one move to play after the branch.
        const hasPlayerMoveAfter = altLine.some((_, idx) => idx >= plyIdx && (idx % 2 === 0 ? 'w' : 'b') === color);
        if (!hasPlayerMoveAfter && collected.length >= 1) continue;
        const san = uciToSan(fenAtBranch, alt.uci);
        const moveNo = Math.floor(plyIdx / 2) + 1;
        const moveTag = plyIdx % 2 === 0 ? `${moveNo}.${san}` : `${moveNo}...${san}`;
        const altName = alt.name?.n?.split(':').pop()?.trim();
        addLine(
          altLine,
          alt.delta < -SOUND_TOLERANCE_CP ? 'Refutation' : 'Sideline',
          altName ? `${altName} (${moveTag})` : `vs ${moveTag}`
        );
        queue.push(altLine);
      }
    }
  }

  // If the opening only had 1 opponent branch (e.g. a narrow leaf), try branching 1 move earlier so the player still gets variations.
  if (collected.length < 3 && baseUcis.length >= 2) {
    const parentPrefix = baseUcis.slice(0, baseUcis.length - 1);
    const parentNode = tree.walk(parentPrefix);
    if (parentNode !== null && tree.turnAt(parentNode) !== color) {
      const fenAtParent = buildStepsFromUcis(tree, parentPrefix, color).at(-1)?.fenAfter ?? new Chess().fen();
      for (const alt of [...tree.children(parentNode)].sort((a, b) => b.size - a.size)) {
        if (alt.uci === baseUcis[baseUcis.length - 1]) continue;
        if (collected.length >= 5) break;
        const altLine = finishLine([...parentPrefix, alt.uci]);
        const san = uciToSan(fenAtParent, alt.uci);
        const moveNo = Math.floor(parentPrefix.length / 2) + 1;
        const moveTag = parentPrefix.length % 2 === 0 ? `${moveNo}.${san}` : `${moveNo}...${san}`;
        addLine(altLine, 'Sideline', alt.name?.n?.split(':').pop()?.trim() ?? `vs ${moveTag}`);
      }
    }
  }

  const guide = findOpeningGuide(resolvedName);
  const variations: VariationLine[] = collected.map((item, idx) => {
    const steps = buildStepsFromUcis(tree, item.ucis, color);
    let deepestName: string | null = null;
    for (let i = steps.length - 1; i >= 0; i--) {
      if (steps[i].name) {
        deepestName = steps[i].name!.n;
        break;
      }
    }
    const shortName = deepestName?.includes(':') ? deepestName.split(':').slice(1).join(':').trim() : deepestName;
    const title =
      idx === 0
        ? shortName
          ? `Main Line — ${shortName}`
          : 'Main Line'
        : item.label || shortName || `Variation ${idx + 1}`;
    const lastMine = [...steps].reverse().find((s) => s.mine);
    const subtitle = lastMine?.text || 'Play the principled book response from Move 1.';
    return {
      id: `var:${color}:${item.ucis.join('-')}`,
      title,
      subtitle,
      tag: item.tag,
      ucis: item.ucis,
      steps,
      branchPly: idx === 0 ? null : firstDivergencePly(mainLine, item.ucis),
      opponentPopularity: (() => {
        const node = tree.walk(baseUcis);
        return node === null ? 0 : tree.children(node).find((child) => child.uci === item.ucis[baseUcis.length])?.size ?? 0;
      })(),
    };
  });

  return {
    name: resolvedName || 'Opening Lesson',
    eco: resolvedEco,
    color,
    baseUcis,
    summary: guide?.plan ?? `Practice the core variations of ${resolvedName || 'this opening'} from Move 1.`,
    plan: guide?.plan ?? 'Develop your minor pieces quickly, contest the centre, and keep your king safe.',
    watchOut: guide?.watchOut ?? 'Watch for opponent deviations and punish passive moves with active development.',
    curated: false,
    variations,
  };
}

export interface OpeningSearchHit {
  name: string;
  eco: string;
  ucis: string[];
  color: Color;
  hasPlaybook: boolean;
  lineCount: number;
  whyPlay: string;
  reason?: string;
}

function pgnToUcis(pgn: string): string[] {
  const ch = new Chess();
  const tokens = pgn
    .replace(/\d+\.(\.\.)?/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const out: string[] = [];
  for (const tok of tokens) {
    try {
      const m = ch.move(tok);
      if (!m) break;
      out.push(`${m.from}${m.to}${m.promotion ?? ''}`);
    } catch {
      break;
    }
  }
  return out;
}

/** Searches openings by name, typo-tolerant fuzzy text, aliases ("england", "fried liver", "scandi"), ECO, or moves ("1.d4 e5"). */
export function searchOpenings(tree: OpeningTree, query: string, limit = 10): OpeningSearchHit[] {
  if (!query.trim()) return [];

  const scored: (OpeningSearchHit & { score: number })[] = [];
  const seen = new Set<string>();

  // 1. Curated playbooks first!
  for (const pb of OPENING_PLAYBOOKS) {
    const info = getOpeningInfo(pb.name, { defaultColor: pb.color });
    const firstUcis = pb.baseUcis;
    const ch = new Chess();
    const pgnParts: string[] = [];
    firstUcis.forEach((u, i) => {
      const m = tryMoveUci(ch, u);
      if (m) pgnParts.push(m.color === 'w' ? `${Math.floor(i / 2) + 1}. ${m.san}` : m.san);
    });
    const m = matchOpeningQuery(
      {
        name: pb.name,
        eco: pb.eco,
        pgn: pgnParts.join(' '),
        chapters: pb.variations.map((v) => v.title),
        famousPlayers: info.famousPlayers,
        style: info.style,
        whyPlay: info.whyPlay,
        hasPlaybook: true,
      },
      query
    );
    if (m) {
      seen.add(pb.name.toLowerCase());
      scored.push({
        name: pb.name,
        eco: pb.eco,
        ucis: pb.baseUcis,
        color: pb.color,
        hasPlaybook: true,
        lineCount: pb.variations.length,
        whyPlay: info.whyPlay,
        reason: m.reason,
        score: m.score + 15,
      });
    }
  }

  // 2. Group tree families so results are clean openings rather than duplicate sub-lines.
  const families = new Map<string, { entry: NameEntry; count: number; chapters: string[] }>();
  for (const e of tree.names) {
    const rawFamily = e.n.split(':')[0].trim();
    if (rawFamily === 'Formation') continue;
    const family =
      rawFamily === "Queen's Gambit Declined"
        ? rawFamily
        : rawFamily.replace(/,\s*with\s+.+$/i, '').replace(/\s+(Accepted|Declined)$/i, '').trim() || rawFamily;
    const sub = e.n.includes(':') ? e.n.split(':').slice(1).join(':').trim() : '';
    const cur = families.get(family);
    if (!cur) {
      families.set(family, { entry: e, count: 1, chapters: sub ? [sub] : [] });
    } else {
      cur.count += 1;
      if (sub && cur.chapters.length < 25) cur.chapters.push(sub);
      if (e.l < cur.entry.l) cur.entry = e;
    }
  }

  for (const [family, data] of families) {
    if (seen.has(family.toLowerCase())) continue;
    const isBlack =
      family === "Queen's Gambit Declined" ||
      /defen[cs]e|countergambit/i.test(family) ||
      (/gambit/i.test(family) && data.entry.l % 2 === 0);
    const defaultColor: Color = isBlack ? 'b' : 'w';
    const info = getOpeningInfo(family, { defaultColor, pgn: data.entry.p });
    const m = matchOpeningQuery(
      {
        name: family,
        eco: data.entry.e,
        pgn: data.entry.p,
        chapters: data.chapters,
        famousPlayers: info.famousPlayers,
        style: info.style,
        whyPlay: info.whyPlay,
        hasPlaybook: false,
      },
      query
    );
    if (m) {
      scored.push({
        name: family,
        eco: data.entry.e,
        ucis: pgnToUcis(data.entry.p),
        color: defaultColor,
        hasPlaybook: false,
        lineCount: data.count,
        whyPlay: info.whyPlay,
        reason: m.reason,
        score: m.score + Math.min(8, Math.log10(data.count + 1) * 4),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.lineCount - a.lineCount);
  return scored.slice(0, limit).map(({ score: _s, ...hit }) => hit);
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

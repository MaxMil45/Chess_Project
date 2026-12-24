/**
 * What the opening trainer knows about a position: every move the opponent can play, what it is for,
 * and your answer. Sources, best first: coach notes, playbook lines, the opening book.
 * Pure and synchronous; when nothing is known here the trainer asks Stockfish (offBook.ts).
 */
import { Chess } from 'chess.js';
import type { Color } from '../../types/chess';
import type { OpeningTree } from '../../data/openingTree';
import { tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { explainBookMove, type VariationDeck } from './learn';
import { SOUND_TOLERANCE_CP } from './openingStats';
import { cardKey, cardStatus, fenKey, type CardRecord, type RepNode } from './replyTrainer';
import { SCANDINAVIAN } from './scandinavian';

export type Freq = 'often' | 'sometimes' | 'rare';

/** One position where you move. `moves` is SAN from move 1 and ends with the opponent's move. */
export interface NoteCard {
  moves: string;
  freq: Freq;
  name?: string;
  want: string;
  answer: string;
  why: string;
  tip?: string;
}

export interface Reply {
  uci: string;
  san: string;
  name: string | null;
  freq: Freq;
  /** What the opponent is up to. */
  want: string;
  source: 'notes' | 'book' | 'engine';
}

export interface Answer {
  uci: string;
  san: string;
  why: string;
  tip?: string;
  source: 'notes' | 'book' | 'engine';
}

export interface Pos {
  /** Where `moves` start from; the normal start position except for a saved position without a move order. */
  start: string;
  moves: string[];
  fen: string;
}

export interface DeckCard {
  key: string;
  pos: Pos;
  /** Position before the opponent's move, and that move. Null when you move first. */
  parent: Pos | null;
  reply: Reply | null;
}

export interface Prep {
  /** The opponent's moves we have something to say about, most common first. */
  repliesAt(pos: Pos): Reply[];
  /** Describes any legal opponent move, prepared or not. */
  describe(pos: Pos, uci: string): Reply;
  answerAt(pos: Pos): Answer | null;
  /** An answer built from the rules of chess only, for a move that is in no notes or book. */
  explain(pos: Pos, uci: string, source: Answer['source']): Answer;
  /** True while the moves that define the opening are still being played. */
  inOpening(pos: Pos): boolean;
  /** Every position to learn, nearest to move 1 first. */
  deck: DeckCard[];
  /** The repertoire from where the opening's own moves end; real games are compared with it. */
  afterOpening: RepNode;
}

export const START_FEN = new Chess().fen();
export const START: Pos = { start: START_FEN, moves: [], fen: START_FEN };

export function play(pos: Pos, uci: string): Pos | null {
  const ch = new Chess(pos.fen);
  const m = tryMoveUci(ch, uci);
  return m ? { start: pos.start, moves: [...pos.moves, `${m.from}${m.to}${m.promotion ?? ''}`], fen: ch.fen() } : null;
}

export function posAt(moves: string[], start: Pos = START): Pos {
  let pos = start;
  for (const u of moves) pos = play(pos, u) ?? pos;
  return pos;
}

const NOTES: { color: Color; first: string[]; cards: NoteCard[] }[] = [
  { color: 'b', first: ['e2e4', 'd7d5'], cards: SCANDINAVIAN },
];

/** True when the opening has hand-written notes for every position. */
export const hasNotes = (color: Color, ucis: string[]) =>
  NOTES.some((n) => n.color === color && n.first.every((u, i) => ucis[i] === u));

const FREQ_ORDER: Record<Freq, number> = { often: 0, sometimes: 1, rare: 2 };

const shortName = (name: string | null | undefined) =>
  name ? (name.includes(':') ? name.split(':').slice(1).join(':').trim() : name) : null;

/** Book explanations speak to the player making the move; turn them round for the opponent's moves. */
export const fromTheirSide = (text: string) =>
  text
    .replace(/the opponent['’]s/g, '\u0001')
    .replace(/\byour\b/g, 'their')
    .replace(/\u0001/g, 'your');

interface Known {
  replies: Map<string, Map<string, Reply>>;
  answers: Map<string, Answer>;
}

function readNotes(cards: NoteCard[], into: Known): void {
  for (const c of cards) {
    const ch = new Chess();
    const sans = c.moves.split(' ');
    sans.slice(0, -1).forEach((s) => ch.move(s));
    const before = fenKey(ch.fen());
    const m = ch.move(sans[sans.length - 1]);
    const here = into.replies.get(before) ?? new Map<string, Reply>();
    const uci = `${m.from}${m.to}${m.promotion ?? ''}`;
    here.set(uci, { uci, san: m.san, name: c.name ?? null, freq: c.freq, want: c.want, source: 'notes' });
    into.replies.set(before, here);
    const key = fenKey(ch.fen());
    const a = ch.move(c.answer);
    into.answers.set(key, { uci: `${a.from}${a.to}${a.promotion ?? ''}`, san: a.san, why: c.why, tip: c.tip, source: 'notes' });
  }
}

function readPlaybook(deck: VariationDeck, into: Known): void {
  for (const v of deck.variations) {
    for (const s of v.steps) {
      const key = fenKey(s.fenBefore);
      if (s.mine) {
        if (!into.answers.has(key)) into.answers.set(key, { uci: s.uci, san: s.san, why: s.text, source: 'notes' });
        else if (into.answers.get(key)!.uci !== s.uci) break; // one answer per position: the first line wins
      } else {
        const here = into.replies.get(key) ?? new Map<string, Reply>();
        if (!here.has(s.uci)) {
          here.set(s.uci, {
            uci: s.uci,
            san: s.san,
            name: shortName(s.name?.n),
            freq: v.tag === 'Main Line' ? 'often' : 'sometimes',
            want: s.text,
            source: 'notes',
          });
        }
        into.replies.set(key, here);
      }
    }
  }
}

const MAX_PLIES = 18;
const MAX_CARDS = 150;
const MAX_REPLIES = 8;

export function buildPrep(tree: OpeningTree, deck: VariationDeck, choices: Record<string, string>): Prep {
  const { color, baseUcis: base } = deck;
  const known: Known = { replies: new Map(), answers: new Map() };
  for (const n of NOTES) if (n.color === color && n.first.every((u, i) => base[i] === u)) readNotes(n.cards, known);
  if (deck.curated) readPlaybook(deck, known);

  const bookMoves = (pos: Pos) => {
    const node = pos.start === START_FEN ? tree.walk(pos.moves) : null;
    return node === null ? [] : tree.children(node);
  };
  const inOpening = (pos: Pos) =>
    pos.start === START_FEN && pos.moves.length < base.length && pos.moves.every((m, i) => m === base[i]);

  const describe = (pos: Pos, uci: string): Reply => {
    const noted = known.replies.get(fenKey(pos.fen))?.get(uci);
    if (noted) return noted;
    const book = bookMoves(pos).find((c) => c.uci === uci);
    return {
      uci,
      san: uciToSan(pos.fen, uci),
      name: shortName(book?.name?.n),
      freq: 'rare',
      want: fromTheirSide(explainBookMove(pos.fen, uci).text),
      source: book ? 'book' : 'engine',
    };
  };

  const repliesAt = (pos: Pos): Reply[] => {
    if (inOpening(pos)) return [describe(pos, base[pos.moves.length])];
    const noted = [...(known.replies.get(fenKey(pos.fen))?.values() ?? [])];
    const book = bookMoves(pos);
    const total = book.reduce((s, c) => s + c.size, 0) || 1;
    const extra = book
      .filter((c) => !noted.some((r) => r.uci === c.uci))
      .map((c): Reply => {
        const share = c.size / total;
        // With coach notes present, anything they left out is uncommon.
        const rare = noted.length > 0 || c.delta < -SOUND_TOLERANCE_CP || share < 0.12;
        return { ...describe(pos, c.uci), freq: rare ? 'rare' : share >= 0.45 ? 'often' : 'sometimes' };
      });
    return [...noted, ...extra].sort((a, b) => FREQ_ORDER[a.freq] - FREQ_ORDER[b.freq]);
  };

  const explain = (pos: Pos, uci: string, source: Answer['source']): Answer => {
    const ex = explainBookMove(pos.fen, uci);
    return { uci, san: ex.san || uciToSan(pos.fen, uci), why: ex.text || 'It keeps your pieces working together.', source };
  };

  const answerUci = (pos: Pos): string | null => {
    if (inOpening(pos)) return base[pos.moves.length];
    const chosen = choices[cardKey(color, pos.fen)];
    if (chosen && play(pos, chosen)) return chosen;
    return known.answers.get(fenKey(pos.fen))?.uci ?? bookMoves(pos)[0]?.uci ?? null;
  };

  const answerAt = (pos: Pos): Answer | null => {
    const uci = answerUci(pos);
    if (!uci) return null;
    const noted = known.answers.get(fenKey(pos.fen));
    return noted?.uci === uci ? noted : explain(pos, uci, 'book');
  };

  // Breadth first, so the first cards are the moves you meet first.
  const cards: DeckCard[] = [];
  const nodes = new Map<string, RepNode>();
  const newNode = (pos: Pos): RepNode => {
    const key = cardKey(color, pos.fen);
    const node: RepNode = { key, mine: new Chess(pos.fen).turn() === color, edges: [], alternatives: [] };
    nodes.set(key, node);
    return node;
  };
  const root = newNode(START);
  const queue: { node: RepNode; pos: Pos; parent: Pos | null; reply: Reply | null; noted: boolean }[] = [
    { node: root, pos: START, parent: null, reply: null, noted: false },
  ];
  for (let qi = 0; qi < queue.length && cards.length < MAX_CARDS; qi++) {
    const { node, pos, parent, reply, noted } = queue[qi];
    if (pos.moves.length >= MAX_PLIES) continue;
    let next: { uci: string; san: string; reply: Reply | null; noted: boolean }[];
    if (node.mine) {
      const uci = answerUci(pos);
      if (!uci) continue;
      cards.push({ key: node.key, pos, parent, reply });
      node.alternatives = bookMoves(pos).filter((c) => c.uci !== uci && c.delta >= -SOUND_TOLERANCE_CP);
      next = [{ uci, san: uciToSan(pos.fen, uci), reply: null, noted: known.answers.get(fenKey(pos.fen))?.uci === uci }];
    } else {
      // Where a coach wrote the notes, those are the positions to learn; the rest is still playable.
      next = repliesAt(pos)
        .filter((r) => !noted || r.source === 'notes' || inOpening(pos))
        .slice(0, noted ? undefined : MAX_REPLIES)
        .map((r) => ({ uci: r.uci, san: r.san, reply: r, noted }));
    }
    for (const n of next) {
      const after = play(pos, n.uci);
      if (!after) continue;
      const seen = nodes.get(cardKey(color, after.fen));
      const child = seen ?? newNode(after);
      node.edges.push({ uci: n.uci, san: n.san, child });
      if (!seen) queue.push({ node: child, pos: after, parent: node.mine ? null : pos, reply: n.reply, noted: n.noted });
    }
  }

  let afterOpening: RepNode = root;
  for (const u of base) afterOpening = afterOpening.edges.find((e) => e.uci === u)?.child ?? afterOpening;
  return { repliesAt, describe, answerAt, explain, inOpening, deck: cards, afterOpening };
}

const FREQ_WEIGHT: Record<Freq, number> = { often: 5, sometimes: 3, rare: 1.2 };
const NEED_WEIGHT = { new: 2, review: 2.5, learning: 1.5, known: 1 };

/** A random opponent move: common ones more often, and ones whose answer you are shaky on more often. */
export function pickSurprise(
  pos: Pos,
  replies: Reply[],
  color: Color,
  progress: Record<string, CardRecord>,
  rng: () => number = Math.random
): Reply | null {
  const weights = replies.map((r) => {
    const after = play(pos, r.uci);
    return FREQ_WEIGHT[r.freq] * (after ? NEED_WEIGHT[cardStatus(progress[cardKey(color, after.fen)])] : 0);
  });
  let left = rng() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < replies.length; i++) {
    left -= weights[i];
    if (left <= 0) return replies[i];
  }
  return replies.at(-1) ?? null;
}

export interface DueCard {
  key: string;
  pos: Pos;
  card: DeckCard | null;
}

/** Positions of this opening that are due. Ones no longer in the notes are asked from the bare position. */
export function dueCards(prep: Prep, progress: Record<string, CardRecord>, color: Color, decks: string[][], now = Date.now()): DueCard[] {
  const byKey = new Map(prep.deck.map((c) => [c.key, c]));
  const ours = new Set(decks.map((u) => u.join(' ')));
  return Object.values(progress)
    .filter((r) => r.due <= now && r.id.startsWith(`${color}|`))
    .filter((r) => byKey.has(r.id) || (r.deck && ours.has(r.deck.ucis.join(' '))))
    .sort((a, b) => a.due - b.due)
    .map((r) => {
      const card = byKey.get(r.id) ?? null;
      const fen = `${r.id.slice(2)} 0 1`;
      return { key: r.id, card, pos: card?.pos ?? { start: fen, moves: [], fen } };
    });
}

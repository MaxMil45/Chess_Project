/**
 * Reply Trainer engine: instead of one fixed line, model the whole *repertoire* as a tree.
 * - On the opponent's turn: every common book reply is a branch (so you learn what to do vs each).
 * - On your turn: ONE chosen move (default = best book move; you can switch to another sound one).
 * Cards are single positions ("they just played X - what do you play?") with per-position spaced repetition.
 * Pure + deterministic (chess.js + book); no AI.
 */
import { Chess } from 'chess.js';
import type { Color } from '../../types/chess';
import type { OpeningTree } from '../../data/openingTree';
import { tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { SOUND_TOLERANCE_CP } from './openingStats';
import { explainBookMove, type CoachArrow } from './learn';
import { getCards, getChoices, putCard, putChoice } from './replyStore';
import type { ReplyCardRow, ReplyDeckRef } from '../../types/chess';

export interface RepEdge {
  uci: string;
  san: string;
  name: string | null;
  size: number;
  delta: number;
  /** Within tolerance of the best book move for the side playing it. */
  sound: boolean;
  /** Share (0-1) of book theory among the replies shown at this node (opponent edges only). */
  share: number;
  /** Coach explanation (your own edges only). */
  headline: string;
  text: string;
  arrows: CoachArrow[];
  child: RepNode | null;
}

export interface RepAlt {
  uci: string;
  san: string;
  name: string | null;
  delta: number;
  size: number;
}

export interface RepNode {
  /** Position key (FEN without move counters) so transpositions share progress. */
  key: string;
  ucis: string[];
  fen: string;
  turn: Color;
  /** True when it is YOUR move here. */
  mine: boolean;
  /** Mine: exactly one edge (your repertoire move). Theirs: each common reply. */
  edges: RepEdge[];
  /** Mine only: other sound book moves you could play instead. */
  alternatives: RepAlt[];
  /** Mine only: curated or generated note about when to pick which. */
  choiceNote: string | null;
}

export const fenKey = (fen: string): string => fen.split(' ').slice(0, 4).join(' ');
const keyOf = (color: Color, fen: string) => `${color}|${fenKey(fen)}`;

// ───────────────────────── choice notes ("when to use what") ─────────────────────────

/** Curated notes for the spots where you genuinely have a choice. Keyed by the UCI path to that position. */
const CHOICE_NOTES: Record<string, string> = {
  'e2e4 d7d5 e4d5':
    'Two good ways to win the pawn back. 2...Qxd5 is the classical main line: simplest and best studied, but the queen comes out early and White gains a tempo with 3.Nc3. 2...Nf6 (Modern) delays the recapture so your queen is not chased: after 3.d4 Nxd5 4.c4 Nb6 you have a normal setup. Pick Qxd5 for simplicity, Nf6 if you hate losing time with the queen.',
  'e2e4 d7d5 e4d5 d8d5 b1c3':
    'The queen must move. 3...Qa5 is the main square (active, eyes e5 and c3). 3...Qd6 is the other main move and keeps the queen central. 3...Qd8 is the safest and most passive. All are fine: choose by taste.',
};

/** Default pick at a choice point when the engine eval is a near-tie, so you start with the classical main line. */
const CHOICE_DEFAULTS: Record<string, string> = {
  'e2e4 d7d5 e4d5': 'd8d5', // Scandinavian: 2...Qxd5 (Nf6 stays one click away)
  'e2e4 d7d5 e4d5 d8d5 b1c3': 'd5a5', // 3...Qa5
};

// ───────────────────────── choices (your repertoire preferences) ─────────────────────────

export function loadChoices(): Record<string, string> {
  return getChoices();
}

export function saveChoice(color: Color, fen: string, uci: string | null): Record<string, string> {
  return putChoice(keyOf(color, fen), uci);
}

// ───────────────────────── build the repertoire tree ─────────────────────────

export interface BuildOptions {
  /** Hard cap on total plies from move 1 (the book is 14 plies deep). */
  maxPlies?: number;
  /** Opponent replies shown at the first opponent decision. */
  firstReplies?: number;
  /** Opponent replies shown deeper in the tree. */
  deeperReplies?: number;
  /** Safety valve so a huge opening cannot create thousands of nodes. */
  maxNodes?: number;
}

function applyUci(fen: string, uci: string): string | null {
  const ch = new Chess(fen);
  return tryMoveUci(ch, uci) ? ch.fen() : null;
}

export function buildRepertoire(
  tree: OpeningTree,
  baseUcis: string[],
  color: Color,
  choices: Record<string, string> = {},
  opts: BuildOptions = {}
): RepNode | null {
  const startNode = tree.walk(baseUcis);
  if (startNode === null) return null;
  const maxPlies = Math.min(opts.maxPlies ?? tree.depth, tree.depth);
  const firstReplies = opts.firstReplies ?? 6;
  const deeperReplies = opts.deeperReplies ?? 3;
  let budget = opts.maxNodes ?? 500;

  const startFen = (() => {
    const ch = new Chess();
    for (const u of baseUcis) if (!tryMoveUci(ch, u)) return null;
    return ch.fen();
  })();
  if (!startFen) return null;

  let seenOpponentNodes = 0;

  const grow = (node: number, ucis: string[], fen: string): RepNode => {
    const turn = tree.turnAt(node);
    const mine = turn === color;
    const out: RepNode = {
      key: keyOf(color, fen),
      ucis,
      fen,
      turn,
      mine,
      edges: [],
      alternatives: [],
      choiceNote: null,
    };
    budget -= 1;
    if (ucis.length >= maxPlies || budget <= 0) return out;
    const kids = tree.children(node);
    if (kids.length === 0) return out;

    if (mine) {
      const sound = kids.filter((c) => c.delta >= -SOUND_TOLERANCE_CP);
      const pool = sound.length ? sound : kids.slice(0, 1);
      const preferred = choices[out.key] ?? CHOICE_DEFAULTS[ucis.join(' ')];
      const pick = pool.find((c) => c.uci === preferred) ?? pool[0];
      const nextFen = applyUci(fen, pick.uci);
      if (!nextFen) return out;
      const ex = explainBookMove(fen, pick.uci);
      out.alternatives = pool
        .filter((c) => c.uci !== pick.uci)
        .slice(0, 4)
        .map((c) => ({ uci: c.uci, san: uciToSan(fen, c.uci), name: c.name?.n ?? null, delta: c.delta, size: c.size }));
      out.choiceNote = CHOICE_NOTES[ucis.join(' ')] ?? null;
      out.edges = [
        {
          uci: pick.uci,
          san: ex.san || uciToSan(fen, pick.uci),
          name: pick.name?.n ?? null,
          size: pick.size,
          delta: pick.delta,
          sound: true,
          share: 1,
          headline: ex.headline,
          text: ex.text,
          arrows: ex.arrows,
          child: grow(pick.node, [...ucis, pick.uci], nextFen),
        },
      ];
      return out;
    }

    // Opponent's turn: the most-studied replies first (named-line count is the popularity proxy).
    seenOpponentNodes += 1;
    const cap = seenOpponentNodes === 1 ? firstReplies : deeperReplies;
    let shown = [...kids].sort((a, b) => b.size - a.size).filter((c) => c.size > 0);
    if (shown.length === 0) shown = [...kids].sort((a, b) => b.size - a.size).slice(0, 1);
    shown = shown.slice(0, cap);
    const built: RepEdge[] = [];
    for (const c of shown) {
      const nextFen = applyUci(fen, c.uci);
      if (!nextFen) continue;
      const child = grow(c.node, [...ucis, c.uci], nextFen);
      // Skip replies where the book has no answer for you; there is nothing to learn from them.
      if (child.edges.length === 0) continue;
      built.push({
        uci: c.uci,
        san: uciToSan(fen, c.uci),
        name: c.name?.n ?? null,
        size: c.size,
        delta: c.delta,
        sound: c.delta >= -SOUND_TOLERANCE_CP,
        share: 0,
        headline: '',
        text: '',
        arrows: [],
        child,
      });
    }
    const total = built.reduce((s, e) => s + Math.max(1, e.size), 0);
    for (const e of built) e.share = Math.max(1, e.size) / total;
    out.edges = built;
    return out;
  };

  return grow(startNode, baseUcis, startFen);
}

/** Find the repertoire node reached by a UCI path (used to drill a chosen branch). */
export function findRepNode(root: RepNode, ucis: string[]): RepNode | null {
  let cur: RepNode | null = root;
  for (let i = root.ucis.length; i < ucis.length && cur; i++) {
    cur = cur.edges.find((e) => e.uci === ucis[i])?.child ?? null;
  }
  return cur;
}

// ───────────────────────── cards + spaced repetition ─────────────────────────

export interface ReplyCard {
  id: string;
  fen: string;
  ucis: string[];
  /** The opponent's move that created this position (null if you move first). */
  their: { uci: string; san: string; name: string | null; share: number; sound: boolean; moveLabel: string } | null;
  answer: RepEdge;
  alternatives: RepAlt[];
  choiceNote: string | null;
  /** How many of YOUR moves deep (1 = first decision). */
  depth: number;
}

export function moveLabel(ucisBefore: string[], san: string): string {
  const moveNo = Math.floor(ucisBefore.length / 2) + 1;
  return ucisBefore.length % 2 === 0 ? `${moveNo}.${san}` : `${moveNo}...${san}`;
}

/** Every position in the repertoire where you must choose a move, one card per unique position. */
export function collectCards(root: RepNode): ReplyCard[] {
  const cards: ReplyCard[] = [];
  const seen = new Set<string>();
  const visit = (node: RepNode, theirEdge: RepEdge | null, theirBefore: string[] | null, depth: number) => {
    if (node.mine && node.edges.length > 0) {
      const answer = node.edges[0];
      if (!seen.has(node.key)) {
        seen.add(node.key);
        cards.push({
          id: node.key,
          fen: node.fen,
          ucis: node.ucis,
          their:
            theirEdge && theirBefore
              ? {
                  uci: theirEdge.uci,
                  san: theirEdge.san,
                  name: theirEdge.name,
                  share: theirEdge.share,
                  sound: theirEdge.sound,
                  moveLabel: moveLabel(theirBefore, theirEdge.san),
                }
              : null,
          answer,
          alternatives: node.alternatives,
          choiceNote: node.choiceNote,
          depth: depth + 1,
        });
      }
      if (answer.child) visit(answer.child, null, null, depth + 1);
      return;
    }
    for (const e of node.edges) {
      if (e.child) visit(e.child, e, node.ucis, depth);
    }
  };
  visit(root, null, null, 0);
  return cards;
}

export type CardRecord = ReplyCardRow;

const DAY_MS = 24 * 60 * 60 * 1000;
const BOX_DAYS = [0, 1, 3, 7, 14, 30];

export function loadCardProgress(): Record<string, CardRecord> {
  return getCards();
}

/** Leitner boxes: correct on the first try moves up a box; any miss or hint drops back to box 0 (due now). */
export function recordCardResult(id: string, firstTry: boolean, deck?: ReplyDeckRef): Record<string, CardRecord> {
  const now = Date.now();
  const prev = getCards()[id];
  const box = firstTry ? Math.min(BOX_DAYS.length - 1, (prev?.box ?? 0) + 1) : 0;
  return putCard({
    id,
    box,
    due: now + BOX_DAYS[box] * DAY_MS,
    seen: (prev?.seen ?? 0) + 1,
    right: (prev?.right ?? 0) + (firstTry ? 1 : 0),
    lastWrong: !firstTry,
    last: now,
    deck: deck ?? prev?.deck,
  });
}

/** Puts positions back into today's practice, e.g. the ones you got wrong in real games. Past results are kept. */
export function scheduleCards(ids: string[], deck: ReplyDeckRef): Record<string, CardRecord> {
  const now = Date.now();
  for (const id of new Set(ids)) {
    const prev = getCards()[id];
    putCard({
      id,
      box: 0,
      due: now,
      seen: prev?.seen ?? 0,
      right: prev?.right ?? 0,
      lastWrong: true,
      last: prev?.last ?? now,
      deck: prev?.deck ?? deck,
    });
  }
  return getCards();
}

export type CardStatus = 'new' | 'due' | 'learning' | 'solid';

export function cardStatus(rec: CardRecord | undefined, now = Date.now()): CardStatus {
  if (!rec) return 'new';
  if (rec.due <= now) return 'due';
  return rec.box >= 3 ? 'solid' : 'learning';
}

export interface RepertoireStats {
  total: number;
  fresh: number;
  due: number;
  learning: number;
  solid: number;
}

export function repertoireStats(cards: ReplyCard[], progress: Record<string, CardRecord>): RepertoireStats {
  const s: RepertoireStats = { total: cards.length, fresh: 0, due: 0, learning: 0, solid: 0 };
  const now = Date.now();
  for (const c of cards) {
    const st = cardStatus(progress[c.id], now);
    if (st === 'new') s.fresh += 1;
    else if (st === 'due') s.due += 1;
    else if (st === 'learning') s.learning += 1;
    else s.solid += 1;
  }
  return s;
}

// ───────────────────────── choosing what the opponent plays next ─────────────────────────

/** How many cards below `node` still need work (new or due), as a 0-1 fraction. */
function gapFraction(node: RepNode | null, progress: Record<string, CardRecord>, now: number): number {
  if (!node) return 0;
  let total = 0;
  let needy = 0;
  const walk = (n: RepNode, guard: number) => {
    if (guard > 40) return;
    if (n.mine && n.edges.length > 0) {
      total += 1;
      const st = cardStatus(progress[n.key], now);
      if (st === 'new' || st === 'due') needy += 1;
    }
    for (const e of n.edges) if (e.child) walk(e.child, guard + 1);
  };
  walk(node, 0);
  return total === 0 ? 0 : needy / total;
}

/**
 * Pick the opponent's next move at random, weighted by how common it is AND by how much of that branch
 * you have not mastered yet. Rare replies still appear (floor weight) so nothing is a surprise on the board.
 */
export function pickOpponentEdge(
  node: RepNode,
  progress: Record<string, CardRecord>,
  rng: () => number = Math.random
): RepEdge | null {
  if (node.edges.length === 0) return null;
  const now = Date.now();
  const weights = node.edges.map((e) => (0.15 + e.share) * (1 + 2.5 * gapFraction(e.child, progress, now)));
  let r = rng() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < node.edges.length; i++) {
    r -= weights[i];
    if (r <= 0) return node.edges[i];
  }
  return node.edges[node.edges.length - 1];
}

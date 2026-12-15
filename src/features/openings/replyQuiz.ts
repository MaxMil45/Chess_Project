/**
 * Multiple-choice question builders for the Reply Trainer quiz tab:
 *  - name:     "What is this variation called?"
 *  - mistake:  "Which of these moves is a mistake?" (two book moves and one clearly worse move)
 *  - plan:     "What is the idea here?" (hand-written cards in openingIdeas.ts)
 */
import type { Color } from '../../types/chess';
import type { OpeningTree } from '../../data/openingTree';
import { uciToSan } from '../../utils/chessHelpers';
import { SOUND_TOLERANCE_CP } from './openingStats';
import { stockfishEngine } from '../../engine/stockfishController';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { moveLabel, type RepNode, type ReplyCard } from './replyTrainer';
import type { OpeningIdeas } from './openingIdeas';

export interface QuizOption {
  id: string;
  label: string;
}

export interface QuizQuestion {
  id: string;
  kind: 'name' | 'mistake' | 'plan';
  title: string;
  prompt: string;
  fen?: string;
  last?: [string, string] | null;
  orientation: 'white' | 'black';
  options: QuizOption[];
  correctId: string;
  explain: string;
}

const shuffle = <T,>(arr: T[], rng: () => number): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const shortName = (n: string | null) => (n ? (n.includes(':') ? n.split(':').slice(1).join(':').trim() : null) : null);

interface NamedPosition {
  fen: string;
  last: [string, string];
  label: string;
  name: string;
  family: string;
}

/** Every named position in the repertoire (after either side's move). */
function namedPositions(root: RepNode): NamedPosition[] {
  const out: NamedPosition[] = [];
  const seen = new Set<string>();
  const visit = (node: RepNode) => {
    for (const e of node.edges) {
      const n = shortName(e.name);
      const family = e.name?.split(':')[0].trim() ?? '';
      if (n && !/^main line/i.test(n) && e.child && !seen.has(`${e.child.key}|${n}`)) {
        seen.add(`${e.child.key}|${n}`);
        out.push({ fen: e.child.fen, last: [e.uci.slice(0, 2), e.uci.slice(2, 4)], label: moveLabel(node.ucis, e.san), name: n, family });
      }
      if (e.child) visit(e.child);
    }
  };
  visit(root);
  return out;
}

function nameQuestions(root: RepNode, color: Color, rng: () => number): QuizQuestion[] {
  const all = namedPositions(root);
  // Only the opening's own family: names from unrelated openings (transpositions) would be confusing.
  const counts = new Map<string, number>();
  for (const n of all) counts.set(n.family, (counts.get(n.family) ?? 0) + 1);
  const family = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const named = all.filter((n) => n.family === family);
  const pool = [...new Set(named.map((n) => n.name))];
  if (pool.length < 3) return [];
  return named.map((n) => ({
    id: `name:${n.fen}`,
    kind: 'name' as const,
    title: 'Name the variation',
    prompt: `After ${n.label}, what is this variation called?`,
    fen: n.fen,
    last: n.last,
    orientation: color === 'w' ? ('white' as const) : ('black' as const),
    options: shuffle(
      [n.name, ...shuffle(pool.filter((x) => x !== n.name && !x.includes(n.name) && !n.name.includes(x)), rng).slice(0, 3)],
      rng
    ).map((x) => ({ id: x, label: x })),
    correctId: n.name,
    explain: `${n.label} leads to the ${n.name}.`,
  }));
}

function mistakeQuestions(tree: OpeningTree, cards: ReplyCard[], color: Color, rng: () => number): QuizQuestion[] {
  const out: QuizQuestion[] = [];
  for (const c of cards) {
    const alt = c.alternatives[0];
    if (!alt) continue;
    const node = tree.walk(c.ucis);
    if (node === null) continue;
    const bad = tree
      .children(node)
      .filter((k) => k.delta < -SOUND_TOLERANCE_CP)
      .sort((a, b) => b.size - a.size)[0];
    if (!bad) continue;
    const label = (uci: string, san?: string) => moveLabel(c.ucis, san ?? uciToSan(c.fen, uci));
    const options = shuffle(
      [
        { id: c.answer.uci, label: label(c.answer.uci, c.answer.san) },
        { id: alt.uci, label: label(alt.uci, alt.san) },
        { id: bad.uci, label: label(bad.uci) },
      ],
      rng
    );
    out.push({
      id: `mistake:${c.id}`,
      kind: 'mistake',
      title: 'Spot the mistake',
      prompt: c.their
        ? `They played ${c.their.moveLabel}. Two of these answers are fine and one is a mistake. Which is the mistake?`
        : 'Two of these moves are fine and one is a mistake. Which is the mistake?',
      fen: c.fen,
      last: c.their ? [c.their.uci.slice(0, 2), c.their.uci.slice(2, 4)] : null,
      orientation: color === 'w' ? 'white' : 'black',
      options,
      correctId: bad.uci,
      explain: `${label(bad.uci)} gives up roughly ${(Math.abs(bad.delta) / 100).toFixed(1)} pawns by the book evaluation. ${label(
        c.answer.uci,
        c.answer.san
      )} (your repertoire) and ${label(alt.uci, alt.san)} are both sound.`,
    });
  }
  return out;
}

function planQuestions(ideas: OpeningIdeas, color: Color, rng: () => number): QuizQuestion[] {
  return ideas.questions.map((q, i) => ({
    id: `plan:${ideas.title}:${i}`,
    kind: 'plan' as const,
    title: 'Pick the plan',
    prompt: q.q,
    orientation: color === 'w' ? ('white' as const) : ('black' as const),
    options: shuffle(q.options.map((o) => ({ id: o, label: o })), rng),
    correctId: q.options[0],
    explain: q.why,
  }));
}

export function buildQuiz(
  tree: OpeningTree,
  root: RepNode,
  cards: ReplyCard[],
  ideas: OpeningIdeas,
  color: Color,
  count = 8,
  rng: () => number = Math.random
): QuizQuestion[] {
  const names = shuffle(nameQuestions(root, color, rng), rng);
  const mistakes = shuffle(mistakeQuestions(tree, cards, color, rng), rng);
  const plans = shuffle(planQuestions(ideas, color, rng), rng);
  // Interleave types so a session feels varied.
  const out: QuizQuestion[] = [];
  const queues = [plans, mistakes, names];
  while (out.length < count && queues.some((q) => q.length > 0)) {
    for (const q of queues) {
      const next = q.shift();
      if (next && out.length < count) out.push(next);
    }
  }
  return out;
}

/**
 * Engine-backed "spot the mistake": when the book has no clearly worse sibling, ask Stockfish for a
 * plausible move that loses a lot, and mix it with two sound moves. Returns null if nothing suitable.
 */
export async function engineMistakeQuestion(card: ReplyCard, color: Color, rng: () => number = Math.random): Promise<QuizQuestion | null> {
  const alt = card.alternatives[0];
  if (!alt) return null;
  const res = await stockfishEngine.analyze({ fen: card.fen, depth: 9, multipv: 8 });
  const lines = res.lines.filter((l) => l.pv.length > 0 && l.score);
  if (lines.length < 4) return null;
  const top = evalToPlayerWinPercent(lines[0].score, color);
  const bad = lines
    .map((l) => ({ uci: l.pv[0], drop: top - evalToPlayerWinPercent(l.score, color) }))
    .filter((l) => l.drop >= 12 && l.uci !== card.answer.uci && l.uci !== alt.uci)
    .sort((a, b) => a.drop - b.drop)[0];
  if (!bad) return null;
  const label = (uci: string, san?: string) => moveLabel(card.ucis, san ?? uciToSan(card.fen, uci));
  return {
    id: `emistake:${card.id}`,
    kind: 'mistake',
    title: 'Spot the mistake',
    prompt: card.their
      ? `They played ${card.their.moveLabel}. Two of these answers are fine and one is a mistake. Which is the mistake?`
      : 'Two of these moves are fine and one is a mistake. Which is the mistake?',
    fen: card.fen,
    last: card.their ? [card.their.uci.slice(0, 2), card.their.uci.slice(2, 4)] : null,
    orientation: color === 'w' ? 'white' : 'black',
    options: shuffle(
      [
        { id: card.answer.uci, label: label(card.answer.uci, card.answer.san) },
        { id: alt.uci, label: label(alt.uci, alt.san) },
        { id: bad.uci, label: label(bad.uci) },
      ],
      rng
    ),
    correctId: bad.uci,
    explain: `${label(bad.uci)} gives away roughly ${Math.round(bad.drop)}% of your winning chances according to Stockfish. ${label(
      card.answer.uci,
      card.answer.san
    )} (your repertoire) and ${label(alt.uci, alt.san)} are both sound.`,
  };
}

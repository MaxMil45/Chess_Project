import { hasResult } from '../review/gameResult';
import { reviewMoveNumber } from '../../utils/reviewMoveNumber';
/** Endgames worth practising: short lessons, and positions from the player's own games where points got away. */
import { Chess, type Square } from 'chess.js';
import type { Color, ReviewedGame } from '../../types/chess';
import { realGames } from './moments';

export type EndingType = 'pawn' | 'rook' | 'minor' | 'queen' | 'mixed' | 'mate';
export type Goal = 'win' | 'hold';

export const ENDING: Record<EndingType, { name: string; tip: string; lessons: string[] }> = {
  pawn: {
    name: 'Pawn endings',
    tip: 'Bring your king up first. With only pawns left, it is your strongest piece.',
    lessons: ['opposition', 'hold-pawn', 'outside'],
  },
  rook: {
    name: 'Rook endings',
    tip: 'Keep your rook active. It belongs behind a passed pawn, yours or theirs.',
    lessons: ['rook-behind', 'lucena', 'philidor'],
  },
  minor: {
    name: 'Bishop and knight endings',
    tip: 'Walk your king to the middle, then make a passed pawn.',
    lessons: ['piece-up', 'outside'],
  },
  queen: {
    name: 'Queen endings',
    tip: 'Before you push a pawn, look at every queen check, theirs too.',
    lessons: ['queen-mate', 'outside'],
  },
  mixed: {
    name: 'Mixed pieces',
    tip: 'Ahead? Trade pieces, not pawns. Behind? Trade pawns, not pieces.',
    lessons: ['piece-up', 'rook-behind'],
  },
  mate: {
    name: 'Mating a lone king',
    tip: 'Don’t chase with checks. Take squares away, bring your king, and always leave them a legal move.',
    lessons: ['ladder', 'queen-mate', 'rook-mate'],
  },
};

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 } as const;

/** What kind of endgame this is, or null while there is too much on the board. */
export function endingType(fen: string): EndingType | null {
  const board = fen.split(' ')[0];
  const pieces = (board.match(/[nbrq]/gi) ?? []).map((p) => p.toLowerCase() as keyof typeof VALUE);
  if (pieces.length === 0) return /p/i.test(board) ? 'pawn' : null;
  if (!/[PNBRQ]/.test(board) || !/[pnbrq]/.test(board)) return 'mate';
  if (pieces.every((p) => p === 'q')) return 'queen';
  if (pieces.reduce((s, p) => s + VALUE[p], 0) > 16) return null;
  if (pieces.every((p) => p === 'r')) return 'rook';
  return pieces.every((p) => p === 'n' || p === 'b') ? 'minor' : 'mixed';
}

// ───────── something to play ─────────

export interface EndgameTask {
  id: string;
  title: string;
  color: Color;
  fen: string;
  goal: Goal;
  /** The one thing to remember. Always on screen. */
  idea: string;
  /** First hint: how to go about it. */
  how: string;
  lead: { fenBefore: string; san: string; uci: string }[];
  /** Set when it comes from the player's own game. */
  own?: OwnEnding;
}

export interface Lesson {
  id: string;
  title: string;
  goal: Goal;
  idea: string;
  how: string;
  /** Start positions, all checked with Stockfish. A pawn position may also be played as its mirror image. */
  fens?: string[];
  /** Or white pieces to scatter around a lone black king. */
  scatter?: string;
}

/** Most useful first for a player who has done none of them. */
export const LESSONS: Lesson[] = [
  {
    id: 'ladder',
    title: 'Mate with two rooks',
    goal: 'win',
    idea: 'One rook guards a line, the other gives check on the next one. Climb like a ladder.',
    how: 'Keep both rooks far from their king. If it comes close, slide that rook to the other side of the board.',
    scatter: 'RR',
  },
  {
    id: 'queen-mate',
    title: 'Mate with a queen',
    goal: 'win',
    idea: 'Use the queen to shrink their king’s space, then walk your own king up. The queen can’t mate alone.',
    how: 'Put the queen a knight’s move away from their king, and follow it. On the edge, stop, and bring your king.',
    scatter: 'Q',
  },
  {
    id: 'opposition',
    title: 'King in front of the pawn',
    goal: 'win',
    idea: 'Your king leads and the pawn follows. Pushing the pawn too early throws the win away.',
    how: 'When the kings face each other with one square between them, you want it to be their turn. A spare pawn move can do that.',
    fens: ['8/8/4k3/8/4K3/8/4P3/8 w - - 0 1', '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1'],
  },
  {
    id: 'hold-pawn',
    title: 'Hold a draw a pawn down',
    goal: 'hold',
    idea: 'Get your king in front of the pawn, and face their king with one square between you.',
    how: 'Put your king straight opposite theirs, with one square between. If you can’t yet, go where you can do it next move.',
    fens: ['4k3/8/8/4K3/4P3/8/8/8 b - - 0 1', '8/8/4k3/8/3KP3/8/8/8 b - - 0 1', '8/3k4/8/3KP3/8/8/8/8 b - - 0 1'],
  },
  {
    id: 'piece-up',
    title: 'Win with an extra piece',
    goal: 'win',
    idea: 'Attack pawns with your extra piece, win them one by one, and make a queen.',
    how: 'Bring your king towards the middle first. Then two of your pieces can attack one pawn that only the king defends.',
    fens: ['6k1/5ppp/8/8/8/3B4/5PPP/6K1 w - - 0 1', '5k2/p4ppp/1p6/8/8/1P3N2/P4PPP/6K1 w - - 0 1'],
  },
  {
    id: 'outside',
    title: 'Use a pawn far away',
    goal: 'win',
    idea: 'Your far pawn is bait. Their king must chase it, and then your king eats the other side.',
    how: 'Keep your king in the middle. Push the far pawn when their king has to leave to stop it.',
    fens: ['8/5pp1/4k2p/8/P7/4K2P/5PP1/8 w - - 0 1', '8/5pk1/6p1/8/P7/6P1/4KP2/8 w - - 0 1'],
  },
  {
    id: 'rook-mate',
    title: 'Mate with one rook',
    goal: 'win',
    idea: 'The rook builds a wall and your king pushes theirs back. Check only when the kings face each other.',
    how: 'If the rook is attacked, move it far along its own line. If there is nothing to do, make a waiting move with it.',
    scatter: 'R',
  },
  {
    id: 'rook-behind',
    title: 'Rook behind the passed pawn',
    goal: 'win',
    idea: 'Behind the pawn, your rook gets stronger with every step, and theirs gets stuck in front.',
    how: 'Leave the rook behind the pawn and march your king towards it. Their king can’t be everywhere.',
    fens: ['8/r4pkp/6p1/P7/8/6P1/5PKP/R7 w - - 0 1', '6k1/5ppp/8/8/P7/8/1r3PPP/R5K1 w - - 0 1'],
  },
  {
    id: 'philidor',
    title: 'Hold a rook ending a pawn down',
    goal: 'hold',
    idea: 'Keep your rook on the row in front of their king. When the pawn steps onto it, check from far behind.',
    how: 'Use your rook to stop their king from coming forward. Once the pawn has moved up, go to the far end and give checks.',
    fens: ['4k3/7R/8/3KP3/8/8/8/r7 b - - 0 1', '3k4/7R/8/3KP3/8/r7/8/8 b - - 0 1'],
  },
  {
    id: 'lucena',
    title: 'Build a bridge',
    goal: 'win',
    idea: 'Your king steps out from in front of the pawn, and your rook blocks the checks.',
    how: 'First push their king one more file away. Then put your rook on your fourth row, ready to block.',
    fens: ['1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1'],
  },
];

/** Swaps left and right. */
export const mirror = (fen: string): string => {
  const [board, ...rest] = fen.split(' ');
  return [board.split('/').map((r) => [...r].reverse().join('')).join('/'), ...rest].join(' ');
};

const FILES = 'abcdefgh';

/** White pieces and king placed at random around a black king near the middle: legal, quiet, nothing hanging. */
export function scatterMate(pieces: string, random: () => number): string {
  const any = () => `${FILES[Math.floor(random() * 8)]}${1 + Math.floor(random() * 8)}` as Square;
  for (let tries = 0; tries < 500; tries++) {
    const king = `${'cdef'[Math.floor(random() * 4)]}${3 + Math.floor(random() * 4)}` as Square;
    const spots = [king, any(), ...[...pieces].map(any)];
    if (new Set(spots).size < spots.length) continue;
    const far = (sq: string) => Math.max(Math.abs(FILES.indexOf(sq[0]) - FILES.indexOf(king[0])), Math.abs(Number(sq[1]) - Number(king[1]))) > 1;
    if (!spots.slice(1).every(far)) continue;
    const chess = new Chess();
    chess.clear();
    chess.put({ type: 'k', color: 'b' }, king);
    chess.put({ type: 'k', color: 'w' }, spots[1]);
    [...pieces].forEach((p, i) => chess.put({ type: p.toLowerCase() as 'q' | 'r', color: 'w' }, spots[i + 2]));
    if (!chess.isAttacked(king, 'w')) return `${chess.fen().split(' ')[0]} w - - 0 1`;
  }
  return pieces === 'RR' ? '8/8/8/3k4/8/8/R7/1R4K1 w - - 0 1' : `8/8/8/4k3/8/8/8/${pieces}3K3 w - - 0 1`;
}

export function lessonTask(lesson: Lesson, random: () => number): EndgameTask {
  let fen: string;
  if (lesson.scatter) fen = scatterMate(lesson.scatter, random);
  else {
    fen = lesson.fens![Math.floor(random() * lesson.fens!.length)];
    if (random() < 0.5) fen = mirror(fen);
  }
  const { id, title, goal, idea, how } = lesson;
  return { id, title, goal, idea, how, fen, color: fen.split(' ')[1] as Color, lead: [] };
}

// ───────── the player's own endgames ─────────

export interface OwnEnding {
  gameId: string;
  opponent: string;
  playedAt: number;
  moveNo: number;
  type: EndingType;
  result: Exclude<ReviewedGame['result'], 'unknown'>;
  /** They were clearly winning at some point in the endgame and did not win. */
  winLost: boolean;
  played: string;
  /** Win chance the move gave away. 0 when no single move did it. */
  drop: number;
}

export interface TypeReport {
  type: EndingType;
  reached: number;
  winsLost: number;
  /** Points (win 1, draw 1/2) that got away. */
  cost: number;
}

export interface EndgameReport {
  /** Games looked at, and how many of them reached an endgame. */
  games: number;
  reached: number;
  /** Most points lost first. */
  types: TypeReport[];
  /** Worst first, one per game. */
  tasks: EndgameTask[];
}

const WINNING = 75;
/** Below this there was nothing fair left to play for. */
const PLAYABLE = 40;
const SLIP = 12;
const SCORE = { win: 1, draw: 0.5, loss: 0 } as const;

export function studyEndgames(all: ReviewedGame[]): EndgameReport {
  const games = realGames(all).filter(hasResult);
  const types = new Map<EndingType, TypeReport>();
  const found: { task: EndgameTask; weight: number }[] = [];
  let reached = 0;
  for (const g of games) {
    const from = g.moves.findIndex((m) => endingType(m.fenBefore) !== null);
    if (from < 0) continue;
    const own = g.moves
      .map((m, i) => ({ m, i }))
      .filter(({ m, i }) => i >= from && m.color === g.userColor && m.winProbBefore !== undefined);
    if (own.length === 0) continue;
    reached++;
    const peak = own.reduce((a, b) => (b.m.winProbBefore! > a.m.winProbBefore! ? b : a));
    const winLost = peak.m.winProbBefore! >= WINNING && g.result !== 'win';
    const slip = own
      .filter(({ m }) => m.winProbBefore! >= PLAYABLE && (m.winProbDrop ?? 0) >= SLIP)
      .sort((a, b) => b.m.winProbDrop! - a.m.winProbDrop!)[0];
    const at = slip ?? (winLost ? peak : null);
    const type = endingType((at ?? own[0]).m.fenBefore) ?? endingType(g.moves[from].fenBefore)!;
    const expected = (winLost ? peak : own[0]).m.winProbBefore! / 100;
    const cost = Math.max(0, expected - SCORE[g.result]);
    const t = types.get(type) ?? { type, reached: 0, winsLost: 0, cost: 0 };
    t.reached++;
    if (winLost) t.winsLost++;
    t.cost += cost;
    types.set(type, t);
    if (!at) continue;
    const { m, i } = at;
    const goal: Goal = m.winProbBefore! >= 65 ? 'win' : 'hold';
    const drop = slip ? m.winProbDrop! : 0;
    const opponent = g.userColor === 'w' ? g.black : g.white;
    found.push({
      weight: (winLost ? 100 : 0) + cost * 50 + drop,
      task: {
        id: `${g.id}#${m.ply}`,
        title: `Your game against ${opponent}`,
        color: g.userColor,
        fen: m.fenBefore,
        goal,
        idea: ENDING[type].tip,
        how: goal === 'win' ? 'You are better here. Find the plan that keeps the win, one safe move at a time.' : 'It is about level. First ask what they threaten.',
        lead: g.moves.slice(Math.max(0, i - 4), i).map(({ fenBefore, san, uci }) => ({ fenBefore, san, uci })),
        own: { gameId: g.id, opponent, playedAt: g.playedAt, moveNo: reviewMoveNumber(m), type, result: g.result, winLost, played: m.san, drop },
      },
    });
  }
  return {
    games: games.length,
    reached,
    types: [...types.values()].sort((a, b) => b.cost - a.cost || b.reached - a.reached),
    tasks: found.sort((a, b) => b.weight - a.weight).map((f) => f.task),
  };
}

// ───────── progress ─────────

export interface EndgameRow {
  stars: number;
  /** Named like the other saved progress, so backups merge it the same way. */
  lastPracticedAt: number;
}
export type EndgameProgress = Record<string, EndgameRow>;

const KEY = 'kf-endgames';
const REST_MS = 3 * 86_400_000;

export function loadEndgames(): EndgameProgress {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as EndgameProgress) : {};
  } catch {
    return {};
  }
}

export function saveEndgame(id: string, stars: number): void {
  const all = loadEndgames();
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...all, [id]: { stars: Math.max(stars, all[id]?.stars ?? 0), lastPracticedAt: Date.now() } }));
  } catch {
    /* storage blocked: the game still works */
  }
}

/** Three stars rests for good; fewer comes back after three days. */
export const isDue = (row: EndgameRow | undefined, now: number): boolean =>
  !row || (row.stars < 3 && now - row.lastPracticedAt >= REST_MS);

/** Lessons in the order they would help: the costliest kinds of endgame first, then the usual order. */
export function lessonOrder(report: EndgameReport): { lesson: Lesson; because: EndingType | null }[] {
  const because = new Map<string, EndingType>();
  for (const t of report.types) {
    if (t.cost < 0.25) continue;
    for (const id of ENDING[t.type].lessons) if (!because.has(id)) because.set(id, t.type);
  }
  const byId = (id: string) => LESSONS.find((l) => l.id === id)!;
  return [
    ...[...because].map(([id, type]) => ({ lesson: byId(id), because: type })),
    ...LESSONS.filter((l) => !because.has(l.id)).map((lesson) => ({ lesson, because: null })),
  ];
}

/** The next thing to play: own positions and suggested lessons take turns, whatever is due. */
export function suggest(report: EndgameReport, progress: EndgameProgress, last: string | null, now: number, random: () => number): EndgameTask {
  const due = (id: string) => id !== last && isDue(progress[id], now);
  const own = report.tasks.find((t) => due(t.id));
  const lessons = lessonOrder(report).map((x) => x.lesson);
  const lesson = lessons.find((l) => due(l.id));
  const lastWasOwn = report.tasks.some((t) => t.id === last);
  if (own && (!lastWasOwn || !lesson)) return own;
  const pick = lesson ?? lessons.filter((l) => l.id !== last)[Math.floor(random() * (lessons.length - 1))];
  return lessonTask(pick, random);
}

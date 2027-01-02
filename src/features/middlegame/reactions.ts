import { Chess, type Move } from 'chess.js';
import type { EngineLine } from '../../types/chess';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { warning } from './battles';

export const calls = ['Carry on', 'Fix it', 'Hit back'] as const;
export type Call = (typeof calls)[number];
type Variation = [string, string, string];
const seeds: [string, Variation, Variation, Variation][] = [
  [
    'e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 O-O O-O c3 d6 Re1 Na5 Bb3',
    ['Nc6', 'd4', 'The knight retreated. You can push d4 and attack the bishop.'],
    ['Nxb3', 'axb3', 'Your bishop was taken. Recapture with the a-pawn.'],
    ['Ng4', 'd4', 'Push d4 to block the attack on f2 and chase the bishop.'],
  ],
  [
    'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3',
    ['h6', 'd4', 'Your bishop is safe. Push d4 to challenge the centre.'],
    ['Na5', 'Bc2', 'The knight attacks your bishop. Retreat to c2.'],
    ['Nxe4', 'Rxe4', 'The knight took a pawn. Your rook can take the knight.'],
  ],
  [
    'd4 d5 c4 e6 Nc3 Nf6 Nf3 Be7 Bg5 O-O e3',
    ['Nbd7', 'Bd3', 'The knight came out. Develop your bishop towards h7.'],
    ['h6', 'Bh4', 'The pawn attacks your bishop. Retreat to h4 and keep watching f6.'],
    ['Ba3', 'bxa3', 'The bishop on a3 can be taken by your b-pawn.'],
  ],
  [
    'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Bc5 O-O d6 Nc3 O-O Bg5 h6 Bh4',
    ['Be6', 'Nd5', 'Their bishop developed. Your knight can jump into d5.'],
    ['Nd4', 'Nxd4', 'The knight attacks f3. Your knight can take it first.'],
    ['Nh5', 'Bxd8', 'The knight moved off the diagonal. Your bishop can take the queen.'],
  ],
  [
    'd4 d5 Nf3 Nf6 Bf4 e6 e3 Bd6 Bg3 O-O Bd3 c5',
    ['c3', 'Nc6', 'They reinforced d4. Bring your knight to c6 to pressure it.'],
    ['Bxd6', 'Qxd6', 'Take back on d6 with your queen.'],
    ['Ne5', 'c4', 'Push c4 to chase their bishop before trading knights.'],
  ],
  [
    'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5 Nb3 Be7',
    ['O-O', 'O-O', 'They castled. You have time to castle too.'],
    ['Nd5', 'Nxd5', 'Their knight attacks your bishop on e7. Trade knights on d5.'],
    ['Bxa6', 'bxa6', 'The bishop took a pawn. Your b-pawn can take the bishop.'],
  ],
  [
    'e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 O-O O-O c3 d6',
    ['h3', 'a6', 'They stopped a pin. You have time to prepare a queenside pawn push.'],
    ['b4', 'Bb6', 'Your bishop is attacked. Step back to b6.'],
    ['Nxe5', 'dxe5', 'Take the knight with your d-pawn. You win a piece for a pawn.'],
  ],
];

export const scenarios = seeds.map(([opening, ...branches], i) => {
  const board = new Chess();
  for (const san of opening.split(' ')) board.move(san);
  const start = board.fen();
  return branches.map(([san, response, why], j) => {
    const game = new Chess(start);
    const reply = game.move(san);
    const example = game.move(response);
    return { id: i + '-' + j, start, reply, example, why, call: calls[j] };
  });
});
export type Scenario = (typeof scenarios)[number][number];
export type RoundLog = { at: number; ids: string[]; missed: Call[]; sound: number; reads: number };
export const reactionKey = 'kf-reactions';
export function keepHistory(runs: RoundLog[]) {
  return runs.length > 100 ? [runs[0], ...runs.slice(-99)] : runs;
}
export function logs(): RoundLog[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(reactionKey) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is RoundLog =>
        Boolean(r) &&
        typeof r === 'object' &&
        typeof (r as RoundLog).at === 'number' &&
        Number.isFinite((r as RoundLog).at) &&
        Array.isArray((r as RoundLog).ids) &&
        Array.isArray((r as RoundLog).missed),
    );
  } catch {
    return [];
  }
}

function shuffle<T>(list: T[]) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Two quiet replies keep the exercise from training a reflex to attack every time.
export function makeRound(history: RoundLog[]) {
  const misses = history.slice(-4).flatMap((r) => r.missed);
  const extra = shuffle([1, 2]).sort(
    (a, b) => misses.filter((m) => m === calls[b]).length - misses.filter((m) => m === calls[a]).length,
  )[0];
  const seen = history.flatMap((r) => r.ids);
  const pool = shuffle(scenarios);
  return shuffle([0, 0, 1, 2, extra]).map((k) => {
    pool.sort((a, b) => seen.lastIndexOf(a[k].id) - seen.lastIndexOf(b[k].id));
    return pool.shift()![k];
  });
}

export function soundMove(move: Move, before: EngineLine, after: EngineLine) {
  if (move.lan === before.uciMove || move.san.endsWith('#')) return true;
  return (
    !warning(before, after, move.color) &&
    evalToPlayerWinPercent(before.score, move.color) - evalToPlayerWinPercent(after.score, move.color) <= 6
  );
}

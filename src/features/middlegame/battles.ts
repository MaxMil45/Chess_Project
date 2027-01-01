import { Chess, type Move, type Square } from 'chess.js';
import type { AnalyzedMove, Color, EngineLine } from '../../types/chess';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { PIECE_NAME, tryMoveUci } from '../../utils/chessHelpers';

export const missions = {
  plan: 'Find a plan',
  safe: 'Keep pieces safe',
  lead: 'Convert a lead',
};
export type Mission = keyof typeof missions;
export const turns = 6;
export const progressKey = 'kf-middlegame-battles';
export type Progress = Record<string, { lastPracticedAt: number; cleared: boolean }>;

function start(id: string, moves: string, focus: Square, idea: string, trap: string, why: string) {
  const game = new Chess();
  for (const san of moves.split(' ')) game.move(san);

  return { id, fen: game.fen(), color: game.turn(), focus, idea, trap, why, last: moves.split(' ').at(-1) };
}

const italian = 'e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 O-O O-O';
const queens = 'd4 d5 c4 e6 Nc3 Nf6 Nf3 Be7 Bg5 O-O e3';
const spanish = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6';
const london = 'd4 d5 Nf3 Nf6 Bf4 e6 e3 Bd6 Bg3 O-O Bd3';

// Separate training positions from the player's own games.
export const battles = {
  plan: [
    start(
      'italian',
      italian + ' c3 d6',
      'b1',
      'Develop the queen’s knight',
      'Route the f3 knight to g5',
      'The knight on b1 can reach d2, where it protects the e4 pawn and the other knight on f3.',
    ),
    start(
      'queens',
      queens + ' Nbd7 Rc1',
      'c8',
      'Make room for the c8 bishop',
      'Bring the queen to a5 first',
      'Your pawn on b7 and knight on d7 block the bishop. Moving the pawn to b6 makes room on b7.',
    ),
    start(
      'spanish',
      spanish + ' c3 O-O h3 Na5 Bc2 c5',
      'b1',
      'Bring the b1 knight into play',
      'Double rooks on the e-file first',
      'Move the pawn from d2 to d4 to challenge the centre and make room for the b1 knight. Check their reply first.',
    ),
    start(
      'london',
      london + ' c5 c3',
      'b8',
      'Add pressure to d4 with a knight',
      'Trade on d4 before developing',
      'From c6 the knight attacks d4 and helps fight for e5. Check what White can capture first.',
    ),
  ],
  safe: [
    start(
      'chase',
      italian + ' c3 d6 Re1 Na5',
      'c4',
      'Check the attack on my bishop',
      'Allow the trade and recapture with d3',
      'The a5 knight attacks c4. After …Nxc4 dxc4 you lose the bishop pair and double your c-pawns. Compare Bb3 and Bb5.',
    ),
    start(
      'pin',
      queens + ' h6',
      'g5',
      'Decide what to do with my bishop',
      'Develop my other bishop first',
      'The h6 pawn attacks g5. Compare retreating with taking the knight on f6.',
    ),
    start(
      'tempo',
      'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5 Bd2 e6 Nd5',
      'a5',
      'Check the line from d2 to a5',
      'Take the knight straight away',
      'The knight left c3 and uncovered a bishop attack on your queen. Look along the whole diagonal before capturing.',
    ),
    start(
      'retreat',
      'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nc3 Bb4 Nxc6 bxc6 Bd3 O-O O-O d5 e5',
      'f6',
      'Find a square for the f6 knight',
      'Put a rook on the e-file first',
      'The pawn on e5 attacks f6. Compare …Ng4 and …Nd7. Both put pressure on e5. On e4 two white pieces can take the knight.',
    ),
  ],
  lead: [
    start(
      'extra',
      'e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 O-O O-O c3 d6 Bg5 Bg4 h3 Bxf3 Qxf3 Nd4 cxd4 Bxd4',
      'b1',
      'Bring the b1 knight into play',
      'Trade the bishop for the knight on f6',
      'The bishop on d4 eyes b2. Developing with Nd2 lets the a1 rook move and brings another defender into play.',
    ),
    start(
      'simplify',
      'e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 O-O O-O c3 d6 Ng5 h6 Nxf7 Rxf7 Bxf7 Kxf7 b4',
      'c5',
      'Save the attacked bishop',
      'Centralise the queen immediately',
      'The b4 pawn attacks c5. Keep both bishops if you can. With your king on f7, watch for queen checks.',
    ),
    start(
      'cover',
      'e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 O-O O-O c3 d6 Bxf7 Rxf7 Ng5',
      'f7',
      'Save the attacked rook',
      'Counterattack the knight with …h6',
      'The knight on g5 attacks f7. On e7 your rook escapes and still guards the seventh rank.',
    ),
    start(
      'trade',
      'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O d4 Bg4 h3 Bh5 g4 Nxg4 hxg4 Bxg4 Bd5 Rb8',
      'f3',
      'Check the pin before moving the knight',
      'Move the knight to attack their king',
      'The bishop on g4 pins your knight to the queen. Your king also lacks pawn cover. Check whether your bishop can safely take on c6.',
    ),
  ],
};
export type Battle = (typeof battles.plan)[number] & { example?: string[] };

const values = { q: 9, r: 5, b: 3, n: 3, p: 1, k: 10 };

export function danger(game: Chess, previous?: Chess) {
  const enemy = game.turn() === 'w' ? 'b' : 'w';
  const targets = [];
  for (const piece of game.board().flat()) {
    if (!piece || piece.color !== game.turn() || piece.type === 'k') continue;
    const defended = game.isAttacked(piece.square, piece.color);
    for (const from of game.attackers(piece.square, enemy)) {
      const attacker = game.get(from)!;
      if (defended && values[attacker.type] >= values[piece.type]) continue;
      const fresh = !previous?.attackers(piece.square, enemy).includes(from);
      targets.push({ piece, attacker, from, defended, rank: values[piece.type] + Number(fresh) });
    }
  }
  return targets.sort((a, b) => b.rank - a.rank)[0];
}

export function threat(move: Move) {
  const game = new Chess(move.after);
  if (game.inCheck()) return 'You’re in check. Can you capture, block or move the king?';
  const t = danger(game, new Chess(move.before));
  if (!t) return '';
  return (
    'Their ' +
    PIECE_NAME[t.attacker.type] +
    ' on ' +
    t.from +
    ' attacks your ' +
    PIECE_NAME[t.piece.type] +
    ' on ' +
    t.piece.square +
    (t.defended ? ' with a cheaper piece.' : ' without a defender.') +
    ' Can you trade, defend or move it?'
  );
}

export function activePiece(b: Battle, moves: Move[]) {
  let square = b.focus;
  for (const m of moves) {
    if (m.color !== b.color && m.to === square) return false;
    if (m.color === b.color && m.from === square) square = m.to;
  }
  if (square === b.focus) return false;
  const game = new Chess(moves.at(-1)?.after ?? b.fen);
  const piece = game.get(square);
  return !!piece && (piece.type !== 'n' || !/^[ah]|[18]$/.test(square));
}

export function recommend(moves: Pick<AnalyzedMove, 'tags' | 'winProbBefore' | 'winProbDrop'>[]): Mission {
  const drops = moves.filter((m) => (m.winProbBefore ?? 0) >= 70 && (m.winProbDrop ?? 0) >= 15);
  const hangs = moves.filter((m) => m.tags?.includes('hung-piece'));
  if (drops.length >= 2 && drops.length > hangs.length) return 'lead';
  return hangs.length >= 2 ? 'safe' : 'plan';
}

export function nextBattle(mission: Mission, progress: Progress, skip?: string) {
  const list = battles[mission];
  const start = list.findIndex((b) => b.id === skip) + 1;
  return [...list.slice(start), ...list.slice(0, start)]
    .filter((b) => b.id !== skip)
    .sort(
      (a, b) =>
        Number(!!progress[a.id]?.cleared) - Number(!!progress[b.id]?.cleared) ||
        (progress[a.id]?.lastPracticedAt ?? 0) - (progress[b.id]?.lastPracticedAt ?? 0),
    )[0];
}

export function warning(before: EngineLine, after: EngineLine, color: Color) {
  if (
    before.score.type === 'mate' &&
    after.score.type !== 'mate' &&
    evalToPlayerWinPercent(before.score, color) === 100
  )
    return true;
  const loss = evalToPlayerWinPercent(before.score, color) - evalToPlayerWinPercent(after.score, color);
  // The probability curve flattens when a side is well ahead. Still flag a dropped piece.
  if (
    before.score.type === 'cp' &&
    after.score.type === 'cp' &&
    (before.score.value - after.score.value) * (color === 'w' ? 1 : -1) >= 220
  )
    return true;
  return (
    loss >= 12 ||
    (after.score.type === 'mate' &&
      evalToPlayerWinPercent(after.score, color) === 0 &&
      before.score.type !== 'mate')
  );
}

export function explain(fen: string, uci: string) {
  const game = new Chess(fen);
  const m = tryMoveUci(game, uci);
  if (!m) return '';
  const action = game.isCheckmate()
    ? 'delivers mate'
    : m.captured
      ? 'takes the ' + PIECE_NAME[m.captured] + ' on ' + m.to
      : game.inCheck()
        ? 'gives check'
        : 'moves the ' + PIECE_NAME[m.piece] + ' to ' + m.to;
  return m.san + ' ' + action + '.';
}

export function result(game: Chess, battle: Battle, mission: Mission, score: number, developed: boolean) {
  if (game.isCheckmate()) return game.turn() !== battle.color ? 'Mate delivered' : 'Checkmated';
  if (game.isDraw()) return 'Draw';
  if (mission === 'lead' && score < 68) return 'Lead slipped away';
  if (score < 40) return 'Position in danger';
  if (mission === 'plan' && !developed && score < 62) return 'Piece still inactive';
  return 'Mission complete';
}

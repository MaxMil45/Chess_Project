import { Chess, SQUARES, type Move, type Square } from 'chess.js';
import { PIECE_NAME, tryMoveUci } from '../../utils/chessHelpers';
import type { Battle } from './battles';

type Link = [Square, Square];
type Step = { title: string; text: string; move?: string; links?: Link[]; marks?: Square[] };
const examples: Record<string, Step[]> = {
  italian: [
    {
      title: 'Which knight needs a job?',
      marks: ['b1', 'c3', 'd2'],
      text: 'Look at your knight on b1. Your own pawn blocks c3. The knight cannot help your centre from here, but d2 is open.',
    },
    {
      title: 'Give one piece two jobs',
      move: 'b1d2',
      links: [
        ['d2', 'e4'],
        ['d2', 'f3'],
      ],
      text: 'Move the knight from b1 to d2. It now protects your pawn on e4 and your knight on f3. The material is equal, but two of your pieces have more support.',
    },
    {
      title: 'What if they attack?',
      move: 'c8g4',
      links: [['g4', 'f3']],
      text: 'Black might move the bishop to g4. It attacks your knight on f3. Before you retreat, check who can take back.',
    },
    {
      title: 'You have time to respond',
      move: 'h2h3',
      links: [
        ['h3', 'g4'],
        ['d2', 'f3'],
      ],
      text: 'The pawn on h3 attacks the bishop. If the bishop takes on f3, your new knight can take it back. That is why d2 was useful.',
    },
    {
      title: 'See the exchange',
      move: 'g4f3',
      links: [['d2', 'f3']],
      text: 'Suppose Black takes your knight. The bishop is now on f3. Which of your pieces could replace the knight you lost?',
    },
    {
      title: 'The second knight takes over',
      move: 'd2f3',
      links: [['f3', 'e5']],
      text: 'Your knight takes the bishop and attacks e5. The exchange was equal. You kept a knight near the centre instead of leaving it on the back row.',
    },
  ],
  spanish: [
    {
      title: 'Why is the knight stuck?',
      marks: ['b1', 'c3', 'd2'],
      text: 'The knight on b1 wants to help in the centre. Your own pawns occupy c3 and d2. Look for a pawn move that also makes room.',
    },
    {
      title: 'Open a route',
      move: 'd2d4',
      links: [
        ['d4', 'e5'],
        ['b1', 'd2'],
      ],
      text: 'Push the pawn from d2 to d4. It challenges the black pawn on e5 and clears d2 for your knight.',
    },
    {
      title: 'Check their reply',
      move: 'd8c7',
      links: [['c7', 'c5']],
      text: 'Black can move the queen to c7 to support the pawn on c5. If Black takes on d4 instead, check your recaptures before continuing.',
    },
    {
      title: 'Support the centre',
      move: 'b1d2',
      links: [
        ['d2', 'e4'],
        ['d2', 'f3'],
      ],
      text: 'Your knight now reaches d2. It protects e4 and f3. You solved a space problem with a pawn move before moving the piece you wanted to improve.',
    },
  ],
  queens: [
    {
      title: 'A bishop with no exit',
      marks: ['c8', 'b7', 'd7'],
      text: 'Look at your bishop on c8. Your pawn on b7 and knight on d7 block both diagonals. Moving the queen alone will not free it.',
    },
    {
      title: 'Make room first',
      move: 'b7b6',
      links: [['c8', 'b7']],
      text: 'Move the pawn from b7 to b6. Now the bishop can use b7. Check what White does before you move it.',
    },
    {
      title: 'Watch their attack',
      move: 'f1d3',
      links: [['d3', 'h7']],
      text: 'White might develop the bishop to d3, pointing at h7 beside your king. Your knight on f6 guards h7. Keep that defender in mind.',
    },
    {
      title: 'Add support',
      move: 'c8b7',
      links: [
        ['b7', 'd5'],
        ['f6', 'h7'],
      ],
      text: 'Your bishop on b7 now protects d5. If the pawn leaves d5, that diagonal can open further. You improved a piece while keeping your king defended.',
    },
  ],
  london: [
    {
      title: 'Which pawn can you pressure?',
      marks: ['b8', 'd4'],
      links: [['c5', 'd4']],
      text: 'Your pawn on c5 already attacks d4. Your knight on b8 is far from that fight. Can you add another attacker before exchanging pawns?',
    },
    {
      title: 'Bring a second attacker',
      move: 'b8c6',
      links: [
        ['c6', 'd4'],
        ['c5', 'd4'],
      ],
      text: 'The knight goes to c6. Both pieces now attack d4. That gives you options, but White can still take back.',
    },
    {
      title: 'Check their counterplay',
      move: 'b1d2',
      links: [['d2', 'e4']],
      text: 'White might bring a knight to d2. It supports a possible pawn push to e4. Look at which of your pieces also controls e4.',
    },
    {
      title: 'Change the centre',
      move: 'c5d4',
      links: [
        ['c6', 'd4'],
        ['f6', 'e4'],
      ],
      text: 'Your pawn takes on d4. Even if White recaptures, your knight on c6 still attacks d4. Your other knight on f6 watches e4.',
    },
  ],
};

// Describe concrete changes in control, without assuming the opponent will cooperate.
export function newInfluence(move: Move) {
  const old = new Chess(move.before);
  const game = new Chess(move.after);
  const squares = SQUARES.filter(
    (s) => game.attackers(s, move.color).includes(move.to) && !old.attackers(s, move.color).includes(move.from),
  );
  const target =
    squares.find((s) => game.get(s) && game.get(s)?.color !== move.color) ??
    squares.find((s) => game.get(s)) ??
    squares.find((s) => /^[c-f][3-6]$/.test(s)) ??
    squares[0];
  if (!target) return;
  const p = game.get(target);
  const action = p
    ? (p.color === move.color ? 'protects the ' : 'attacks the ') + PIECE_NAME[p.type] + ' on '
    : 'controls ';
  return {
    text: 'From ' + move.to + ' the ' + PIECE_NAME[move.promotion ?? move.piece] + ' now ' + action + target + '.',
    target,
  };
}

export function planFrames(battle: Pick<Battle, 'id' | 'fen' | 'focus' | 'example'>) {
  const game = new Chess(battle.fen);
  const script: Step[] = examples[battle.id] ?? [
    {
      title: 'Look at this piece',
      marks: [battle.focus],
      text:
        'Find the ' +
        PIECE_NAME[game.get(battle.focus)!.type] +
        ' on ' +
        battle.focus +
        '. Which square could it attack or defend from a new position?',
    },
    ...(battle.example ?? []).map((move, i) => ({
      move,
      title: ['One possible move', 'Their possible reply', 'Your next decision'][i],
      text: '',
    })),
  ];
  return script.map((step) => {
    const move = step.move ? tryMoveUci(game, step.move) : null;
    if (step.move && !move) throw new Error('Invalid plan example ' + step.move);
    const influence = move && newInfluence(move);
    const links: Link[] = step.links ?? (move && influence ? [[move.to, influence.target]] : []);
    const opponent = move && move.color !== new Chess(battle.fen).turn();
    const description = move
      ? (opponent ? 'They move the ' : 'Move the ') +
        PIECE_NAME[move.piece] +
        ' from ' +
        move.from +
        ' to ' +
        move.to +
        '. '
      : '';
    return {
      ...step,
      fen: game.fen(),
      move,
      text: step.text || description + (influence?.text ?? 'Check the new lines for checks and captures.'),
      arrows: [
        ...(move ? [{ from: move.from, to: move.to, color: opponent ? '#f59e0b' : '#81b64c' }] : []),
        ...links.map(([from, to]) => ({ from, to, color: '#38bdf8' })),
      ],
    };
  });
}

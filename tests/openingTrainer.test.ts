import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Chess } from 'chess.js';
import { loadOpeningTree, type OpeningTree } from '../src/data/openingTree';
import { buildVariationDeck } from '../src/features/openings/learn';
import { SCANDINAVIAN } from '../src/features/openings/scandinavian';
import { buildPrep, dueCards, fromTheirSide, pickSurprise, posAt, START } from '../src/features/openings/trainerPrep';
import { moveInWords } from '../src/features/openings/trainerUi';
import { cardKey, cardStatus, fenKey, recordCardResult } from '../src/features/openings/replyTrainer';
import { resetReplyStore } from '../src/features/openings/replyStore';

let tree: OpeningTree;
beforeAll(async () => {
  const { default: raw } = await import('../src/data/openingTree.json?raw');
  vi.stubGlobal('fetch', async () => new Response(raw));
  tree = await loadOpeningTree();
  vi.unstubAllGlobals();
});
beforeEach(() => resetReplyStore());

const prepFor = (name: string, ucis: string[], color: 'w' | 'b', choices = {}) =>
  buildPrep(tree, buildVariationDeck(tree, ucis, color, name), choices);
const scandi = (choices = {}) => prepFor('Scandinavian Defense', ['e2e4', 'd7d5'], 'b', choices);
const at = (sans: string) => {
  const ch = new Chess();
  if (sans) sans.split(' ').forEach((s) => ch.move(s));
  return posAt(ch.history({ verbose: true }).map((m) => `${m.from}${m.to}${m.promotion ?? ''}`));
};

describe('Scandinavian notes', () => {
  it('are legal, agree on transpositions, and each line is reached by our own answers', () => {
    const answers = new Map<string, string>();
    for (const c of SCANDINAVIAN) {
      const ch = new Chess();
      c.moves.split(' ').forEach((san) => {
        if (ch.turn() === 'b') expect(answers.get(fenKey(ch.fen())), `${c.moves}: before ${san}`).toBe(san);
        ch.move(san);
      });
      expect(ch.turn(), c.moves).toBe('b');
      const key = fenKey(ch.fen());
      expect(answers.get(key) ?? c.answer, c.moves).toBe(c.answer);
      answers.set(key, c.answer);
      expect(ch.move(c.answer).san, c.moves).toBe(c.answer);
    }
  });

  it('answers the moves White really plays, not only 3.Nc3', () => {
    const p = scandi();
    const third = p.repliesAt(at('e4 d5 exd5 Qxd5')).map((r) => r.san);
    expect(third).toEqual(expect.arrayContaining(['Nc3', 'Nf3', 'd4', 'c4', 'Bc4', 'Qf3']));
    expect(third[0]).toBe('Nc3');
    expect(p.repliesAt(at('e4 d5')).length).toBeGreaterThan(12);
    expect(p.answerAt(at('e4 d5 exd5 Qxd5 Bc4'))).toMatchObject({ san: 'Qxc4', source: 'notes' });
  });

  it('has every note in the deck once, in the order you meet them', () => {
    const keys = new Set(SCANDINAVIAN.map((c) => fenKey(at(c.moves).fen)));
    const deck = scandi().deck;
    expect(new Set(deck.map((c) => c.key)).size).toBe(deck.length);
    expect(deck.length).toBe(keys.size);
    expect(deck[0].pos.moves).toEqual(['e2e4']);
  });

  it('starts at move 1 and lets you keep your own move', () => {
    const p = scandi();
    expect(p.repliesAt(START).map((r) => r.san)).toEqual(['e4']);
    const pos = at('e4 d5 exd5 Qxd5 Nc3');
    const mine = scandi({ [cardKey('b', pos.fen)]: 'd5d6' });
    expect(mine.answerAt(pos)).toMatchObject({ san: 'Qd6', source: 'book' });
    const old = [...pos.moves, 'd5a5'].join(' ');
    expect(mine.deck.some((c) => c.pos.moves.join(' ').startsWith(old))).toBe(false);
  });
});

describe('any opening', () => {
  it.each([
    ['Italian Game', 'e4 e5 Nf3 Nc6 Bc4', 'w'],
    ['London System', 'd4 d5 Bf4', 'w'],
    ['Englund Gambit', 'd4 e5', 'b'],
    ['Sicilian Defense', 'e4 c5', 'b'],
    ['French Defense', 'e4 e6', 'b'],
  ] as const)('%s begins with its own moves and explains each answer', (name, line, color) => {
    const base = at(line).moves;
    const p = prepFor(name, base, color);
    expect(p.deck.length).toBeGreaterThan(3);
    for (const c of p.deck.slice(0, 40)) {
      const a = p.answerAt(c.pos)!;
      expect(a.why.length, c.pos.moves.join(' ')).toBeGreaterThan(10);
      expect(new Chess(c.pos.fen).turn()).toBe(color);
      if (c.reply) expect(c.reply.want.length).toBeGreaterThan(5);
    }
    expect(p.inOpening(START)).toBe(true);
  });

  it('describes the opponent’s moves from your side of the board', () => {
    expect(fromTheirSide('Defends your queen on d5 from the opponent’s immediate threat.')).toBe(
      'Defends their queen on d5 from your immediate threat.'
    );
  });

  it('surprises you with prepared moves, more often with ones you have not learned', () => {
    const p = scandi();
    const pos = at('e4 d5');
    const replies = p.repliesAt(pos);
    expect(pickSurprise(pos, replies, 'b', {}, () => 0)).toBe(replies[0]);
    expect(pickSurprise(pos, replies, 'b', {}, () => 0.999999)).toBe(replies.at(-1));
    expect(pickSurprise(pos, [], 'b', {})).toBeNull();
  });
});

describe('progress', () => {
  const DAY = 24 * 60 * 60 * 1000;
  it('counts a position as known only after two different days', () => {
    const t = Date.now();
    const state = (now: number) => cardStatus(recordCardResult('b|x', true, undefined, now)['b|x'], now);
    expect(cardStatus(recordCardResult('b|x', false, undefined, t)['b|x'], t)).toBe('learning');
    expect(state(t)).toBe('learning');
    expect(state(t + 1000)).toBe('learning');
    expect(state(t + DAY + 1000)).toBe('known');
  });

  it('brings back due positions, even ones that are no longer in the notes', () => {
    const p = scandi();
    const deck = { name: 'Scandinavian Defense', ucis: ['e2e4', 'd7d5'], color: 'b' as const };
    const inNotes = p.deck[3].key;
    const old = cardKey('b', at('e4 d5 Nc3 dxe4 Nxe4').fen);
    recordCardResult(inNotes, false, deck);
    const progress = recordCardResult(old, false, deck);
    const due = dueCards(p, progress, 'b', [deck.ucis], Date.now() + 1);
    expect(due.map((d) => d.key).sort()).toEqual([inNotes, old].sort());
    expect(due.find((d) => d.key === old)!.card).toBeNull();
    expect(dueCards(p, progress, 'w', [deck.ucis], Date.now() + 1)).toEqual([]);
  });
});

describe('moves in words', () => {
  it('needs no chess notation', () => {
    expect(['Nc3', 'exd5', 'e5', 'O-O-O', 'Bxb5+', 'Nbd2', 'e8=Q#', 'R1xa3'].map(moveInWords)).toEqual([
      'Knight to c3', 'Pawn takes d5', 'Pawn to e5', 'Castles long', 'Bishop takes b5, check', 'Knight to d2', 'Pawn to e8, becomes a queen, checkmate', 'Rook takes a3',
    ]);
  });
});

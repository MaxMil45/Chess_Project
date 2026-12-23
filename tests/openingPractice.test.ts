import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { analyseGames, bookExit } from '../src/features/openings/gameLeaks';
import { scheduleCards, type RepNode } from '../src/features/openings/replyTrainer';
import type { OpeningTree } from '../src/data/openingTree';
import type { AnalyzedMove, ReviewedGame } from '../src/types/chess';

/** A tiny book: each line is a list of UCI moves. */
function book(lines: string[]): OpeningTree {
  const paths = [''];
  for (const l of lines) {
    const u = l.split(' ');
    u.forEach((_, i) => paths.includes(u.slice(0, i + 1).join(' ')) || paths.push(u.slice(0, i + 1).join(' ')));
  }
  const len = (p: string) => (p ? p.split(' ').length : 0);
  return {
    depth: 14,
    walk: (u: string[]) => (paths.includes(u.join(' ')) ? paths.indexOf(u.join(' ')) : null),
    children: (n: number) =>
      paths
        .filter((p) => len(p) === len(paths[n]) + 1 && p.startsWith(paths[n]))
        .map((p) => ({ node: paths.indexOf(p), uci: p.split(' ').at(-1)!, delta: 0, size: 1, name: null })),
  } as unknown as OpeningTree;
}
const game = (sans: string): AnalyzedMove[] => {
  const c = new Chess();
  sans.split(' ').forEach((s) => c.move(s));
  return c.history({ verbose: true }).map((m, i) => ({ ply: i + 1, color: m.color, san: m.san, uci: m.from + m.to, fenBefore: m.before }) as AnalyzedMove);
};

describe('where a game left the book', () => {
  const tree = book(['e2e4 e7e5 g1f3 b8c6 f1b5', 'e2e4 e7e5 g1f3 b8c6 f1c4']);

  it('offers practice from your own departure, with the book moves', () => {
    expect(bookExit(tree, game('e4 e5 Nf3 Nc6 h3 Nf6'), 'w')).toEqual({
      ply: 5,
      bookSans: ['Bb5', 'Bc4'],
      practiseUcis: ['e2e4', 'e7e5', 'g1f3', 'b8c6'],
    });
  });

  it('offers nothing when the opponent left, or when the book simply ended', () => {
    expect(bookExit(tree, game('e4 e5 Nf3 Nc6 h3'), 'b')).toMatchObject({ ply: 5, practiseUcis: null });
    expect(bookExit(tree, game('e4 e5 Nf3 Nc6 Bb5 a6'), 'b')).toMatchObject({ ply: 6, practiseUcis: null, bookSans: [] });
    expect(bookExit(tree, game('e4 e5'), 'w')).toBeNull();
  });
});

describe('scheduling the positions you got wrong', () => {
  it('knows the card behind a leak and makes it due without losing its history', () => {
    const child = { key: 'x', mine: false, edges: [], alternatives: [] } as unknown as RepNode;
    const root = { key: 'w|start', mine: true, edges: [{ uci: 'e2e4', san: 'e4', child }], alternatives: [] } as unknown as RepNode;
    const g = { userColor: 'w', result: 'loss', moves: game('d4 d5') } as unknown as ReviewedGame;
    const leak = analyseGames([g], root, 'w', []).leaks[0];
    expect(leak.cardId).toBe('w|start');

    const deck = { name: 'Test', ucis: [], color: 'w' as const };
    const rec = scheduleCards([leak.cardId], deck)['w|start'];
    expect(rec).toMatchObject({ box: 0, seen: 0, right: 0, lastWrong: true, deck });
    expect(rec.due).toBeLessThanOrEqual(Date.now());
  });
});

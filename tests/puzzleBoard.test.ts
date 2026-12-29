import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PuzzleBoard } from '../src/features/tactics/PuzzleBoard';

it('warns about a miss on the solution button before the first attempt', () => {
  const render = (strict: boolean) => renderToStaticMarkup(createElement(PuzzleBoard, {
    puzzle: {
      id: 'mate', rating: 900, themes: ['mateIn1'], primary: 'mateIn1',
      fen: 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2',
      moves: ['g2g4', 'd8h4'],
    },
    strict, onResult: () => {}, onComplete: () => {},
  }));
  expect(render(false)).toMatch(/Show solution<span[^>]*>\(counts as a miss\)/);
  expect(render(true)).not.toContain('Show solution');
});

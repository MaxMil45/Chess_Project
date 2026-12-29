import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { isSample, SAMPLE_PGN } from '../src/features/review/sample';
import { metaFromPgn, parseGame } from '../src/features/review/analyzeGame';
import { ImportPanel, PgnEntry } from '../src/features/review/ImportPanel';

it('keeps its full height, so a long game list never covers the analysis settings below it', () => {
  const none = () => {};
  const html = renderToStaticMarkup(
    createElement(ImportPanel, {
      busy: false,
      analysedIds: new Set<string>(),
      saved: [],
      currentId: null,
      onOpenImported: none,
      onOpenPgn: none,
      onOpenSaved: none,
    })
  );
  // The sidebar is a scrolling flex column: a panel allowed to shrink spills over its neighbours.
  const root = /^<div class="([^"]*)"/.exec(html)?.[1].split(' ') ?? [];
  expect(html).toContain('Game moves (PGN)');
  expect(html).toContain('Load a sample game');
  expect(html).toContain('On Lichess');
  expect(html).toContain('On the Chess.com website');
  expect(root).toContain('shrink-0');
  expect(root).not.toContain('min-h-0');
});

it('offers a sample only when the visitor has no moves and blocks blank analysis', () => {
  const render = (pgn: string, busy = false) => renderToStaticMarkup(
    createElement(PgnEntry, { pgn, busy, setPgn: () => {}, onAnalyse: () => {} })
  );
  for (const blank of ['', '  ']) {
    expect(render(blank)).toContain('Load a sample game');
    expect(render(blank)).toMatch(/<button disabled=""[^>]*>Analyse this game/);
  }
  const moves = '1. f3 e5 2. g4 Qh4#';
  expect(render(moves)).toContain(moves);
  expect(render(moves)).not.toMatch(/sample game|disabled=/);
  expect(render(moves, true)).toContain('disabled=');
});

it('recognises the playable example from either side, even after rewrapping', () => {
  expect(parseGame(SAMPLE_PGN)).toMatchObject({ moves: expect.any(Array) });
  expect(isSample(metaFromPgn(SAMPLE_PGN, {}, 'w'))).toBe(true);
  expect(isSample(metaFromPgn(SAMPLE_PGN.replaceAll(' ', '\n'), {}, 'b'))).toBe(true);
  expect(isSample(metaFromPgn('1. e4 e5', {}, 'w'))).toBe(false);
});

it('rejects incomplete input, multiple games and overlong games before analysis', () => {
  for (const text of ['', 'not chess', '[Event "One"]\n\n1. e4 e5 1-0\n\n[Event "Two"]\n\n1. d4 d5 0-1']) {
    expect(typeof parseGame(text)).toBe('string');
  }
  expect(parseGame('Nf3 Nf6 Ng1 Ng8 '.repeat(151))).toContain('600 plies');
});

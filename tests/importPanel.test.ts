import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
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

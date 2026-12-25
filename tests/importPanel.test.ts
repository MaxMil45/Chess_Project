import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ImportPanel } from '../src/features/review/ImportPanel';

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

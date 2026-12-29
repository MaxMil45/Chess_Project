import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MoveListPanel } from '../src/components/board/MoveListPanel';
import { parseGame, type ParsedGame } from '../src/features/review/analyzeGame';
import { indexPgn, readPgnFile } from '../src/features/review/pgnCollection';
import { gameFen } from '../src/features/review/tryLine';

const fen = '7k/8/8/8/8/8/4K3/6R1 b - - 0 24';
const game = `[Event "Open"]
[White "Fern Lake"]
[Black "River Gale"]
[Date "2026.12.29"]

1. e4 e5 2. Nf3 Nf6 1/2-1/2`;

it('reads BOM, CRLF, UTF-8 and legacy Windows names', async () => {
  const file = new File(['\uFEFF' + game.replaceAll('\n', '\r\n').replace('Fern', 'Zoë')], 'utf.pgn');
  const text = await readPgnFile(file);
  expect(text.startsWith('[Event')).toBe(true);
  expect(await indexPgn(text)).toMatchObject([{ tags: { White: 'Zoë Lake', Result: '1/2-1/2' } }]);
  expect(parseGame(text)).toMatchObject({ moves: expect.any(Array) });
  const legacy = new File(['[White "Zo', new Uint8Array([235]), '"]\n\n1. e4'], 'old.pgn');
  expect(await readPgnFile(legacy)).toContain('Zoë');
});

it('rejects empty, unreadable and oversized input before review', async () => {
  await expect(indexPgn(await readPgnFile(new File([], 'empty.pgn')))).rejects.toThrow('empty');
  await expect(readPgnFile(new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.pgn'))).rejects.toThrow('10 MiB');
  expect(parseGame('some unrelated text')).toContain('Cannot read');
  expect(parseGame('a'.repeat(120001))).toContain('120,000');
});

it('does not split at results or tags in comments, quoted tags and nested variations', async () => {
  const input = `[Event "Round (1)"]
1. e4 {
[Event "Fake"] 0-1 (
} (1. d4 (1. c4)
[White "Fake"] 1-0)
e5 ; [Event "Fake"] 0-1
2. Nf3 *

${game}`;
  const games = await indexPgn(input);
  expect(games).toHaveLength(2);
  expect(games[0].tags).toEqual({ Event: 'Round (1)', Result: '*' });
  expect(input.slice(games[1].start)).toBe(game);
});

it('isolates a broken game and handles missing headers and results', async () => {
  const text = '1. e4 e5\n\n1. d4 d5 *\n\n[Event "Broken"]\n\n1. e9\n\n' + game;
  const games = await indexPgn(text);
  expect(games.map(({ start, end }) => typeof parseGame(text.slice(start, end))))
    .toEqual(['object', 'object', 'string', 'object']);
});

it('indexes 5,000 games without validating moves and can be interrupted', async () => {
  const text = (game + '\n\n').repeat(5000);
  const games = await indexPgn(text);
  expect(games).toHaveLength(5000);
  expect(text.slice(games[4999].start).trim()).toBe(game);
  const controller = new AbortController();
  controller.abort();
  await expect(indexPgn(text, controller.signal)).rejects.toThrow();
});

it('uses the supplied FEN, including move number and side to move', () => {
  for (const setup of ['', '[SetUp "1"]\n']) {
    const parsed = parseGame(`${setup}[FEN "${fen}"]\n\n24... Kh7 25. Kf3 *`) as ParsedGame;
    expect(gameFen(parsed.moves, 0)).toBe(fen);
    expect(parsed.moves[0]).toMatchObject({ color: 'b', uci: 'h8h7' });
    const html = renderToStaticMarkup(createElement(MoveListPanel, {
      moves: parsed.moves, activePly: 0, onSelectPly: () => {},
    }));
    expect(html).toMatch(/24\.<\/span><div><\/div>.*Kh7.*25\..*Kf3/);
  }
});

it('explains missing, invalid, conflicting or unplayable setups', () => {
  expect(parseGame('[SetUp "1"]\n\n1. e4')).toContain('missing');
  expect(parseGame('[FEN "7k/8/8/8/8/8/4K3/7R w - - 0 1"]\n\n1. Kf3')).toContain('still in check');
  expect(parseGame('[FEN "bad"]\n\n1. e4')).toContain('invalid starting');
  expect(parseGame(`[SetUp "0"]\n[FEN "${fen}"]\n\n24... Kh7`)).toContain('different position');
  expect(parseGame(`[FEN "${fen}"]\n\n1. e4`)).toContain('starting position');
  expect(parseGame('1. e4 { [SetUp "1"] } e5')).toMatchObject({ moves: expect.any(Array) });
});

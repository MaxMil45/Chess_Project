import { beforeEach, expect, it, vi } from 'vitest';
import { clearAllLocalData, db, exportAllData, importAllData } from '../src/db/database';
import { ANALYSIS_VERSION } from '../src/engine/moveClassifier';
import { parseGame } from '../src/features/review/analyzeGame';
import { refreshAnalysis, reviewDepth, reviewNotice, saveAnalysis } from '../src/features/review/library';
import type { ReviewedGame } from '../src/types/chess';

const pgn = '1. e4 e5 1/2-1/2';
const parsed = parseGame(pgn);
if (typeof parsed === 'string') throw new Error(parsed);
const old: ReviewedGame = {
  id: 'toy', source: 'pgn', white: 'MintPawn', black: 'PlumKnight', userColor: 'w',
  result: 'draw', playedAt: 10, analyzedAt: 20, pgn, depth: 12, analysisVersion: ANALYSIS_VERSION,
  moves: parsed.moves.map((m) => ({ ...m, reason: 'Previous wording' })),
};
const fresh = parsed.moves.map((m) => ({ ...m, reason: 'Updated wording' }));

beforeEach(async () => {
  await clearAllLocalData();
  await db.reviewedGames.put(old);
});

it.each([
  ['refresh', 16, 12, 16],
  ['refresh', 10, 12, 12],
  ['reanalyse', 16, 10, 10],
] as const)('%s at saved depth %i and selected depth %i scans and saves at %i', async (action, saved, selected, expected) => {
  const review = { ...old, depth: saved };
  await db.reviewedGames.put(review);
  const depth = reviewDepth(action, selected, review);
  expect(depth).toBe(expected);
  await refreshAnalysis(review, depth, fresh, () => false);
  expect((await db.reviewedGames.get(old.id))?.depth).toBe(expected);
});

it('warns about explanations alone or together with grading in one notice', () => {
  expect(reviewNotice(old)).toMatch(/^Explanations may be out of date/);
  expect(reviewNotice({ ...old, analysisVersion: 1 })).toMatch(/grades and explanations may be out of date/i);
  expect(reviewNotice({ ...old, explanationVersion: 99 })).toBeNull();
  expect(reviewNotice({ ...old, explanationVersion: 0 })).toBeTruthy();
  expect(reviewNotice({ ...old, explanationVersion: NaN })).toBeTruthy();
  expect(reviewNotice({ ...old, analysisVersion: 1, explanationVersion: 99 })).toMatch(/^Move grades may/);
});

it('stamps new reviews and retains the revision on import', async () => {
  await saveAnalysis(old, 10, fresh);
  const saved = await db.reviewedGames.get(old.id);
  expect(saved?.explanationVersion).toBeGreaterThan(0);
  const backup = await exportAllData();
  await clearAllLocalData();
  await importAllData(backup);
  expect(reviewNotice((await db.reviewedGames.get(old.id))!)).toBeNull();
});

it('refreshes imported legacy moves without changing notes, practice or progress', async () => {
  const backup = await exportAllData();
  await clearAllLocalData();
  await importAllData(backup);
  const saved = (await db.reviewedGames.get(old.id))!;
  expect(reviewNotice(saved)).toBeTruthy();
  await db.nemesisCards.put({ id: 'n', dueAt: 70, box: 3, why: 'Keep this note' } as never);
  await db.drillProgress.put({ drillId: 'd', dueAt: 80, attempts: 9 } as never);
  const other = async () => Promise.all(db.tables.filter((t) => t.name !== 'reviewedGames').map((t) => t.toArray()));
  const before = await other();
  await refreshAnalysis(saved, 12, fresh, () => false);
  const reopened = (await db.reviewedGames.get(old.id))!;
  expect(reopened).toEqual({ ...saved, analyzedAt: expect.any(Number), moves: fresh, explanationVersion: expect.any(Number) });
  expect(reviewNotice(reopened)).toBeNull();
  expect(await other()).toEqual(before);
});

it('keeps the whole review on cancellation or leaving the page', async () => {
  await refreshAnalysis(old, 12, fresh, () => true);
  expect(await db.reviewedGames.get(old.id)).toEqual(old);
  // Invalidate the scan token after the write but before the transaction commits.
  const cancelled = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  await expect(refreshAnalysis(old, 12, fresh, cancelled)).rejects.toThrow();
  expect(await db.reviewedGames.get(old.id)).toEqual(old);
});

it('keeps the original on a failed write', async () => {
  const failure = vi.spyOn(db.reviewedGames, 'update').mockRejectedValueOnce(new Error('Full'));
  try {
    await expect(refreshAnalysis(old, 12, fresh, () => false)).rejects.toThrow('Full');
  } finally {
    failure.mockRestore();
  }
  expect(await db.reviewedGames.get(old.id)).toEqual(old);
});

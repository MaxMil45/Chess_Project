import { beforeEach, describe, expect, it } from 'vitest';
import {
  addNemesisMistake,
  addReviewMistakes,
  clearAllLocalData,
  db,
  exportAllData,
  gradeDueMistake,
  gradeMistake,
  importAllData,
  logDailyActivity,
  recordDrillAttempt,
  type MistakeParams,
} from '../src/db/database';
import type { PuzzleAttempt } from '../src/types/chess';

const FEN_A = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const FEN_B = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const mistake = (fen = FEN_A, over: Partial<MistakeParams> = {}): MistakeParams => ({
  fen,
  playerColor: fen.split(' ')[1] as 'w' | 'b',
  bestMoveUci: 'g1f3',
  bestMoveSan: 'Nf3',
  yourBadMoveSan: 'Ke2',
  winProbDrop: 18.4,
  why: 'It blocks your pieces.',
  tags: ['king-safety'],
  sourceModule: 'review',
  sourceTitle: 'vs Someone',
  ...over,
});
const attempt = (over: Partial<PuzzleAttempt> = {}): PuzzleAttempt => ({
  puzzleId: 'p1',
  puzzleRating: 1200,
  themes: ['fork'],
  solved: true,
  ms: 900,
  mode: 'train',
  ratingAfter: 1022,
  at: 1000,
  ...over,
});
const onlyCard = async () => (await db.nemesisCards.toArray())[0];

beforeEach(async () => {
  await clearAllLocalData();
});

describe('backup round trip', () => {
  it('restores every table and local progress on a new device', async () => {
    await addNemesisMistake(mistake());
    await recordDrillAttempt({ drillId: 'd1', module: 'situations', solved: true, tier: 2, accuracy: 91 });
    await db.puzzleAttempts.add(attempt());
    await db.replyCards.put({ id: 'r1', box: 2, due: 5, seen: 3 } as never);
    localStorage.setItem('kf-rush-runs', JSON.stringify([{ mode: '3min', score: 12, at: 1 }]));
    localStorage.setItem('kf-lichess-token', 'secret');
    const before = await Promise.all([db.nemesisCards.toArray(), db.drillProgress.toArray(), db.activityLog.toArray()]);

    const file = await exportAllData();
    expect(file).not.toContain('secret');
    await clearAllLocalData();
    await importAllData(file);

    expect(await Promise.all([db.nemesisCards.toArray(), db.drillProgress.toArray(), db.activityLog.toArray()])).toEqual(before);
    expect(await db.puzzleAttempts.count()).toBe(1);
    expect(await db.replyCards.count()).toBe(1);
    expect(JSON.parse(localStorage.getItem('kf-rush-runs')!)[0].score).toBe(12);
  });

  it('changes nothing when the same backup is restored twice', async () => {
    await addNemesisMistake(mistake());
    await db.puzzleAttempts.add(attempt());
    await logDailyActivity(3);
    const file = await exportAllData();
    await importAllData(file);
    await importAllData(file);
    const strip = (t: string) => ({ ...JSON.parse(t), exportedAt: '' });
    expect(strip(await exportAllData())).toEqual(strip(file));
  });
});

describe('restoring an old backup over newer progress', () => {
  it('keeps the newer progress', async () => {
    await addNemesisMistake(mistake());
    await recordDrillAttempt({ drillId: 'd1', module: 'situations', solved: true, tier: 1 });
    await db.puzzleAttempts.add(attempt());
    localStorage.setItem('kf-rush-runs', JSON.stringify([{ mode: '3min', score: 5, at: 1 }]));
    const old = await exportAllData();

    await gradeMistake(FEN_A, 'good');
    await recordDrillAttempt({ drillId: 'd1', module: 'situations', solved: true, tier: 3 });
    await db.puzzleAttempts.add(attempt({ puzzleId: 'p2', at: 2000 }));
    localStorage.setItem('kf-rush-runs', JSON.stringify([{ mode: '3min', score: 20, at: 2 }]));
    const card = await onlyCard();
    const day = (await db.activityLog.toArray())[0];

    await importAllData(old);
    expect(await onlyCard()).toEqual(card);
    expect((await db.drillProgress.get('d1'))?.completedTiers).toEqual([1, 3]);
    expect(await db.puzzleAttempts.count()).toBe(2);
    expect((await db.activityLog.toArray())[0]).toEqual(day);
    expect(JSON.parse(localStorage.getItem('kf-rush-runs')!).map((r: { score: number }) => r.score)).toEqual([5, 20]);
  });

  it('does not mix up puzzle attempts that share an id on two devices', async () => {
    await db.puzzleAttempts.add(attempt({ puzzleId: 'phone', at: 1 }));
    const phone = await exportAllData();
    await db.puzzleAttempts.clear();
    const id = JSON.parse(phone).puzzleAttempts[0].id;
    await db.puzzleAttempts.put({ ...attempt({ puzzleId: 'laptop', at: 2 }), id });
    await importAllData(phone);
    expect((await db.puzzleAttempts.toArray()).map((a) => a.puzzleId).sort()).toEqual(['laptop', 'phone']);
  });
});

describe('bad files', () => {
  it.each([
    ['not json', 'nope'],
    ['a list', '[]'],
    ['nothing to restore', '{"version":4}'],
    ['a future version', '{"version":99,"nemesisCards":[]}'],
    ['one broken row', JSON.stringify({ nemesisCards: [{ id: 'x', fen: 'bad' }] })],
  ])('rejects %s and leaves progress alone', async (_name, text) => {
    await addNemesisMistake(mistake());
    const before = await db.nemesisCards.toArray();
    await expect(importAllData(text)).rejects.toThrow();
    expect(await db.nemesisCards.toArray()).toEqual(before);
  });

  it('fills in scheduling for cards from early backups', async () => {
    const { id, fen, playerColor, bestMoveUci, bestMoveSan, yourBadMoveSan, dueAt } = await addNemesisMistake(mistake());
    const early = JSON.stringify({ nemesisCards: [{ id, fen, playerColor, bestMoveUci, bestMoveSan, yourBadMoveSan, dueAt }] });
    await clearAllLocalData();
    await importAllData(early);
    await gradeMistake(FEN_A, 'good');
    expect((await onlyCard()).intervalDays).toBe(1);
  });
});

describe('saving mistakes', () => {
  it('counts the same mistake again as a lapse, due now', async () => {
    await addNemesisMistake(mistake());
    await gradeMistake(FEN_A, 'good');
    await addNemesisMistake(mistake(FEN_A, { yourBadMoveSan: 'a3', why: undefined }));
    const cards = await db.nemesisCards.toArray();
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ reps: 0, lapses: 1, yourBadMoveSan: 'a3', why: 'It blocks your pieces.' });
    expect(cards[0].dueAt).toBeLessThanOrEqual(Date.now());
  });

  it('re-analysing a game never resets a card already being learned', async () => {
    expect(await addReviewMistakes([mistake(), mistake(FEN_B)])).toBe(2);
    await gradeMistake(FEN_A, 'good');
    const before = await db.nemesisCards.toArray();
    expect(await addReviewMistakes([mistake(), mistake(FEN_B)])).toBe(0);
    expect(await db.nemesisCards.toArray()).toEqual(before);
  });

  it('keeps earliest training timestamps when an older backup is merged', async () => {
    await addNemesisMistake(mistake());
    await gradeMistake(FEN_A, 'good');
    const firstCard = await onlyCard();
    expect(firstCard.firstTrainedAt).toBeTypeOf('number');

    const snap = await exportAllData();
    await gradeMistake(FEN_A, 'easy');
    const secondCard = await onlyCard();
    expect(secondCard.firstTrainedAt).toBe(firstCard.firstTrainedAt);

    await importAllData(snap);
    const merged = await onlyCard();
    expect(merged.firstTrainedAt).toBe(firstCard.firstTrainedAt);
    expect(merged.reps).toBe(secondCard.reps);
  });
});

describe('a try from today’s session', () => {
  it('moves a card that is due and leaves one that is not', async () => {
    await addNemesisMistake(mistake());
    const now = Date.now();
    const at = await gradeDueMistake(FEN_A, true, now);
    expect(at).toBe(now + 86_400_000);
    const solved = await onlyCard();
    expect(solved).toMatchObject({ reps: 1, dueAt: at, lastTrainedAt: now });
    expect(await gradeDueMistake(FEN_A, false, now + 1000)).toBeNull();
    expect(await onlyCard()).toEqual(solved);
    expect(await gradeDueMistake(FEN_B, true, now)).toBeNull();
    expect(await gradeDueMistake(FEN_A, false, at!)).toBe(at! + 86_400_000);
    expect(await onlyCard()).toMatchObject({ reps: 0, lapses: 1 });
  });

  it('keeps old session rows and the new counts through a backup', async () => {
    const old = { mode: 'session', at: 1, score: 3, of: 5, pattern: 'fork' };
    const row = { ...old, at: 2, returns: { right: 1, of: 2 }, rested: { right: 1, of: 1 } };
    const progress = { 'g#1': { solves: 3, solvedAt: 5, lastPracticedAt: 5 } };
    localStorage.setItem('kf-sessions', JSON.stringify([old, row]));
    localStorage.setItem('kf-second-chance', JSON.stringify(progress));
    await addNemesisMistake(mistake());
    const file = await exportAllData();
    await clearAllLocalData();
    await importAllData(file);
    expect(JSON.parse(localStorage.getItem('kf-sessions')!)).toEqual([old, row]);
    expect(JSON.parse(localStorage.getItem('kf-second-chance')!)).toEqual(progress);
  });
});

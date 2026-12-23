import { describe, expect, it } from 'vitest';
import { formatDueRelative, relearnTomorrow, scheduleNextReview } from '../src/analysis/spacedRepetition';
import { nextDueCard, nextReviewAt } from '../src/features/nemesis/session';
import type { NemesisCard } from '../src/types/chess';

const DAY = 86_400_000;
const NOW = 1_700_000_000_000;
const fresh = { intervalDays: 0, easeFactor: 2.5, reps: 0, lapses: 0 };

describe('scheduleNextReview', () => {
  it('spaces good answers further and further apart', () => {
    const a = scheduleNextReview(fresh, 'good', NOW);
    const b = scheduleNextReview(a, 'good', NOW);
    const c = scheduleNextReview(b, 'good', NOW);
    expect([a.intervalDays, b.intervalDays, c.intervalDays]).toEqual([1, 4, 10]);
    expect(c.dueAt).toBe(NOW + 10 * DAY);
  });

  it('orders the grades: again, hard, good, easy', () => {
    for (const state of [fresh, { intervalDays: 10, easeFactor: 2.5, reps: 3, lapses: 0 }]) {
      const due = (['again', 'hard', 'good', 'easy'] as const).map((g) => scheduleNextReview(state, g, NOW).dueAt);
      expect([...due].sort((x, y) => x - y)).toEqual(due);
      expect(new Set(due).size).toBe(4);
    }
  });

  it('starts over after a failure and keeps ease in range', () => {
    const r = scheduleNextReview({ intervalDays: 30, easeFactor: 1.35, reps: 5, lapses: 1 }, 'again', NOW);
    expect(r).toMatchObject({ reps: 0, lapses: 2, easeFactor: 1.3 });
    expect(r.dueAt - NOW).toBeLessThan(DAY / 24);
    expect(scheduleNextReview({ ...fresh, easeFactor: 3 }, 'easy', NOW).easeFactor).toBe(3);
  });

  it('never schedules past 120 days', () => {
    expect(scheduleNextReview({ intervalDays: 100, easeFactor: 3, reps: 9, lapses: 0 }, 'easy', NOW).intervalDays).toBe(120);
  });

  it('a failed card the player now understands restarts tomorrow, however old it was', () => {
    const r = relearnTomorrow({ intervalDays: 60, easeFactor: 2.5, reps: 6, lapses: 0 }, NOW);
    expect(r).toMatchObject({ reps: 0, lapses: 1, intervalDays: 1, dueAt: NOW + DAY });
  });
});

it('describes when a card is due', () => {
  expect(formatDueRelative(NOW - 1, NOW)).toBe('Due now');
  expect(formatDueRelative(NOW + 14 * 60_000, NOW)).toBe('in 14 min');
  expect(formatDueRelative(NOW + 5 * 3_600_000, NOW)).toBe('in 5 hours');
  expect(formatDueRelative(NOW + DAY, NOW)).toBe('tomorrow');
  expect(formatDueRelative(NOW + 3 * DAY, NOW)).toBe('in 3 days');
});

describe('My Mistakes session', () => {
  const card = (id: string, dueAt: number, tags: NemesisCard['tags'] = []) => ({ id, dueAt, tags }) as NemesisCard;
  const cards = [card('late', NOW - 5), card('later', NOW + DAY), card('oldest', NOW - 50, ['hung-piece'])];

  it('takes the longest overdue card first and never repeats the one just done', () => {
    expect(nextDueCard(cards, null, null, NOW)?.id).toBe('oldest');
    expect(nextDueCard(cards, 'oldest', null, NOW)?.id).toBe('late');
  });

  it('respects the theme filter and ends when nothing is due', () => {
    expect(nextDueCard(cards, 'oldest', 'hung-piece', NOW)).toBeNull();
    expect(nextReviewAt(cards, NOW)).toBe(NOW + DAY);
    expect(nextReviewAt([], NOW)).toBeNull();
  });
});

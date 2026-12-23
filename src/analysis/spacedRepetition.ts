export type ReviewGrade = 'again' | 'hard' | 'good' | 'easy';

export interface SRSState {
  intervalDays: number;
  easeFactor: number;
  reps: number;
  lapses: number;
  dueAt: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Pure mathematical SM-2 spaced repetition scheduler (zero AI).
 */
export function scheduleNextReview(
  current: Pick<SRSState, 'intervalDays' | 'easeFactor' | 'reps' | 'lapses'>,
  grade: ReviewGrade,
  now = Date.now()
): SRSState {
  let { intervalDays, easeFactor, reps, lapses } = current;

  if (grade === 'again') {
    reps = 0;
    lapses += 1;
    intervalDays = 0.01; // ~15 minutes retry
    easeFactor = Math.max(1.3, easeFactor - 0.2);
  } else {
    reps += 1;
    if (reps === 1) {
      intervalDays = grade === 'hard' ? 0.5 : grade === 'easy' ? 3 : 1;
    } else if (reps === 2) {
      intervalDays = grade === 'hard' ? 2 : grade === 'easy' ? 7 : 4;
    } else {
      const mult = grade === 'hard' ? 1.2 : grade === 'easy' ? easeFactor * 1.3 : easeFactor;
      intervalDays = Math.min(120, Math.round(intervalDays * mult * 10) / 10);
    }

    if (grade === 'hard') easeFactor = Math.max(1.3, easeFactor - 0.15);
    if (grade === 'easy') easeFactor = Math.min(3.0, easeFactor + 0.15);
  }

  return {
    intervalDays,
    easeFactor,
    reps,
    lapses,
    dueAt: now + Math.round(intervalDays * DAY_MS),
  };
}

/** After a failed try the player understood: learn it again from the start, beginning tomorrow. */
export function relearnTomorrow(
  current: Pick<SRSState, 'intervalDays' | 'easeFactor' | 'reps' | 'lapses'>,
  now = Date.now()
): SRSState {
  return { ...scheduleNextReview(current, 'again', now), intervalDays: 1, dueAt: now + DAY_MS };
}

export function formatDueRelative(dueAt: number, now = Date.now()): string {
  const diff = dueAt - now;
  if (diff <= 0) return 'Due now';
  const mins = Math.round(diff / 60000);
  if (mins < 60) return `in ${mins} min`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `in ${hrs} hour${hrs === 1 ? '' : 's'}`;
  const days = Math.round(hrs / 24);
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}

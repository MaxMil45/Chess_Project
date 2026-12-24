import type {
  ActivityDay,
  DrillProgress,
  MasteryTier,
  NemesisCard,
  PuzzleAttempt,
  ReplyCardRow,
  ReviewedGame,
} from '../types/chess';

/** Rules for restoring a backup on top of existing data: nothing already on this device is lost. */

export const positionKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

const maxOf = (a?: number, b?: number): number | undefined =>
  a === undefined ? b : b === undefined ? a : Math.max(a, b);

const minOf = (a?: number, b?: number): number | undefined =>
  a === undefined ? b : b === undefined ? a : Math.min(a, b);

const reviews = (c: NemesisCard) => (c.reps ?? 0) + (c.lapses ?? 0);

/** The card that has been reviewed more often wins; ties keep the one on this device. */
export function mergeCard(local: NemesisCard, incoming: NemesisCard): NemesisCard {
  const winner = reviews(incoming) > reviews(local) ? incoming : local;
  const firstTrainedAt = minOf(local.firstTrainedAt, incoming.firstTrainedAt);
  const lastTrainedAt = maxOf(local.lastTrainedAt, incoming.lastTrainedAt);
  return {
    ...winner,
    id: local.id,
    createdAt: Math.min(local.createdAt ?? Date.now(), incoming.createdAt ?? Date.now()),
    ...(firstTrainedAt !== undefined ? { firstTrainedAt } : {}),
    ...(lastTrainedAt !== undefined ? { lastTrainedAt } : {}),
  };
}

export function mergeDrill(local: DrillProgress, incoming: DrillProgress): DrillProgress {
  const newer = (incoming.lastPlayedAt ?? 0) > (local.lastPlayedAt ?? 0) ? incoming : local;
  const firstPlayedAt = minOf(local.firstPlayedAt, incoming.firstPlayedAt);
  return {
    ...newer,
    completedTiers: [...new Set([...local.completedTiers, ...incoming.completedTiers])].sort() as MasteryTier[],
    attempts: Math.max(local.attempts ?? 0, incoming.attempts ?? 0),
    solves: Math.max(local.solves ?? 0, incoming.solves ?? 0),
    bestAccuracy: maxOf(local.bestAccuracy, incoming.bestAccuracy),
    ...(firstPlayedAt !== undefined ? { firstPlayedAt } : {}),
  };
}

export function mergeDay(local: ActivityDay, incoming: ActivityDay): ActivityDay {
  return {
    dateKey: local.dateKey,
    drillsCompleted: Math.max(local.drillsCompleted, incoming.drillsCompleted),
    visionBestCoord: maxOf(local.visionBestCoord, incoming.visionBestCoord),
    visionBestSquare: maxOf(local.visionBestSquare, incoming.visionBestSquare),
    visionBestSniper: maxOf(local.visionBestSniper, incoming.visionBestSniper),
    tacticsBestSurvival: maxOf(local.tacticsBestSurvival, incoming.tacticsBestSurvival),
  };
}

export const mergeGame = (local: ReviewedGame, incoming: ReviewedGame): ReviewedGame =>
  (incoming.analyzedAt ?? 0) > (local.analyzedAt ?? 0) ? incoming : local;

export const mergeReplyCard = (local: ReplyCardRow, incoming: ReplyCardRow): ReplyCardRow =>
  (incoming.last ?? 0) > (local.last ?? 0) ? incoming : local;

/** Rows from `incoming` merged onto `local` by key. Only rows that need writing are returned. */
export function mergeByKey<T>(local: T[], incoming: T[], keyOf: (row: T) => string, merge: (local: T, incoming: T) => T): T[] {
  const mine = new Map(local.map((row) => [keyOf(row), row]));
  const out = new Map<string, T>();
  for (const row of incoming) {
    const key = keyOf(row);
    const current = out.get(key) ?? mine.get(key);
    out.set(key, current ? merge(current, row) : row);
  }
  return [...out.values()];
}

const attemptKey = (a: PuzzleAttempt) => `${a.at}|${a.puzzleId}|${a.mode}`;

/**
 * Attempt ids are auto-incremented per device, so the same id means different puzzles on two
 * devices. Match on what happened instead, and let this device hand out new ids.
 */
export function newAttempts(local: PuzzleAttempt[], incoming: PuzzleAttempt[]): PuzzleAttempt[] {
  const seen = new Set(local.map(attemptKey));
  const out: PuzzleAttempt[] = [];
  for (const row of incoming) {
    const key = attemptKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    const { id: _id, ...rest } = row;
    out.push(rest);
  }
  return out;
}

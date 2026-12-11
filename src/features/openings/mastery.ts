/**
 * Local mastery & spaced-repetition tracking for Opening Variations (Move-1 drills).
 * Stored in localStorage so deck mastery badges render synchronously with zero DB migration risk.
 */

export type MasteryStatus = 'new' | 'learning' | 'mastered';

export interface VariationMastery {
  id: string;
  status: MasteryStatus;
  attempts: number;
  cleanRuns: number;
  streak: number;
  bestAccuracy: number;
  lastPracticedAt: number;
  dueAt: number;
}

const STORAGE_KEY = 'kf-opening-variation-mastery-v1';
const DAY_MS = 24 * 60 * 60 * 1000;

function readAll(): Record<string, VariationMastery> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return raw && typeof raw === 'object' ? (raw as Record<string, VariationMastery>) : {};
  } catch {
    return {};
  }
}

function writeAll(map: Record<string, VariationMastery>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* storage blocked or full */
  }
}

export function loadAllMastery(): Record<string, VariationMastery> {
  return readAll();
}

export function getMastery(id: string, cache?: Record<string, VariationMastery>): VariationMastery | null {
  const map = cache ?? readAll();
  return map[id] ?? null;
}

/** Marks a variation as studied in Watch mode (moves New -> Learning without falsely marking Mastered). */
export function markVariationStudied(id: string): Record<string, VariationMastery> {
  const map = readAll();
  const prev = map[id];
  if (!prev) {
    map[id] = {
      id,
      status: 'learning',
      attempts: 0,
      cleanRuns: 0,
      streak: 0,
      bestAccuracy: 0,
      lastPracticedAt: Date.now(),
      dueAt: Date.now(),
    };
    writeAll(map);
  }
  return map;
}

/** Records a completed Move-1 quiz run for a variation and updates its spaced-repetition schedule. */
export function recordVariationQuizRun(params: {
  id: string;
  clean: boolean;
  accuracy: number;
}): Record<string, VariationMastery> {
  const map = readAll();
  const now = Date.now();
  const prev = map[params.id];
  const attempts = (prev?.attempts ?? 0) + 1;
  const cleanRuns = (prev?.cleanRuns ?? 0) + (params.clean ? 1 : 0);
  const streak = params.clean ? (prev?.streak ?? 0) + 1 : 0;
  const bestAccuracy = Math.max(prev?.bestAccuracy ?? 0, Math.round(params.accuracy));

  // Simple spaced-repetition ladder: 1 clean run = 1d, 2 = 3d, 3 = 7d, 4+ = 14d; slip = due now.
  const intervalDays = !params.clean ? 0 : streak === 1 ? 1 : streak === 2 ? 3 : streak === 3 ? 7 : 14;
  const status: MasteryStatus = cleanRuns >= 1 ? 'mastered' : 'learning';

  map[params.id] = {
    id: params.id,
    status,
    attempts,
    cleanRuns,
    streak,
    bestAccuracy,
    lastPracticedAt: now,
    dueAt: now + intervalDays * DAY_MS,
  };
  writeAll(map);
  return map;
}

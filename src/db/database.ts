import Dexie, { type EntityTable } from 'dexie';
import type {
  ActivityDay,
  DrillProgress,
  NemesisCard,
  MistakeTag,
  NemesisSource,
  ArchiveGame,
  ArchiveMonth,
  OpeningRepertoire,
  ReviewedGame,
  SituationDrill,
  PuzzleAttempt,
  ExplorerCacheEntry,
  ReplyCardRow,
  ReplyChoiceRow,
} from '../types/chess';

class ChessDojoDB extends Dexie {
  nemesisCards!: EntityTable<NemesisCard, 'id'>;
  drillProgress!: EntityTable<DrillProgress, 'drillId'>;
  customSituations!: EntityTable<SituationDrill, 'id'>;
  customRepertoires!: EntityTable<OpeningRepertoire, 'id'>;
  activityLog!: EntityTable<ActivityDay, 'dateKey'>;
  reviewedGames!: EntityTable<ReviewedGame, 'id'>;
  archiveGames!: EntityTable<ArchiveGame, 'id'>;
  archiveMonths!: EntityTable<ArchiveMonth, 'key'>;
  puzzleAttempts!: EntityTable<PuzzleAttempt, 'id'>;
  explorerCache!: EntityTable<ExplorerCacheEntry, 'key'>;
  replyCards!: EntityTable<ReplyCardRow, 'id'>;
  replyChoices!: EntityTable<ReplyChoiceRow, 'id'>;

  constructor() {
    super('KnightForgeChessDB');
    this.version(1).stores({
      nemesisCards: 'id, dueAt, sourceModule, createdAt',
      drillProgress: 'drillId, module, lastPlayedAt, dueAt',
      customSituations: 'id, category',
      customRepertoires: 'id, color',
    });
    this.version(2).stores({
      nemesisCards: 'id, dueAt, sourceModule, createdAt',
      drillProgress: 'drillId, module, lastPlayedAt, dueAt',
      customSituations: 'id, category',
      customRepertoires: 'id, color',
      activityLog: 'dateKey',
    });
    this.version(3).stores({
      nemesisCards: 'id, dueAt, sourceModule, createdAt',
      drillProgress: 'drillId, module, lastPlayedAt, dueAt',
      customSituations: 'id, category',
      customRepertoires: 'id, color',
      activityLog: 'dateKey',
      reviewedGames: 'id, playedAt, analyzedAt',
    });
    // Chess.com history used by the Stats page (re-downloadable, so not part of the backup).
    this.version(4).stores({
      nemesisCards: 'id, dueAt, sourceModule, createdAt',
      drillProgress: 'drillId, module, lastPlayedAt, dueAt',
      customSituations: 'id, category',
      customRepertoires: 'id, color',
      activityLog: 'dateKey',
      reviewedGames: 'id, playedAt, analyzedAt',
      archiveGames: 'id, user, month, endTime',
      archiveMonths: 'key, user',
    });
    // Puzzle bank history (rating + theme radar) and cached Lichess explorer answers.
    this.version(5).stores({
      nemesisCards: 'id, dueAt, sourceModule, createdAt',
      drillProgress: 'drillId, module, lastPlayedAt, dueAt',
      customSituations: 'id, category',
      customRepertoires: 'id, color',
      activityLog: 'dateKey',
      reviewedGames: 'id, playedAt, analyzedAt',
      archiveGames: 'id, user, month, endTime',
      archiveMonths: 'key, user',
      puzzleAttempts: '++id, at, mode, puzzleId',
      explorerCache: 'key, fetchedAt',
    });
    // Opening Reply Trainer: per-position spaced repetition + your chosen repertoire moves (part of the backup).
    this.version(6).stores({
      nemesisCards: 'id, dueAt, sourceModule, createdAt',
      drillProgress: 'drillId, module, lastPlayedAt, dueAt',
      customSituations: 'id, category',
      customRepertoires: 'id, color',
      activityLog: 'dateKey',
      reviewedGames: 'id, playedAt, analyzedAt',
      archiveGames: 'id, user, month, endTime',
      archiveMonths: 'key, user',
      puzzleAttempts: '++id, at, mode, puzzleId',
      explorerCache: 'key, fetchedAt',
      replyCards: 'id, due',
      replyChoices: 'id',
    });
  }
}

export function getTodayDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export async function logDailyActivity(increment = 1): Promise<void> {
  const key = getTodayDateKey();
  const existing = await db.activityLog.get(key);
  await db.activityLog.put({
    dateKey: key,
    drillsCompleted: (existing?.drillsCompleted ?? 0) + increment,
    visionBestCoord: existing?.visionBestCoord,
    visionBestSquare: existing?.visionBestSquare,
    visionBestSniper: existing?.visionBestSniper,
  });
}

export async function recordVisionScore(
  mode: 'coord' | 'square' | 'sniper',
  score: number
): Promise<void> {
  const key = getTodayDateKey();
  const existing = await db.activityLog.get(key);
  const next: ActivityDay = {
    dateKey: key,
    drillsCompleted: (existing?.drillsCompleted ?? 0) + 1,
    visionBestCoord:
      mode === 'coord'
        ? Math.max(existing?.visionBestCoord ?? 0, score)
        : existing?.visionBestCoord,
    visionBestSquare:
      mode === 'square'
        ? Math.max(existing?.visionBestSquare ?? 0, score)
        : existing?.visionBestSquare,
    visionBestSniper:
      mode === 'sniper'
        ? Math.max(existing?.visionBestSniper ?? 0, score)
        : existing?.visionBestSniper,
  };
  await db.activityLog.put(next);
}

export async function computeCurrentStreak(rows?: ActivityDay[]): Promise<number> {
  const activityRows = rows ?? (await db.activityLog.toArray());
  const activeDates = new Set(
    activityRows.filter((r) => r.drillsCompleted > 0).map((r) => r.dateKey)
  );
  let streak = 0;
  const cursor = new Date();
  // Allow streak to count even if user hasn't trained yet today (check yesterday)
  if (!activeDates.has(getTodayDateKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (activeDates.has(getTodayDateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export const db = new ChessDojoDB();

export async function recordTacticsSurvivalScore(score: number): Promise<void> {
  const key = getTodayDateKey();
  const existing = await db.activityLog.get(key);
  await db.activityLog.put({
    dateKey: key,
    drillsCompleted: (existing?.drillsCompleted ?? 0) + 1,
    visionBestCoord: existing?.visionBestCoord,
    visionBestSquare: existing?.visionBestSquare,
    visionBestSniper: existing?.visionBestSniper,
    tacticsBestSurvival: Math.max(existing?.tacticsBestSurvival ?? 0, score),
  });
}

export async function addNemesisMistake(params: {
  fen: string;
  playerColor: 'w' | 'b';
  bestMoveUci: string;
  bestMoveSan: string;
  yourBadMoveSan: string;
  yourBadMoveUci?: string;
  bestPv?: string[];
  replyPv?: string[];
  winProbDrop: number;
  why?: string;
  tags?: MistakeTag[];
  sourceModule: NemesisSource;
  sourceTitle: string;
}): Promise<NemesisCard> {
  // Deduplicate by position (first 4 FEN fields)
  const fenKey = params.fen.split(' ').slice(0, 4).join(' ');
  const existing = await db.nemesisCards.toArray();
  const match = existing.find(
    (c) => c.fen.split(' ').slice(0, 4).join(' ') === fenKey
  );

  const now = Date.now();
  if (match) {
    const updated: NemesisCard = {
      ...match,
      yourBadMoveSan: params.yourBadMoveSan,
      yourBadMoveUci: params.yourBadMoveUci ?? match.yourBadMoveUci,
      bestPv: params.bestPv ?? match.bestPv,
      replyPv: params.replyPv ?? match.replyPv,
      why: params.why ?? match.why,
      tags: params.tags ?? match.tags,
      winProbDrop: Math.max(match.winProbDrop, Math.round(params.winProbDrop)),
      dueAt: now,
      lapses: match.lapses + 1,
    };
    await db.nemesisCards.put(updated);
    return updated;
  }

  const card: NemesisCard = {
    id: `nem-${now}-${Math.random().toString(36).slice(2, 7)}`,
    fen: params.fen,
    playerColor: params.playerColor,
    bestMoveUci: params.bestMoveUci,
    bestMoveSan: params.bestMoveSan,
    yourBadMoveSan: params.yourBadMoveSan,
    yourBadMoveUci: params.yourBadMoveUci,
    bestPv: params.bestPv,
    replyPv: params.replyPv,
    winProbDrop: Math.round(params.winProbDrop),
    why: params.why,
    tags: params.tags,
    sourceModule: params.sourceModule,
    sourceTitle: params.sourceTitle,
    createdAt: now,
    dueAt: now,
    intervalDays: 0,
    easeFactor: 2.5,
    reps: 0,
    lapses: 0,
  };

  await db.nemesisCards.put(card);
  return card;
}

export async function recordDrillAttempt(params: {
  drillId: string;
  module: 'situations' | 'pawn-races' | 'openings' | 'tactics' | 'middlegame';
  solved: boolean;
  tier?: 1 | 2 | 3 | 4;
  accuracy?: number;
}): Promise<DrillProgress> {
  const existing = await db.drillProgress.get(params.drillId);
  const completedTiers = new Set<1 | 2 | 3 | 4>(existing?.completedTiers ?? []);
  if (params.solved && params.tier) {
    completedTiers.add(params.tier);
  }

  const next: DrillProgress = {
    drillId: params.drillId,
    module: params.module,
    completedTiers: Array.from(completedTiers).sort(),
    attempts: (existing?.attempts ?? 0) + 1,
    solves: (existing?.solves ?? 0) + (params.solved ? 1 : 0),
    bestAccuracy:
      params.accuracy !== undefined
        ? Math.max(existing?.bestAccuracy ?? 0, params.accuracy)
        : existing?.bestAccuracy,
    lastPlayedAt: Date.now(),
    dueAt: existing?.dueAt,
    intervalDays: existing?.intervalDays,
    easeFactor: existing?.easeFactor,
    reps: existing?.reps,
  };

  await db.drillProgress.put(next);
  if (params.solved) {
    await logDailyActivity(1);
  }
  return next;
}

export async function exportAllData(): Promise<string> {
  const [
    nemesisCards,
    drillProgress,
    customSituations,
    customRepertoires,
    activityLog,
    reviewedGames,
    puzzleAttempts,
    replyCards,
    replyChoices,
  ] = await Promise.all([
    db.nemesisCards.toArray(),
    db.drillProgress.toArray(),
    db.customSituations.toArray(),
    db.customRepertoires.toArray(),
    db.activityLog.toArray(),
    db.reviewedGames.toArray(),
    db.puzzleAttempts.toArray(),
    db.replyCards.toArray(),
    db.replyChoices.toArray(),
  ]);
  return JSON.stringify(
    {
      version: 4,
      exportedAt: new Date().toISOString(),
      nemesisCards,
      drillProgress,
      customSituations,
      customRepertoires,
      activityLog,
      reviewedGames,
      puzzleAttempts,
      replyCards,
      replyChoices,
    },
    null,
    2
  );
}

export async function importAllData(jsonText: string): Promise<void> {
  const parsed: unknown = JSON.parse(jsonText);
  if (!isRecord(parsed)) throw new Error('Backup must be a JSON object.');
  if (
    'version' in parsed &&
    (typeof parsed.version !== 'number' ||
      !Number.isInteger(parsed.version) ||
      parsed.version < 1 ||
      parsed.version > 4)
  ) {
    throw new Error('This backup version is not supported.');
  }

  const keys = [
    'nemesisCards',
    'drillProgress',
    'customSituations',
    'customRepertoires',
    'activityLog',
    'reviewedGames',
    'puzzleAttempts',
    'replyCards',
    'replyChoices',
  ] as const;
  const rows: Partial<Record<(typeof keys)[number], Record<string, unknown>[]>> = {};
  let foundTable = false;

  for (const key of keys) {
    if (!(key in parsed)) continue;
    foundTable = true;
    const value = parsed[key];
    if (!Array.isArray(value) || !value.every((item) => isValidBackupRow(key, item))) {
      throw new Error(`Backup contains invalid ${key} data.`);
    }
    rows[key] = value;
  }

  if (!foundTable) throw new Error('Backup contains no restorable data.');

  // Validate everything before opening the transaction so a bad row cannot leave a partial restore.
  await db.transaction(
    'rw',
    [
      db.nemesisCards,
      db.drillProgress,
      db.customSituations,
      db.customRepertoires,
      db.activityLog,
      db.reviewedGames,
      db.puzzleAttempts,
      db.replyCards,
      db.replyChoices,
    ],
    async () => {
      if (rows.nemesisCards) await db.nemesisCards.bulkPut(rows.nemesisCards as never[]);
      if (rows.drillProgress) await db.drillProgress.bulkPut(rows.drillProgress as never[]);
      if (rows.customSituations) await db.customSituations.bulkPut(rows.customSituations as never[]);
      if (rows.customRepertoires) await db.customRepertoires.bulkPut(rows.customRepertoires as never[]);
      if (rows.activityLog) await db.activityLog.bulkPut(rows.activityLog as never[]);
      if (rows.reviewedGames) await db.reviewedGames.bulkPut(rows.reviewedGames as never[]);
      if (rows.puzzleAttempts) await db.puzzleAttempts.bulkPut(rows.puzzleAttempts as never[]);
      if (rows.replyCards) await db.replyCards.bulkPut(rows.replyCards as never[]);
      if (rows.replyChoices) await db.replyChoices.bulkPut(rows.replyChoices as never[]);
    }
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidBackupRow(
  table:
    | 'nemesisCards'
    | 'drillProgress'
    | 'customSituations'
    | 'customRepertoires'
    | 'activityLog'
    | 'reviewedGames'
    | 'puzzleAttempts'
    | 'replyCards'
    | 'replyChoices',
  value: unknown
): value is Record<string, unknown> {
  if (!isRecord(value)) return false;

  switch (table) {
    case 'nemesisCards':
      return typeof value.id === 'string' && typeof value.fen === 'string' && isFiniteNumber(value.dueAt);
    case 'drillProgress':
      return typeof value.drillId === 'string' && Array.isArray(value.completedTiers) && isFiniteNumber(value.attempts);
    case 'customSituations':
      return typeof value.id === 'string' && typeof value.fen === 'string' && typeof value.title === 'string';
    case 'customRepertoires':
      return typeof value.id === 'string' && Array.isArray(value.lines);
    case 'activityLog':
      return typeof value.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.dateKey) && isFiniteNumber(value.drillsCompleted);
    case 'reviewedGames':
      return typeof value.id === 'string' && typeof value.pgn === 'string' && Array.isArray(value.moves);
    case 'replyCards':
      return typeof value.id === 'string' && isFiniteNumber(value.box) && isFiniteNumber(value.due) && isFiniteNumber(value.seen);
    case 'replyChoices':
      return typeof value.id === 'string' && typeof value.uci === 'string';
    case 'puzzleAttempts':
      return typeof value.puzzleId === 'string' &&
        isFiniteNumber(value.puzzleRating) &&
        Array.isArray(value.themes) &&
        value.themes.every((theme) => typeof theme === 'string') &&
        typeof value.solved === 'boolean' &&
        isFiniteNumber(value.ms) &&
        (value.mode === 'train' || value.mode === 'rush') &&
        isFiniteNumber(value.ratingAfter) &&
        isFiniteNumber(value.at) &&
        (value.id === undefined || isFiniteNumber(value.id));
  }
}

const isDesktopApp = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Asks the browser not to evict this site's data (Safari/Chrome may clear it when storage is tight). */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (isDesktopApp() || !navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

/**
 * Requests persistence once, the first time something is saved (a user action), so a browser
 * permission prompt never appears on page load.
 */
export function requestPersistenceOnce(): void {
  try {
    if (isDesktopApp() || localStorage.getItem('kf-persist-asked')) return;
    localStorage.setItem('kf-persist-asked', '1');
  } catch {
    return;
  }
  void requestPersistentStorage();
}

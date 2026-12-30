import { readReview } from '../features/review/gameResult';
import Dexie, { type EntityTable } from 'dexie';
import type { Chess } from 'chess.js';
import { relearnTomorrow, scheduleNextReview, type ReviewGrade } from '../analysis/spacedRepetition';
import { clearEvalCache } from './evalCache';
import { exportLocalProgress, importLocalProgress } from './localProgress';
import { mergeByKey, mergeCard, mergeDay, mergeDrill, mergeGame, mergeReplyCard, newAttempts, positionKey } from './mergeBackup';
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
    this.reviewedGames.hook('reading', readReview);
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
  await db.transaction('rw', db.activityLog, async () => {
    const existing = await db.activityLog.get(key);
    await db.activityLog.put({
      dateKey: key,
      drillsCompleted: (existing?.drillsCompleted ?? 0) + increment,
      visionBestCoord: existing?.visionBestCoord,
      visionBestSquare: existing?.visionBestSquare,
      visionBestSniper: existing?.visionBestSniper,
      tacticsBestSurvival: existing?.tacticsBestSurvival,
    });
  });
}

export async function recordVisionScore(
  mode: 'coord' | 'square' | 'sniper',
  score: number
): Promise<void> {
  const key = getTodayDateKey();
  await db.transaction('rw', db.activityLog, async () => {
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
      tacticsBestSurvival: existing?.tacticsBestSurvival,
    };
    await db.activityLog.put(next);
  });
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
  await db.transaction('rw', db.activityLog, async () => {
    const existing = await db.activityLog.get(key);
    await db.activityLog.put({
      dateKey: key,
      drillsCompleted: (existing?.drillsCompleted ?? 0) + 1,
      visionBestCoord: existing?.visionBestCoord,
      visionBestSquare: existing?.visionBestSquare,
      visionBestSniper: existing?.visionBestSniper,
      tacticsBestSurvival: Math.max(existing?.tacticsBestSurvival ?? 0, score),
    });
  });
}

export interface MistakeParams {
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
}

function newCard(params: MistakeParams, now: number): NemesisCard {
  return {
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
}

/** Saves a mistake for review. Making the same mistake again counts as forgetting it. */
export async function addNemesisMistake(params: MistakeParams): Promise<NemesisCard> {
  const key = positionKey(params.fen);
  return db.transaction('rw', db.nemesisCards, async () => {
    const existing = await db.nemesisCards.toArray();
    const match = existing.find((c) => positionKey(c.fen) === key);
    const now = Date.now();
    const card: NemesisCard = match
      ? {
          ...match,
          ...scheduleNextReview(match, 'again', now),
          yourBadMoveSan: params.yourBadMoveSan,
          yourBadMoveUci: params.yourBadMoveUci ?? match.yourBadMoveUci,
          bestPv: params.bestPv ?? match.bestPv,
          replyPv: params.replyPv ?? match.replyPv,
          why: params.why ?? match.why,
          tags: params.tags ?? match.tags,
          winProbDrop: Math.max(match.winProbDrop, Math.round(params.winProbDrop)),
          dueAt: now,
        }
      : newCard(params, now);
    await db.nemesisCards.put(card);
    return card;
  });
}

/**
 * Saves mistakes found by a game review. Positions already in the deck keep their schedule, so
 * re-analysing the same game never resets progress. Returns how many were new.
 */
export async function addReviewMistakes(list: MistakeParams[]): Promise<number> {
  return db.transaction('rw', db.nemesisCards, async () => {
    const seen = new Set((await db.nemesisCards.toArray()).map((c) => positionKey(c.fen)));
    let added = 0;
    for (const params of list) {
      const key = positionKey(params.fen);
      if (seen.has(key)) continue;
      seen.add(key);
      await db.nemesisCards.put(newCard(params, Date.now()));
      added++;
    }
    return added;
  });
}

/** Schedules the saved mistake for this position, if there is one. */
export async function gradeMistake(fen: string, grade: ReviewGrade): Promise<void> {
  const key = positionKey(fen);
  const now = Date.now();
  await db.transaction('rw', db.nemesisCards, async () => {
    const card = (await db.nemesisCards.toArray()).find((c) => positionKey(c.fen) === key);
    if (card) {
      await db.nemesisCards.put({
        ...card,
        ...scheduleNextReview(card, grade, now),
        firstTrainedAt: card.firstTrainedAt ?? now,
        lastTrainedAt: now,
      });
    }
  });
}

/**
 * Records a try from today's session on the saved mistake for this position. A card that is not due keeps
 * its date: solving it early proves nothing. Returns the new date, or null when nothing was changed.
 */
export async function gradeDueMistake(fen: string, solved: boolean, now = Date.now()): Promise<number | null> {
  const key = positionKey(fen);
  return db.transaction('rw', db.nemesisCards, async () => {
    const card = (await db.nemesisCards.where('dueAt').belowOrEqual(now).toArray()).find((c) => positionKey(c.fen) === key);
    if (!card) return null;
    const next = solved ? scheduleNextReview(card, 'good', now) : relearnTomorrow(card, now);
    await db.nemesisCards.put({ ...card, ...next, firstTrainedAt: card.firstTrainedAt ?? now, lastTrainedAt: now });
    return next.dueAt;
  });
}

export async function recordDrillAttempt(params: {
  drillId: string;
  module: 'basics' | 'situations' | 'pawn-races' | 'openings' | 'tactics' | 'middlegame';
  solved: boolean;
  tier?: 1 | 2 | 3 | 4;
  accuracy?: number;
}): Promise<DrillProgress> {
  const next = await db.transaction('rw', db.drillProgress, async () => {
    const existing = await db.drillProgress.get(params.drillId);
    const completedTiers = new Set<1 | 2 | 3 | 4>(existing?.completedTiers ?? []);
    if (params.solved && params.tier) {
      completedTiers.add(params.tier);
    }

    const now = Date.now();
    const row: DrillProgress = {
      drillId: params.drillId,
      module: params.module,
      completedTiers: Array.from(completedTiers).sort(),
      attempts: (existing?.attempts ?? 0) + 1,
      solves: (existing?.solves ?? 0) + (params.solved ? 1 : 0),
      bestAccuracy:
        params.accuracy !== undefined
          ? Math.max(existing?.bestAccuracy ?? 0, params.accuracy)
          : existing?.bestAccuracy,
      firstPlayedAt: existing?.firstPlayedAt ?? existing?.lastPlayedAt ?? now,
      lastPlayedAt: now,
      dueAt: existing?.dueAt,
      intervalDays: existing?.intervalDays,
      easeFactor: existing?.easeFactor,
      reps: existing?.reps,
    };

    await db.drillProgress.put(row);
    return row;
  });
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
      // Older readers reject backups containing a review with result 'unknown'.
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
      localProgress: exportLocalProgress(),
    }
  );
}

const MAX_BACKUP_ROWS = 250_000;

/** Restores a backup by merging it into this device's data. Existing progress is never reduced. */
export async function importAllData(jsonText: string): Promise<void> {
  ChessRules ??= (await import('chess.js')).Chess;
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('That file is not a KnightForge backup. Nothing was changed.');
  }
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
    if (!Array.isArray(value) || value.length > MAX_BACKUP_ROWS) {
      throw new Error(`Backup contains invalid or oversized ${key} data.`);
    }
    const cleanRows: Record<string, unknown>[] = [];
    for (const item of value) {
      if (!isValidBackupRow(key, item)) {
        throw new Error(`Backup contains invalid ${key} data.`);
      }
      cleanRows.push(stripDangerousKeys(item));
    }
    rows[key] = cleanRows;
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
      if (rows.nemesisCards) {
        const local = await db.nemesisCards.toArray();
        await db.nemesisCards.bulkPut(
          mergeByKey(
            local,
            // Defaults cover cards from early backups that lack scheduling fields.
            rows.nemesisCards.map(
              (c) => ({ intervalDays: 0, easeFactor: 2.5, reps: 0, lapses: 0, winProbDrop: 0, ...c }) as unknown as NemesisCard
            ),
            (c) => positionKey(c.fen),
            mergeCard
          )
        );
      }
      if (rows.drillProgress) {
        const local = await db.drillProgress.toArray();
        await db.drillProgress.bulkPut(
          mergeByKey(local, rows.drillProgress as unknown as DrillProgress[], (d) => d.drillId, mergeDrill)
        );
      }
      if (rows.customSituations) {
        const local = await db.customSituations.toArray();
        await db.customSituations.bulkPut(
          mergeByKey(local, rows.customSituations as unknown as SituationDrill[], (d) => d.id, (mine) => mine)
        );
      }
      if (rows.customRepertoires) {
        const local = await db.customRepertoires.toArray();
        await db.customRepertoires.bulkPut(
          mergeByKey(local, rows.customRepertoires as unknown as OpeningRepertoire[], (r) => r.id, (mine) => mine)
        );
      }
      if (rows.activityLog) {
        const local = await db.activityLog.toArray();
        await db.activityLog.bulkPut(
          mergeByKey(local, rows.activityLog as unknown as ActivityDay[], (d) => d.dateKey, mergeDay)
        );
      }
      if (rows.reviewedGames) {
        const local = await db.reviewedGames.toCollection().raw().toArray();
        await db.reviewedGames.bulkPut(
          mergeByKey(local, rows.reviewedGames as unknown as ReviewedGame[], (g) => g.id, mergeGame)
        );
      }
      if (rows.puzzleAttempts) {
        const local = await db.puzzleAttempts.toArray();
        await db.puzzleAttempts.bulkAdd(newAttempts(local, rows.puzzleAttempts as unknown as PuzzleAttempt[]));
      }
      if (rows.replyCards) {
        const local = await db.replyCards.toArray();
        await db.replyCards.bulkPut(
          mergeByKey(local, rows.replyCards as unknown as ReplyCardRow[], (c) => c.id, mergeReplyCard)
        );
      }
      if (rows.replyChoices) {
        const local = await db.replyChoices.toArray();
        await db.replyChoices.bulkPut(
          mergeByKey(local, rows.replyChoices as unknown as ReplyChoiceRow[], (c) => c.id, (mine) => mine)
        );
      }
    }
  );
  importLocalProgress(parsed.localProgress);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Loaded when a backup is imported: nothing else here needs chess rules. */
let ChessRules: typeof Chess | null = null;

function isValidFen(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128 || /[\r\n]/.test(value)) {
    return false;
  }
  try {
    if (!ChessRules) throw new Error('chess.js is not loaded');
    new ChessRules(value);
    return true;
  } catch {
    return false;
  }
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function stripDangerousKeys<T>(input: T): T {
  if (Array.isArray(input)) {
    return input.map((item) => stripDangerousKeys(item)) as unknown as T;
  }
  if (isRecord(input)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = stripDangerousKeys(v);
    }
    return out as T;
  }
  return input;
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
      return (
        typeof value.id === 'string' &&
        isValidFen(value.fen) &&
        (value.playerColor === 'w' || value.playerColor === 'b') &&
        typeof value.bestMoveUci === 'string' &&
        typeof value.bestMoveSan === 'string' &&
        typeof value.yourBadMoveSan === 'string' &&
        isFiniteNumber(value.dueAt)
      );
    case 'drillProgress':
      return typeof value.drillId === 'string' && Array.isArray(value.completedTiers) && isFiniteNumber(value.attempts);
    case 'customSituations':
      return (
        typeof value.id === 'string' &&
        isValidFen(value.fen) &&
        typeof value.title === 'string' &&
        (value.playerColor === 'w' || value.playerColor === 'b') &&
        Array.isArray(value.planPoints) &&
        value.planPoints.every((pt) => typeof pt === 'string')
      );
    case 'customRepertoires':
      return typeof value.id === 'string' && Array.isArray(value.lines);
    case 'activityLog':
      return typeof value.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.dateKey) && isFiniteNumber(value.drillsCompleted);
    case 'reviewedGames':
      return (
        typeof value.id === 'string' &&
        typeof value.pgn === 'string' &&
        value.pgn.length <= 150_000 &&
        (value.userColor === 'w' || value.userColor === 'b') &&
        (value.result === 'win' || value.result === 'loss' || value.result === 'draw' || value.result === 'unknown') &&
        isFiniteNumber(value.playedAt) &&
        isFiniteNumber(value.depth) &&
        Array.isArray(value.moves) &&
        value.moves.length <= 600 &&
        value.moves.every(
          (m) =>
            isRecord(m) &&
            isFiniteNumber(m.ply) &&
            typeof m.san === 'string' &&
            typeof m.uci === 'string' &&
            typeof m.fenBefore === 'string' &&
            typeof m.fenAfter === 'string' &&
            (m.color === 'w' || m.color === 'b')
        )
      );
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
        (value.freshSolved === undefined || typeof value.freshSolved === 'boolean') &&
        (value.mode === 'train' || value.mode === 'rush') &&
        isFiniteNumber(value.ratingAfter) &&
        isFiniteNumber(value.at) &&
        (value.id === undefined || isFiniteNumber(value.id));
  }
}

/** Wipes all IndexedDB tables and KnightForge localStorage keys on this device. */
export async function clearAllLocalData(): Promise<void> {
  await Promise.all([...db.tables.map((t) => t.clear()), clearEvalCache()]);
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('kf-')) toRemove.push(k);
    }
    for (const k of toRemove) localStorage.removeItem(k);
  } catch {
    /* ignore storage blocked errors */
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

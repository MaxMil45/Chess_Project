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

export async function computeCurrentStreak(): Promise<number> {
  const rows = await db.activityLog.toArray();
  const activeDates = new Set(
    rows.filter((r) => r.drillsCompleted > 0).map((r) => r.dateKey)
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
  module: 'situations' | 'pawn-races' | 'openings' | 'tactics';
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
  const [nemesisCards, drillProgress, customSituations, customRepertoires, activityLog, reviewedGames] =
    await Promise.all([
      db.nemesisCards.toArray(),
      db.drillProgress.toArray(),
      db.customSituations.toArray(),
      db.customRepertoires.toArray(),
      db.activityLog.toArray(),
      db.reviewedGames.toArray(),
    ]);
  return JSON.stringify(
    {
      version: 3,
      exportedAt: new Date().toISOString(),
      nemesisCards,
      drillProgress,
      customSituations,
      customRepertoires,
      activityLog,
      reviewedGames,
    },
    null,
    2
  );
}

export async function importAllData(jsonText: string): Promise<void> {
  const parsed = JSON.parse(jsonText);
  if (Array.isArray(parsed.nemesisCards)) {
    await db.nemesisCards.bulkPut(parsed.nemesisCards);
  }
  if (Array.isArray(parsed.drillProgress)) {
    await db.drillProgress.bulkPut(parsed.drillProgress);
  }
  if (Array.isArray(parsed.customSituations)) {
    await db.customSituations.bulkPut(parsed.customSituations);
  }
  if (Array.isArray(parsed.customRepertoires)) {
    await db.customRepertoires.bulkPut(parsed.customRepertoires);
  }
  if (Array.isArray(parsed.activityLog)) {
    await db.activityLog.bulkPut(parsed.activityLog);
  }
  if (Array.isArray(parsed.reviewedGames)) {
    await db.reviewedGames.bulkPut(parsed.reviewedGames);
  }
}

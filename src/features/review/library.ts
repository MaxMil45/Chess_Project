import type { AnalyzedMove, Color, ReviewedGame } from '../../types/chess';
import { db, requestPersistenceOnce } from '../../db/database';
import { ANALYSIS_VERSION } from '../../engine/moveClassifier';
import { analyzeGame, describeOpening, parseGame, type GameMeta } from './analyzeGame';
import type { ImportedGame } from './chesscom';

export function metaFromImported(g: ImportedGame): GameMeta {
  return {
    id: g.id,
    source: g.source ?? 'chesscom',
    url: g.url,
    pgn: g.pgn,
    userColor: g.userColor,
    white: g.white,
    black: g.black,
    whiteElo: g.whiteElo,
    blackElo: g.blackElo,
    result: g.result,
    timeClass: g.timeClass,
    playedAt: g.endTime,
    opening: g.opening,
    siteAccuracy: g.accuracy,
  };
}

export function metaFromSaved(g: ReviewedGame): GameMeta {
  return {
    id: g.id,
    source: g.source,
    url: g.url,
    pgn: g.pgn,
    userColor: g.userColor,
    white: g.white,
    black: g.black,
    whiteElo: g.whiteElo,
    blackElo: g.blackElo,
    result: g.result,
    timeClass: g.timeClass,
    playedAt: g.playedAt,
    opening: g.opening,
    siteAccuracy: g.siteAccuracy,
  };
}

/** Stores an analysed game in the library. */
export async function saveAnalysis(meta: GameMeta, depth: number, moves: AnalyzedMove[]): Promise<void> {
  const info = await describeOpening(moves);
  const row: ReviewedGame = {
    id: meta.id,
    source: meta.source,
    url: meta.url,
    pgn: meta.pgn,
    userColor: meta.userColor,
    white: meta.white,
    black: meta.black,
    whiteElo: meta.whiteElo,
    blackElo: meta.blackElo,
    result: meta.result,
    timeClass: meta.timeClass,
    playedAt: meta.playedAt,
    opening: meta.opening ?? info.name ?? undefined,
    siteAccuracy: meta.siteAccuracy,
    depth,
    analysisVersion: ANALYSIS_VERSION,
    analyzedAt: Date.now(),
    moves,
  };
  await db.reviewedGames.put(row);
  requestPersistenceOnce();
}

/** Analyses a game and saves it. Resolves false if it was cancelled or couldn't be read. */
export async function analyseAndSave(
  meta: GameMeta,
  depth: number,
  isCancelled: () => boolean
): Promise<boolean> {
  const parsed = parseGame(meta.pgn);
  if (typeof parsed === 'string') return false;
  const moves = await analyzeGame(parsed, {
    depth,
    baseSeconds: parsed.baseSeconds,
    isCancelled,
    onProgress: () => {},
  });
  if (!moves || isCancelled()) return false;
  await saveAnalysis(meta, depth, moves);
  return true;
}

export type { Color };

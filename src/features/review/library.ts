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

/**
 * Analyses several games and saves each one as soon as it is finished. Every engine starts on a game of
 * its own, which is the most efficient split; engines left without a game help with the remaining ones.
 * Unreadable games are skipped. Stops at the first error.
 */
export async function analyseAndSaveAll(
  metas: GameMeta[],
  depth: number,
  isCancelled: () => boolean,
  onDone: (finished: number) => void
): Promise<void> {
  let finished = 0;
  let failed = false;
  const stop = () => failed || isCancelled();
  await Promise.all(
    metas.map(async (meta, i) => {
      try {
        const parsed = parseGame(meta.pgn);
        if (typeof parsed !== 'string') {
          const moves = await analyzeGame(parsed, {
            depth,
            baseSeconds: parsed.baseSeconds,
            isCancelled: stop,
            onProgress: () => {},
            lanes: 1,
            priority: i,
          });
          if (!moves || stop()) return;
          await saveAnalysis(meta, depth, moves);
        }
        if (!stop()) onDone(++finished);
      } catch (error) {
        failed = true;
        throw error;
      }
    })
  );
}

export type { Color };

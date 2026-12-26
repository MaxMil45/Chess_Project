import type { AnalyzedMove, Color, ReviewedGame } from '../../types/chess';
import { db, requestPersistenceOnce } from '../../db/database';
import { ANALYSIS_VERSION } from '../../engine/moveClassifier';
import { analyzeGame, describeOpening, parseGame, type GameMeta } from './analyzeGame';
import type { ImportedGame } from './chesscom';

// Bump when previously saved coaching text needs to be regenerated.
const EXPLANATION_VERSION = 1;

export function reviewNotice(game: ReviewedGame): string | null {
  // Keep the shallow-grader warning for legacy games, but allow new Quick reviews.
  const legacyShallow = game.depth < 12 && game.explanationVersion == null;
  const grades = (game.analysisVersion ?? 1) < ANALYSIS_VERSION || legacyShallow;
  const version = game.explanationVersion;
  const explanations = !Number.isSafeInteger(version) || (version ?? 0) < EXPLANATION_VERSION;
  if (!grades && !explanations) return null;
  const subject = grades ? (explanations ? 'Move grades and explanations' : 'Move grades') : 'Explanations';
  return `${subject} may be out of date. Re-analyse to refresh this review.`;
}

export function reviewDepth(action: 'refresh' | 'reanalyse', selected: number, saved: ReviewedGame): number {
  return action === 'refresh' ? Math.max(selected, saved.depth) : selected;
}

function analysisFields(depth: number, moves: AnalyzedMove[]) {
  return {
    depth,
    moves,
    analyzedAt: Date.now(),
    analysisVersion: ANALYSIS_VERSION,
    explanationVersion: EXPLANATION_VERSION,
  };
}

// Update only the analysis fields. A cancelled scan must never replace a complete review.
export async function refreshAnalysis(
  saved: ReviewedGame,
  depth: number,
  moves: AnalyzedMove[],
  isCancelled: () => boolean
): Promise<ReviewedGame | undefined> {
  return db.transaction('rw', db.reviewedGames, async (tx) => {
    const current = await db.reviewedGames.get(saved.id);
    if (isCancelled()) return;
    if (!current || current.analyzedAt !== saved.analyzedAt) throw new Error('Saved review changed');
    const fields = analysisFields(depth, moves);
    await db.reviewedGames.update(saved.id, fields);
    if (isCancelled()) tx.abort();
    return { ...current, ...fields };
  });
}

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
    ...analysisFields(depth, moves),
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

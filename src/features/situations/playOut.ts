import { db } from '../../db/database';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { stockfishEngine } from '../../engine/stockfishController';
import type { Color, EvalScore, SituationDrill } from '../../types/chess';

type PlayOutGoal = Pick<SituationDrill, 'goal' | 'surviveMoves' | 'surviveWinPct'>;

/**
 * A fair goal for a position: win when clearly better (about +1.1 pawns), hold when roughly level,
 * otherwise survive without letting it get much worse than it already is.
 */
export function goalForScore(score: EvalScore | null, color: Color): PlayOutGoal {
  const pct = score ? evalToPlayerWinPercent(score, color) : 50;
  if (pct >= 60) return { goal: 'win' };
  // Situations counts a draw as held from 42% up, so anything lower needs the easier goal.
  if (pct >= 42) return { goal: 'draw' };
  return { goal: 'survive', surviveMoves: 15, surviveWinPct: Math.max(0, Math.min(25, Math.round(pct) - 5)) };
}

/** Saves a "Play it out" position with a goal that fits its evaluation. Returns the new drill's id. */
export async function createPlayOut(
  idPrefix: string,
  drill: Omit<SituationDrill, 'id' | 'category' | 'difficulty' | 'goal' | 'surviveMoves' | 'surviveWinPct'>,
  knownScore: EvalScore | null = null
): Promise<string> {
  const score =
    knownScore ??
    (await stockfishEngine
      .analyze({ fen: drill.fen, depth: 12, multipv: 1 })
      .then((r) => r.lines[0]?.score ?? null)
      .catch(() => null));
  const id = `${idPrefix}-${Date.now()}`;
  await db.customSituations.put({
    ...drill,
    ...goalForScore(score, drill.playerColor),
    id,
    category: 'Custom',
    difficulty: 2,
  });
  return id;
}

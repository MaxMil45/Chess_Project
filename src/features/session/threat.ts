/** "What can they take?": where the danger is, and whether it was already there before the player moved. */
import { Chess } from 'chess.js';
import { mateScoreOfLine } from '../../analysis/mistakeCoach';
import type { EngineLine } from '../../types/chess';
import { uciToSan } from '../../utils/chessHelpers';
import { lineTargets, other, type Search } from '../arcade/engine';
import type { Danger } from './plan';
import { outcomeOf, tellWin } from './outcome';

export interface Threat {
  /** 'before': their last move already threatened it. 'after': the player's move allowed it. */
  when: 'before' | 'after';
  fen: string;
  /** Any of these squares is right. */
  targets: string[];
  mate: boolean;
  /** Their piece that does it. */
  from: string;
  story: string;
}

/** The same position with the other side to move. Null when that would be illegal. */
export function passTurn(fen: string): string | null {
  const f = fen.split(' ');
  if (new Chess(fen).inCheck()) return null;
  f[1] = f[1] === 'w' ? 'b' : 'w';
  f[3] = '-';
  try {
    return new Chess(f.join(' ')).fen();
  } catch {
    return null;
  }
}

function threatIn(fen: string, pv: string[], when: Threat['when'], d: Danger): Threat | null {
  const o = outcomeOf(fen, pv);
  if (!o) return null;
  const line: EngineLine = { multipv: 1, depth: 0, score: mateScoreOfLine(fen, pv.slice(0, o.plies)) ?? { type: 'cp', value: 0 }, pv: pv.slice(0, o.plies), uciMove: pv[0] };
  const targets = lineTargets(fen, line, other(d.color));
  if (targets.length === 0) return null;
  return { when, fen, targets, mate: o.mate, from: pv[0].slice(0, 2), story: tellWin(fen, pv, 'they') };
}

export async function threatOf(d: Danger, search: Search, isCancelled: () => boolean): Promise<Threat | null> {
  const passed = passTurn(d.fen);
  if (passed) {
    const line = (await search(passed, 12, 1, isCancelled))?.[0];
    // The same move as in the game: the player could have seen it coming.
    if (line && line.uciMove === d.reply[0]) {
      const t = threatIn(passed, line.pv, 'before', d);
      if (t) return t;
    }
  }
  return threatIn(d.played.fenAfter, d.reply, 'after', d);
}

export function threatQuestion(d: Danger, t: Threat): string {
  const what = t.mate ? 'Tap what they are after.' : 'Tap a piece you are about to lose.';
  const last = d.lead.at(-1);
  return t.when === 'before' && last
    ? `They just played ${last.san}. ${what}`
    : `In the game you played ${uciToSan(d.fen, d.played.uci)}. Now it is their move. ${what}`;
}

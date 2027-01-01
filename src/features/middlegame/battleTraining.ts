import { Chess, type Move } from 'chess.js';
import type { EngineLine } from '../../types/chess';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { computeMaterialDiff, PIECE_NAME, tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { battles, danger, threat, warning, type Battle, type Mission } from './battles';
import { newInfluence } from './planDemo';

// A turn includes the bot's reply, except when the player's move ended the game.
export function rewindTurn(moves: Move[], color: Battle['color'], through = moves.length) {
  let i = Math.min(through, moves.length) - 1;
  while (i >= 0 && moves[i].color !== color) i--;
  if (i < 0) return null;
  return { kept: moves.slice(0, i), original: moves[i] };
}

export function assessChoice(move: Move, before: EngineLine, after: EngineLine) {
  const line = lesson(move, before, after);
  const best = move.lan === before.uciMove;
  const risky = !best && warning(before, after, move.color);
  const loss = evalToPlayerWinPercent(before.score, move.color) - evalToPlayerWinPercent(after.score, move.color);
  const label = best ? 'Best' : risky ? 'Risky' : loss <= 4 ? 'Sound' : 'Less accurate';
  const board = new Chess(move.after);
  const gain = newInfluence(move);
  const why = board.isCheckmate()
    ? 'Checkmate.'
    : board.isDraw()
      ? 'This ends in a draw.'
      : risky
        ? line.headline + '. ' + line.note
        : (gain?.text ?? (move.captured ? 'You take their ' + PIECE_NAME[move.captured] + '.' : line.note));
  return { move, label, why, line, risky };
}

export const levels = ['Guided', 'Assisted', 'Independent', 'Match'] as const;
export const skillNames = [
  'Planning',
  'Threat recognition',
  'Piece safety',
  'Tactical awareness',
  'Conversion',
] as const;
export type Run = {
  mission: Mission;
  clean: boolean;
  won: boolean;
  at: number;
  level: number;
  skills: (boolean | null)[];
  fen: string;
};
export const historyKey = 'kf-battle-history';
export function training(history: Run[], mission: Mission, fallback: Mission) {
  const recent = history.slice(-30);
  const skills = skillNames.map((name, i) => {
    const samples = recent.map((r) => r.skills[i]).filter((v) => typeof v === 'boolean');
    return { name, total: samples.length, hits: samples.filter(Boolean).length };
  });
  const focus: Mission[] = ['plan', 'safe', 'safe', 'safe', 'lead'];
  const weakest = skills
    .map(({ total, hits }, i) => ({ mission: focus[i], deficit: (total - hits) / (total + 1) }))
    .sort((a, b) => b.deficit - a.deficit)[0];
  let level = 0;
  for (const r of history.filter((r) => r.mission === mission)) {
    if (!r.won) level = Math.max(0, r.level - 1);
    else if (r.clean) level = Math.min(3, r.level + 1);
    else level = r.level;
  }
  return { skills, level, suggested: weakest.deficit ? weakest.mission : fallback };
}

export type Lesson = {
  move: Move;
  headline: string;
  line: Move[];
  note: string;
  better: string;
  lostMate: boolean;
  dropped: boolean;
};
export function lesson(move: Move, before: EngineLine, after: EngineLine): Lesson {
  const game = new Chess(move.after);
  const line: Move[] = [];
  for (const uci of after.pv.slice(0, 4)) {
    const step = tryMoveUci(game, uci);
    if (!step) break;
    line.push(step);
    if (game.isGameOver()) break;
  }
  const lostMate =
    before.score.type === 'mate' &&
    evalToPlayerWinPercent(before.score, move.color) === 100 &&
    after.score.type !== 'mate';
  const swing =
    (computeMaterialDiff(game.fen()).diff - computeMaterialDiff(move.before).diff) * (move.color === 'w' ? 1 : -1);
  const reply = line[0];
  const headline = lostMate
    ? 'You missed a mate'
    : after.score.type === 'mate' && evalToPlayerWinPercent(after.score, move.color) === 0
      ? 'They can force mate'
      : swing < 0
        ? 'This line costs ' + -swing + (swing === -1 ? ' point' : ' points')
        : 'Watch their reply';
  const note = reply ? describeNext(reply, false) : 'Try another move.';
  return { move, headline, line, note, better: before.uciMove, lostMate, dropped: swing <= -2 };
}

function describeNext(move: Move, own: boolean) {
  const piece = (own ? 'Your ' : 'Their ') + PIECE_NAME[move.piece];
  if (move.san.endsWith('#')) return piece + ' can deliver mate on ' + move.to + '.';
  if (move.captured)
    return piece + ' can take ' + (own ? 'their ' : 'your ') + PIECE_NAME[move.captured] + ' on ' + move.to + '.';
  return piece + ' can move to ' + move.to + (move.san.endsWith('+') ? ' with check.' : '.');
}

// The board shows the position before the arrow is played.
export function warningFrame(lesson: Lesson, step: number) {
  const shown = step === 0 ? lesson.move : lesson.line[step - 1];
  const next = lesson.line[step];
  if (!next) {
    const caption = shown.captured
      ? (shown.color === lesson.move.color ? 'You took their ' : 'They took your ') +
        PIECE_NAME[shown.captured] +
        ' on ' +
        shown.to +
        '.'
      : 'End of this line.';
    return { shown, caption, arrow: undefined };
  }
  const own = next.color === lesson.move.color;
  const uncovered =
    next.captured &&
    !own &&
    !new Chess(shown.before).attackers(next.to, next.color).includes(next.from) &&
    new Chess(shown.before).get(next.from)?.type === next.piece &&
    shown.to !== next.to;
  const caption = uncovered
    ? 'Moving the ' +
      PIECE_NAME[shown.piece] +
      ' exposes your ' +
      PIECE_NAME[next.captured!] +
      ' on ' +
      next.to +
      '.'
    : describeNext(next, own);
  return { shown, caption, arrow: next.lan };
}

type Search = (fen: string, depth: number, multipv: number) => Promise<EngineLine[]>;
// Walk legal engine continuations, then recheck the resulting position at greater depth.
export async function freshBattle(mission: Mission, seen: Set<string>, search: Search): Promise<Battle | null> {
  const variety = [
    'rn1q1rk1/1p2bppp/p2pbn2/4p3/4P3/1NN1BP2/PPPQ2PP/2KR1B1R b - - 4 10',
    'r1bq1rk1/ppp1npbp/3p1np1/3Pp3/2P1P3/2N2N2/PP2BPPP/R1BQ1RK1 w - - 1 9',
    'r1bq1rk1/pp1n1ppp/2n1p3/2bpP3/3N1P2/2N1B3/PPPQ2PP/2KR1B1R b - - 4 10',
  ].map((fen) => ({ fen }));
  const pool = mission === 'lead' ? battles.lead : [...battles.plan, ...battles.safe, ...variety];
  const recentTargets = new Set<string>();
  if (mission === 'safe')
    for (const fen of [...seen].slice(-5)) {
      try {
        const t = danger(new Chess(fen));
        if (t) recentTargets.add(t.attacker.type + t.piece.square);
      } catch {
        /* Ignore invalid positions from a backup. */
      }
    }
  let fallback: Battle | null = null;
  const offset = Math.floor(Math.random() * pool.length);
  for (let attempt = 0; attempt < 10; attempt++) {
    const seed = pool[(offset + attempt) % pool.length];
    const g = new Chess(seed.fen);
    const length = 2 + 2 * Math.floor(Math.random() * 3);
    for (let ply = 0; ply < length && !g.isGameOver(); ply++) {
      if (mission === 'safe' && ply === length - 1) {
        const attacks = g.moves({ verbose: true }).filter((m) => {
          if (m.captured || m.san.includes('+')) return false;
          const t = danger(new Chess(m.after));
          return t && t.piece.type !== 'p' && t.from === m.to;
        });
        if (attacks.length) {
          g.move(attacks[Math.floor(Math.random() * attacks.length)]);
          continue;
        }
      }
      const candidates = await search(g.fen(), 7, 5);
      const choices = candidates.filter(
        (l) =>
          evalToPlayerWinPercent(candidates[0].score, g.turn()) - evalToPlayerWinPercent(l.score, g.turn()) < 9,
      );
      const pick = choices[Math.floor(Math.random() * choices.length)];
      if (!pick || !tryMoveUci(g, pick.uciMove)) break;
    }
    const fen = g.fen();
    if (
      pool.some((b) => b.fen.split(' ')[0] === fen.split(' ')[0]) ||
      [...seen].some((f) => f.split(' ')[0] === fen.split(' ')[0]) ||
      g.inCheck() ||
      g.isGameOver() ||
      g.history().length !== length
    )
      continue;
    const last = g.history({ verbose: true }).at(-1)!;
    const target = danger(g, new Chess(last.before));
    if (mission === 'safe' && (!target || target.piece.type === 'p')) continue;
    const lines = await search(fen, 11, 4);
    const best = lines[0];
    if (!best || best.score.type !== 'cp') continue;
    const pct = evalToPlayerWinPercent(best.score, g.turn());
    if (mission === 'lead' ? pct < 71 || pct > 96 : pct < 42 || pct > 61) continue;
    const plans = lines.map((l) => tryMoveUci(new Chess(fen), l.uciMove));
    const plan = plans.find(
      (m, i) =>
        m &&
        'nbr'.includes(m.piece) &&
        !m.captured &&
        !(m.piece === 'n' && /^[ah]|[18]$/.test(m.to)) &&
        pct - evalToPlayerWinPercent(lines[i].score, g.turn()) < 4,
    );
    if (mission === 'plan' && !plan) continue;
    const focus = mission === 'plan' ? plan!.from : mission === 'safe' ? target!.piece.square : plans[0]!.from;
    const why =
      mission === 'plan'
        ? 'Find a useful square for the ' +
          PIECE_NAME[plan!.piece] +
          ' on ' +
          focus +
          '. Check their best reply first.'
        : mission === 'safe'
          ? threat(last)
          : threat(last) || 'You have the advantage. Compare threats before offering a trade.';
    const candidate = {
      idea: '',
      trap: '',
      id: 'fresh-' + fen,
      fen,
      focus,
      color: g.turn(),
      last: last.san,
      why,
      example: mission === 'plan' && plan ? [plan.lan, ...lines[plans.indexOf(plan)].pv.slice(1, 3)] : undefined,
    };
    if (mission !== 'safe' || !target || !recentTargets.has(target.attacker.type + target.piece.square))
      return candidate;
    fallback = candidate;
  }
  return fallback;
}

export function alternative(l: Lesson) {
  return 'Compare ' + uciToSan(l.move.before, l.better) + ' with ' + l.move.san + '.';
}

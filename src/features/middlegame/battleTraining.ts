import { Chess, type Move } from 'chess.js';
import type { EngineLine } from '../../types/chess';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { computeMaterialDiff, PIECE_NAME, tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { battles, danger, explain, threat, type Battle, type Mission } from './battles';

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
  reply: string;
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
  const loss = Math.round(
    evalToPlayerWinPercent(before.score, move.color) - evalToPlayerWinPercent(after.score, move.color),
  );
  const undefended = reply?.captured && !new Chess(move.after).isAttacked(reply.to, move.color);
  const reason = lostMate
    ? 'You had a forced mate. Look for checks before taking material.'
    : after.score.type === 'mate'
      ? 'They can force mate. Look for the first check.'
      : undefended
        ? 'Your ' + PIECE_NAME[reply.captured!] + ' on ' + reply.to + ' has no defender.'
        : reply
          ? threat(reply)
          : '';
  const note = [
    reason,
    explain(move.after, after.uciMove),
    swing < 0
      ? 'In this line you finish ' + -swing + ' material points worse off than before your move.'
      : loss > 0
        ? 'Estimated winning chances fall by ' + loss + ' percentage points.'
        : 'Compare the two continuations.',
  ].join(' ');
  return { move, reply: after.uciMove, line, note, better: before.uciMove, lostMate, dropped: swing <= -2 };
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

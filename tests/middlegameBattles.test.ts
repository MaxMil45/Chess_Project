import { describe, expect, it, vi } from 'vitest';
import { Chess } from 'chess.js';
import { planFrames } from '../src/features/middlegame/planDemo';
import { importLocalProgress } from '../src/db/localProgress';
import { freshBattle, training, lesson, type Run } from '../src/features/middlegame/battleTraining';
import {
  activePiece,
  battles,
  explain,
  nextBattle,
  recommend,
  result,
  threat,
  warning,
} from '../src/features/middlegame/battles';
import { computeMaterialDiff } from '../src/utils/chessHelpers';
import type { EngineLine } from '../src/types/chess';

const line = (value: number): EngineLine => ({
  score: { type: 'cp', value },
  pv: [],
  depth: 11,
  multipv: 1,
  uciMove: '',
});

describe('middlegame battles', () => {
  it('shows legal plan examples and real control lines without changing the starting board', () => {
    for (const battle of battles.plan) {
      const frames = planFrames(battle);
      expect(frames[0].fen).toBe(battle.fen);
      expect(frames.length).toBeGreaterThanOrEqual(4);
      for (const frame of frames) {
        const board = new Chess(frame.fen);
        for (const arrow of frame.arrows.filter((a) => a.color === '#38bdf8')) {
          expect(board.attackers(arrow.to, board.get(arrow.from)!.color), battle.id + ' ' + frame.title).toContain(
            arrow.from,
          );
        }
      }
    }
  });

  it('frees d2 before moving the Spanish knight and shows the Italian recapture', () => {
    expect(
      planFrames(battles.plan[2])
        .slice(1)
        .map((f) => f.move?.lan),
    ).toEqual(['d2d4', 'd8c7', 'b1d2']);
    expect(planFrames(battles.plan[0]).at(-1)?.move?.lan).toBe('d2f3');
  });
  it('starts from playable positions with the intended material and threats', () => {
    for (const [mission, list] of Object.entries(battles)) {
      for (const b of list) {
        const game = new Chess(b.fen);
        expect(game.isGameOver()).toBe(false);
        expect(game.get(b.focus)?.color).toBe(b.color);
        if (mission !== 'lead') expect(computeMaterialDiff(b.fen).diff).toBe(0);
        if (mission === 'safe') expect(game.isAttacked(b.focus, b.color === 'w' ? 'b' : 'w')).toBe(true);
      }
    }
  });

  it('cycles through fresh positions before repeating and favours unplayed battles', () => {
    let current = nextBattle('plan', {});
    const seen = new Set<string>();
    for (let i = 0; i < battles.plan.length; i++) {
      seen.add(current.id);
      current = nextBattle('plan', {}, current.id);
    }
    expect(seen.size).toBe(battles.plan.length);
    expect(nextBattle('plan', { [current.id]: { lastPracticedAt: 10, cleared: true } }).id).not.toBe(current.id);
  });

  it('uses recurring mistakes to recommend a mission', () => {
    expect(recommend([])).toBe('plan');
    expect(recommend([{ tags: ['hung-piece'] }, { tags: ['hung-piece'] }])).toBe('safe');
    expect(recommend(Array(2).fill({ winProbBefore: 83, winProbDrop: 25 }))).toBe('lead');
  });

  it('flags costly moves on both sides, including from a winning position', () => {
    expect(warning(line(0), line(-180), 'w')).toBe(true);
    expect(warning(line(0), line(-180), 'b')).toBe(false);
    expect(warning(line(-850), line(-560), 'b')).toBe(true);
    expect(warning(line(0), line(-30), 'w')).toBe(false);
  });

  it('names the threat and explains the punishment from the correct board', () => {
    const game = new Chess();
    game.move('e4');
    expect(threat(game.move('d5'))).toContain('pawn on e4');
    expect(explain(game.fen(), 'e4d5')).toContain('takes the pawn on d5');
  });

  it('requires development, a playable position or a preserved advantage as appropriate', () => {
    const b = battles.plan[0];
    const game = new Chess(b.fen);
    expect(result(game, b, 'plan', 60, false)).toBe('Piece still inactive');
    expect(result(game, b, 'plan', 60, true)).toBe('Mission complete');
    expect(result(game, b, 'safe', 20, false)).toBe('Position in danger');
    expect(result(game, b, 'lead', 60, false)).toBe('Lead slipped away');
    expect(result(game, b, 'lead', 75, false)).toBe('Mission complete');
  });

  it('sees the discovered queen attack before the direct knight attack', () => {
    const game = new Chess();
    for (const san of 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5 Bd2 e6'.split(' ')) game.move(san);
    expect(threat(game.move('Nd5'))).toContain('queen on a5');
  });

  it('checks development at the end and ignores a round trip or a rim knight', () => {
    const b = battles.plan[0];
    const game = new Chess(b.fen);
    expect(activePiece(b, [game.move('Na3')])).toBe(false);
    game.undo();
    const a = game.move('Nbd2');
    expect(activePiece(b, [a])).toBe(true);
    expect(activePiece(b, [a, game.move('h6'), game.move('Nb1')])).toBe(false);
  });

  it('flags missed mates even when still ahead on either side', () => {
    for (const sign of [-1, 1])
      expect(
        warning(
          { ...line(0), score: { type: 'mate', value: sign * 2 } },
          line(sign * 600),
          sign === 1 ? 'w' : 'b',
        ),
      ).toBe(true);
  });

  it('explains a dropped queen from the reply and replays a legal line', () => {
    const game = new Chess(battles.safe[2].fen);
    const move = game.move('exd5');
    const note = lesson(move, { ...line(0), uciMove: 'a5d8' }, { ...line(700), uciMove: 'd2a5', pv: ['d2a5'] });
    expect(note.dropped).toBe(true);
    expect(note.line[0].san).toBe('Bxa5');
    expect(note.note).toContain('queen');
  });

  it('recommends a weak skill and adapts assistance per mission', () => {
    const run: Run = {
      mission: 'safe',
      won: true,
      clean: true,
      at: 1,
      level: 0,
      fen: '',
      skills: [null, true, true, true, null],
    };
    expect(training([run], 'safe', 'plan').level).toBe(1);
    expect(training([run], 'lead', 'plan').level).toBe(0);
    const state = training(
      [run, { ...run, won: false, clean: false, level: 1, skills: [null, false, false, false, null] }],
      'safe',
      'plan',
    );
    expect(state.level).toBe(0);
    expect(state.suggested).toBe('safe');
  });

  it('keeps clears across devices and prioritises an uncleared battle', () => {
    const key = 'kf-middlegame-battles';
    localStorage.setItem(key, JSON.stringify({ italian: { lastPracticedAt: 1, cleared: true } }));
    importLocalProgress({ [key]: JSON.stringify({ italian: { lastPracticedAt: 2, cleared: false } }) });
    expect(JSON.parse(localStorage.getItem(key)!).italian).toEqual({ cleared: true, lastPracticedAt: 2 });
    const progress = Object.fromEntries(
      battles.plan.map((b, i) => [b.id, { lastPracticedAt: i, cleared: i !== 3 }]),
    );
    expect(nextBattle('plan', progress).id).toBe('london');
  });

  it('generates legal variations and rejects positions outside the mission range', async () => {
    const search = async (fen: string, depth: number) => {
      const g = new Chess(fen);
      const moves = g.moves({ verbose: true }).filter((m) => !m.captured && !m.san.includes('+'));
      return (depth === 7 ? moves.slice(0, 1) : moves).map((m) => ({ ...line(0), uciMove: m.lan }));
    };
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      const position = await freshBattle('plan', new Set(), search);
      expect(position?.id.startsWith('fresh-')).toBe(true);
      expect(planFrames(position!)[1].move?.from).toBe(position!.focus);
      expect(new Chess(position!.fen).get(position!.focus)?.color).toBe(position!.color);
      expect(await freshBattle('lead', new Set(), search)).toBeNull();
    } finally {
      random.mockRestore();
    }
  });

  it('handles early mates and draws before mission scoring', () => {
    const game = new Chess();
    for (const san of ['f3', 'e5', 'g4', 'Qh4#']) game.move(san);
    expect(result(game, battles.plan[0], 'plan', 80, true)).toBe('Checkmated');
    expect(result(game, battles.plan[1], 'plan', 0, false)).toBe('Mate delivered');
    const draw = new Chess('7k/8/8/8/8/8/8/K7 w - - 0 1');
    expect(result(draw, battles.lead[0], 'lead', 75, true)).toBe('Draw');
  });
});

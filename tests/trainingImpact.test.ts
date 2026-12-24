import { describe, expect, it } from 'vitest';
import type {
  AnalyzedMove,
  DrillProgress,
  GamePhase,
  MistakeTag,
  NemesisCard,
  PuzzleAttempt,
  ReviewedGame,
} from '../src/types/chess';
import {
  cardTrainedAt,
  evaluateTrainingImpact,
  MIN_GAMES_PER_SIDE,
  MIN_OPPORTUNITIES_PER_SIDE,
  type TrainingImpactInput,
} from '../src/features/review/trainingImpact';

const DAY_MS = 24 * 60 * 60 * 1000;
const BASE_TIME = Date.UTC(2026, 5, 1, 12, 0, 0);

function makeMove(
  ply: number,
  opts: {
    color?: 'w' | 'b';
    classification?: AnalyzedMove['classification'];
    phase?: GamePhase;
    tags?: MistakeTag[];
    clockSec?: number;
  } = {}
): AnalyzedMove {
  return {
    ply,
    san: 'Nf3',
    uci: 'g1f3',
    fenBefore: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    fenAfter: 'rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1',
    color: opts.color ?? 'w',
    classification: opts.classification ?? 'good',
    phase: opts.phase ?? 'middlegame',
    tags: opts.tags,
    clockSec: opts.clockSec,
  };
}

function makeGame(opts: {
  id: string;
  playedAt: number;
  nonBookMoves?: number;
  bookMoves?: number;
  mistakeTags?: MistakeTag[];
  endgameMoves?: number;
  endgameErrors?: number;
  clockSec?: number;
  timeClass?: string;
}): ReviewedGame {
  const moves: AnalyzedMove[] = [];
  let ply = 1;
  const book = opts.bookMoves ?? 0;
  for (let i = 0; i < book; i++) {
    moves.push(makeMove(ply, { color: 'w', classification: 'book', phase: 'opening', clockSec: opts.clockSec }));
    ply += 2;
  }

  const totalNonBook = opts.nonBookMoves ?? 20;
  const tags = opts.mistakeTags ?? [];
  for (let i = 0; i < totalNonBook; i++) {
    const tag = tags[i];
    moves.push(
      makeMove(ply, {
        color: 'w',
        classification: tag ? 'blunder' : 'good',
        phase: 'middlegame',
        tags: tag ? [tag] : undefined,
        clockSec: opts.clockSec,
      })
    );
    ply += 2;
  }

  const endMoves = opts.endgameMoves ?? 0;
  const endErrors = opts.endgameErrors ?? 0;
  for (let i = 0; i < endMoves; i++) {
    moves.push(
      makeMove(ply, {
        color: 'w',
        classification: i < endErrors ? 'mistake' : 'good',
        phase: 'endgame',
        clockSec: opts.clockSec,
      })
    );
    ply += 2;
  }

  // Add one opponent move with a blunder tag to prove opponent moves are never counted.
  moves.push(
    makeMove(2, {
      color: 'b',
      classification: 'blunder',
      phase: 'middlegame',
      tags: ['hung-piece'],
      clockSec: opts.clockSec,
    })
  );

  return {
    id: opts.id,
    source: 'chesscom',
    pgn: '1. e4 e5',
    userColor: 'w',
    white: 'PlayerA',
    black: 'PlayerB',
    result: 'win',
    timeClass: opts.timeClass ?? 'rapid',
    playedAt: opts.playedAt,
    depth: 12,
    analyzedAt: opts.playedAt + 1000,
    moves,
  };
}

function makeCard(over: Partial<NemesisCard> = {}): NemesisCard {
  const created = BASE_TIME - 5 * DAY_MS;
  return {
    id: 'nem-1',
    fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
    playerColor: 'w',
    bestMoveUci: 'g1f3',
    bestMoveSan: 'Nf3',
    yourBadMoveSan: 'Qh5',
    winProbDrop: 25,
    tags: ['hung-piece'],
    sourceModule: 'review',
    sourceTitle: 'vs Opponent • move 12',
    createdAt: created,
    firstTrainedAt: BASE_TIME,
    lastTrainedAt: BASE_TIME,
    dueAt: BASE_TIME + DAY_MS,
    intervalDays: 1,
    easeFactor: 2.5,
    reps: 1,
    lapses: 0,
    ...over,
  };
}

function makePuzzle(at: number, themes: string[]): PuzzleAttempt {
  return {
    puzzleId: `p-${at}`,
    puzzleRating: 1300,
    themes,
    solved: true,
    ms: 4000,
    mode: 'train',
    ratingAfter: 1310,
    at,
  };
}

describe('evaluateTrainingImpact', () => {
  it('handles empty data cleanly', () => {
    const report = evaluateTrainingImpact({
      games: [],
      nemesisCards: [],
      puzzleAttempts: [],
      drillProgress: [],
    });
    expect(report).toEqual({
      areas: [],
      totalAnalysedGames: 0,
      anyMixedTimeControls: false,
    });
  });

  it('ignores saved My Mistakes cards that were never practised', () => {
    const unpractised = makeCard({
      reps: 0,
      lapses: 0,
      firstTrainedAt: undefined,
      lastTrainedAt: undefined,
      dueAt: BASE_TIME,
      intervalDays: 0,
    });
    expect(cardTrainedAt(unpractised)).toBeNull();

    const games = [
      makeGame({ id: 'g1', playedAt: BASE_TIME - DAY_MS, mistakeTags: ['hung-piece'] }),
      makeGame({ id: 'g2', playedAt: BASE_TIME + DAY_MS }),
    ];
    const report = evaluateTrainingImpact({
      games,
      nemesisCards: [unpractised],
      puzzleAttempts: [],
      drillProgress: [],
    });
    expect(report.areas).toHaveLength(0);
    expect(report.totalAnalysedGames).toBe(2);
  });

  it('infers training time for legacy My Mistakes cards without firstTrainedAt', () => {
    const legacy = makeCard({
      createdAt: BASE_TIME - 4 * DAY_MS,
      firstTrainedAt: undefined,
      lastTrainedAt: undefined,
      intervalDays: 4,
      dueAt: BASE_TIME + 4 * DAY_MS,
      reps: 2,
      lapses: 0,
    });
    expect(cardTrainedAt(legacy)).toBe(BASE_TIME);
  });

  it('reports insufficient ("not enough games yet") below minimum games or moves on either side', () => {
    const before = Array.from({ length: MIN_GAMES_PER_SIDE - 1 }, (_, i) =>
      makeGame({
        id: `b-${i}`,
        playedAt: BASE_TIME - (i + 1) * DAY_MS,
        nonBookMoves: 25,
        mistakeTags: ['hung-piece', 'hung-piece'],
      })
    );
    const after = Array.from({ length: MIN_GAMES_PER_SIDE + 2 }, (_, i) =>
      makeGame({
        id: `a-${i}`,
        playedAt: BASE_TIME + (i + 1) * DAY_MS,
        nonBookMoves: 25,
      })
    );

    const report = evaluateTrainingImpact({
      games: [...before, ...after],
      nemesisCards: [makeCard({ tags: ['hung-piece'], firstTrainedAt: BASE_TIME })],
      puzzleAttempts: [],
      drillProgress: [],
    });

    expect(report.areas).toHaveLength(1);
    const area = report.areas[0];
    expect(area.status).toBe('insufficient');
    expect(area.before.games).toBe(MIN_GAMES_PER_SIDE - 1);
    expect(area.after.games).toBe(MIN_GAMES_PER_SIDE + 2);
    expect(area.diffPer100).toBeNull();
    expect(area.relativeChange).toBeNull();

    // Also insufficient when games >= 5 on both sides, but comparable moves < 40 on one side.
    const shortAfter = Array.from({ length: MIN_GAMES_PER_SIDE }, (_, i) =>
      makeGame({
        id: `short-${i}`,
        playedAt: BASE_TIME + (i + 1) * DAY_MS,
        nonBookMoves: Math.floor((MIN_OPPORTUNITIES_PER_SIDE - 1) / MIN_GAMES_PER_SIDE),
      })
    );
    const shortBefore = Array.from({ length: MIN_GAMES_PER_SIDE }, (_, i) =>
      makeGame({
        id: `sb-${i}`,
        playedAt: BASE_TIME - (i + 1) * DAY_MS,
        nonBookMoves: 20,
        mistakeTags: ['hung-piece'],
      })
    );
    const shortReport = evaluateTrainingImpact({
      games: [...shortBefore, ...shortAfter],
      nemesisCards: [makeCard({ tags: ['hung-piece'], firstTrainedAt: BASE_TIME })],
      puzzleAttempts: [],
      drillProgress: [],
    });
    expect(shortReport.areas[0].status).toBe('insufficient');
  });

  it('detects when a trained mistake type became rarer in later games', () => {
    // 6 games before: 2 hung pieces per 25 non-book moves (8.0 / 100 moves, 2.0 / game)
    const before = Array.from({ length: 6 }, (_, i) =>
      makeGame({
        id: `b-${i}`,
        playedAt: BASE_TIME - (i + 1) * DAY_MS,
        bookMoves: 5,
        nonBookMoves: 25,
        mistakeTags: ['hung-piece', 'hung-piece'],
      })
    );
    // 6 games after: 2 hung pieces total across 150 non-book moves (1.33 / 100 moves, 0.33 / game)
    const after = Array.from({ length: 6 }, (_, i) =>
      makeGame({
        id: `a-${i}`,
        playedAt: BASE_TIME + (i + 1) * DAY_MS,
        bookMoves: 5,
        nonBookMoves: 25,
        mistakeTags: i < 2 ? ['hung-piece'] : [],
      })
    );

    const report = evaluateTrainingImpact({
      games: [...before, ...after],
      nemesisCards: [makeCard({ tags: ['hung-piece'], firstTrainedAt: BASE_TIME })],
      puzzleAttempts: [],
      drillProgress: [],
    });

    expect(report.areas).toHaveLength(1);
    const area = report.areas[0];
    expect(area.id).toBe('hung-piece');
    expect(area.status).toBe('rarer');
    expect(area.before.games).toBe(6);
    expect(area.before.opportunities).toBe(150);
    expect(area.before.mistakes).toBe(12);
    expect(area.before.per100Moves).toBeCloseTo(8.0, 5);
    expect(area.before.perGame).toBeCloseTo(2.0, 5);
    expect(area.after.games).toBe(6);
    expect(area.after.opportunities).toBe(150);
    expect(area.after.mistakes).toBe(2);
    expect(area.after.per100Moves).toBeCloseTo((2 / 150) * 100, 5);
    expect(area.diffPer100).toBeLessThan(0);
    expect(area.relativeChange).toBeCloseTo(-10 / 12, 5);
    expect(area.mixedTimeControls).toBe(false);
  });

  it('reports steady when rates are unchanged or differ only within normal noise', () => {
    // Exact same rate per 100 moves even though later games are shorter (game-length normalization).
    const before = Array.from({ length: 6 }, (_, i) =>
      makeGame({
        id: `b-${i}`,
        playedAt: BASE_TIME - (i + 1) * DAY_MS,
        nonBookMoves: 40,
        mistakeTags: ['hung-piece', 'hung-piece'],
      })
    );
    const after = Array.from({ length: 6 }, (_, i) =>
      makeGame({
        id: `a-${i}`,
        playedAt: BASE_TIME + (i + 1) * DAY_MS,
        nonBookMoves: 20,
        mistakeTags: ['hung-piece'],
      })
    );
    const sameRate = evaluateTrainingImpact({
      games: [...before, ...after],
      nemesisCards: [makeCard({ tags: ['hung-piece'], firstTrainedAt: BASE_TIME })],
      puzzleAttempts: [],
      drillProgress: [],
    });
    expect(sameRate.areas[0].status).toBe('steady');
    expect(sameRate.areas[0].diffPer100).toBeCloseTo(0, 5);

    // Small 1-mistake fluctuation (4 vs 3 mistakes in 150 moves) stays "steady".
    const noisyBefore = Array.from({ length: 6 }, (_, i) =>
      makeGame({
        id: `nb-${i}`,
        playedAt: BASE_TIME - (i + 1) * DAY_MS,
        nonBookMoves: 25,
        mistakeTags: i < 4 ? ['hung-piece'] : [],
      })
    );
    const noisyAfter = Array.from({ length: 6 }, (_, i) =>
      makeGame({
        id: `na-${i}`,
        playedAt: BASE_TIME + (i + 1) * DAY_MS,
        nonBookMoves: 25,
        mistakeTags: i < 3 ? ['hung-piece'] : [],
      })
    );
    const noisy = evaluateTrainingImpact({
      games: [...noisyBefore, ...noisyAfter],
      nemesisCards: [makeCard({ tags: ['hung-piece'], firstTrainedAt: BASE_TIME })],
      puzzleAttempts: [],
      drillProgress: [],
    });
    expect(noisy.areas[0].status).toBe('steady');

    // Zero mistakes before and after stays "steady".
    const clean = evaluateTrainingImpact({
      games: [
        ...Array.from({ length: 5 }, (_, i) =>
          makeGame({ id: `cb-${i}`, playedAt: BASE_TIME - (i + 1) * DAY_MS, nonBookMoves: 15 })
        ),
        ...Array.from({ length: 5 }, (_, i) =>
          makeGame({ id: `ca-${i}`, playedAt: BASE_TIME + (i + 1) * DAY_MS, nonBookMoves: 15 })
        ),
      ],
      nemesisCards: [makeCard({ tags: ['hung-piece'], firstTrainedAt: BASE_TIME })],
      puzzleAttempts: [],
      drillProgress: [],
    });
    expect(clean.areas[0].status).toBe('steady');
    expect(clean.areas[0].before.mistakes).toBe(0);
    expect(clean.areas[0].after.mistakes).toBe(0);
  });

  it('honestly reports more-common when mistakes increased in later games', () => {
    const before = Array.from({ length: 6 }, (_, i) =>
      makeGame({
        id: `b-${i}`,
        playedAt: BASE_TIME - (i + 1) * DAY_MS,
        nonBookMoves: 25,
        mistakeTags: i === 0 ? ['king-safety'] : [],
      })
    );
    const after = Array.from({ length: 6 }, (_, i) =>
      makeGame({
        id: `a-${i}`,
        playedAt: BASE_TIME + (i + 1) * DAY_MS,
        nonBookMoves: 25,
        mistakeTags: ['king-safety', 'king-safety'],
      })
    );
    const report = evaluateTrainingImpact({
      games: [...before, ...after],
      nemesisCards: [makeCard({ tags: ['king-safety'], firstTrainedAt: BASE_TIME })],
      puzzleAttempts: [],
      drillProgress: [],
    });
    expect(report.areas[0].status).toBe('more-common');
    expect(report.areas[0].diffPer100).toBeGreaterThan(0);
  });

  it('counts only endgame moves/games for endgame training and excludes untimed games for time-trouble', () => {
    const endgameDrill: DrillProgress = {
      drillId: 'pr-1',
      module: 'pawn-races',
      completedTiers: [1],
      attempts: 2,
      solves: 1,
      firstPlayedAt: BASE_TIME,
      lastPlayedAt: BASE_TIME + DAY_MS,
    };
    const clutchDrill: DrillProgress = {
      drillId: 'sit-lucena-bridge',
      module: 'situations',
      completedTiers: [4],
      attempts: 1,
      solves: 1,
      firstPlayedAt: BASE_TIME,
      lastPlayedAt: BASE_TIME,
    };

    // 5 games before with endgames + 3 games before that never reached an endgame.
    const before = [
      ...Array.from({ length: 5 }, (_, i) =>
        makeGame({
          id: `eb-${i}`,
          playedAt: BASE_TIME - (i + 1) * DAY_MS,
          nonBookMoves: 10,
          endgameMoves: 10,
          endgameErrors: 3,
          clockSec: 120,
          mistakeTags: ['time-trouble'],
        })
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        makeGame({
          id: `no-end-b-${i}`,
          playedAt: BASE_TIME - (i + 10) * DAY_MS,
          nonBookMoves: 20,
          endgameMoves: 0,
          clockSec: undefined, // no clock data
        })
      ),
    ];
    const after = [
      ...Array.from({ length: 5 }, (_, i) =>
        makeGame({
          id: `ea-${i}`,
          playedAt: BASE_TIME + (i + 1) * DAY_MS,
          nonBookMoves: 10,
          endgameMoves: 10,
          endgameErrors: i === 0 ? 1 : 0,
          clockSec: undefined, // untimed games should NOT count toward time-trouble
        })
      ),
    ];

    const report = evaluateTrainingImpact({
      games: [...before, ...after],
      nemesisCards: [],
      puzzleAttempts: [],
      drillProgress: [endgameDrill, clutchDrill],
    });

    const endgame = report.areas.find((a) => a.id === 'endgame')!;
    expect(endgame.before.games).toBe(5); // excludes the 3 games without an endgame
    expect(endgame.before.opportunities).toBe(50);
    expect(endgame.before.mistakes).toBe(15);
    expect(endgame.after.games).toBe(5);
    expect(endgame.after.opportunities).toBe(50);
    expect(endgame.after.mistakes).toBe(1);
    expect(endgame.status).toBe('rarer');

    const timeTrouble = report.areas.find((a) => a.id === 'time-trouble')!;
    expect(timeTrouble.before.games).toBe(5); // only the 5 games with clockSec
    expect(timeTrouble.after.games).toBe(0); // untimed after-games excluded
    expect(timeTrouble.status).toBe('insufficient');
  });

  it('requires threshold puzzle attempts and anchors tactics training at the 5th attempt', () => {
    // 1 stray puzzle 30 days ago, then 4 more at BASE_TIME.
    const puzzles = [
      makePuzzle(BASE_TIME - 30 * DAY_MS, ['fork']),
      makePuzzle(BASE_TIME - 2000, ['pin']),
      makePuzzle(BASE_TIME - 1000, ['skewer']),
      makePuzzle(BASE_TIME - 500, ['fork']),
      makePuzzle(BASE_TIME, ['mateIn2']),
    ];

    // Games played 10 days ago (after the 1 stray puzzle, before real training) belong to BEFORE.
    const before = Array.from({ length: 5 }, (_, i) =>
      makeGame({
        id: `tb-${i}`,
        playedAt: BASE_TIME - (10 - i) * DAY_MS,
        nonBookMoves: 20,
        mistakeTags: ['missed-win', 'missed-forcing'],
        timeClass: 'rapid',
      })
    );
    const after = Array.from({ length: 5 }, (_, i) =>
      makeGame({
        id: `ta-${i}`,
        playedAt: BASE_TIME + (i + 1) * DAY_MS,
        nonBookMoves: 20,
        mistakeTags: [],
        timeClass: 'blitz',
      })
    );

    const report = evaluateTrainingImpact({
      games: [...before, ...after],
      nemesisCards: [],
      puzzleAttempts: puzzles,
      drillProgress: [],
    });

    expect(report.areas).toHaveLength(1);
    const tactics = report.areas[0];
    expect(tactics.id).toBe('tactics');
    expect(tactics.training.trainedAt).toBe(BASE_TIME);
    expect(tactics.before.games).toBe(5);
    expect(tactics.after.games).toBe(5);
    expect(tactics.status).toBe('rarer');
    expect(tactics.mixedTimeControls).toBe(true);
    expect(report.anyMixedTimeControls).toBe(true);

    // Fewer than 5 tactical puzzles alone should not create a trained area.
    const tooFew = evaluateTrainingImpact({
      games: [...before, ...after],
      nemesisCards: [],
      puzzleAttempts: puzzles.slice(0, 4),
      drillProgress: [],
    });
    expect(tooFew.areas).toHaveLength(0);
  });
});

describe('luck is not called a change', () => {
  /** A repeatable random number source (mulberry32). */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  /** Share of simulated players told "rarer", when mistakes are `after` times as common after training. */
  function toldRarer(gamesPerSide: number, after: number): number {
    const next = random(11);
    const players = 500;
    let rarer = 0;
    for (let n = 0; n < players; n++) {
      const games = Array.from({ length: gamesPerSide * 2 }, (_, i) => {
        const trained = i >= gamesPerSide;
        // A third of the games go much worse than the rest, as real ones do.
        const rate = 0.04 * (trained ? after : 1) * (next() < 1 / 3 ? 2 : 0.5);
        const moves = Array.from({ length: 30 }, () => {
          const slip = next() < rate;
          return { color: 'w', phase: 'middlegame', classification: slip ? 'blunder' : 'good', tags: slip ? ['hung-piece'] : [] };
        });
        return { playedAt: (trained ? 5000 : 1000) + i, userColor: 'w', moves };
      });
      const card = { tags: ['hung-piece'], reps: 1, lapses: 0, createdAt: 3000, firstTrainedAt: 4000, dueAt: 9000, intervalDays: 1 };
      const input = { games, nemesisCards: [card], puzzleAttempts: [], drillProgress: [] };
      if (evaluateTrainingImpact(input as unknown as TrainingImpactInput).areas[0].status === 'rarer') rarer++;
    }
    return rarer / players;
  }

  it('seldom says "rarer" to players whose play did not change', () => {
    for (const games of [5, 20]) expect(toldRarer(games, 1)).toBeLessThan(0.05);
  });

  it('still notices a large real drop', () => {
    expect(toldRarer(20, 0.25)).toBeGreaterThan(0.75);
  });
});

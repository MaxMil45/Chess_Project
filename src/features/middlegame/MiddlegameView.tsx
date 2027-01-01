import { reviewMoveNumber } from '../../utils/reviewMoveNumber';
import { weeklyLeaks } from './weeklyLeaks';
import { BattleCoach } from './BattleCoach';
import { WhatChanged } from './WhatChanged';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  CheckCircle2,
  ChevronRight,
  Compass,
  Eye,
  Flame,
  Lightbulb,
  ListChecks,
  RotateCcw,
  Swords,
  XCircle,
} from 'lucide-react';
import { MIDDLEGAME_LESSONS, MIDDLEGAME_PILLARS, PILLAR_DESC } from '../../data/middlegameLessons';
import type { AnalyzedMove, MiddlegameLesson, MiddlegamePillar, MistakeTag, ReviewedGame } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { ConsequenceList } from '../../components/training/ConsequenceList';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { MobileTopBar, ResponsiveSidebar } from '../../components/layout/MobileDrawer';
import { stockfishEngine } from '../../engine/stockfishController';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { playMoveSound, tryMove, uciToSan } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { addNemesisMistake, db, recordDrillAttempt } from '../../db/database';
import { isError, isSerious, TAG_LABEL } from '../review/gameStats';
import { createPlayOut } from '../situations/playOut';
import { RetryMistakes } from '../review/RetryMistakes';
import { useReviewedGames } from '../review/useReviewedGames';

interface MiddlegameViewProps {
  onNemesisUpdated: () => void;
  onJumpToSituation: (drillId: string) => void;
}

const CHECKLIST_STEPS = [
  {
    n: 1,
    title: 'Opponent’s Threat (Prophylaxis)',
    desc: 'What did their last move threaten or prepare? Stop concrete threats first.',
  },
  {
    n: 2,
    title: 'Loose & Undefended Pieces',
    desc: 'Scan both sides for unprotected pieces — theirs to target, yours to protect.',
  },
  {
    n: 3,
    title: 'King Safety',
    desc: 'Are both kings castled? Never push shield pawns in front of your king without a reason.',
  },
  {
    n: 4,
    title: 'Improve Your Worst Piece',
    desc: 'Find the piece doing the least (often a back-rank rook or rim knight) and activate it.',
  },
  {
    n: 5,
    title: 'Pawn Breaks & Outposts',
    desc: 'Look for a central pawn break (c4/c5/d5/e5/f4) or a permanent square for a knight.',
  },
];

interface PersonalLeak {
  game: ReviewedGame;
  move: AnalyzedMove;
  opponent: string;
}

export const MiddlegameView: React.FC<MiddlegameViewProps> = (props) => {
  const {activeSection,setActiveSection} = useAppStore();
  const mode = activeSection?.split(':')[1] ?? 'battle';
  const tabs = [['react','What changed?'],['battle','Coached battles'],['lessons','Lessons & games']];
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 justify-center gap-2 border-b border-white/10 bg-[#1b1a17] p-1.5">
        {tabs.map(([id,label]) => (
          <button key={id} aria-pressed={mode === id || (mode==='fresh' && id==='battle')} onClick={() => setActiveSection('middlegame:'+id)}
            className="cursor-pointer rounded-lg px-2 py-1.5 text-xs font-bold text-zinc-400 aria-pressed:bg-[#81b64c]/15 aria-pressed:text-[#a5d473]">
            {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">{mode==='react' ? <WhatChanged /> : mode==='lessons' ? <Lessons {...props} /> : <BattleCoach key={mode} freshStart={mode==='fresh'} onJump={props.onJumpToSituation} />}</div>
    </div>
  );
};

const Lessons: React.FC<MiddlegameViewProps> = ({
  onNemesisUpdated,
  onJumpToSituation,
}) => {
  const {
    boardTheme,
    showBoardVision,
    setShowBoardVision,
    showPawnGeometry,
    setShowPawnGeometry,
  } = useAppStore();

  const reviewedGames = useReviewedGames();

  const [mode, setMode] = useState<'lessons' | 'leaks'>('lessons');
  const [pillarFilter, setPillarFilter] = useState<'All' | MiddlegamePillar>('All');
  const [selectedId, setSelectedId] = useState<string>(MIDDLEGAME_LESSONS[0].id);
  const [solvedIds, setSolvedIds] = useState<Set<string>>(() => new Set());
  const [showChecklist, setShowChecklist] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Per-lesson interactive state
  const [stage, setStage] = useState<'plan' | 'play' | 'done'>('plan');
  const [pickedChoiceIdx, setPickedChoiceIdx] = useState<number | null>(null);
  const [wrongChoices, setWrongChoices] = useState<number[]>([]);
  const [fen, setFen] = useState<string>(MIDDLEGAME_LESSONS[0].fen);
  const [lastMove, setLastMove] = useState<[string, string] | null>(null);
  const [checking, setChecking] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [playFeedback, setPlayFeedback] = useState<{
    kind: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);

  // Personal Middlegame Leaks state
  const [selectedLeakKey, setSelectedLeakKey] = useState<string | null>(null);
  const [leakTagFilter, setLeakTagFilter] = useState<MistakeTag | null>(null);
  const [retryingLeaks, setRetryingLeaks] = useState(false);

  const tokenRef = useRef(0);

  useEffect(
    () => () => {
      tokenRef.current += 1;
      stockfishEngine.stop();
    },
    []
  );

  const loadProgress = useCallback(async () => {
    const rows = await db.drillProgress.where('module').equals('middlegame').toArray();
    setSolvedIds(new Set(rows.filter((r) => r.solves > 0).map((r) => r.drillId)));
  }, []);

  useEffect(() => {
    void loadProgress();
  }, [loadProgress]);

  const filteredLessons = useMemo(
    () =>
      pillarFilter === 'All'
        ? MIDDLEGAME_LESSONS
        : MIDDLEGAME_LESSONS.filter((l) => l.pillar === pillarFilter),
    [pillarFilter]
  );

  const lesson: MiddlegameLesson = useMemo(
    () => MIDDLEGAME_LESSONS.find((l) => l.id === selectedId) ?? MIDDLEGAME_LESSONS[0],
    [selectedId]
  );

  // Reset lesson interactive state when selection changes
  const resetLesson = useCallback((target: MiddlegameLesson) => {
    tokenRef.current += 1;
    setStage('plan');
    setPickedChoiceIdx(null);
    setWrongChoices([]);
    setFen(target.fen);
    setLastMove(null);
    setChecking(false);
    setShowHint(false);
    setPlayFeedback(null);
  }, []);

  useEffect(() => {
    resetLesson(lesson);
  }, [lesson, resetLesson]);

  // Collect user's own middlegame mistakes across saved games
  const personalLeaks: PersonalLeak[] = useMemo(() => {
    const seen = new Set<string>();
    const out: PersonalLeak[] = [];
    for (const g of reviewedGames) {
      const opp = g.userColor === 'w' ? g.black : g.white;
      for (const m of g.moves) {
        if (m.color !== g.userColor) continue;
        if ((m.phase ?? 'middlegame') !== 'middlegame') continue;
        if (!isError(m) || !m.bestMoveUci || m.bestMoveUci === m.uci) continue;
        const key = m.fenBefore.split(' ').slice(0, 4).join(' ');
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ game: g, move: m, opponent: opp });
      }
    }
    return out.sort((a, b) => (b.move.winProbDrop ?? 0) - (a.move.winProbDrop ?? 0));
  }, [reviewedGames]);

  const leakTags = useMemo(() => {
    const counts = new Map<MistakeTag, number>();
    for (const l of personalLeaks) {
      for (const t of l.move.tags ?? []) {
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [personalLeaks]);

  const visibleLeaks = useMemo(
    () =>
      leakTagFilter
        ? personalLeaks.filter((l) => l.move.tags?.includes(leakTagFilter))
        : personalLeaks,
    [personalLeaks, leakTagFilter]
  );

  const weeklyLeakSummary = useMemo(() => weeklyLeaks(personalLeaks), [personalLeaks]);

  const activeLeak = useMemo(() => {
    if (visibleLeaks.length === 0) return null;
    if (selectedLeakKey) {
      const found = visibleLeaks.find((l) => `${l.game.id}:${l.move.ply}` === selectedLeakKey);
      if (found) return found;
    }
    return visibleLeaks[0];
  }, [visibleLeaks, selectedLeakKey]);

  const handlePickChoice = (idx: number) => {
    const choice = lesson.planChoices[idx];
    setPickedChoiceIdx(idx);
    if (choice.isCorrect) {
      soundFX.playSuccess();
      setStage('play');
      setPlayFeedback({
        kind: 'info',
        text: 'Now play the concrete move on the board that carries out this plan!',
      });
    } else {
      soundFX.playError();
      setWrongChoices((prev) => (prev.includes(idx) ? prev : [...prev, idx]));
    }
  };

  const handleBoardMove = async (from: string, to: string, promotion?: string) => {
    if (mode !== 'lessons' || stage !== 'play' || checking) return;
    const ch = new Chess(lesson.fen);
    const mv = tryMove(ch, from, to, promotion);
    if (!mv) return;
    const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
    playMoveSound(mv, ch.inCheck());

    const myTok = ++tokenRef.current;

    let accepted = lesson.solutionUci.includes(uci);
    let note = '';

    if (!accepted) {
      setChecking(true);
      setPlayFeedback({ kind: 'info', text: 'Checking your idea with Stockfish 19…' });
      try {
        const pre = await stockfishEngine.analyze({ fen: lesson.fen, depth: 12, multipv: 1 });
        if (myTok !== tokenRef.current) return;
        const post = await stockfishEngine.analyze({ fen: ch.fen(), depth: 11, multipv: 1 });
        if (myTok !== tokenRef.current) return;
        const sBefore = pre.lines[0]?.score;
        const sAfter = post.lines[0]?.score;
        if (sBefore && sAfter) {
          const wBefore = evalToPlayerWinPercent(sBefore, lesson.playerColor);
          const wAfter = evalToPlayerWinPercent(sAfter, lesson.playerColor);
          const drop = Math.max(0, wBefore - wAfter);
          if (drop <= 4.0) {
            accepted = true;
            const targetSan = uciToSan(lesson.fen, lesson.solutionUci[0]);
            note = `${mv.san} is also a strong, healthy middlegame move! (The featured plan move was ${targetSan}.)`;
          } else {
            soundFX.playError();
            setPlayFeedback({
              kind: 'error',
              text: `${mv.san} drops about ${Math.round(drop)}% win chances. Re-read the plan and try again (or tap Hint).`,
            });
          }
        } else {
          soundFX.playError();
          setPlayFeedback({
            kind: 'error',
            text: `${mv.san} isn’t the featured plan move. Re-read the plan and try again (or tap Hint).`,
          });
        }
      } catch {
        if (myTok !== tokenRef.current) return;
        setPlayFeedback({
          kind: 'error',
          text: 'Stockfish could not check that move right now. Try the featured plan move or tap Hint.',
        });
      } finally {
        if (myTok === tokenRef.current) setChecking(false);
      }
      if (!accepted) return;
    }

    // Solved!
    soundFX.playSuccess();
    setFen(ch.fen());
    setLastMove([mv.from, mv.to]);
    setStage('done');
    setPlayFeedback({
      kind: 'success',
      text: note || `Excellent! ${mv.san} carries out the middlegame plan cleanly.`,
    });
    await recordDrillAttempt({
      drillId: lesson.id,
      module: 'middlegame',
      solved: true,
    });
    void loadProgress();
  };

  const handleSparPosition = async (
    targetFen: string,
    color: 'w' | 'b',
    title: string,
    description: string,
    planPoints: string[]
  ) => {
    const myTok = ++tokenRef.current;
    const newId = await createPlayOut('mg-spar', {
      title,
      fen: targetFen,
      playerColor: color,
      structureTag: 'Middlegame Academy',
      description,
      planPoints,
    });
    if (myTok === tokenRef.current) onJumpToSituation(newId);
  };

  const handleNextLesson = () => {
    const idx = filteredLessons.findIndex((l) => l.id === lesson.id);
    const next = filteredLessons[(idx + 1) % filteredLessons.length];
    if (next) setSelectedId(next.id);
  };

  // Board arrows & highlights
  const arrows: BoardArrow[] = useMemo(() => {
    if (mode === 'leaks' && activeLeak) {
      const m = activeLeak.move;
      const out: BoardArrow[] = [
        { from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), color: '#ef4444', label: '?' },
      ];
      if (m.bestMoveUci) {
        out.push({
          from: m.bestMoveUci.slice(0, 2),
          to: m.bestMoveUci.slice(2, 4),
          color: '#81b64c',
          label: '★',
        });
      }
      return out;
    }
    if (stage === 'done' && lesson.planArrows) {
      return lesson.planArrows.map((a) => ({
        from: a.from,
        to: a.to,
        color: a.color ?? '#81b64c',
        label: '★',
      }));
    }
    if (showHint && stage === 'play') {
      const u = lesson.solutionUci[0];
      return [{ from: u.slice(0, 2), to: u.slice(2, 4), color: '#f59e0b', label: '?' }];
    }
    return [];
  }, [mode, activeLeak, stage, lesson, showHint]);

  const highlights = useMemo(() => {
    if (mode !== 'lessons') return [];
    if (stage === 'plan' || stage === 'done') {
      return (lesson.keySquares ?? []).map((sq) => ({ square: sq, color: '#38bdf8' }));
    }
    if (showHint) {
      return [{ square: lesson.solutionUci[0].slice(0, 2), color: '#f59e0b' }];
    }
    return [];
  }, [mode, stage, lesson, showHint]);

  const seriousLeaks = useMemo(
    () => visibleLeaks.filter((l) => isSerious(l.move) || (l.move.winProbDrop ?? 0) >= 8).map((l) => l.move),
    [visibleLeaks]
  );

  const displayFen = mode === 'leaks' && activeLeak ? activeLeak.move.fenBefore : fen;
  const displayOrientation =
    mode === 'leaks' && activeLeak
      ? activeLeak.move.color === 'w'
        ? 'white'
        : 'black'
      : lesson.playerColor === 'w'
      ? 'white'
      : 'black';

  return (
    <div className="h-full flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden relative">
      {retryingLeaks && seriousLeaks.length > 0 && (
        <RetryMistakes
          mistakes={seriousLeaks.slice(0, 12)}
          onClose={() => setRetryingLeaks(false)}
          onMissed={async (m) => {
            const match = personalLeaks.find((l) => l.move.fenBefore === m.fenBefore);
            await addNemesisMistake({
              fen: m.fenBefore,
              playerColor: m.color,
              bestMoveUci: m.bestMoveUci!,
              bestMoveSan: m.bestMoveSan ?? m.bestMoveUci!,
              yourBadMoveSan: m.san,
              yourBadMoveUci: m.uci,
              bestPv: m.bestPv,
              replyPv: m.replyPv,
              winProbDrop: m.winProbDrop ?? 15,
              why: m.reason,
              tags: m.tags,
              sourceModule: 'middlegame',
              sourceTitle: `Middlegame vs ${match?.opponent ?? 'opponent'} • move ${reviewMoveNumber(m)}`,
            });
            onNemesisUpdated();
          }}
        />
      )}

      <MobileTopBar
        buttonLabel={mode === 'lessons' ? 'Lessons' : 'Leaks'}
        title={
          mode === 'lessons'
            ? lesson.title
            : activeLeak
            ? `vs ${activeLeak.opponent} · M${reviewMoveNumber(activeLeak.move)}`
            : 'Middlegame Leaks'
        }
        subtitle={
          mode === 'lessons'
            ? `${lesson.pillar} · ${solvedIds.size}/${MIDDLEGAME_LESSONS.length} done`
            : `${personalLeaks.length} saved middlegame leaks`
        }
        onOpen={() => setDrawerOpen(true)}
      />

      {/* Left Sidebar: Curriculum OR My Middlegame Leaks */}
      <ResponsiveSidebar
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Middlegame Academy"
        desktopWidthClass="lg:w-[285px] xl:w-[310px]"
      >
        <div className="p-3.5 border-b border-white/[0.07] space-y-2.5">
          <div>
            <h2 className="hidden lg:flex text-sm font-bold text-white items-center gap-1.5">
              <Compass className="w-4 h-4 text-[#81b64c]" /> Middlegame Academy
            </h2>
            <p className="text-xs text-zinc-400">
              Learn how to spot plans, then drill your own middlegame slips.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#161512]">
            <button
              onClick={() => setMode('lessons')}
              className={`py-1.5 rounded-md text-xs font-bold cursor-pointer transition ${
                mode === 'lessons'
                  ? 'bg-[#2c2a26] text-white ring-1 ring-white/15'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Find the Plan ({solvedIds.size}/{MIDDLEGAME_LESSONS.length})
            </button>
            <button
              onClick={() => setMode('leaks')}
              className={`py-1.5 rounded-md text-xs font-bold cursor-pointer transition ${
                mode === 'leaks'
                  ? 'bg-[#2c2a26] text-white ring-1 ring-white/15'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              My Leaks ({personalLeaks.length})
            </button>
          </div>
        </div>

        {mode === 'lessons' ? (
          <>
            <div className="px-3 py-2 flex flex-wrap gap-1 border-b border-white/[0.05]">
              {(['All', ...MIDDLEGAME_PILLARS] as const).map((p) => (
                <button
                  key={p}
                  onClick={() => setPillarFilter(p)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                    pillarFilter === p
                      ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]/40'
                      : 'bg-[#262522] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
            {pillarFilter !== 'All' && (
              <div className="px-3 py-2 text-[11px] text-zinc-400 bg-[#181714] border-b border-white/[0.05] leading-snug">
                {PILLAR_DESC[pillarFilter]}
              </div>
            )}
            <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
              {filteredLessons.map((item) => {
                const active = item.id === lesson.id;
                const done = solvedIds.has(item.id);
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setSelectedId(item.id);
                      setDrawerOpen(false);
                    }}
                    className={`w-full text-left p-2.5 rounded-xl border transition cursor-pointer ${
                      active
                        ? 'bg-[#2a2925] border-[#81b64c]/60 shadow-sm'
                        : 'bg-[#21201d] border-white/[0.04] hover:border-white/10 hover:bg-[#262522]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-100 leading-snug">
                        {item.title}
                      </span>
                      {done && <CheckCircle2 className="w-3.5 h-3.5 text-[#81b64c] shrink-0 mt-0.5" />}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-400">
                      <span>{item.pillar}</span>
                      <span className="font-mono text-zinc-500">
                        {item.playerColor === 'w' ? 'White' : 'Black'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <>
            {weeklyLeakSummary.count > 0 && (
              <div className="px-3 py-1.5 text-[11px] text-zinc-400 border-b border-white/[0.05]">
                Games played in the last 7 days: <strong className="text-zinc-200">{weeklyLeakSummary.count}</strong>{' '}
                {weeklyLeakSummary.count === 1 ? 'leak' : 'leaks'}
                {weeklyLeakSummary.samples > 0 && (
                  <>
                    {' '}· avg <strong className="text-rose-200">{weeklyLeakSummary.avgDrop.toFixed(1)}%</strong>{' '}
                    win-prob loss ({weeklyLeakSummary.samples} scored)
                  </>
                )}
              </div>
            )}
            {leakTags.length > 0 && (
              <div className="px-3 py-2 flex flex-wrap gap-1 border-b border-white/[0.05]">
                <button
                  onClick={() => setLeakTagFilter(null)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                    leakTagFilter === null
                      ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/40'
                      : 'bg-[#262522] text-zinc-400'
                  }`}
                >
                  All ({personalLeaks.length})
                </button>
                {leakTags.map(([tag, count]) => (
                  <button
                    key={tag}
                    onClick={() => setLeakTagFilter(tag)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                      leakTagFilter === tag
                        ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/40'
                        : 'bg-[#262522] text-zinc-400'
                    }`}
                  >
                    {TAG_LABEL[tag]} ({count})
                  </button>
                ))}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
              {visibleLeaks.length === 0 ? (
                <div className="p-3 text-xs text-zinc-400 leading-relaxed">
                  No middlegame mistakes saved yet. Analyse a few games in <strong>Game Review</strong> and every
                  middlegame slip will automatically appear here for targeted practice.
                </div>
              ) : (
                visibleLeaks.map((l) => {
                  const k = `${l.game.id}:${l.move.ply}`;
                  const active = activeLeak && `${activeLeak.game.id}:${activeLeak.move.ply}` === k;
                  return (
                    <button
                      key={k}
                      onClick={() => {
                        setSelectedLeakKey(k);
                        setDrawerOpen(false);
                      }}
                      className={`w-full text-left p-2.5 rounded-xl border transition cursor-pointer ${
                        active
                          ? 'bg-[#2a2925] border-rose-500/50'
                          : 'bg-[#21201d] border-white/[0.04] hover:bg-[#262522]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-zinc-100 truncate">
                          vs {l.opponent} · M{reviewMoveNumber(l.move)}
                        </span>
                        <span className="font-mono text-[11px] text-rose-400 shrink-0">
                          -{Math.round(l.move.winProbDrop ?? 0)}%
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-zinc-400 flex items-center justify-between">
                        <span>
                          Played <b className="text-rose-300 font-mono">{l.move.san}</b> (Best:{' '}
                          <b className="text-[#9ad163] font-mono">{l.move.bestMoveSan}</b>)
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {seriousLeaks.length > 0 && (
              <div className="p-2.5 border-t border-white/[0.07]">
                <button
                  onClick={() => setRetryingLeaks(true)}
                  className="w-full py-2 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Flame className="w-3.5 h-3.5" /> Drill my {Math.min(12, seriousLeaks.length)} middlegame leaks
                </button>
              </div>
            )}
          </>
        )}
      </ResponsiveSidebar>

      {/* Center Board Stage */}
      <div className="shrink-0 lg:flex-1 flex flex-col items-center lg:justify-center p-2.5 sm:p-4 min-w-0 bg-[#161512]">
        <div className="w-full max-w-[min(62dvh,560px)] lg:max-w-[min(74vh,620px)] flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="text-xs font-bold text-zinc-200 min-w-0 truncate">
              {mode === 'lessons' ? (
                <>
                  <span className="text-[#9ad163]">{lesson.pillar}</span> · {lesson.title}
                </>
              ) : activeLeak ? (
                <>
                  <span className="text-rose-400">Your Game vs {activeLeak.opponent}</span> · Move{' '}
                  {reviewMoveNumber(activeLeak.move)}
                </>
              ) : (
                'Middlegame Leaks'
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                aria-pressed={showBoardVision}
                onClick={() => setShowBoardVision(!showBoardVision)}
                className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold border cursor-pointer ${
                  showBoardVision
                    ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                    : 'bg-[#22211d] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Eye className="w-3.5 h-3.5" /> X-Ray
              </button>
              <button
                aria-pressed={showPawnGeometry}
                onClick={() => setShowPawnGeometry(!showPawnGeometry)}
                className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold border cursor-pointer ${
                  showPawnGeometry
                    ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                    : 'bg-[#22211d] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Compass className="w-3.5 h-3.5" /> Geometry
              </button>
            </div>
          </div>

          <ChessBoardStage
            fen={displayFen}
            orientation={displayOrientation}
            theme={boardTheme}
            interactive={mode === 'lessons' && stage === 'play' && !checking}
            allowedColor={lesson.playerColor}
            lastMove={mode === 'lessons' ? lastMove : null}
            onMove={(f, t, p) => void handleBoardMove(f, t, p)}
            showBoardVision={showBoardVision}
            showPawnGeometry={showPawnGeometry}
            customArrows={arrows}
            highlightedSquares={highlights}
          />
        </div>
      </div>

      {/* Right Coach Panel */}
      <div className="w-full lg:w-[350px] xl:w-[385px] shrink-0 bg-[#1e1d1a] border-t lg:border-t-0 lg:border-l border-white/[0.07] flex flex-col p-3.5 sm:p-4 gap-3 lg:overflow-y-auto">
        {/* Toggleable 5-Step Middlegame Thinking Checklist */}
        <div className="rounded-xl bg-[#24231f] border border-white/[0.07] overflow-hidden">
          <button
            onClick={() => setShowChecklist((s) => !s)}
            className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-zinc-100 hover:bg-white/[0.03] cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <ListChecks className="w-4 h-4 text-[#81b64c]" /> 5-Step Middlegame Checklist
            </span>
            <span className="text-[11px] text-zinc-400">{showChecklist ? 'Hide' : 'Show'}</span>
          </button>
          {showChecklist && (
            <div className="px-3.5 pb-3 space-y-2 border-t border-white/[0.06] pt-2.5">
              {CHECKLIST_STEPS.map((s) => (
                <div key={s.n} className="text-xs leading-snug">
                  <span className="font-bold text-[#9ad163]">{s.n}. {s.title}:</span>{' '}
                  <span className="text-zinc-300">{s.desc}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {mode === 'lessons' ? (
          <>
            {/* Scenario Context */}
            <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-3.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#9ad163]">
                <span>{lesson.pillar}</span>
                <span className="text-zinc-400">
                  {stage === 'plan'
                    ? 'Step 1/2: Spot the Plan'
                    : stage === 'play'
                    ? 'Step 2/2: Play the Move'
                    : 'Completed'}
                </span>
              </div>
              <div className="text-sm font-extrabold text-white">{lesson.title}</div>
              <p className="text-xs text-zinc-300 leading-relaxed">{lesson.prompt}</p>
              <div className="pt-1 text-[11px] text-sky-300 font-semibold">
                Checklist focus: {lesson.checklistFocus}
              </div>
            </div>

            {/* Stage 1: Strategic Plan Quiz */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-zinc-100">{lesson.planQuestion}</div>
              <div className="space-y-1.5">
                {lesson.planChoices.map((ch, idx) => {
                  const isPicked = pickedChoiceIdx === idx;
                  const wasWrong = wrongChoices.includes(idx);
                  const revealedRight = (stage === 'play' || stage === 'done') && ch.isCorrect;
                  return (
                    <button
                      key={idx}
                      disabled={stage !== 'plan' && !ch.isCorrect}
                      onClick={() => stage === 'plan' && handlePickChoice(idx)}
                      className={`w-full text-left p-2.5 rounded-xl border text-xs transition cursor-pointer disabled:cursor-default ${
                        revealedRight
                          ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-100'
                          : wasWrong
                          ? 'bg-rose-500/10 border-rose-500/40 text-rose-200'
                          : 'bg-[#24231f] hover:bg-[#2c2a26] border-white/[0.07] text-zinc-200'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        {revealedRight ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                        ) : wasWrong ? (
                          <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                        ) : (
                          <span className="w-4 h-4 rounded-full border border-zinc-600 text-[11px] flex items-center justify-center shrink-0 mt-0.5 text-zinc-400">
                            {String.fromCharCode(65 + idx)}
                          </span>
                        )}
                        <span className="leading-snug font-medium">{ch.label}</span>
                      </div>
                      {(isPicked || wasWrong || revealedRight) && (
                        <p className="mt-1.5 pl-6 text-xs opacity-90 leading-snug">
                          {ch.feedback}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Stage 2 & 3 Feedback */}
            {playFeedback && (
              <div
                className={`rounded-xl border p-3 text-xs leading-relaxed ${
                  playFeedback.kind === 'success'
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-100'
                    : playFeedback.kind === 'error'
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-100'
                    : 'bg-sky-500/10 border-sky-500/30 text-sky-100'
                }`}
              >
                {playFeedback.text}
              </div>
            )}

            {stage === 'play' && (
              <div className="flex gap-2">
                <button
                  onClick={() => setShowHint(true)}
                  className="flex-1 py-2 rounded-xl bg-[#2a2925] hover:bg-[#35332e] text-zinc-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Lightbulb className="w-3.5 h-3.5 text-amber-400" /> Hint
                </button>
                <button
                  onClick={() => {
                    setStage('done');
                    setPlayFeedback({
                      kind: 'info',
                      text: `Featured move: ${uciToSan(lesson.fen, lesson.solutionUci[0])}. ${lesson.takeaway}`,
                    });
                  }}
                  className="px-3 py-2 rounded-xl bg-[#252420] hover:bg-[#2f2e2a] text-zinc-400 text-xs font-semibold cursor-pointer"
                >
                  Show answer
                </button>
              </div>
            )}

            {showHint && stage === 'play' && (
              <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-2.5 text-xs text-amber-200 leading-snug">
                <strong>Hint:</strong> {lesson.hint}
              </div>
            )}

            {stage === 'done' && (
              <div className="space-y-2.5 pt-1">
                <div className="rounded-xl bg-[#24231f] border border-[#81b64c]/30 p-3 text-xs text-zinc-200 leading-relaxed">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#9ad163] mb-1">
                    Key Middlegame Rule
                  </div>
                  {lesson.takeaway}
                </div>

                <div className="flex gap-2">
                  <button
                    onClick={handleNextLesson}
                    className="flex-1 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    Next Lesson <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => resetLesson(lesson)}
                    className="px-3 py-2.5 rounded-xl bg-[#2a2925] hover:bg-[#35332e] text-zinc-300 text-xs font-bold cursor-pointer"
                    title="Retry lesson"
                    aria-label="Retry lesson"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>

                <button
                  onClick={() =>
                    void handleSparPosition(
                      lesson.fen,
                      lesson.playerColor,
                      `Middlegame Spar: ${lesson.title}`,
                      lesson.prompt,
                      [lesson.takeaway, lesson.hint]
                    )
                  }
                  className="w-full py-2 rounded-xl bg-[#2a2925] hover:bg-[#35332e] text-zinc-100 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Swords className="w-3.5 h-3.5 text-[#81b64c]" /> Play Out vs Stockfish
                </button>
              </div>
            )}
          </>
        ) : activeLeak ? (
          <>
            <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-3.5 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-rose-400">
                <span>Your Middlegame Leak</span>
                <span className="font-mono">-{Math.round(activeLeak.move.winProbDrop ?? 0)}% win</span>
              </div>
              <div className="text-sm font-extrabold text-white">
                Move {reviewMoveNumber(activeLeak.move)}: You played{' '}
                <span className="text-rose-400 font-mono">{activeLeak.move.san}</span>
              </div>
              <div className="text-xs text-[#9ad163] font-semibold">
                Stronger: <span className="font-mono">{activeLeak.move.bestMoveSan}</span>
              </div>
              {activeLeak.move.reason && (
                <p className="text-xs text-zinc-300 leading-relaxed">{activeLeak.move.reason}</p>
              )}
              <ConsequenceList
                fen={activeLeak.move.fenBefore}
                playedUci={activeLeak.move.uci}
                replyPv={activeLeak.move.replyPv}
                bestUci={activeLeak.move.bestMoveUci}
                reason={activeLeak.move.reason}
              />
              {activeLeak.move.tags && activeLeak.move.tags.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {activeLeak.move.tags.map((t) => (
                    <span
                      key={t}
                      className="px-2 py-0.5 rounded bg-[#161512] text-[11px] text-zinc-300 font-semibold"
                    >
                      {TAG_LABEL[t]}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <button
                onClick={() => setRetryingLeaks(true)}
                className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Flame className="w-4 h-4" /> Retry my middlegame mistakes
              </button>
              <button
                onClick={() =>
                  void handleSparPosition(
                    activeLeak.move.fenBefore,
                    activeLeak.move.color,
                    `Replay vs ${activeLeak.opponent} (M${reviewMoveNumber(activeLeak.move)})`,
                    `You played ${activeLeak.move.san} here in the middlegame. Play from this exact position against Stockfish!`,
                    [
                      `Try ${activeLeak.move.bestMoveSan} instead of ${activeLeak.move.san}.`,
                      activeLeak.move.reason ?? 'Keep pieces active and watch opponent threats.',
                    ]
                  )
                }
                className="w-full py-2 rounded-xl bg-[#2a2925] hover:bg-[#35332e] text-zinc-100 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Swords className="w-3.5 h-3.5 text-[#81b64c]" /> Spar This Position vs Stockfish
              </button>
            </div>
          </>
        ) : (
          <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-4 text-xs text-zinc-400 leading-relaxed">
            Analyse your recent games in <strong>Review</strong> to see every middlegame mistake collected and
            categorized right here!
          </div>
        )}
      </div>
    </div>
  );
};

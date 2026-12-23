import React, { useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GraduationCap,
  Lightbulb,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  BEGINNER_LESSONS,
  BEGINNER_MODULES,
  type BeginnerLesson,
  type BeginnerModule,
} from '../../data/beginnerLessons';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { MobileTopBar, ResponsiveSidebar } from '../../components/layout/MobileDrawer';
import { playMoveSound, tryMove } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { db, recordDrillAttempt } from '../../db/database';

const PIECE_REFERENCE = [
  { glyph: '♙', name: 'Pawn', pts: '1', note: 'Forward 1 (or 2 on start), captures diagonally' },
  { glyph: '♘', name: 'Knight', pts: '3', note: 'L-shape (2+1), jumps over pieces' },
  { glyph: '♗', name: 'Bishop', pts: '3', note: 'Any distance diagonally (1 color)' },
  { glyph: '♖', name: 'Rook', pts: '5', note: 'Any distance straight up/down/sideways' },
  { glyph: '♕', name: 'Queen', pts: '9', note: 'Any distance straight or diagonally' },
  { glyph: '♔', name: 'King', pts: '∞', note: '1 square any direction — keep safe!' },
];

export const BeginnerGuideView: React.FC = () => {
  const { boardTheme, setActiveTab } = useAppStore();

  const [solvedIds, setSolvedIds] = useState<Set<string>>(() => new Set());
  const [moduleFilter, setModuleFilter] = useState<'All' | BeginnerModule>('All');
  const [selectedId, setSelectedId] = useState<string>(BEGINNER_LESSONS[0].id);
  const [stepIdx, setStepIdx] = useState(0);
  const [completedSteps, setCompletedSteps] = useState<Set<number>>(() => new Set());
  const [fen, setFen] = useState<string>(BEGINNER_LESSONS[0].steps[0].fen);
  const [lastMove, setLastMove] = useState<[string, string] | null>(null);
  const [stepDone, setStepDone] = useState(false);
  const [lessonDone, setLessonDone] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [showQuickRef, setShowQuickRef] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    void db.drillProgress
      .where('module')
      .equals('basics')
      .toArray()
      .then((rows) => {
        const done = new Set(rows.filter((r) => r.solves > 0).map((r) => r.drillId));
        setSolvedIds(done);
        const firstUnsolved = BEGINNER_LESSONS.find((l) => !done.has(l.id));
        if (firstUnsolved) setSelectedId(firstUnsolved.id);
      });
  }, []);

  const filteredLessons = useMemo(
    () =>
      moduleFilter === 'All'
        ? BEGINNER_LESSONS
        : BEGINNER_LESSONS.filter((l) => l.module === moduleFilter),
    [moduleFilter]
  );

  const lesson: BeginnerLesson = useMemo(
    () => BEGINNER_LESSONS.find((l) => l.id === selectedId) ?? BEGINNER_LESSONS[0],
    [selectedId]
  );

  const step = lesson.steps[Math.min(stepIdx, lesson.steps.length - 1)];

  const resetLesson = (target: BeginnerLesson, targetStep = 0, preserveSteps = false) => {
    setStepIdx(targetStep);
    if (!preserveSteps) {
      setCompletedSteps(new Set());
      setLessonDone(false);
    }
    setFen(target.steps[targetStep].fen);
    setLastMove(null);
    setStepDone(false);
    setShowHint(false);
    setFeedback(null);
  };

  useEffect(() => {
    resetLesson(lesson, 0, false);
  }, [lesson.id]);

  const handleMove = (from: string, to: string, promotion?: string) => {
    if (stepDone) return;
    const chess = new Chess(step.fen);
    const mv = tryMove(chess, from, to, promotion);
    if (!mv) return;

    const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
    const isCheckmate = chess.isCheckmate();
    const isStalemate = chess.isStalemate();

    const accepted =
      step.validator === 'checkmate'
        ? isCheckmate
        : (step.acceptedUci ?? []).includes(uci) ||
          (step.acceptedUci ?? []).includes(`${mv.from}${mv.to}`);

    if (accepted) {
      playMoveSound(mv, chess.inCheck());
      setFen(chess.fen());
      setLastMove([mv.from, mv.to]);
      setStepDone(true);
      setShowHint(false);
      setFeedback({ kind: 'success', text: step.successNote });

      const nextCompleted = new Set(completedSteps);
      nextCompleted.add(stepIdx);
      setCompletedSteps(nextCompleted);

      const allStepsDone = nextCompleted.size >= lesson.steps.length;
      if (allStepsDone) {
        setLessonDone(true);
        soundFX.playSuccess();
        void recordDrillAttempt({
          drillId: lesson.id,
          module: 'basics',
          solved: true,
        }).then(() => {
          setSolvedIds((prev) => new Set(prev).add(lesson.id));
        });
      }
      return;
    }

    // Wrong move — snap board back with warm, specific explanation
    soundFX.playError();
    const specific = step.wrongNotes?.[uci] ?? step.wrongNotes?.[`${mv.from}${mv.to}`];
    if (specific) {
      setFeedback({ kind: 'error', text: specific });
    } else if (isStalemate) {
      setFeedback({
        kind: 'error',
        text: `${mv.san} causes Stalemate (a draw)! The opponent’s King has no legal moves, but isn’t in check. Try delivering checkmate instead.`,
      });
    } else if (step.validator === 'checkmate') {
      setFeedback({
        kind: 'error',
        text: `${mv.san} isn’t checkmate yet — Black’s King can still escape or capture. Try another move or tap Hint!`,
      });
    } else {
      setFeedback({
        kind: 'error',
        text: `${mv.san} is legal, but doesn’t match this exercise’s goal. Try again or tap Hint for an arrow!`,
      });
    }
  };

  const handleNextStep = () => {
    const nextIncomplete = lesson.steps.findIndex((_, i) => i > stepIdx && !completedSteps.has(i));
    const fallbackIncomplete = lesson.steps.findIndex((_, i) => !completedSteps.has(i));
    const target = nextIncomplete !== -1 ? nextIncomplete : fallbackIncomplete;
    if (target !== -1) {
      resetLesson(lesson, target, true);
    }
  };

  const isFinalLesson = lesson.order === BEGINNER_LESSONS[BEGINNER_LESSONS.length - 1].order;

  const handleNextLesson = () => {
    const idx = BEGINNER_LESSONS.findIndex((l) => l.id === lesson.id);
    if (idx >= BEGINNER_LESSONS.length - 1) return;
    const next = BEGINNER_LESSONS[idx + 1];
    setModuleFilter('All');
    setSelectedId(next.id);
  };

  const arrows: BoardArrow[] = useMemo(() => {
    if (showHint && !stepDone && step.hintArrow) {
      return [
        {
          from: step.hintArrow.from,
          to: step.hintArrow.to,
          color: step.hintArrow.color ?? '#81b64c',
          label: '★',
        },
      ];
    }
    return [];
  }, [showHint, stepDone, step]);

  const progressPct = Math.round((solvedIds.size / BEGINNER_LESSONS.length) * 100);

  return (
    <div className="h-full flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden relative bg-[#161512]">
      <MobileTopBar
        buttonLabel="Lessons"
        title={`${lesson.order}. ${lesson.title}`}
        subtitle={`${lesson.module} · ${solvedIds.size}/${BEGINNER_LESSONS.length} done`}
        onOpen={() => setDrawerOpen(true)}
      />

      {/* Left Curriculum Drawer */}
      <ResponsiveSidebar
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Beginner Guide"
        desktopWidthClass="lg:w-[290px] xl:w-[315px]"
      >
        <div className="p-3.5 border-b border-white/[0.07] space-y-2.5">
          <div>
            <h2 className="hidden lg:flex text-sm font-bold text-white items-center gap-1.5">
              <GraduationCap className="w-4 h-4 text-[#81b64c]" /> Beginner Chess Guide
            </h2>
            <p className="text-xs text-zinc-400">
              Learn every rule, principle &amp; first tactic hands-on.
            </p>
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-bold">
              <span className="text-zinc-400 uppercase tracking-wider">Course Progress</span>
              <span className="font-mono text-[#9ad163]">
                {solvedIds.size}/{BEGINNER_LESSONS.length} ({progressPct}%)
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[#161512] overflow-hidden">
              <div
                className="h-full bg-[#81b64c] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Module filter pills */}
        <div className="px-3 py-2 flex flex-wrap gap-1 border-b border-white/[0.05]">
          {(['All', ...BEGINNER_MODULES] as const).map((mod) => (
            <button
              key={mod}
              onClick={() => setModuleFilter(mod)}
              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                moduleFilter === mod
                  ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]/40'
                  : 'bg-[#262522] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {mod === 'All' ? 'All' : mod.split(' ')[0]}
            </button>
          ))}
        </div>

        {/* Lesson List */}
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
                    <span className="font-mono text-zinc-500 mr-1">{item.order}.</span>
                    {item.title}
                  </span>
                  {done && <CheckCircle2 className="w-3.5 h-3.5 text-[#81b64c] shrink-0 mt-0.5" />}
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-400">
                  <span>{item.module}</span>
                  <span className="font-mono text-zinc-500">
                    {item.steps.length} {item.steps.length === 1 ? 'drill' : 'drills'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </ResponsiveSidebar>

      {/* Center Interactive Board Stage */}
      <div className="shrink-0 lg:flex-1 flex flex-col items-center lg:justify-center p-2.5 sm:p-4 min-w-0 bg-[#161512]">
        <div className="w-full max-w-[min(62dvh,560px)] lg:max-w-[min(74vh,620px)] flex flex-col gap-2">
          {/* Task Prompt Banner */}
          <div className="px-3 py-2.5 rounded-xl bg-[#21201d] border border-white/[0.08] space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#9ad163]">
                Lesson {lesson.order} · {lesson.module}
              </span>
              <span className="text-[11px] font-mono font-bold text-zinc-400">
                Try it: {stepIdx + 1} / {lesson.steps.length}
              </span>
            </div>
            <div className="text-xs sm:text-sm font-bold text-white leading-snug">{step.prompt}</div>
          </div>

          <ChessBoardStage
            fen={fen}
            orientation={step.playerColor === 'w' ? 'white' : 'black'}
            theme={boardTheme}
            interactive={!stepDone}
            allowedColor={step.playerColor}
            lastMove={lastMove}
            onMove={handleMove}
            customArrows={arrows}
            highlightedSquares={!stepDone ? step.highlightSquares ?? [] : []}
          />

          {/* Quick mobile / desktop action strip under the board */}
          <div className="flex flex-wrap items-center gap-2">
            {!stepDone ? (
              <button
                onClick={() => setShowHint(true)}
                className="flex-1 py-2 px-3 rounded-xl bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Lightbulb className="w-3.5 h-3.5 text-amber-400" /> {showHint ? 'Hint shown' : 'Show Hint'}
              </button>
            ) : !lessonDone ? (
              <button
                onClick={handleNextStep}
                className="flex-1 py-2.5 px-3 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                Next Exercise ({completedSteps.size}/{lesson.steps.length} done) <ArrowRight className="w-4 h-4" />
              </button>
            ) : isFinalLesson ? (
              <button
                onClick={() => setActiveTab('tactics')}
                className="flex-1 py-2.5 px-3 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                Guide Complete! Start Rated Tactics <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                onClick={handleNextLesson}
                className="flex-1 py-2.5 px-3 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                Next Lesson <ChevronRight className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={() => resetLesson(lesson, stepIdx, true)}
              className="py-2 px-3 rounded-xl bg-[#262522] hover:bg-[#33312d] text-zinc-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              title="Reset this exercise"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
          </div>
        </div>
      </div>

      {/* Right Lesson Guide & Feedback Panel */}
      <div className="w-full lg:w-[350px] xl:w-[385px] shrink-0 bg-[#1e1d1a] border-t lg:border-t-0 lg:border-l border-white/[0.07] flex flex-col p-3.5 sm:p-4 gap-3 lg:overflow-y-auto">
        {/* Feedback Callout */}
        {feedback && (
          <div
            className={`rounded-xl border p-3 text-xs leading-relaxed flex items-start gap-2 ${
              feedback.kind === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-100'
                : feedback.kind === 'error'
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-100'
                : 'bg-sky-500/10 border-sky-500/30 text-sky-100'
            }`}
          >
            {feedback.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <Sparkles className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {showHint && !stepDone && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-100 leading-relaxed">
            <strong className="text-amber-300">Hint:</strong> {step.hint}
          </div>
        )}

        {/* Lesson Guide Card */}
        <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-3.5 space-y-2.5">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#9ad163] flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5" /> {lesson.module}
            </div>
            <h3 className="text-sm font-extrabold text-white mt-0.5">{lesson.title}</h3>
            <p className="text-xs text-zinc-400 mt-0.5 leading-snug">{lesson.summary}</p>
          </div>

          <ul className="space-y-1.5 pt-1 border-t border-white/[0.06]">
            {lesson.concepts.map((point, idx) => (
              <li key={idx} className="text-xs text-zinc-200 leading-relaxed flex gap-2">
                <span className="text-[#81b64c] font-bold shrink-0">•</span>
                <span>{point}</span>
              </li>
            ))}
          </ul>

          <div className="rounded-lg bg-[#161512] border border-[#81b64c]/25 p-2.5 text-xs leading-snug">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#9ad163] mb-0.5">
              Golden Rule
            </div>
            <span className="text-zinc-200 font-medium">{lesson.keyRule}</span>
          </div>
        </div>

        {/* Step Progress Dots */}
        {lesson.steps.length > 1 && (
          <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-3 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Exercises in this lesson
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {lesson.steps.map((_, i) => {
                const isCurrent = i === stepIdx;
                const isCompleted = completedSteps.has(i);
                return (
                  <button
                    key={i}
                    onClick={() => resetLesson(lesson, i, true)}
                    className={`py-1.5 px-2 rounded-lg text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-1 ${
                      isCompleted
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                        : isCurrent
                        ? 'bg-[#2c2a26] border-[#81b64c] text-white'
                        : 'bg-[#181714] border-white/[0.06] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {isCompleted && <CheckCircle2 className="w-3 h-3 text-emerald-400" />}
                    Step {i + 1}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Next Practice Deep-Link once completed (or always visible as a bridge) */}
        {lesson.nextPractice && (
          <button
            onClick={() => setActiveTab(lesson.nextPractice!.tab)}
            className={`w-full py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer transition border ${
              lessonDone
                ? 'bg-[#81b64c]/15 hover:bg-[#81b64c]/25 border-[#81b64c]/40 text-[#9ad163]'
                : 'bg-[#24231f] hover:bg-[#2c2a26] border-white/[0.07] text-zinc-300'
            }`}
          >
            <span>Keep practicing: {lesson.nextPractice.label}</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
          </button>
        )}

        {/* Collapsible Piece Values & Notation Cheat Sheet */}
        <div className="rounded-xl bg-[#24231f] border border-white/[0.07] overflow-hidden mt-auto">
          <button
            onClick={() => setShowQuickRef((v) => !v)}
            className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-zinc-200 hover:bg-white/[0.03] cursor-pointer"
          >
            <span>Piece Values Quick Reference</span>
            <ChevronDown className={`w-4 h-4 text-zinc-400 transition ${showQuickRef ? 'rotate-180' : ''}`} />
          </button>
          {showQuickRef && (
            <div className="px-3.5 pb-3 pt-1.5 border-t border-white/[0.06] space-y-1.5">
              {PIECE_REFERENCE.map((p) => (
                <div key={p.name} className="flex items-start gap-2 text-xs">
                  <span className="text-base leading-none w-5 text-center shrink-0">{p.glyph}</span>
                  <div className="min-w-0 flex-1">
                    <span className="font-bold text-zinc-100">{p.name}</span>
                    <span className="text-zinc-500"> — {p.note}</span>
                  </div>
                  <span className="font-mono font-bold text-[#9ad163] shrink-0">{p.pts}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

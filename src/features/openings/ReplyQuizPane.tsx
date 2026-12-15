import React, { useEffect, useState } from 'react';
import { Check, RotateCcw, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import { logDailyActivity } from '../../db/database';
import type { OpeningTree } from '../../data/openingTree';
import type { Color } from '../../types/chess';
import type { RepNode, ReplyCard } from './replyTrainer';
import type { OpeningIdeas } from './openingIdeas';
import { buildQuiz, engineMistakeQuestion, type QuizQuestion } from './replyQuiz';

export const ReplyQuizPane: React.FC<{
  tree: OpeningTree;
  root: RepNode;
  cards: ReplyCard[];
  ideas: OpeningIdeas;
  color: Color;
}> = ({ tree, root, cards, ideas, color }) => {
  const { boardTheme } = useAppStore();
  const [round, setRound] = useState(0);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);

  // Build the quick questions straight away, then top up with engine-generated "spot the mistake" ones.
  useEffect(() => {
    let cancelled = false;
    const quick = buildQuiz(tree, root, cards, ideas, color, 8);
    setQuestions(quick);
    if (quick.length >= 8) return;
    setLoadingMore(true);
    (async () => {
      const extra: QuizQuestion[] = [];
      const candidates = [...cards].filter((c) => c.alternatives.length > 0).sort(() => Math.random() - 0.5);
      for (const c of candidates) {
        if (cancelled || quick.length + extra.length >= 8) break;
        try {
          const q = await engineMistakeQuestion(c, color);
          if (q && !cancelled) {
            extra.push(q);
            setQuestions([...quick, ...extra]);
          }
        } catch {
          break;
        }
      }
      if (!cancelled) setLoadingMore(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [tree, root, cards, ideas, color, round]);
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [score, setScore] = useState(0);

  const restart = () => {
    setRound((r) => r + 1);
    setIdx(0);
    setPicked(null);
    setScore(0);
  };

  if (questions.length === 0 && loadingMore) {
    return <div className="text-xs text-zinc-400">Preparing questions with Stockfish…</div>;
  }

  if (questions.length === 0) {
    return (
      <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-5 text-sm text-zinc-300 max-w-2xl">
        There is not enough material in this opening to build a quiz yet. Try the Surprise drill instead.
      </div>
    );
  }

  if (idx >= questions.length && loadingMore) {
    return <div className="text-xs text-zinc-400">Preparing the next question…</div>;
  }

  if (idx >= questions.length) {
    return (
      <div className="rounded-2xl bg-gradient-to-br from-[#81b64c]/15 to-[#1e1d1a] border border-[#81b64c]/35 p-5 space-y-3 max-w-xl">
        <div className="text-base font-extrabold text-white">
          {score} / {questions.length} correct
        </div>
        <p className="text-xs text-zinc-300">
          {score === questions.length ? 'Perfect. Move on to the Surprise drill.' : 'Run it again. The questions change each time.'}
        </p>
        <button
          onClick={restart}
          className="px-3.5 py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" /> New quiz
        </button>
      </div>
    );
  }

  const q = questions[idx];
  const answered = picked !== null;
  const correct = picked === q.correctId;

  const choose = (id: string) => {
    if (answered) return;
    setPicked(id);
    if (id === q.correctId) setScore((s) => s + 1);
    void logDailyActivity(1);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] gap-5 items-start">
      <div className="w-full max-w-[420px] mx-auto lg:mx-0">
        {q.fen ? (
          <ChessBoardStage
            fen={q.fen}
            orientation={q.orientation}
            theme={boardTheme}
            interactive={false}
            lastMove={q.last ?? null}
          />
        ) : (
          <div className="aspect-square rounded-md bg-[#1e1d1a] border border-white/[0.08] flex items-center justify-center text-center p-6 text-sm text-zinc-400">
            Think about the plan, not the moves.
          </div>
        )}
      </div>

      <div className="space-y-3 min-w-0">
        <div className="flex items-center justify-between text-[11px] text-zinc-400">
          <span className="font-bold uppercase tracking-wider text-[#9ad163]">{q.title}</span>
          <span>
            Question {idx + 1} of {questions.length}
          </span>
        </div>
        <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-4 text-sm font-semibold text-white leading-relaxed">{q.prompt}</div>

        <div className="space-y-2">
          {q.options.map((o) => {
            const isRight = o.id === q.correctId;
            const isPicked = o.id === picked;
            const tone = !answered
              ? 'bg-[#1e1d1a] hover:bg-[#262522] border-white/[0.08]'
              : isRight
              ? 'bg-emerald-500/15 border-emerald-500/40'
              : isPicked
              ? 'bg-rose-500/15 border-rose-500/40'
              : 'bg-[#1e1d1a] border-white/[0.05] opacity-60';
            return (
              <button
                key={o.id}
                onClick={() => choose(o.id)}
                disabled={answered}
                className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs font-semibold text-zinc-100 flex items-center gap-2 cursor-pointer disabled:cursor-default ${tone}`}
              >
                <span className="flex-1">{o.label}</span>
                {answered && isRight && <Check className="w-4 h-4 text-[#9ad163]" />}
                {answered && isPicked && !isRight && <X className="w-4 h-4 text-rose-300" />}
              </button>
            );
          })}
        </div>

        {answered && (
          <div className={`rounded-2xl border p-3.5 space-y-2 ${correct ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-rose-500/10 border-rose-500/30'}`}>
            <div className="text-xs font-extrabold text-white">{correct ? 'Correct!' : 'Not quite.'}</div>
            <p className="text-xs text-zinc-200 leading-relaxed">{q.explain}</p>
            <button
              onClick={() => {
                setIdx((i) => i + 1);
                setPicked(null);
              }}
              className="px-3.5 py-1.5 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-xs font-extrabold cursor-pointer"
            >
              {idx + 1 < questions.length ? 'Next question' : 'See result'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

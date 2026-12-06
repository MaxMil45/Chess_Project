import React, { useCallback, useEffect, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Flame,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Lightbulb,
  RotateCcw,
} from 'lucide-react';
import { db } from '../../db/database';
import type { MistakeTag, NemesisCard } from '../../types/chess';
import { TAG_LABEL } from '../review/gameStats';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { playMoveSound, tryMove } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import {
  formatDueRelative,
  scheduleNextReview,
  type ReviewGrade,
} from '../../analysis/spacedRepetition';

interface NemesisViewProps {
  onNemesisUpdated: () => void;
}

export const NemesisView: React.FC<NemesisViewProps> = ({ onNemesisUpdated }) => {
  const { boardTheme } = useAppStore();
  const [cards, setCards] = useState<NemesisCard[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fen, setFen] = useState<string>('');
  const [solved, setSolved] = useState(false);
  const [failedAttempt, setFailedAttempt] = useState(false);
  const [hintArrow, setHintArrow] = useState<BoardArrow | null>(null);
  const [message, setMessage] = useState<string>('');
  const [filter, setFilter] = useState<MistakeTag | null>(null);

  const loadCards = useCallback(async () => {
    const all = await db.nemesisCards.orderBy('dueAt').toArray();
    setCards(all);
    if (all.length > 0 && (!selectedId || !all.some((c) => c.id === selectedId))) {
      setSelectedId(all[0].id);
    } else if (all.length === 0) {
      setSelectedId(null);
    }
    onNemesisUpdated();
  }, [selectedId, onNemesisUpdated]);

  useEffect(() => {
    loadCards();
  }, [loadCards]);

  const tagsPresent = Array.from(new Set(cards.flatMap((c) => c.tags ?? []))).filter((t) => t !== 'positional') as MistakeTag[];
  const visible = filter ? cards.filter((c) => c.tags?.includes(filter)) : cards;
  useEffect(() => {
    if (filter && !cards.some((c) => c.tags?.includes(filter))) setFilter(null);
  }, [cards, filter]);
  const activeCard = visible.find((c) => c.id === selectedId) || visible[0] || null;

  useEffect(() => {
    if (activeCard) {
      setFen(activeCard.fen);
      setSolved(false);
      setFailedAttempt(false);
      setHintArrow(null);
      setMessage(
        `Earlier in "${activeCard.sourceTitle}", you played ${activeCard.yourBadMoveSan} (-${activeCard.winProbDrop}% win chance). Find the stronger move!`
      );
    }
  }, [activeCard]);

  const handleMove = (from: string, to: string, promotion?: string) => {
    if (!activeCard || solved) return;
    const chess = new Chess(fen);
    const mv = tryMove(chess, from, to, promotion);
    if (!mv) return;
    const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;

    if (uci === activeCard.bestMoveUci) {
      playMoveSound(mv, chess.inCheck());
      soundFX.playSuccess();
      setFen(chess.fen());
      setSolved(true);
      setHintArrow(null);
      setMessage(
        `Nailed it! ${activeCard.bestMoveSan} is Stockfish 19’s best move.${
          activeCard.why ? ` Why it matters: ${activeCard.why}` : ''
        } Grade your recall below to schedule your next spaced review.`
      );
    } else {
      soundFX.playError();
      setFailedAttempt(true);
      setMessage(
        `${mv.san} isn’t the sharpest reply here. Hint: look for ${activeCard.bestMoveSan[0]}... or click Show Answer.`
      );
    }
  };

  const handleGrade = async (grade: ReviewGrade) => {
    if (!activeCard) return;
    const nextSrs = scheduleNextReview(
      {
        intervalDays: activeCard.intervalDays,
        easeFactor: activeCard.easeFactor,
        reps: activeCard.reps,
        lapses: activeCard.lapses,
      },
      grade
    );
    await db.nemesisCards.put({ ...activeCard, ...nextSrs });
    await loadCards();
  };

  const handleDeleteCard = async (id: string) => {
    await db.nemesisCards.delete(id);
    await loadCards();
  };

  if (!activeCard) {
    return (
      <div className="h-full flex items-center justify-center p-8 bg-[#161512]">
        <div className="max-w-md text-center p-8 rounded-2xl bg-[#1e1d1a] border border-white/[0.07]">
          <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center">
            <Flame className="w-7 h-7 text-rose-400" />
          </div>
          <h2 className="text-lg font-bold text-white mb-2">Your Nemesis Deck is Clean!</h2>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Whenever you drop more than 12% win probability during <strong>Situations</strong>,{' '}
            <strong>Pawn Races</strong>, or <strong>Openings</strong>, KnightForge automatically
            captures that exact position here and schedules spaced-repetition reviews so you never
            repeat the same blunder twice.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex overflow-hidden">
      {/* Left Queue */}
      <div className="w-[280px] shrink-0 bg-[#1d1c19] border-r border-white/[0.07] flex flex-col">
        <div className="p-3.5 border-b border-white/[0.07]">
          <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Flame className="w-4 h-4 text-rose-400" /> Nemesis Deck ({cards.length})
          </h2>
          <p className="text-[11px] text-zinc-400">Your personal auto-captured blind spots</p>
        </div>

        {tagsPresent.length > 0 && (
          <div className="flex flex-wrap gap-1 px-2 pt-2">
            {[null, ...tagsPresent].map((t) => (
              <button
                key={t ?? 'all'}
                onClick={() => setFilter(t)}
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer ${
                  filter === t ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-500/50' : 'bg-[#2a2925] text-zinc-400'
                }`}
              >
                {t ? TAG_LABEL[t] : 'All'}
              </button>
            ))}
          </div>
        )}
        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {visible.map((c) => {
            const active = c.id === activeCard.id;
            const due = c.dueAt <= Date.now();
            return (
              <div
                key={c.id}
                onClick={() => setSelectedId(c.id)}
                className={`p-2.5 rounded-xl border transition cursor-pointer ${
                  active
                    ? 'bg-[#2a2925] border-rose-500/50'
                    : 'bg-[#21201d] border-white/[0.04] hover:bg-[#262522]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-100 leading-snug">
                    {c.sourceTitle}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteCard(c.id);
                    }}
                    className="text-zinc-500 hover:text-rose-400 cursor-pointer"
                    title="Remove card"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px]">
                  <span className="text-rose-400 font-mono">
                    Played {c.yourBadMoveSan} (-{c.winProbDrop}%)
                  </span>
                  <span className={due ? 'text-amber-400 font-bold' : 'text-zinc-500'}>
                    {formatDueRelative(c.dueAt)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Center Board */}
      <div className="flex-1 flex flex-col items-center justify-center p-4 bg-[#161512]">
        <div className="w-full max-w-[min(74vh,620px)]">
          <ChessBoardStage
            fen={fen || activeCard.fen}
            orientation={activeCard.playerColor === 'w' ? 'white' : 'black'}
            theme={boardTheme}
            interactive={!solved}
            allowedColor={activeCard.playerColor}
            onMove={handleMove}
            customArrows={hintArrow ? [hintArrow] : []}
          />
        </div>
      </div>

      {/* Right Spaced Repetition Grader */}
      <div className="w-[340px] shrink-0 bg-[#1e1d1a] border-l border-white/[0.07] flex flex-col p-4 gap-4">
        <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-3.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-rose-400 mb-1">
            Blunder Replay • {activeCard.sourceModule === 'review' ? 'game review' : activeCard.sourceModule}
          </div>
          <div className="text-sm font-bold text-white mb-2">{activeCard.sourceTitle}</div>
          <p className="text-xs text-zinc-300 leading-relaxed">{message}</p>
        </div>

        {solved ? (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-4 space-y-3">
            <div className="flex items-center gap-2 text-emerald-300 font-bold text-xs">
              <CheckCircle2 className="w-4 h-4" />
              Schedule Next Review (SM-2)
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { g: 'again', label: 'Again (15m)', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
                  { g: 'hard', label: 'Hard', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
                  { g: 'good', label: 'Good', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
                  { g: 'easy', label: 'Easy', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
                ] as const
              ).map((btn) => (
                <button
                  key={btn.g}
                  onClick={() => handleGrade(btn.g)}
                  className={`py-2.5 rounded-lg border text-xs font-bold transition cursor-pointer hover:brightness-110 ${btn.cls}`}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {failedAttempt && (
              <div className="p-3 rounded-lg bg-amber-500/15 border border-amber-500/30 text-xs text-amber-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Avoid {activeCard.yourBadMoveSan} — look for forcing active moves!</span>
              </div>
            )}
            <button
              onClick={() => {
                setHintArrow({
                  from: activeCard.bestMoveUci.slice(0, 2),
                  to: activeCard.bestMoveUci.slice(2, 4),
                  color: '#81b64c',
                  label: '★',
                });
                if (activeCard.why) setMessage(`${activeCard.bestMoveSan} was best. ${activeCard.why}`);
              }}
              className="w-full py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Lightbulb className="w-4 h-4 text-amber-400" /> Show Best Move ({activeCard.bestMoveSan})
            </button>
            <button
              onClick={() => {
                setFen(activeCard.fen);
                setSolved(false);
                setFailedAttempt(false);
                setHintArrow(null);
              }}
              className="w-full py-2 rounded-xl bg-[#24231f] hover:bg-[#2c2a26] text-zinc-400 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Board
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

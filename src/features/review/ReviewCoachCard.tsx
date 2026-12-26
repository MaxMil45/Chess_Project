import React, { useMemo } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowRight,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Clock,
  BookmarkPlus,
  Eye,
  Lightbulb,
  Pause,
  Play,
  RotateCcw,
  Star,
  Target,
} from 'lucide-react';
import type { AnalyzedMove, Color, EvalScore } from '../../types/chess';
import {
  evalToWhiteWinPercent,
  formatEvalScore,
  getClassificationMeta,
} from '../../engine/moveClassifier';
import { isError, TAG_LABEL } from './gameStats';
import { formatClock } from './thinkTime';
import { nextTimeTip } from '../../analysis/mistakeCoach';
import { ConsequenceList } from '../../components/training/ConsequenceList';
import { explainGoodMove } from '../../analysis/positionalCoach';

const PIECE_VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START_COUNTS: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const PIECE_GLYPHS: Record<Color, Record<string, string>> = {
  w: { q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};

function computeMaterial(fen: string): {
  capturedByWhite: string[];
  capturedByBlack: string[];
  whiteAdv: number;
} {
  const counts: Record<Color, Record<string, number>> = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 },
  };
  try {
    const ch = new Chess(fen);
    for (const row of ch.board()) {
      for (const cell of row) {
        if (!cell || cell.type === 'k') continue;
        counts[cell.color][cell.type]++;
      }
    }
  } catch {
    return { capturedByWhite: [], capturedByBlack: [], whiteAdv: 0 };
  }

  let wPts = 0;
  let bPts = 0;
  const capturedByWhite: string[] = [];
  const capturedByBlack: string[] = [];
  for (const type of ['q', 'r', 'b', 'n', 'p']) {
    wPts += counts.w[type] * PIECE_VALUES[type];
    bPts += counts.b[type] * PIECE_VALUES[type];
    const blackLost = Math.max(0, START_COUNTS[type] - counts.b[type]);
    const whiteLost = Math.max(0, START_COUNTS[type] - counts.w[type]);
    for (let i = 0; i < blackLost; i++) capturedByWhite.push(PIECE_GLYPHS.b[type]);
    for (let i = 0; i < whiteLost; i++) capturedByBlack.push(PIECE_GLYPHS.w[type]);
  }
  return { capturedByWhite, capturedByBlack, whiteAdv: wPts - bPts };
}

export const PlayerBar: React.FC<{
  name: string;
  elo?: number;
  side: Color;
  fen: string;
  clockSec?: number;
  isTurn: boolean;
}> = ({ name, elo, side, fen, clockSec, isTurn }) => {
  const mat = useMemo(() => computeMaterial(fen), [fen]);
  const captured = side === 'w' ? mat.capturedByWhite : mat.capturedByBlack;
  const adv = side === 'w' ? mat.whiteAdv : -mat.whiteAdv;
  const clockStr = formatClock(clockSec);

  return (
    <div className="flex items-center justify-between gap-2 px-1 py-0.5">
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`w-6 h-6 rounded-md flex items-center justify-center text-xs font-black shrink-0 border ${
            side === 'w'
              ? 'bg-zinc-200 text-zinc-900 border-zinc-400'
              : 'bg-[#2a2925] text-zinc-200 border-white/15'
          }`}
        >
          {side === 'w' ? '♔' : '♚'}
        </span>
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5 text-xs">
            <span className="font-bold text-white truncate">{name || (side === 'w' ? 'White' : 'Black')}</span>
            {elo ? <span className="text-zinc-400 font-mono text-xs">({elo})</span> : null}
          </div>
          {(captured.length > 0 || adv > 0) && (
            <div className="flex items-center gap-1 text-xs leading-none text-zinc-400 mt-0.5">
              <span className="tracking-tighter">{captured.slice(0, 12).join('')}</span>
              {adv > 0 && <span className="font-mono font-bold text-zinc-300 text-[11px]">+{adv}</span>}
            </div>
          )}
        </div>
      </div>

      {clockStr && (
        <div
          className={`px-2.5 py-1 rounded-md font-mono text-xs font-extrabold flex items-center gap-1.5 shrink-0 ${
            isTurn
              ? 'bg-white text-[#161512]'
              : 'bg-[#252420] text-zinc-400 border border-white/[0.06]'
          }`}
        >
          <Clock className="w-3 h-3 opacity-70" />
          {clockStr}
        </div>
      )}
    </div>
  );
};

/** Clean stylized coach avatar badge (zero external assets). */
const CoachAvatar: React.FC = () => (
  <div className="w-12 h-12 rounded-xl bg-gradient-to-b from-[#2f332c] to-[#1f211d] border border-white/10 flex items-center justify-center shrink-0 shadow-inner">
    <svg viewBox="0 0 40 40" className="w-10 h-10" aria-hidden="true">
      <circle cx="20" cy="15" r="7.5" fill="#e8c39e" />
      <path d="M12.5 14c0-5 3.5-8 7.5-8s7.5 3 7.5 8c-2-2.2-4.5-3-7.5-3s-5.5.8-7.5 3z" fill="#4a3728" />
      <path d="M13 17.5c1.5 4.2 12.5 4.2 14 0 .2 3.2-2.6 6-7 6s-7.2-2.8-7-6z" fill="#4a3728" />
      <rect x="14.2" y="13.5" width="4.6" height="3" rx="1" fill="none" stroke="#1f1e1a" strokeWidth="1.2" />
      <rect x="21.2" y="13.5" width="4.6" height="3" rx="1" fill="none" stroke="#1f1e1a" strokeWidth="1.2" />
      <line x1="18.8" y1="15" x2="21.2" y2="15" stroke="#1f1e1a" strokeWidth="1.1" />
      <path d="M8 36c1-7.5 6-11 12-11s11 3.5 12 11z" fill="#3a4f66" />
      <path d="M17 25l3 4 3-4z" fill="#e8e6e1" />
    </svg>
  </div>
);

function verdictPhrase(m: AnalyzedMove): string {
  switch (m.classification) {
    case 'brilliant':
      return `${m.san} is brilliant!`;
    case 'great':
      return `${m.san} is a great move!`;
    case 'best':
      return `${m.san} is best`;
    case 'excellent':
      return `${m.san} is excellent`;
    case 'good':
      return `${m.san} is good`;
    case 'book':
      return `${m.san} is a book move`;
    case 'inaccuracy':
      return `${m.san} is an inaccuracy`;
    case 'mistake':
      return `${m.san} is a mistake`;
    case 'miss':
      return `${m.san} is a miss`;
    case 'blunder':
      return `${m.san} is a blunder`;
    default:
      return `${m.san}`;
  }
}

function defaultExplanation(m: AnalyzedMove): string {
  // Reviews saved before this was said keep their old text.
  if (m.san.endsWith('#')) return `${m.san} is checkmate.`;
  if (m.reason) return m.reason;
  const positionalNote = explainGoodMove(m.fenBefore, m.uci, m.color, m.phase ?? 'middlegame');
  switch (m.classification) {
    case 'book':
      return 'Follows standard opening theory.';
    case 'brilliant':
      return 'A rare sacrifice that keeps or improves your position even under best defense.';
    case 'great':
      return positionalNote
        ? `The only move that keeps control of the position. ${positionalNote}`
        : 'The only move that keeps control of the position.';
    case 'best':
      return positionalNote
        ? `${positionalNote} Matches Stockfish’s #1 choice.`
        : 'Matches Stockfish’s #1 choice in this position.';
    case 'excellent':
      return positionalNote
        ? `${positionalNote} Very close to Stockfish’s top move.`
        : 'Very close to the engine’s top choice with almost no loss in winning chances.';
    case 'good':
      return m.bestMoveSan && m.bestMoveUci !== m.uci
        ? `${positionalNote ? `${positionalNote} ` : 'A solid move. '}${m.bestMoveSan} was slightly stronger.`
        : positionalNote ?? 'A solid, playable move.';
    default:
      return m.bestMoveSan ? `${m.bestMoveSan} was stronger here.` : 'Step through the game to inspect each move.';
  }
}

export interface BestPreviewState {
  /** 'replace' = replaces the played move with the better move; 'next' = previews best next move from current position */
  mode: 'replace' | 'next';
  san: string;
  uci: string;
  fenAfter: string;
  lastMove: [string, string];
  pv: string[];
  baseFen: string;
}

interface ReviewCoachCardProps {
  activeMove: AnalyzedMove | null;
  activeEval: EvalScore | null;
  bestPreview: BestPreviewState | null;
  canShowBest: boolean;
  showExplain: boolean;
  onToggleExplain: () => void;
  onToggleBest: () => void;
  onNext: () => void;
  canNext: boolean;
  userColor: Color;
  onWatchRefutation: (m: AnalyzedMove) => void;
  onWatchBestLine: (baseFen: string, pv: string[]) => void;
  onTryIt: (m: AnalyzedMove) => void;
  onSavePuzzle: (m: AnalyzedMove) => void;
  scanning: boolean;
  hasGame: boolean;
  isAtStart: boolean;
  openingName?: string | null;
  /** How long the player took over this move, when that is worth a look. */
  clockNote?: string | null;
}

export const ReviewCoachCard: React.FC<ReviewCoachCardProps> = ({
  activeMove,
  activeEval,
  bestPreview,
  canShowBest,
  showExplain,
  onToggleExplain,
  onToggleBest,
  onNext,
  canNext,
  userColor,
  onWatchRefutation,
  onWatchBestLine,
  onTryIt,
  onSavePuzzle,
  scanning,
  hasGame,
  isAtStart,
  openingName,
  clockNote,
}) => {
  const meta = getClassificationMeta(activeMove?.classification);
  const evalText = activeEval ? formatEvalScore(activeEval) : '';

  const headline = bestPreview
    ? bestPreview.mode === 'replace'
      ? `${bestPreview.san} was best`
      : `${bestPreview.san} is best next`
    : activeMove
    ? verdictPhrase(activeMove)
    : scanning
    ? 'Analysing game…'
    : hasGame && isAtStart
    ? openingName
      ? `Ready · ${openingName}`
      : 'Game ready — press Next'
    : 'Pick a game to start';

  const badgeSymbol = bestPreview ? '★' : meta.symbol;
  const badgeColor = bestPreview ? '#81b64c' : meta.color;

  const autoExpand =
    showExplain ||
    !!bestPreview ||
    (activeMove !== null &&
      (isError(activeMove) || activeMove.showReason || activeMove.classification === 'brilliant' || activeMove.classification === 'great'));

  const moveExplanation = useMemo(
    () => (activeMove ? defaultExplanation(activeMove) : ''),
    [activeMove]
  );

  const detailText = bestPreview
    ? bestPreview.mode === 'replace' && activeMove
      ? `Playing ${bestPreview.san} instead of ${activeMove.san} avoids dropping ${Math.round(
          activeMove.winProbDrop ?? 0
        )}% win chances.`
      : `${bestPreview.san} is Stockfish’s #1 continuation from this position.`
    : activeMove
    ? moveExplanation
    : hasGame
    ? 'Click Next (or press →) to step move by move, Explain for tactical details, and Best to see Stockfish’s top move on the board.'
    : 'Load a Chess.com or Lichess game on the left, or paste any PGN.';

  return (
    <div className="p-3 border-b border-white/[0.07] bg-[#22211d] space-y-2.5">
      {/* Coach Avatar + Crisp Chess.com Speech Bubble */}
      {/* Long explanations scroll here, so Next and the move list stay on screen. */}
      <div className="flex items-start gap-2.5 lg:max-h-[46vh] lg:overflow-y-auto">
        <CoachAvatar />
        <div className="relative flex-1 min-w-0 rounded-xl bg-[#f4f3ef] text-[#1f1e1a] px-3 py-2.5 shadow-sm">
          {/* Speech triangle */}
          <div
            className="absolute -left-1.5 top-4 w-3 h-3 bg-[#f4f3ef] rotate-45 rounded-[2px]"
            aria-hidden="true"
          />
          <div className="relative flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {badgeSymbol && (
                <span
                  className="w-5 h-5 rounded-full inline-flex items-center justify-center text-[11px] font-black text-white shrink-0 leading-none shadow-xs"
                  style={{ backgroundColor: badgeColor }}
                >
                  {badgeSymbol}
                </span>
              )}
              <span className="text-[13px] font-extrabold tracking-tight truncate">{headline}</span>
            </div>
            {evalText && (
              <span className="shrink-0 px-2 py-0.5 rounded-md bg-[#e4e2dc] text-[#262522] font-mono text-xs font-extrabold">
                {evalText}
              </span>
            )}
          </div>

          {autoExpand && (
            <div className="relative mt-1.5 space-y-2">
              <p className="text-[13px] text-[#33312d] leading-snug">{detailText}</p>
              {!bestPreview && activeMove && isError(activeMove) && (
                <>
                  <ConsequenceList
                    tone="light"
                    fen={activeMove.fenBefore}
                    playedUci={activeMove.uci}
                    replyPv={activeMove.replyPv}
                    bestUci={activeMove.bestMoveUci}
                    reason={activeMove.reason}
                  />
                  {activeMove.winProbBefore !== undefined && activeMove.winProbAfter !== undefined && (
                    <p className="text-[13px] text-[#33312d] leading-snug">
                      <b>Cost:</b> winning chances went from {Math.round(activeMove.winProbBefore)}% to{' '}
                      {Math.round(activeMove.winProbAfter)}%.
                    </p>
                  )}
                </>
              )}
              {!bestPreview && clockNote && (
                <p className="text-[13px] text-[#33312d] leading-snug flex gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#6b675e] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{clockNote}</span>
                </p>
              )}
              {!bestPreview && activeMove && activeMove.color === userColor && isError(activeMove) && activeMove.tags?.length !== 0 && (
                <p className="text-[13px] text-[#33312d] leading-snug flex gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    <b>Next time:</b> {nextTimeTip(activeMove.tags, activeMove.phase)}
                  </span>
                </p>
              )}

              {!bestPreview && (activeMove?.tacticalMotif || (activeMove?.tags && activeMove.tags.length > 0)) && (
                <div className="flex flex-wrap gap-1">
                  {activeMove.tacticalMotif && (
                    <span className="inline-block px-2 py-0.5 rounded bg-amber-500/20 text-amber-900 text-[11px] font-extrabold">
                      Motif: {activeMove.tacticalMotif}
                    </span>
                  )}
                  {activeMove.tags?.slice(0, 2).map((t) => (
                    <span
                      key={t}
                      className="inline-block px-2 py-0.5 rounded bg-[#e4e2dc] text-[#3a3833] text-[11px] font-bold"
                    >
                      {TAG_LABEL[t]}
                    </span>
                  ))}
                </div>
              )}

              {bestPreview && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {bestPreview.pv.length > 0 && (
                    <button
                      onClick={() => onWatchBestLine(bestPreview.baseFen, bestPreview.pv)}
                      className="px-2 py-1 rounded-md bg-[#81b64c] hover:bg-[#71a340] text-white text-[11px] font-extrabold flex items-center gap-1 cursor-pointer"
                    >
                      <Play className="w-2.5 h-2.5 fill-current" /> Show follow-up
                    </button>
                  )}
                  <button
                    onClick={onToggleBest}
                    className="px-2 py-1 rounded-md bg-[#e4e2dc] hover:bg-[#d8d5cd] text-[#262522] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-2.5 h-2.5" /> Back to {activeMove?.san ?? 'game'}
                  </button>
                </div>
              )}

              {!bestPreview && activeMove && isError(activeMove) && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  <button
                    disabled={scanning}
                    onClick={() => onWatchRefutation(activeMove)}
                    className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Play className="w-2.5 h-2.5 fill-current" /> Why it fails
                  </button>
                  {activeMove.bestMoveUci && (
                    <button
                      disabled={scanning}
                      onClick={() =>
                        onWatchBestLine(
                          activeMove.fenBefore,
                          activeMove.bestPv?.length ? activeMove.bestPv : [activeMove.bestMoveUci!]
                        )
                      }
                      className="px-2 py-1 rounded-md bg-[#81b64c] hover:bg-[#71a340] disabled:opacity-40 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Play className="w-2.5 h-2.5 fill-current" /> Best line
                    </button>
                  )}
                  {activeMove.color === userColor && (
                    <>
                      <button
                        onClick={() => onTryIt(activeMove)}
                        className="px-2 py-1 rounded-md bg-[#e4e2dc] hover:bg-[#d6d3ca] text-[#262522] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Target className="w-2.5 h-2.5 text-[#5a8b2c]" /> Try it
                      </button>
                      <button
                        onClick={() => onSavePuzzle(activeMove)}
                        className="px-2 py-1 rounded-md bg-[#e4e2dc] hover:bg-[#d6d3ca] text-[#262522] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <BookmarkPlus className="w-2.5 h-2.5 text-[#5a8b2c]" /> Save
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Chess.com Iconic 3-Button Row: Explain · Best · Next */}
      <div className="grid grid-cols-3 gap-1.5">
        <button
          onClick={onToggleExplain}
          disabled={!activeMove}
          title="Toggle move explanation (E)"
          className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-40 ${
            showExplain
              ? 'bg-[#383631] text-white ring-1 ring-white/25'
              : 'bg-[#2c2a26] hover:bg-[#35332e] text-zinc-200'
          }`}
        >
          <Lightbulb className="w-3.5 h-3.5 text-amber-300" /> Explain
        </button>

        <button
          onClick={onToggleBest}
          disabled={!canShowBest}
          title="Show Stockfish's best move on the board (B)"
          className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-40 ${
            bestPreview
              ? 'bg-[#81b64c]/25 text-[#9ad163] ring-1 ring-[#81b64c]/70'
              : 'bg-[#2c2a26] hover:bg-[#35332e] text-zinc-200'
          }`}
        >
          <Star className={`w-3.5 h-3.5 ${bestPreview ? 'fill-[#9ad163] text-[#9ad163]' : 'text-zinc-200'}`} />
          {bestPreview ? 'Showing' : 'Best'}
        </button>

        <button
          onClick={onNext}
          disabled={!canNext}
          title="Next move (→)"
          className="py-2 rounded-lg bg-[#81b64c] hover:bg-[#95c961] disabled:opacity-40 text-[#161512] text-xs font-extrabold flex items-center justify-center gap-1 transition cursor-pointer shadow-sm"
        >
          <ArrowRight className="w-3.5 h-3.5 stroke-[2.5]" /> Next
        </button>
      </div>
    </div>
  );
};

/** Chess.com-style filled advantage graph (white area above, dark below, colored error dots + green playhead). */
export const AdvantageGraph: React.FC<{
  moves: AnalyzedMove[];
  viewPly: number;
  onJump: (ply: number) => void;
}> = ({ moves, viewPly, onJump }) => {
  const { whiteArea, dots } = useMemo(() => {
    if (moves.length === 0) return { whiteArea: '', dots: [] as { x: number; y: number; color: string }[] };
    const pts: { x: number; y: number; m: AnalyzedMove }[] = moves.map((m, idx) => {
      const x = (idx / Math.max(1, moves.length - 1)) * 300;
      const wPct = m.evalAfter ? evalToWhiteWinPercent(m.evalAfter) : 50;
      const y = 60 - (wPct / 100) * 60;
      return { x, y, m };
    });
    const poly = [
      `0,60`,
      ...pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`),
      `300,60`,
    ].join(' ');
    const markSet = new Set(['blunder', 'mistake', 'miss', 'brilliant', 'great']);
    const d = pts
      .filter((p) => p.m.classification && markSet.has(p.m.classification))
      .map((p) => ({
        x: p.x,
        y: p.y,
        color: getClassificationMeta(p.m.classification).color,
      }));
    return { whiteArea: poly, dots: d };
  }, [moves]);

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Game advantage graph"
      aria-valuemin={0}
      aria-valuemax={moves.length}
      aria-valuenow={viewPly}
      className="relative h-14 w-full rounded-lg bg-[#3a3834] border border-white/[0.08] overflow-hidden cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#81b64c]"
      title="Advantage graph — click or use arrow keys to jump"
      onKeyDown={(e) => {
        if (moves.length === 0) return;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onJump(Math.max(0, viewPly - 1));
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          onJump(Math.min(moves.length, viewPly + 1));
        } else if (e.key === 'Home') {
          e.preventDefault();
          onJump(0);
        } else if (e.key === 'End') {
          e.preventDefault();
          onJump(moves.length);
        }
      }}
      onClick={(e) => {
        if (moves.length === 0) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        onJump(Math.max(1, Math.round(ratio * moves.length)));
      }}
    >
      <svg viewBox="0 0 300 60" preserveAspectRatio="none" className="w-full h-full">
        {whiteArea && <polygon points={whiteArea} fill="#e8e6e1" />}
        <line x1="0" y1="30" x2="300" y2="30" stroke="#71717a" strokeOpacity="0.45" strokeWidth="1" />
        {moves.length > 0 && viewPly > 0 && (
          <line
            x1={((viewPly - 1) / Math.max(1, moves.length - 1)) * 300}
            y1="0"
            x2={((viewPly - 1) / Math.max(1, moves.length - 1)) * 300}
            y2="60"
            stroke="#81b64c"
            strokeWidth="2"
          />
        )}
      </svg>
      {/* Crisp circular dots (rendered outside non-uniform SVG scaling so they stay perfectly round) */}
      {dots.map((d, i) => (
        <span
          key={i}
          className="pointer-events-none absolute w-2 h-2 rounded-full -translate-x-1/2 -translate-y-1/2 ring-1 ring-black/40"
          style={{
            left: `${(d.x / 300) * 100}%`,
            top: `${(d.y / 60) * 100}%`,
            backgroundColor: d.color,
          }}
        />
      ))}
    </div>
  );
};

/** Chess.com-style 5-button bottom transport bar: |<  <  Play/Pause  >  >| */
export const TransportBar: React.FC<{
  canPrev: boolean;
  canNext: boolean;
  autoPlaying: boolean;
  onFirst: () => void;
  onPrev: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onLast: () => void;
}> = ({ canPrev, canNext, autoPlaying, onFirst, onPrev, onTogglePlay, onNext, onLast }) => (
  <div className="grid grid-cols-5 gap-1.5">
    <button
      onClick={onFirst}
      disabled={!canPrev}
      title="First move (Home)"
      aria-label="First move"
      className="py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-35 text-zinc-200 flex items-center justify-center cursor-pointer"
    >
      <ChevronFirst className="w-4 h-4" />
    </button>
    <button
      onClick={onPrev}
      disabled={!canPrev}
      title="Previous move (←)"
      aria-label="Previous move"
      className="py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-35 text-zinc-200 flex items-center justify-center cursor-pointer"
    >
      <ChevronLeft className="w-4 h-4" />
    </button>
    <button
      onClick={onTogglePlay}
      disabled={!canNext && !autoPlaying}
      title={autoPlaying ? 'Pause (Space)' : 'Auto-play moves (Space)'}
      aria-label={autoPlaying ? 'Pause auto-play' : 'Auto-play moves'}
      className={`py-2 rounded-lg flex items-center justify-center cursor-pointer disabled:opacity-35 ${
        autoPlaying
          ? 'bg-[#81b64c] text-[#161512]'
          : 'bg-[#2c2a26] hover:bg-[#383631] text-zinc-200'
      }`}
    >
      {autoPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
    </button>
    <button
      onClick={onNext}
      disabled={!canNext}
      title="Next move (→)"
      aria-label="Next move"
      className="py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-35 text-zinc-200 flex items-center justify-center cursor-pointer"
    >
      <ChevronRight className="w-4 h-4" />
    </button>
    <button
      onClick={onLast}
      disabled={!canNext}
      title="Last move (End)"
      aria-label="Last move"
      className="py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-35 text-zinc-200 flex items-center justify-center cursor-pointer"
    >
      <ChevronLast className="w-4 h-4" />
    </button>
  </div>
);

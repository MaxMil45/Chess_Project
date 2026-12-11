import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Key } from '@lichess-org/chessground/types';
import { Chess } from 'chess.js';
import type { BoardTheme, Color } from '../../types/chess';
import { analyzePawnGeometry, sqToCoords } from '../../analysis/pawnGeometry';
import { analyzeBoardVision } from '../../analysis/boardVision';

export interface BoardArrow {
  from: string;
  to: string;
  color: string;
  label?: string;
}

interface ChessBoardStageProps {
  fen: string;
  orientation: 'white' | 'black';
  theme: BoardTheme;
  interactive?: boolean;
  allowedColor?: Color | 'both';
  lastMove?: [string, string] | null;
  onMove?: (from: string, to: string, promotion?: string) => void;
  showPawnGeometry?: boolean;
  showBoardVision?: boolean;
  customArrows?: BoardArrow[];
  highlightedSquares?: { square: string; color: string }[];
  onSquareClick?: (square: string) => void;
  calculationLockMode?: boolean;
  hideCoordinates?: boolean;
  /** A small medal on a square's top-right corner, e.g. the move-quality symbol in Review. */
  badge?: { square: string; symbol: string; color: string } | null;
}

function squareToSvgCenter(sq: string, orientation: 'white' | 'black'): { x: number; y: number } {
  const { file, rank } = sqToCoords(sq);
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 8 - rank : rank - 1;
  return { x: col * 100 + 50, y: row * 100 + 50 };
}

function squareToSvgRect(sq: string, orientation: 'white' | 'black'): { x: number; y: number } {
  const { file, rank } = sqToCoords(sq);
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 8 - rank : rank - 1;
  return { x: col * 100, y: row * 100 };
}

export const ChessBoardStage: React.FC<ChessBoardStageProps> = ({
  fen,
  orientation,
  theme,
  interactive = true,
  allowedColor = 'both',
  lastMove = null,
  onMove,
  showPawnGeometry = false,
  showBoardVision = false,
  customArrows = [],
  highlightedSquares = [],
  onSquareClick,
  calculationLockMode = false,
  hideCoordinates = false,
  badge = null,
}) => {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const cgRef = useRef<Api | null>(null);
  const onMoveRef = useRef(onMove);
  const onSquareClickRef = useRef(onSquareClick);
  const fenRef = useRef(fen);
  const calcLockRef = useRef(calculationLockMode);

  onMoveRef.current = onMove;
  onSquareClickRef.current = onSquareClick;
  fenRef.current = fen;
  calcLockRef.current = calculationLockMode;

  // Bumped after every drop so the board re-syncs to the `fen` prop even when the parent
  // rejected the move (otherwise the dragged piece stays on the wrong square).
  const [syncTick, setSyncTick] = useState(0);

  const [pendingPromotion, setPendingPromotion] = useState<{
    from: string;
    to: string;
    color: Color;
  } | null>(null);

  // Compute legal destinations for Chessground
  const { dests, turnColor, inCheck } = useMemo(() => {
    const chess = new Chess(fen);
    const map = new Map<Key, Key[]>();
    const turn = chess.turn() as Color;
    const canMove =
      interactive &&
      !calculationLockMode &&
      (allowedColor === 'both' || allowedColor === turn);

    if (canMove) {
      const moves = chess.moves({ verbose: true });
      for (const m of moves) {
        const list = map.get(m.from as Key) ?? [];
        if (!list.includes(m.to as Key)) list.push(m.to as Key);
        map.set(m.from as Key, list);
        // Castling can also be played by moving the king onto its own rook.
        if (m.flags.includes('k') || m.flags.includes('q')) {
          const rookSq = (m.flags.includes('k') ? 'h' : 'a') + m.from[1];
          if (!list.includes(rookSq as Key)) list.push(rookSq as Key);
        }
      }
    }

    return {
      dests: map,
      turnColor: turn === 'w' ? ('white' as const) : ('black' as const),
      inCheck: chess.inCheck(),
    };
  }, [fen, interactive, allowedColor, calculationLockMode]);

  const pawnGeo = useMemo(
    () => (showPawnGeometry ? analyzePawnGeometry(fen) : null),
    [fen, showPawnGeometry]
  );

  const vision = useMemo(
    () => (showBoardVision ? analyzeBoardVision(fen) : null),
    [fen, showBoardVision]
  );

  // Mount Chessground once
  useEffect(() => {
    if (!boardRef.current) return;
    const api = Chessground(boardRef.current, {
      fen,
      orientation,
      coordinates: true,
      animation: { enabled: true, duration: 180 },
      highlight: { lastMove: true, check: true },
      draggable: { enabled: true, showGhost: true },
      drawable: { enabled: true, visible: true },
      events: {
        select: (key) => {
          if (onSquareClickRef.current) {
            onSquareClickRef.current(key);
          }
        },
      },
      movable: {
        free: false,
        color: 'both',
        dests: new Map(),
        showDests: true,
        events: {
          after: (orig, dest) => {
            setSyncTick((t) => t + 1);
            if (calcLockRef.current) return;
            const chess = new Chess(fenRef.current);
            const piece = chess.get(orig as any);
            // King moved onto its own rook = castling; translate to the king's real destination.
            const target = chess.get(dest as any);
            if (piece?.type === 'k' && target?.type === 'r' && target.color === piece.color) {
              const castleTo = (dest[0] === 'h' ? 'g' : 'c') + dest[1];
              onMoveRef.current?.(orig, castleTo);
              return;
            }
            const isPromo =
              piece?.type === 'p' &&
              ((piece.color === 'w' && dest[1] === '8') ||
                (piece.color === 'b' && dest[1] === '1'));

            if (isPromo) {
              setPendingPromotion({ from: orig, to: dest, color: piece.color });
              return;
            }
            onMoveRef.current?.(orig, dest);
          },
        },
      },
    });
    cgRef.current = api;

    const ro = new ResizeObserver(() => {
      api.redrawAll();
    });
    ro.observe(boardRef.current);

    return () => {
      ro.disconnect();
      api.destroy();
      cgRef.current = null;
    };
  }, []);

  // Sync Chessground state cleanly
  useEffect(() => {
    const api = cgRef.current;
    if (!api) return;
    api.set({
      fen,
      orientation,
      coordinates: !hideCoordinates,
      turnColor,
      check: inCheck,
      lastMove: lastMove ? [lastMove[0] as Key, lastMove[1] as Key] : undefined,
      movable: {
        color:
          interactive && !calculationLockMode
            ? allowedColor === 'both'
              ? 'both'
              : allowedColor === 'w'
              ? 'white'
              : 'black'
            : undefined,
        dests,
      },
    });
  }, [fen, orientation, hideCoordinates, turnColor, inCheck, lastMove, dests, interactive, allowedColor, calculationLockMode, syncTick]);

  const handlePromotionChoice = (promoPiece: 'q' | 'r' | 'b' | 'n') => {
    if (!pendingPromotion) return;
    const { from, to } = pendingPromotion;
    setPendingPromotion(null);
    setSyncTick((t) => t + 1);
    onMove?.(from, to, promoPiece);
  };

  const cancelPromotion = () => {
    setPendingPromotion(null);
    setSyncTick((t) => t + 1);
  };

  return (
    <div
      className={`relative aspect-square w-full select-none rounded-md overflow-hidden shadow-[0_10px_35px_rgba(0,0,0,0.55)] ring-1 ring-white/10 board-theme-${theme}`}
    >
      <div ref={boardRef} className="w-full h-full" />

      {/* Deterministic SVG Overlay Layer (Rule of the Square, Opposition, Board Vision X-Ray, Ghost Calc Arrows) */}
      <svg
        viewBox="0 0 800 800"
        className="pointer-events-none absolute inset-0 h-full w-full z-20"
      >
        <defs>
          <marker
            id="kf-arrow-green"
            markerWidth="4"
            markerHeight="4"
            refX="2.5"
            refY="2"
            orient="auto"
          >
            <polygon points="0 0, 4 2, 0 4" fill="#81b64c" />
          </marker>
          <marker
            id="kf-arrow-cyan"
            markerWidth="4"
            markerHeight="4"
            refX="2.5"
            refY="2"
            orient="auto"
          >
            <polygon points="0 0, 4 2, 0 4" fill="#38bdf8" />
          </marker>
          <marker
            id="kf-arrow-amber"
            markerWidth="4"
            markerHeight="4"
            refX="2.5"
            refY="2"
            orient="auto"
          >
            <polygon points="0 0, 4 2, 0 4" fill="#f59e0b" />
          </marker>
          <marker
            id="kf-arrow-red"
            markerWidth="4"
            markerHeight="4"
            refX="2.5"
            refY="2"
            orient="auto"
          >
            <polygon points="0 0, 4 2, 0 4" fill="#ef4444" />
          </marker>
        </defs>

        {/* Highlighted custom squares (e.g. Calculation Lock selected square) */}
        {highlightedSquares.map((h, i) => {
          const { x, y } = squareToSvgRect(h.square, orientation);
          return (
            <rect
              key={`hl-${h.square}-${i}`}
              x={x + 4}
              y={y + 4}
              width={92}
              height={92}
              rx={8}
              fill={h.color}
              fillOpacity={0.28}
              stroke={h.color}
              strokeWidth={5}
            />
          );
        })}

        {/* Pawn Race Geometry Overlay */}
        {pawnGeo && (
          <g>
            {/* Rule of the Square bounding boxes */}
            {pawnGeo.passedPawns.map((pp) => {
              const box = pp.squareBox;
              const topLeftFile = orientation === 'white' ? box.minFile : 7 - box.maxFile;
              const topLeftRank = orientation === 'white' ? 8 - box.maxRank : box.minRank - 1;
              const width = (box.maxFile - box.minFile + 1) * 100;
              const height = (box.maxRank - box.minRank + 1) * 100;
              const boxColor = pp.enemyKingInsideSquare ? '#f59e0b' : '#22c55e';
              const pawnRect = squareToSvgRect(pp.square, orientation);

              return (
                <g key={`sqbox-${pp.square}`}>
                  <rect
                    x={topLeftFile * 100 + 4}
                    y={topLeftRank * 100 + 4}
                    width={width - 8}
                    height={height - 8}
                    fill={boxColor}
                    fillOpacity={0.11}
                    stroke={boxColor}
                    strokeWidth={5}
                    strokeDasharray="16 10"
                    rx={8}
                  />
                  {/* Key Squares diamonds */}
                  {pp.keySquares.map((ksq) => {
                    const c = squareToSvgCenter(ksq, orientation);
                    return (
                      <polygon
                        key={`key-${pp.square}-${ksq}`}
                        points={`${c.x},${c.y - 16} ${c.x + 16},${c.y} ${c.x},${c.y + 16} ${c.x - 16},${c.y}`}
                        fill="#38bdf8"
                        fillOpacity={0.55}
                        stroke="#0284c7"
                        strokeWidth={3}
                      />
                    );
                  })}
                  {/* Tempo badge on passed pawn */}
                  <g transform={`translate(${pawnRect.x + 76}, ${pawnRect.y + 22})`}>
                    <circle r={18} fill="#18181b" stroke={boxColor} strokeWidth={3.5} />
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="#ffffff"
                      fontSize="19"
                      fontWeight="800"
                    >
                      {pp.temposToQueen}
                    </text>
                  </g>
                </g>
              );
            })}

            {/* Opposition Link between Kings */}
            {pawnGeo.opposition && pawnGeo.opposition.type !== 'none' && (
              <g>
                {(() => {
                  const wk = squareToSvgCenter(pawnGeo.opposition!.whiteKing, orientation);
                  const bk = squareToSvgCenter(pawnGeo.opposition!.blackKing, orientation);
                  return (
                    <>
                      <line
                        x1={wk.x}
                        y1={wk.y}
                        x2={bk.x}
                        y2={bk.y}
                        stroke="#eab308"
                        strokeWidth={6}
                        strokeDasharray="12 10"
                        strokeOpacity={0.85}
                      />
                      <circle cx={wk.x} cy={wk.y} r={42} fill="none" stroke="#eab308" strokeWidth={5} />
                      <circle cx={bk.x} cy={bk.y} r={42} fill="none" stroke="#eab308" strokeWidth={5} />
                    </>
                  );
                })()}
              </g>
            )}
          </g>
        )}

        {/* Board Vision X-Ray Overlay (Loose pieces + Isolated pawns) */}
        {vision && (
          <g>
            {vision.loosePieces.map((lp) => {
              const c = squareToSvgCenter(lp.square, orientation);
              const col = lp.reason === 'undefended' ? '#ef4444' : '#f97316';
              return (
                <g key={`loose-${lp.square}`}>
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={44}
                    fill={col}
                    fillOpacity={0.18}
                    stroke={col}
                    strokeWidth={6}
                  />
                  <g transform={`translate(${c.x + 30}, ${c.y - 30})`}>
                    <circle r={15} fill={col} />
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="#fff"
                      fontSize="18"
                      fontWeight="900"
                    >
                      !
                    </text>
                  </g>
                </g>
              );
            })}

            {vision.isolatedPawns.map((sq) => {
              const r = squareToSvgRect(sq, orientation);
              return (
                <rect
                  key={`iso-${sq}`}
                  x={r.x + 6}
                  y={r.y + 6}
                  width={88}
                  height={88}
                  rx={10}
                  fill="none"
                  stroke="#a855f7"
                  strokeWidth={4}
                  strokeDasharray="10 8"
                />
              );
            })}
          </g>
        )}

        {/* Move-quality badge (Review) */}
        {badge && (() => {
          const r = squareToSvgRect(badge.square, orientation);
          return (
            <g transform={`translate(${r.x + 82}, ${r.y + 18})`}>
              <circle r={22} fill={badge.color} stroke="#161512" strokeWidth={4} />
              <text
                textAnchor="middle"
                dominantBaseline="central"
                fill="#ffffff"
                fontSize={badge.symbol.length > 1 ? 21 : 26}
                fontWeight="900"
              >
                {badge.symbol}
              </text>
            </g>
          );
        })()}

        {/* Custom Arrows (Best Move, Hint, Calculation Lock Ghost Moves) */}
        {customArrows.map((arr, idx) => {
          const p1 = squareToSvgCenter(arr.from, orientation);
          const p2 = squareToSvgCenter(arr.to, orientation);
          const dx = p2.x - p1.x;
          const dy = p2.y - p1.y;
          const len = Math.hypot(dx, dy) || 1;
          const ux = dx / len;
          const uy = dy / len;
          const startX = p1.x + ux * 18;
          const startY = p1.y + uy * 18;
          const endX = p2.x - ux * 24;
          const endY = p2.y - uy * 24;

          const markerId =
            arr.color === '#38bdf8'
              ? 'url(#kf-arrow-cyan)'
              : arr.color === '#f59e0b'
              ? 'url(#kf-arrow-amber)'
              : arr.color === '#ef4444'
              ? 'url(#kf-arrow-red)'
              : 'url(#kf-arrow-green)';

          const midX = (startX + endX) / 2;
          const midY = (startY + endY) / 2;

          return (
            <g key={`arr-${arr.from}-${arr.to}-${idx}`} opacity={0.9}>
              <line
                x1={startX}
                y1={startY}
                x2={endX}
                y2={endY}
                stroke={arr.color}
                strokeWidth={14}
                strokeLinecap="round"
                markerEnd={markerId}
              />
              {arr.label && (
                <g transform={`translate(${midX}, ${midY})`}>
                  <circle r={17} fill="#0f172a" stroke={arr.color} strokeWidth={3.5} />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#ffffff"
                    fontSize="18"
                    fontWeight="800"
                  >
                    {arr.label}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>

      {/* Promotion Picker Modal */}
      {pendingPromotion && (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 backdrop-blur-[2px]"
          onClick={cancelPromotion}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="rounded-xl bg-[#262522] border border-white/15 p-4 shadow-2xl">
            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-3 text-center">
              Promote Pawn
            </div>
            <div className="flex gap-2">
              {(['q', 'r', 'b', 'n'] as const).map((p) => {
                const labels = { q: '♕ Queen', r: '♖ Rook', b: '♗ Bishop', n: '♘ Knight' };
                return (
                  <button
                    key={p}
                    onClick={() => handlePromotionChoice(p)}
                    className="px-3.5 py-2.5 rounded-lg bg-[#33312d] hover:bg-[#81b64c] hover:text-zinc-950 font-semibold text-sm transition cursor-pointer"
                  >
                    {labels[p]}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

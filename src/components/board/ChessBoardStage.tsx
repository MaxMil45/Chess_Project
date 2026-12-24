import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Key } from '@lichess-org/chessground/types';
import { Chess } from 'chess.js';
import type { BoardTheme, Color } from '../../types/chess';
import { analyzePawnGeometry, sqToCoords } from '../../analysis/pawnGeometry';
import { analyzeBoardVision } from '../../analysis/boardVision';
import { boardSide, marksOn, useBoardMarks, withoutPlayed } from '../../store/useBoardMarks';
import { describePosition, describeSquare, stepSquare } from './boardText';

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

/** Squares and arrows of the risk being read (see ConsequenceList). */
const RISK_COLOR = '#f59e0b';

export const ChessBoardStage: React.FC<ChessBoardStageProps> = ({
  fen: ownFen,
  orientation,
  theme,
  interactive: ownInteractive = true,
  allowedColor = 'both',
  lastMove: ownLastMove = null,
  onMove,
  showPawnGeometry = false,
  showBoardVision = false,
  customArrows: ownArrows = [],
  highlightedSquares: ownSquares = [],
  onSquareClick,
  calculationLockMode = false,
  hideCoordinates = false,
  badge: ownBadge = null,
}) => {
  // While the player reads why a move was wrong, the board shows it. In drills the board is already
  // back at the position to try again, so then it shows the wrong move until the board is touched.
  const topic = useBoardMarks((s) => s.topic);
  const { release, setBoard } = useBoardMarks.getState();
  const side = boardSide(topic, ownFen);
  const marks = useMemo(() => marksOn(topic, ownFen), [topic, ownFen]);
  const preview = marks?.preview ?? false;
  const fen = preview ? marks!.fen : ownFen;
  const lastMove = preview ? marks!.lastMove : ownLastMove;
  const interactive = ownInteractive && !preview;
  const badge = preview ? null : ownBadge;
  const riskArrows = marks?.risk.arrows.map(([from, to]) => ({ from, to, color: RISK_COLOR })) ?? [];
  const riskSquares = marks?.risk.squares.map((square) => ({ square, color: RISK_COLOR })) ?? [];
  // A risk the player picked is drawn alone; the main one joins what the screen already shows.
  const customArrows: BoardArrow[] = marks?.picked
    ? riskArrows
    : marks
    ? [...withoutPlayed(ownArrows, lastMove), ...riskArrows]
    : ownArrows;
  const highlightedSquares = marks?.picked ? riskSquares : [...ownSquares, ...riskSquares];

  useEffect(() => {
    if (!side) return;
    setBoard(side);
    return () => setBoard(null);
  }, [side, setBoard]);
  // Moving on to another position ends the preview.
  useEffect(() => release(), [ownFen, release]);
  // On a phone the board can be scrolled away above the text: bring it back when a point is tapped.
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pickedText = marks?.picked ? marks.risk.text : null;
  useEffect(() => {
    if (!pickedText) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    stageRef.current?.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
  }, [pickedText]);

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

  // Clear any open promotion dialog if the board position changes externally.
  useEffect(() => {
    setPendingPromotion(null);
  }, [fen]);

  // Compute legal destinations for Chessground (defensive try/catch prevents malformed FEN crashes)
  const { dests, turnColor, inCheck } = useMemo(() => {
    const map = new Map<Key, Key[]>();
    let chess: Chess;
    try {
      chess = new Chess(fen);
    } catch {
      return { dests: map, turnColor: 'white' as const, inCheck: false };
    }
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

  // Turns a from/to pair (mouse, touch or keyboard) into a move, asking for a promotion if needed.
  const commitMove = (orig: string, dest: string) => {
    const chess = new Chess(fenRef.current);
    const piece = chess.get(orig as never);
    const target = chess.get(dest as never);
    // King moved onto its own rook = castling; translate to the king's real destination.
    if (piece?.type === 'k' && target?.type === 'r' && target.color === piece.color) {
      onMoveRef.current?.(orig, (dest[0] === 'h' ? 'g' : 'c') + dest[1]);
      return;
    }
    if (piece?.type === 'p' && dest[1] === (piece.color === 'w' ? '8' : '1')) {
      setPendingPromotion({ from: orig, to: dest, color: piece.color });
      return;
    }
    onMoveRef.current?.(orig, dest);
  };
  const commitMoveRef = useRef(commitMove);
  commitMoveRef.current = commitMove;

  // Keyboard play: arrows move a cursor, Enter picks up and drops a piece, typing "e4" jumps there.
  const helpId = useId();
  const usable = Boolean((interactive && onMove) || onSquareClick);
  const [cursor, setCursor] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [spoken, setSpoken] = useState('');
  const typedFile = useRef('');
  const lastCursor = useRef<string | null>(null);

  useEffect(() => setPicked(null), [fen]);

  const moveCursor = (square: string) => {
    lastCursor.current = square;
    setCursor(square);
    setSpoken(describeSquare(ownFen, square));
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey || !cursor) return;
    let handled = true;
    if (e.key.startsWith('Arrow')) {
      moveCursor(stepSquare(cursor, e.key, orientation));
    } else if (/^[a-h]$/i.test(e.key)) {
      typedFile.current = e.key.toLowerCase();
    } else if (/^[1-8]$/.test(e.key) && typedFile.current) {
      moveCursor(typedFile.current + e.key);
      typedFile.current = '';
    } else if (e.key === 'Escape' && picked) {
      setPicked(null);
      setSpoken('Selection cleared');
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (calculationLockMode || !(interactive && onMove)) {
        onSquareClick?.(cursor);
      } else if (picked && dests.get(picked as Key)?.includes(cursor as Key)) {
        const from = picked;
        setPicked(null);
        setSpoken(`${from} to ${cursor}`);
        commitMove(from, cursor);
      } else if (dests.has(cursor as Key)) {
        setPicked(cursor);
        setSpoken(`${describeSquare(fen, cursor)} selected. Can move to ${dests.get(cursor as Key)!.join(', ')}`);
      } else {
        setPicked(null);
        setSpoken(`${describeSquare(fen, cursor)}. No legal move from here.`);
      }
    } else {
      handled = false;
    }
    // Keep page shortcuts (move scrubbing, auto-play) from reacting to keys used on the board.
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  // Mount Chessground once
  useEffect(() => {
    if (!boardRef.current) return;
    const animate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const api = Chessground(boardRef.current, {
      fen,
      orientation,
      coordinates: true,
      animation: { enabled: animate, duration: 180 },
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
            commitMoveRef.current(orig, dest);
          },
        },
      },
    });
    cgRef.current = api;

    // Your own click-to-move lands at once, like a dropped piece: the glide eases in so slowly that
    // nothing seems to happen for two frames. Replies, scrubbing and playback still glide.
    const board = boardRef.current;
    const ownInput = () => {
      // The page may have moved the board without resizing it; stale bounds would hit the wrong square.
      api.state.dom.bounds.clear();
      api.state.animation.enabled = false;
      window.setTimeout(() => {
        api.state.animation.enabled = animate;
      });
    };
    board.addEventListener('mousedown', ownInput, { capture: true });
    board.addEventListener('touchstart', ownInput, { capture: true, passive: true });

    const ro = new ResizeObserver(() => {
      api.redrawAll();
    });
    ro.observe(boardRef.current);

    return () => {
      ro.disconnect();
      board.removeEventListener('mousedown', ownInput, { capture: true });
      board.removeEventListener('touchstart', ownInput, { capture: true });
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
      ref={stageRef}
      role="group"
      aria-roledescription="chess board"
      aria-label={usable ? 'Chess board. Arrow keys to move, Enter to pick up and place a piece.' : 'Chess board'}
      aria-describedby={helpId}
      tabIndex={usable ? 0 : undefined}
      onKeyDown={handleKeyDown}
      // Runs before the board handles the press, so the same press can already pick up a piece.
      onPointerDownCapture={() => {
        if (preview) release();
      }}
      onFocus={(e) => {
        if (preview) release();
        if (e.target === e.currentTarget) moveCursor(lastCursor.current ?? (orientation === 'white' ? 'e2' : 'e7'));
      }}
      onBlur={() => {
        setCursor(null);
        setPicked(null);
      }}
      // Mouse play must not take keyboard focus, or arrow keys would stop scrubbing the move list.
      onMouseDown={(e) => e.preventDefault()}
      className={`relative scroll-mt-16 aspect-square w-full select-none rounded-md overflow-hidden shadow-[0_10px_35px_rgba(0,0,0,0.55)] ring-1 ring-white/10 board-theme-${theme}`}
    >
      <div ref={boardRef} aria-hidden="true" className="w-full h-full" />
      <p id={helpId} className="sr-only">
        {describePosition(fen)}
      </p>
      <p aria-live="polite" className="sr-only">
        {spoken}
      </p>

      {/* Deterministic SVG Overlay Layer (Rule of the Square, Opposition, Board Vision X-Ray, Ghost Calc Arrows) */}
      <svg
        viewBox="0 0 800 800"
        aria-hidden="true"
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

        {/* Keyboard cursor and picked-up piece */}
        {picked && (
          <rect {...squareToSvgRect(picked, orientation)} width={100} height={100} fill="#81b64c" fillOpacity={0.45} />
        )}
        {picked &&
          dests.get(picked as Key)?.map((sq) => {
            const c = squareToSvgCenter(sq, orientation);
            return <circle key={`kd-${sq}`} cx={c.x} cy={c.y} r={16} fill="#161512" fillOpacity={0.35} />;
          })}
        {cursor && (() => {
          const { x, y } = squareToSvgRect(cursor, orientation);
          return (
            <>
              <rect x={x + 5} y={y + 5} width={90} height={90} fill="none" stroke="#161512" strokeWidth={10} />
              <rect x={x + 5} y={y + 5} width={90} height={90} fill="none" stroke="#fde047" strokeWidth={5} />
            </>
          );
        })()}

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
          role="dialog"
          aria-modal="true"
          aria-label="Promote pawn"
          onKeyDown={(e) => {
            if (e.key === 'Escape') cancelPromotion();
          }}
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-3"
          onClick={cancelPromotion}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="rounded-xl bg-[#262522] border border-white/15 p-3.5 sm:p-4 shadow-2xl max-w-full">
            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2.5 sm:mb-3 text-center">
              Promote Pawn
            </div>
            <div className="grid grid-cols-2 sm:flex gap-2">
              {(['q', 'r', 'b', 'n'] as const).map((p, idx) => {
                const labels = { q: '♕ Queen', r: '♖ Rook', b: '♗ Bishop', n: '♘ Knight' };
                return (
                  <button
                    key={p}
                    autoFocus={idx === 0}
                    onClick={() => handlePromotionChoice(p)}
                    className="px-3.5 py-2.5 rounded-lg bg-[#33312d] hover:bg-[#81b64c] hover:text-zinc-950 font-semibold text-sm transition cursor-pointer whitespace-nowrap"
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

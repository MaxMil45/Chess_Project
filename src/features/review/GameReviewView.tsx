import React, { useEffect, useMemo, useRef, useState } from 'react';
import { shortcutBlocked } from '../../utils/shortcuts';
import { warmText } from '../../utils/warmText';
import { Chess } from 'chess.js';
import {
  FileSearch,
  Square,
  Swords,
  FlipVertical2,
  Eye,
  Compass,
  GitBranch,
  RotateCcw,
  RefreshCw,
} from 'lucide-react';
import type { AnalyzedMove, EngineLine, EvalScore, MistakeTag } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { stockfishEngine } from '../../engine/stockfishController';
import {
  ANALYSIS_VERSION,
  formatEvalScore,
  getClassificationMeta,
} from '../../engine/moveClassifier';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { EvalBar } from '../../components/board/EvalBar';
import { MoveListPanel } from '../../components/board/MoveListPanel';
import { MobileTopBar, ResponsiveSidebar } from '../../components/layout/MobileDrawer';
import { playMoveSound, tryMove, tryMoveUci } from '../../utils/chessHelpers';
import { addNemesisMistake, addReviewMistakes, db, gradeMistake, type MistakeParams } from '../../db/database';
import { soundFX } from '../../utils/sound';
import {
  analyzeGame,
  describeOpening,
  type OpeningSummary,
  metaFromPgn,
  parseGame,
  type GameMeta,
} from './analyzeGame';
import type { ImportedGame } from './chesscom';
import type { Color, ReviewedGame } from '../../types/chess';
import { ImportPanel } from './ImportPanel';
import { CoachPanel } from './CoachPanel';
import { ProgressView } from './ProgressView';
import { RetryMistakes } from './RetryMistakes';
import { createPlayOut } from '../situations/playOut';
import { GameRecap } from './GameRecap';
import { TurnGuessCard } from './TurnGuessCard';
import {
  evaluateTurnGuess,
  hasSeenTurnGuess,
  markTurnGuessSeen,
  shouldAskTurnGuess,
  type TurnGuessResult,
} from './turnGuess';
import { setPendingReplyLaunch } from '../openings/replyStore';
import type { PracticeLink } from './nextPractice';
import { exposingReply, isError, isSerious, summarize, turningMove } from './gameStats';
import { clockNote, timeControlOf } from './thinkTime';
import { useReviewedGames } from './useReviewedGames';
import { metaFromImported, metaFromSaved, refreshAnalysis, reviewDepth, reviewNotice, saveAnalysis } from './library';
import {
  AdvantageGraph,
  PlayerBar,
  ReviewCoachCard,
  TransportBar,
  type BestPreviewState,
} from './ReviewCoachCard';

/** How many of a game's mistakes are saved for practice, so one bad game cannot flood the queue. */
const AUTO_SAVE_LIMIT = 5;

/** Every typeface, size and symbol a finished review shows. */
const REVIEW_TEXT = ['text-[11px]', 'text-xs', 'text-sm', 'text-base', 'text-xl'].flatMap((size) =>
  ['', 'font-semibold', 'font-bold', 'font-extrabold', 'font-black', 'font-mono', 'font-mono font-semibold', 'font-mono font-bold', 'font-mono font-black'].map(
    (face) => ({ className: `${size} ${face}`, text: 'Move 12. Nf3 !! ! ★ 👍 ?! ? ✕ ?? – — · • ’ % (−3.5) ♔♚' })
  )
);

/** Mistakes with a different, better move: the ones worth practising. */
const practicable = (moves: AnalyzedMove[], color: Color) =>
  moves.filter((m) => m.color === color && isSerious(m) && m.bestMoveUci && m.bestMoveUci !== m.uci);

const toMistake = (m: AnalyzedMove, opponent: string): MistakeParams => ({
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
  sourceModule: 'review',
  sourceTitle: `vs ${opponent || 'opponent'} • move ${Math.ceil(m.ply / 2)}`,
});

interface GameReviewViewProps {
  onNemesisUpdated: () => void;
  onJumpToSituation: (drillId: string) => void;
  initialPane?: { pane: 'game' | 'progress'; nonce: number } | null;
  initialGame?: { game: ImportedGame; nonce: number } | null;
  onJumpToNemesis?: (tag?: MistakeTag) => void;
  onJumpToCourse?: (courseName: string) => void;
}


export const GameReviewView: React.FC<GameReviewViewProps> = ({
  onNemesisUpdated,
  onJumpToSituation,
  initialPane,
  initialGame,
  onJumpToNemesis,
  onJumpToCourse,
}) => {
  const {
    boardTheme,
    showBoardVision,
    setShowBoardVision,
    showPawnGeometry,
    setShowPawnGeometry,
    setActiveTab,
    activeSection,
    setActiveSection,
  } = useAppStore();

  const saved = useReviewedGames();
  const analysedIds = useMemo(() => new Set(saved.map((g) => g.id)), [saved]);

  const [game, setGame] = useState<GameMeta | null>(null);
  const [depth, setDepth] = useState(12);
  const [cachedReview, setCachedReview] = useState<ReviewedGame | null>(null);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [moves, setMoves] = useState<AnalyzedMove[]>([]);
  const [viewPly, setViewPly] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState({ current: 0, total: 0 });
  const [errorMsg, setErrorMsg] = useState('');
  const [notice, setNotice] = useState('');
  const [rightTab, setRightTab] = useState<'report' | 'moves'>('moves');
  const [pane, setPaneState] = useState<'game' | 'progress'>(
    activeSection === 'progress' ? 'progress' : 'game'
  );
  const setPane = (next: 'game' | 'progress') => {
    setPaneState(next);
    setActiveSection(next === 'progress' ? 'progress' : null);
  };
  const [batchBusy, setBatchBusy] = useState(false);
  const [opening, setOpening] = useState<OpeningSummary | null>(null);
  const [showingBest, setShowingBest] = useState(false);
  const [showExplain, setShowExplain] = useState(false);
  const [retrying, setRetrying] = useState(false);
  // The conclusion shown when a review opens; it closes as soon as you step through the moves.
  const [recap, setRecap] = useState(false);
  // Asked once before the recap when a game has a clear turning point; stays open while stepping through moves.
  const [guessing, setGuessing] = useState(false);
  const [turnGuess, setTurnGuess] = useState<TurnGuessResult | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  const [autoPlaying, setAutoPlaying] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Interactive "What-If" MultiPV Sandbox state
  const [sandboxFen, setSandboxFen] = useState<string | null>(null);
  const [sandboxLastMove, setSandboxLastMove] = useState<[string, string] | null>(null);
  const [sandboxLines, setSandboxLines] = useState<EngineLine[]>([]);

  // Animated refutation / best-line playback state
  const [playback, setPlayback] = useState<{
    kind: 'refutation' | 'best';
    fen: string;
    last: [string, string] | null;
    sans: string[];
    step: number;
  } | null>(null);
  const playbackTimerRef = useRef<number | null>(null);
  const playbackTokenRef = useRef(0);

  const scanTokenRef = useRef(0);
  const sandboxTokenRef = useRef(0);

  useEffect(() => {
    if (initialPane) setPaneState(initialPane.pane);
  }, [initialPane]);

  // Sync when Browser Back/Forward changes the sub-section hash.
  useEffect(() => {
    const next = activeSection === 'progress' ? 'progress' : 'game';
    if (next !== pane) setPaneState(next);
  }, [activeSection, pane]);

  const stopPlayback = () => {
    playbackTokenRef.current += 1;
    if (playbackTimerRef.current) {
      window.clearTimeout(playbackTimerRef.current);
      playbackTimerRef.current = null;
    }
    setPlayback(null);
  };

  useEffect(() => () => stopPlayback(), []);

  /** Animates a UCI line move-by-move on the board so the player sees *why* a move won or lost. */
  const playLineAnimation = async (
    kind: 'refutation' | 'best',
    startFen: string,
    ucis: string[],
    prefixUci?: string
  ) => {
    if (scanning) return;
    stopPlayback();
    const myTok = playbackTokenRef.current;
    setSandboxFen(null);
    let line = [...ucis];
    if (line.length === 0) {
      // Fallback: ask Stockfish quickly if an older saved game lacks cached PVs
      const fenToCheck = prefixUci
        ? (() => {
            const c = new Chess(startFen);
            tryMoveUci(c, prefixUci);
            return c.fen();
          })()
        : startFen;
      try {
        const res = await stockfishEngine.analyze({ fen: fenToCheck, depth: 11, multipv: 1 });
        if (myTok !== playbackTokenRef.current) return;
        line = res.lines[0]?.pv.slice(0, 5) ?? [];
      } catch {
        return;
      }
    }
    if (myTok !== playbackTokenRef.current) return;
    const seq = prefixUci ? [prefixUci, ...line.slice(0, 5)] : line.slice(0, 5);
    if (seq.length === 0) return;

    const frames: { fen: string; last: [string, string] | null; sans: string[] }[] = [];
    const ch = new Chess(startFen);
    const sans: string[] = [];
    for (const u of seq) {
      const m = tryMoveUci(ch, u);
      if (!m) break;
      sans.push(m.san);
      frames.push({ fen: ch.fen(), last: [m.from, m.to], sans: [...sans] });
    }
    if (frames.length === 0) return;

    let idx = 0;
    const tick = () => {
      if (myTok !== playbackTokenRef.current) return;
      const fr = frames[idx];
      soundFX.playMove();
      setPlayback({ kind, fen: fr.fen, last: fr.last, sans: fr.sans, step: idx + 1 });
      idx++;
      if (idx < frames.length) {
        playbackTimerRef.current = window.setTimeout(tick, 900);
      } else {
        playbackTimerRef.current = null;
      }
    };
    tick();
  };

  const userColor: Color = game?.userColor ?? 'w';
  // Marks arrive live during a scan, so they stay hidden until the question about this game is answered or skipped.
  const askAfterScan = useMemo(() => scanning && !!game && !hasSeenTurnGuess(game.id), [scanning, game]);
  const veiled = guessing || askAfterScan;

  // Auto-play timer for the bottom Play/Pause transport button
  useEffect(() => {
    if (!autoPlaying) return;
    if (viewPly >= moves.length) {
      setAutoPlaying(false);
      return;
    }
    const id = window.setTimeout(() => {
      setShowingBest(false);
      setSandboxFen(null);
      setViewPly((p) => {
        const next = Math.min(moves.length, p + 1);
        const mv = moves[next - 1];
        if (mv) {
          const ch = new Chess(mv.fenBefore);
          const applied = tryMoveUci(ch, mv.uci);
          if (applied) playMoveSound(applied, ch.inCheck());
        }
        return next;
      });
    }, 900);
    return () => window.clearTimeout(id);
  }, [autoPlaying, viewPly, moves]);

  // Keyboard scrub & quick shortcuts (←/→/Home/End/Space/B/E/F)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (pane !== 'game' || retrying || drawerOpen) return;
      if (shortcutBlocked(e)) return;
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End', ' '].includes(e.key)) setRecap(false);
      if (e.key === 'ArrowLeft') {
        stopPlayback();
        setAutoPlaying(false);
        setShowingBest(false);
        setSandboxFen(null);
        setViewPly((p) => Math.max(0, p - 1));
      }
      if (e.key === 'ArrowRight') {
        stopPlayback();
        setAutoPlaying(false);
        setShowingBest(false);
        setSandboxFen(null);
        setViewPly((p) => Math.min(moves.length, p + 1));
      }
      if (e.key === 'Home') {
        stopPlayback();
        setAutoPlaying(false);
        setShowingBest(false);
        setSandboxFen(null);
        setViewPly(0);
      }
      if (e.key === 'End') {
        stopPlayback();
        setAutoPlaying(false);
        setShowingBest(false);
        setSandboxFen(null);
        setViewPly(moves.length);
      }
      if (e.key === ' ') {
        e.preventDefault();
        stopPlayback();
        setShowingBest(false);
        setSandboxFen(null);
        setAutoPlaying((a) => !a);
      }
      if (e.key.toLowerCase() === 'b' && !veiled) {
        stopPlayback();
        setAutoPlaying(false);
        setSandboxFen(null);
        setShowingBest((s) => !s);
      }
      if (e.key.toLowerCase() === 'e' && !veiled) {
        setShowExplain((s) => !s);
      }
      if (e.key.toLowerCase() === 'f') setOrientation((o) => (o === 'white' ? 'black' : 'white'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moves.length, pane, retrying, drawerOpen, veiled]);

  useEffect(() => warmText(REVIEW_TEXT), []);

  // Leaving the tab must not leave a scan chewing through the engine.
  useEffect(
    () => () => {
      scanTokenRef.current += 1;
      stockfishEngine.stop();
    },
    []
  );

  const handleStopScan = () => {
    scanTokenRef.current += 1;
    stockfishEngine.stop();
    setScanning(false);
    if (cachedReview) showRecap(cachedReview.moves, cachedReview.userColor, cachedReview.id);
  };

  /** Ends a review on its conclusion, or first asks where it turned when unseen. */
  const pageRef = useRef<HTMLDivElement | null>(null);
  const showRecap = (all: AnalyzedMove[], color: Color, gameId: string) => {
    pageRef.current?.scrollTo({ top: 0 });
    const turning = turningMove(all, color);
    if (turning && shouldAskTurnGuess(gameId, all, color)) {
      stopPlayback();
      setAutoPlaying(false);
      setShowingBest(false);
      setShowExplain(false);
      setSandboxFen(null);
      setRightTab('moves');
      setTurnGuess(null);
      setViewPly(0);
      setRecap(false);
      setGuessing(true);
      return;
    }
    setGuessing(false);
    setTurnGuess(null);
    setViewPly(turning?.ply ?? 0);
    setRecap(all.some((m) => m.classification));
  };

  /** Opens a game: reuses a saved analysis if there is one, otherwise scans it with Stockfish. */
  const openGame = async (
    meta: GameMeta,
    opts: { scan?: 'refresh' | 'reanalyse'; saved?: ReviewedGame } = {}
  ) => {
    scanTokenRef.current += 1;
    const token = scanTokenRef.current;
    stockfishEngine.stop();
    setScanning(false);
    setPane('game');
    setDrawerOpen(false);
    setErrorMsg('');
    setNotice('');
    const refreshing = opts.scan ? cachedReview : null;
    const scanDepth = opts.scan && refreshing ? reviewDepth(opts.scan, depth, refreshing) : depth;
    if (!refreshing) setCachedReview(null);
    setSandboxFen(null);
    setShowingBest(false);
    setAutoPlaying(false);
    setGame(meta);
    setViewPly(0);
    setRecap(false);
    setGuessing(false);
    setTurnGuess(null);
    setSavedCount(0);
    setOrientation(meta.userColor === 'w' ? 'white' : 'black');
    setOpening(null);

    const stored = opts.scan ? undefined : opts.saved ?? (await db.reviewedGames.get(meta.id));
    if (token !== scanTokenRef.current) return;
    const versionOk = (stored?.analysisVersion ?? 1) >= ANALYSIS_VERSION;
    const cached =
      stored && (opts.saved || (versionOk && stored.depth >= depth))
        ? stored
        : undefined;
    if (cached) {
      setMoves(cached.moves);
      setScanning(false);
      setCachedReview(cached);
      setRightTab('moves');
      showRecap(cached.moves, meta.userColor, meta.id);
      void describeOpening(cached.moves, meta.userColor).then((o) => token === scanTokenRef.current && setOpening(o));
      return;
    }

    const parsed = parseGame(meta.pgn);
    if (typeof parsed === 'string') {
      if (!refreshing) setMoves([]);
      setErrorMsg(parsed);
      return;
    }

    if (!refreshing) setMoves(parsed.moves);
    setRightTab('moves');
    setScanning(true);
    setScanProgress({ current: 0, total: parsed.moves.length });

    let result: AnalyzedMove[] | null = null;
    try {
      result = await analyzeGame(parsed, {
        depth: scanDepth,
        baseSeconds: parsed.baseSeconds,
        isCancelled: () => token !== scanTokenRef.current,
        onProgress: (m, done) => {
          if (token !== scanTokenRef.current) return;
          if (!refreshing) setMoves(m);
          setScanProgress({ current: done, total: m.length });
        },
      });
    } catch {
      if (token === scanTokenRef.current) {
        setScanning(false);
        setErrorMsg('The engine stopped before the scan finished. Try again.');
      }
      return;
    }
    if (!result || token !== scanTokenRef.current) {
      if (token === scanTokenRef.current) setScanning(false);
      return;
    }

    if (refreshing) {
      try {
        const updated = await refreshAnalysis(refreshing, scanDepth, result, () => token !== scanTokenRef.current);
        if (!updated || token !== scanTokenRef.current) return;
        setCachedReview(updated);
      } catch {
        if (token === scanTokenRef.current) {
          setScanning(false);
          setErrorMsg('Could not save the refreshed review. Reopen the saved game and try again.');
        }
        return;
      }
    }

    setMoves(result);
    setScanning(false);
    setRightTab('moves');
    soundFX.playSuccess();
    showRecap(result, meta.userColor, meta.id);
    void describeOpening(result, meta.userColor).then((info) => token === scanTokenRef.current && setOpening(info));
    if (refreshing) return;
    try {
      const toSave = practicable(result, meta.userColor)
        .sort((a, b) => (b.winProbDrop ?? 0) - (a.winProbDrop ?? 0))
        .slice(0, AUTO_SAVE_LIMIT)
        .map((m) => toMistake(m, meta.userColor === 'w' ? meta.black : meta.white));
      const added = await addReviewMistakes(toSave);
      if (added > 0) onNemesisUpdated();
      if (token === scanTokenRef.current) setSavedCount(added);
      await saveAnalysis(meta, scanDepth, result);
    } catch {
      setErrorMsg('Review finished, but saving to local storage failed (browser storage may be full or restricted).');
    }
  };

  const openImported = (g: ImportedGame) => void openGame(metaFromImported(g));

  const openPgn = (pgn: string, color: Color) => {
    const parsed = parseGame(pgn);
    if (typeof parsed === 'string') {
      setErrorMsg(parsed);
      return;
    }
    void openGame(metaFromPgn(pgn, parsed.headers, color));
  };

  const openSaved = (g: ReviewedGame) =>
    void openGame(metaFromSaved(g), { saved: g });

  const appliedGameNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!initialGame || appliedGameNonce.current === initialGame.nonce) return;
    appliedGameNonce.current = initialGame.nonce;
    setPane('game');
    void openGame(metaFromImported(initialGame.game));
    return () => {
      appliedGameNonce.current = null;
      scanTokenRef.current += 1;
      stockfishEngine.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialGame]);

  const puzzleMoves = useMemo(
    () => practicable(moves, userColor),
    [moves, userColor]
  );

  const opponentName = game ? (game.userColor === 'w' ? game.black : game.white) : '';

  const savePuzzle = async (m: AnalyzedMove) => {
    await addNemesisMistake(toMistake(m, opponentName));
  };

  const handleMakePuzzles = async () => {
    const added = await addReviewMistakes(puzzleMoves.map((m) => toMistake(m, opponentName)));
    onNemesisUpdated();
    soundFX.playSuccess();
    setNotice(added > 0 ? `Added ${added} to My Mistakes.` : 'These are already in My Mistakes.');
  };

  // Compute candidate Best Move preview for the current ply (used by the ★ Best button).
  const availableBestPreview: BestPreviewState | null = useMemo(() => {
    if (veiled || moves.length === 0) return null;
    if (viewPly > 0) {
      const m = moves[viewPly - 1];
      if (!m) return null;
      // Case 1: A stronger alternative existed for the move just played.
      if (m.bestMoveUci && m.bestMoveUci !== m.uci) {
        try {
          const ch = new Chess(m.fenBefore);
          const applied = tryMoveUci(ch, m.bestMoveUci);
          if (applied) {
            return {
              mode: 'replace',
              san: m.bestMoveSan ?? applied.san,
              uci: m.bestMoveUci,
              fenAfter: ch.fen(),
              lastMove: [applied.from, applied.to],
              pv: m.bestPv?.length ? m.bestPv : [m.bestMoveUci],
              baseFen: m.fenBefore,
            };
          }
        } catch {
          /* ignore */
        }
      }
      // Case 2: Played move was already best — preview the best *next* move from here.
      const nextMove = moves[viewPly];
      const nextUci = nextMove?.bestMoveUci ?? m.replyPv?.[0];
      if (nextUci) {
        try {
          const ch = new Chess(m.fenAfter);
          const applied = tryMoveUci(ch, nextUci);
          if (applied) {
            return {
              mode: 'next',
              san: nextMove?.bestMoveSan ?? applied.san,
              uci: nextUci,
              fenAfter: ch.fen(),
              lastMove: [applied.from, applied.to],
              pv: nextMove?.bestPv?.length
                ? nextMove.bestPv
                : m.replyPv?.length
                ? m.replyPv
                : [nextUci],
              baseFen: m.fenAfter,
            };
          }
        } catch {
          /* ignore */
        }
      }
      return null;
    }

    // At starting position (ply 0): preview move 1 best
    const firstUci = moves[0]?.bestMoveUci ?? moves[0]?.uci;
    if (!firstUci) return null;
    try {
      const ch = new Chess(moves[0].fenBefore);
      const applied = tryMoveUci(ch, firstUci);
      if (applied) {
        return {
          mode: 'next',
          san: moves[0].bestMoveSan ?? applied.san,
          uci: firstUci,
          fenAfter: ch.fen(),
          lastMove: [applied.from, applied.to],
          pv: moves[0].bestPv?.length ? moves[0].bestPv : [firstUci],
          baseFen: moves[0].fenBefore,
        };
      }
    } catch {
      /* ignore */
    }
    return null;
  }, [veiled, moves, viewPly]);

  const activeBestPreview = showingBest && !sandboxFen && !playback ? availableBestPreview : null;

  const displayedFen =
    playback?.fen ??
    sandboxFen ??
    activeBestPreview?.fenAfter ??
    (viewPly === 0 ? moves[0]?.fenBefore ?? new Chess().fen() : moves[viewPly - 1]?.fenAfter ?? new Chess().fen());
  const activeMove = !sandboxFen && !playback && viewPly > 0 ? moves[viewPly - 1] : null;
  const activeEval: EvalScore | null = veiled
    ? null
    : sandboxFen
    ? sandboxLines[0]?.score ?? null
    : activeBestPreview && activeBestPreview.mode === 'replace' && viewPly >= 2
    ? moves[viewPly - 2]?.evalAfter ?? activeMove?.evalAfter ?? null
    : activeMove?.evalAfter ?? null;

  // Latest White & Black clocks up to current ply
  const clocks = useMemo(() => {
    let w: number | undefined;
    let b: number | undefined;
    for (let i = Math.min(viewPly, moves.length) - 1; i >= 0; i--) {
      const m = moves[i];
      if (m.clockSec === undefined) continue;
      if (m.color === 'w' && w === undefined) w = m.clockSec;
      if (m.color === 'b' && b === undefined) b = m.clockSec;
      if (w !== undefined && b !== undefined) break;
    }
    return { w, b };
  }, [moves, viewPly]);

  const timeControl = useMemo(() => timeControlOf(game?.pgn ?? ''), [game]);

  const boardTurn: Color = displayedFen.split(' ')[1] === 'b' ? 'b' : 'w';

  // Bumped on unmount and on every click, so a slow evaluation never pulls the player away later.
  const sparTokenRef = useRef(0);
  useEffect(
    () => () => {
      sparTokenRef.current += 1;
    },
    []
  );

  const handleSparCurrentPosition = async () => {
    const targetFen = displayedFen;
    const turn = targetFen.split(' ')[1] === 'b' ? 'b' : 'w';
    const myTok = ++sparTokenRef.current;
    const newId = await createPlayOut('review-spar', {
      title: `Game Review Replay (Move ${Math.ceil(viewPly / 2) || 1})`,
      fen: targetFen,
      playerColor: turn,
      structureTag: 'Imported from Game Review',
      description: 'Play out this exact critical moment from your reviewed game against Stockfish 19.',
      planPoints: ['Find the improvement over what happened in your real game!'],
    }, activeEval);
    if (myTok === sparTokenRef.current) onJumpToSituation(newId);
  };

  // Run live Top-3 MultiPV whenever user explores a What-If position
  useEffect(() => {
    // Always invalidate in-flight callbacks, including when leaving the sandbox.
    sandboxTokenRef.current += 1;
    const myTok = sandboxTokenRef.current;
    setSandboxLines([]);
    if (!sandboxFen || scanning) return;

    stockfishEngine
      .analyze({
        fen: sandboxFen,
        depth: 13,
        multipv: 3,
        onUpdate: (lines) => {
          if (myTok === sandboxTokenRef.current) setSandboxLines(lines);
        },
      })
      .catch(() => {});

    return () => {
      sandboxTokenRef.current += 1;
    };
  }, [sandboxFen, scanning]);

  const handleSandboxMove = (from: string, to: string, promotion?: string) => {
    if (scanning || guessing) return;
    const baseFen = displayedFen;
    const chess = new Chess(baseFen);
    const mv = tryMove(chess, from, to, promotion);
    if (!mv) return;
    playMoveSound(mv, chess.inCheck());
    setSandboxLines([]);
    setSandboxFen(chess.fen());
    setSandboxLastMove([mv.from, mv.to]);
  };

  const formatPvToSan = (startFen: string, pv: string[]): string => {
    // Never throw during render: a PV can be momentarily stale relative to the board.
    try {
      const ch = new Chess(startFen);
      const out: string[] = [];
      for (const u of pv.slice(0, 5)) {
        const m = tryMoveUci(ch, u);
        if (!m) break;
        out.push(m.san);
      }
      return out.join(' ');
    } catch {
      return '';
    }
  };

  // Side-by-side mistake comparison arrows, Best Move preview arrow, or live sandbox arrow
  const reviewArrows: BoardArrow[] = useMemo(() => {
    if (veiled) return [];
    if (sandboxFen) {
      const best = sandboxLines[0]?.uciMove;
      if (!best) return [];
      return [{ from: best.slice(0, 2), to: best.slice(2, 4), color: '#81b64c', label: '★' }];
    }
    if (activeBestPreview) {
      return [
        {
          from: activeBestPreview.lastMove[0],
          to: activeBestPreview.lastMove[1],
          color: '#81b64c',
          label: '★',
        },
      ];
    }
    if (!activeMove) return [];
    if (!isError(activeMove) || !activeMove.bestMoveUci || activeMove.bestMoveUci === activeMove.uci) return [];
    const reply = exposingReply(activeMove);
    return [
      { from: activeMove.uci.slice(0, 2), to: activeMove.uci.slice(2, 4), color: '#ef4444', label: '?' },
      { from: activeMove.bestMoveUci.slice(0, 2), to: activeMove.bestMoveUci.slice(2, 4), color: '#81b64c', label: '★' },
      ...(reply ? [{ from: reply[0], to: reply[1], color: '#f59e0b', label: '!' }] : []),
    ];
  }, [veiled, activeMove, activeBestPreview, sandboxFen, sandboxLines]);

  const summary = useMemo(() => summarize(moves, userColor), [moves, userColor]);
  const analysed = moves.some((m) => m.classification);
  const myAcc = userColor === 'w' ? summary.accuracy.w : summary.accuracy.b;
  const oppAcc = userColor === 'w' ? summary.accuracy.b : summary.accuracy.w;

  const openPractice = (link: PracticeLink) => {
    if (link.theme) {
      try {
        localStorage.setItem('kf-puzzle-focus', link.theme);
      } catch {
        /* Tactics then opens on mixed puzzles. */
      }
    }
    setActiveTab(link.tab);
  };

  const startRetry = () => {
    stopPlayback();
    setAutoPlaying(false);
    setRetrying(true);
  };

  const jumpTo = (ply: number) => {
    setRecap(false);
    stopPlayback();
    setAutoPlaying(false);
    setShowingBest(false);
    setSandboxFen(null);
    setViewPly(ply);
  };

  const handleToggleBest = () => {
    if (!availableBestPreview) return;
    stopPlayback();
    setAutoPlaying(false);
    setSandboxFen(null);
    setShowingBest((prev) => {
      const next = !prev;
      if (next) {
        try {
          const ch = new Chess(availableBestPreview.baseFen);
          const applied = tryMoveUci(ch, availableBestPreview.uci);
          if (applied) playMoveSound(applied, ch.inCheck());
        } catch {
          /* ignore */
        }
      }
      return next;
    });
  };

  const tryFromHere = (m: AnalyzedMove) => {
    stopPlayback();
    setAutoPlaying(false);
    setShowingBest(false);
    setSandboxFen(m.fenBefore);
    setSandboxLastMove(null);
    setOrientation(m.color === 'w' ? 'white' : 'black');
  };

  const handleSubmitTurnGuess = () => {
    if (!game || viewPly <= 0) return;
    const turning = turningMove(moves, userColor);
    if (!turning) {
      setGuessing(false);
      setRecap(moves.some((m) => m.classification));
      return;
    }
    const result = evaluateTurnGuess(viewPly, turning.ply);
    setAutoPlaying(false);
    markTurnGuessSeen(game.id);
    setTurnGuess(result);
    setGuessing(false);
    setViewPly(turning.ply);
    setRecap(true);
    pageRef.current?.scrollTo({ top: 0 });
  };

  const handleSkipTurnGuess = () => {
    if (!game) return;
    setAutoPlaying(false);
    markTurnGuessSeen(game.id);
    setTurnGuess(null);
    setGuessing(false);
    setViewPly(turningMove(moves, userColor)?.ply ?? 0);
    setRecap(moves.some((m) => m.classification));
    pageRef.current?.scrollTo({ top: 0 });
  };

  const moveBadge = veiled
    ? null
    : activeBestPreview
    ? { square: activeBestPreview.lastMove[1], symbol: '★', color: '#81b64c' }
    : activeMove && activeMove.classification && !sandboxFen
    ? (() => {
        const meta = getClassificationMeta(activeMove.classification);
        return meta.symbol
          ? { square: activeMove.uci.slice(2, 4), symbol: meta.symbol, color: meta.color }
          : null;
      })()
    : null;

  const turnQuestionCard = (
    <TurnGuessCard
      viewPly={viewPly}
      totalMoves={moves.length}
      currentSan={activeMove?.san ?? null}
      onGuess={handleSubmitTurnGuess}
      onSkip={handleSkipTurnGuess}
    />
  );

  const updateMessage = cachedReview && reviewNotice(cachedReview);
  const updateNotice = updateMessage && game && !scanning && (
    <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-2 text-[11px] text-amber-200 leading-snug space-y-1.5">
      <div>{updateMessage}</div>
      <button
        onClick={() => void openGame(game, { scan: 'refresh' })}
        className="w-full py-1.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 font-bold cursor-pointer"
      >
        Refresh review
      </button>
    </div>
  );

  const recapCard = (
    <GameRecap
      moves={moves}
      userColor={userColor}
      timeControl={timeControl}
      accuracy={myAcc}
      opponentAccuracy={oppAcc}
      mistakeCount={puzzleMoves.length}
      savedCount={savedCount}
      turnGuess={turnGuess}
      onRetry={startRetry}
      onStepThrough={() => jumpTo(0)}
      onPractice={openPractice}
    />
  );

  return (
    <div ref={pageRef} className="h-full flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden relative">
      {retrying && puzzleMoves.length > 0 && (
        <RetryMistakes
          mistakes={puzzleMoves}
          onClose={() => setRetrying(false)}
          onMissed={async (m) => {
            await savePuzzle(m);
            onNemesisUpdated();
          }}
          onFixed={async (m) => {
            await gradeMistake(m.fenBefore, 'good');
            onNemesisUpdated();
          }}
        />
      )}

      <MobileTopBar
        buttonLabel="Games"
        title={game ? `vs ${opponentName || 'opponent'}` : 'Game Review'}
        subtitle={
          scanning
            ? `Scanning ${scanProgress.current}/${scanProgress.total}…`
            : guessing
            ? opening?.name ?? 'Where did it turn?'
            : analysed && myAcc !== null
            ? `Accuracy ${myAcc}%${opening?.name ? ` · ${opening.name}` : ''}`
            : 'Choose or import a game'
        }
        onOpen={() => setDrawerOpen(true)}
        rightSlot={
          <div className="flex gap-0.5 p-0.5 rounded-lg bg-[#161512]">
            {(['game', 'progress'] as const).map((p) => (
              <button
                key={p}
                disabled={scanning}
                onClick={() => setPane(p)}
                className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer transition disabled:opacity-50 ${
                  pane === p ? 'bg-[#2c2a26] text-white ring-1 ring-white/15' : 'text-zinc-400'
                }`}
              >
                {p === 'game' ? 'Board' : 'Progress'}
              </button>
            ))}
          </div>
        }
      />

      {/* Left: choose a game */}
      <ResponsiveSidebar
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Games & Import"
        desktopWidthClass="lg:w-[300px] xl:w-[330px]"
        className="p-3.5 gap-3 overflow-y-auto"
      >
        <div>
          <h2 className="hidden lg:flex text-sm font-bold text-white items-center gap-1.5">
            <FileSearch className="w-4 h-4 text-[#81b64c]" /> Game Review
          </h2>
          <p className="text-xs text-zinc-400">
            Load a game, see where it turned, then practise the moves you missed.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#161512]">
          {(['game', 'progress'] as const).map((p) => (
            <button
              key={p}
              disabled={scanning}
              onClick={() => {
                setPane(p);
                setDrawerOpen(false);
              }}
              className={`py-1.5 rounded-md text-xs font-bold cursor-pointer transition disabled:opacity-50 ${
                pane === p ? 'bg-[#2c2a26] text-white ring-1 ring-white/15' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {p === 'game' ? 'Game review' : 'Progress & plan'}
            </button>
          ))}
        </div>

        <ImportPanel
          busy={scanning || batchBusy}
          analysedIds={analysedIds}
          saved={saved}
          currentId={game?.id ?? null}
          onOpenImported={openImported}
          onOpenPgn={openPgn}
          onOpenSaved={openSaved}
        />
        {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}

        {/* Depth + progress */}
        <div className="space-y-2 pt-2 border-t border-white/[0.07]">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Analysis depth</span>
            <div className="flex gap-1">
              {[
                { d: 10, label: 'Quick' },
                { d: 12, label: 'Standard' },
                { d: 16, label: 'Deep' },
              ].map((o) => (
                <button
                  key={o.d}
                  disabled={scanning}
                  onClick={() => setDepth(o.d)}
                  title={`Depth ${o.d} (+ deep verification on critical moves)`}
                  className={`px-2 py-1 rounded-md font-bold cursor-pointer disabled:opacity-50 ${
                    depth === o.d ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]/50' : 'bg-[#252420] text-zinc-400'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          {updateNotice}

          {scanning && (
            <div className="space-y-2">
              <div className="w-full h-2 rounded-full bg-[#2a2925] overflow-hidden">
                <div
                  className="h-full bg-[#81b64c] transition-all duration-150"
                  style={{
                    width: `${scanProgress.total > 0 ? (scanProgress.current / scanProgress.total) * 100 : 0}%`,
                  }}
                />
              </div>
              <button
                onClick={handleStopScan}
                className="w-full py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" /> Stop ({scanProgress.current}/{scanProgress.total})
              </button>
            </div>
          )}

          {game && !scanning && (
            <button
              onClick={() => void openGame(game, { scan: 'reanalyse' })}
              className="w-full py-2 rounded-xl bg-[#252420] hover:bg-[#2e2c28] text-zinc-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Re-analyse at {depth <= 10 ? 'quick' : depth <= 12 ? 'standard' : 'deep'} depth ({depth})
            </button>
          )}
        </div>

        {/* Accuracy */}
        {analysed && !veiled && (
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 rounded-xl bg-[#252420] border border-white/[0.06] text-center">
              <div className="text-[11px] uppercase font-bold text-zinc-400">You</div>
              <div className="text-xl font-black font-mono text-white mt-0.5">
                {myAcc !== null ? `${myAcc}%` : '—'}
              </div>
              {game?.siteAccuracy !== undefined && (
                <div className="text-[11px] text-zinc-500 mt-0.5">Chess.com: {game.siteAccuracy}%</div>
              )}
            </div>
            <div className="p-2.5 rounded-xl bg-[#252420] border border-white/[0.06] text-center">
              <div className="text-[11px] uppercase font-bold text-zinc-400">Opponent</div>
              <div className="text-xl font-black font-mono text-white mt-0.5">
                {oppAcc !== null ? `${oppAcc}%` : '—'}
              </div>
            </div>
          </div>
        )}
        {analysed && !veiled && (
          <div className="rounded-xl bg-[#22211d] border border-white/[0.05] p-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            <div className="flex justify-between"><span className="text-teal-300 font-semibold">!! Brilliant</span><span className="font-mono font-bold">{summary.counts.brilliant}</span></div>
            <div className="flex justify-between"><span className="text-sky-400 font-semibold">! Great</span><span className="font-mono font-bold">{summary.counts.great}</span></div>
            <div className="flex justify-between"><span className="text-[#81b64c] font-semibold">★ Best</span><span className="font-mono font-bold">{summary.counts.best}</span></div>
            <div className="flex justify-between"><span className="text-lime-400 font-semibold">👍 Excellent</span><span className="font-mono font-bold">{summary.counts.excellent}</span></div>
            <div className="flex justify-between"><span className="text-amber-300 font-semibold">?! Inaccuracy</span><span className="font-mono font-bold">{summary.counts.inaccuracy}</span></div>
            <div className="flex justify-between"><span className="text-orange-400 font-semibold">? Mistake</span><span className="font-mono font-bold">{summary.counts.mistake}</span></div>
            <div className="flex justify-between"><span className="text-rose-300 font-semibold">✕ Miss</span><span className="font-mono font-bold">{summary.counts.miss}</span></div>
            <div className="flex justify-between"><span className="text-rose-400 font-semibold">?? Blunder</span><span className="font-mono font-bold">{summary.counts.blunder}</span></div>
            <div className="flex justify-between"><span className="text-[#c4a46c] font-semibold">Book</span><span className="font-mono font-bold">{summary.counts.book}</span></div>
          </div>
        )}
      </ResponsiveSidebar>

      {pane === 'progress' ? (
        <ProgressView
          saved={saved}
          onBusyChange={setBatchBusy}
          onNemesisUpdated={onNemesisUpdated}
          onOpenNemesis={onJumpToNemesis}
          onOpenCourse={onJumpToCourse}
        />
      ) : (
        <>
      {updateNotice && !drawerOpen && <div className="lg:hidden shrink-0 mx-2.5">{updateNotice}</div>}
      {errorMsg && !scanning && (
        <div role="alert" className="lg:hidden shrink-0 m-2.5 mb-0 flex items-center justify-between gap-3 rounded-xl bg-rose-500/15 border border-rose-500/40 p-3 text-[13px] text-rose-100">
          <span>{errorMsg}</span>
          {game && (
            <button
              onClick={() => void openGame(game, { scan: 'refresh' })}
              className="shrink-0 px-3 py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-white text-xs font-bold cursor-pointer"
            >
              Try again
            </button>
          )}
        </div>
      )}
      {(guessing || recap) && !scanning && !sandboxFen && (
        <div className="lg:hidden shrink-0">{guessing ? turnQuestionCard : recapCard}</div>
      )}
      {/* Center Board Stage (Chess.com style: top player bar · board+eval · bottom player bar) */}
      <div className="shrink-0 lg:flex-1 flex flex-col items-center lg:justify-center p-2.5 sm:p-4 min-w-0 bg-[#161512]">
        <div className="w-full max-w-[min(62dvh,560px)] lg:max-w-[min(76vh,650px)] flex flex-col gap-1.5 sm:gap-2">
          {!game && !scanning && (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden w-full py-2.5 px-3 rounded-xl bg-[#81b64c]/15 hover:bg-[#81b64c]/25 border border-[#81b64c]/40 text-[#9ad163] text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
            >
              <FileSearch className="w-4 h-4" /> Choose or import a game to review
            </button>
          )}
          {/* Active playback or sandbox banner (only shown when animating or exploring What-If) */}
          {(playback || sandboxFen) && (
            <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-[#21201d] border border-white/[0.07]">
              {playback ? (
                <div className="flex items-center gap-2 text-xs min-w-0 flex-1">
                  <span
                    className={`px-2 py-0.5 rounded font-bold shrink-0 ${
                      playback.kind === 'refutation'
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {playback.kind === 'refutation' ? 'Refutation' : 'Best line'}
                  </span>
                  <span className="font-mono text-zinc-200 truncate">{playback.sans.join(' ')}</span>
                  <button
                    onClick={stopPlayback}
                    className="ml-auto px-2 py-0.5 rounded bg-[#2e2c28] hover:bg-[#3c3934] text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" /> Back
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs flex-1">
                  <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 font-bold flex items-center gap-1">
                    <GitBranch className="w-3.5 h-3.5" /> Try it yourself
                  </span>
                  <span className="text-zinc-300 text-xs">Drag pieces to test lines with Stockfish 19</span>
                  <button
                    onClick={() => {
                      setSandboxFen(null);
                      setSandboxLastMove(null);
                    }}
                    className="ml-auto px-2 py-0.5 rounded bg-[#2e2c28] hover:bg-[#3c3934] text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> Back to game
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Top Player Bar */}
          <div className={veiled ? '' : 'pl-6 sm:pl-7'}>
            <PlayerBar
              side={orientation === 'white' ? 'b' : 'w'}
              name={orientation === 'white' ? game?.black ?? 'Black' : game?.white ?? 'White'}
              elo={orientation === 'white' ? game?.blackElo : game?.whiteElo}
              fen={displayedFen}
              clockSec={orientation === 'white' ? clocks.b : clocks.w}
              isTurn={boardTurn === (orientation === 'white' ? 'b' : 'w')}
            />
          </div>

          <div className="flex gap-1.5 sm:gap-2.5 items-stretch">
            <div className="self-stretch flex">
              <EvalBar score={activeEval} orientation={orientation} hidden={veiled} />
            </div>
            <div className="flex-1 min-w-0">
              {/* The retry screen has its own board; two boards would fight over the explained mistake. */}
              {!retrying && (
                <ChessBoardStage
                  fen={displayedFen}
                  orientation={orientation}
                  theme={boardTheme}
                  interactive={!scanning && !playback && !guessing}
                  allowedColor="both"
                  onMove={handleSandboxMove}
                  lastMove={
                    playback
                      ? playback.last
                      : sandboxFen
                      ? sandboxLastMove
                      : activeBestPreview
                      ? activeBestPreview.lastMove
                      : activeMove
                      ? [activeMove.uci.slice(0, 2), activeMove.uci.slice(2, 4)]
                      : null
                  }
                  showBoardVision={showBoardVision}
                  showPawnGeometry={showPawnGeometry}
                  customArrows={reviewArrows}
                  badge={moveBadge}
                />
              )}
            </div>
          </div>

          {/* Bottom Player Bar */}
          <div className={veiled ? '' : 'pl-6 sm:pl-7'}>
            <PlayerBar
              side={orientation === 'white' ? 'w' : 'b'}
              name={orientation === 'white' ? game?.white ?? 'White' : game?.black ?? 'Black'}
              elo={orientation === 'white' ? game?.whiteElo : game?.blackElo}
              fen={displayedFen}
              clockSec={orientation === 'white' ? clocks.w : clocks.b}
              isTurn={boardTurn === (orientation === 'white' ? 'w' : 'b')}
            />
          </div>

          {/* Mobile quick transport bar right under the board for one-thumb scrubbing */}
          {moves.length > 0 && (
            <div className={`lg:hidden pt-0.5 ${veiled ? '' : 'pl-6 sm:pl-7'}`}>
              <TransportBar
                canPrev={viewPly > 0}
                canNext={viewPly < moves.length}
                autoPlaying={autoPlaying}
                onFirst={() => jumpTo(0)}
                onPrev={() => jumpTo(Math.max(0, viewPly - 1))}
                onTogglePlay={() => {
                  stopPlayback();
                  setShowingBest(false);
                  setSandboxFen(null);
                  setAutoPlaying((a) => !a);
                }}
                onNext={() => jumpTo(Math.min(moves.length, viewPly + 1))}
                onLast={() => jumpTo(moves.length)}
              />
            </div>
          )}

          {/* Subtle Board Overlay & Utility Strip */}
          <div className={`flex flex-wrap items-center justify-between gap-1.5 pt-0.5 ${veiled ? '' : 'pl-6 sm:pl-7'}`}>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
                className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-[#22211d] hover:bg-[#2d2b27] border border-white/[0.08] text-zinc-300 cursor-pointer"
                title="Flip board (F)"
              >
                <FlipVertical2 className="w-3.5 h-3.5" /> Flip
              </button>
              <button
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
            {notice && <span className="text-xs text-[#9ad163] font-semibold truncate">{notice}</span>}
          </div>
        </div>
      </div>

      {/* Right: Chess.com-Style Game Review Panel */}
      <div className="w-full lg:w-[345px] xl:w-[375px] shrink-0 bg-[#1e1d1a] border-t lg:border-t-0 lg:border-l border-white/[0.07] flex flex-col lg:min-h-0">
        {/* Panel Header: Review · Summary toggle */}
        <div className="px-3 py-2 bg-[#1b1a17] border-b border-white/[0.07] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-white">
            <span className="w-5 h-5 rounded-full bg-[#81b64c]/20 text-[#9ad163] inline-flex items-center justify-center text-xs">
              ★
            </span>
            Game Review
          </div>
          <div className="flex gap-1 p-0.5 rounded-lg bg-[#161512]">
            {(['moves', 'report'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setRightTab(t)}
                disabled={t === 'report' && (!analysed || veiled)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer transition disabled:opacity-35 ${
                  rightTab === t ? 'bg-[#2c2a26] text-white ring-1 ring-white/15' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {t === 'moves' ? 'Moves' : 'Summary'}
              </button>
            ))}
          </div>
        </div>

        {/* Live Top-3 Stockfish MultiPV Lines when exploring What-If Sandbox */}
        {sandboxFen && (
          <div className="p-3 border-b border-white/[0.07] bg-[#1b1a17] space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
              Live Stockfish 19 lines
            </div>
            {sandboxLines.length === 0 ? (
              <div className="text-xs text-zinc-500 animate-pulse">Calculating top 3 lines...</div>
            ) : (
              sandboxLines.map((ln) => (
                <div
                  key={ln.multipv}
                  className="flex items-center gap-2 text-xs font-mono bg-[#23221e] px-2 py-1 rounded-md border border-white/[0.05]"
                >
                  <span className="font-bold text-[#9ad163] w-11 shrink-0">{formatEvalScore(ln.score)}</span>
                  <span className="text-zinc-200 truncate">{formatPvToSan(sandboxFen, ln.pv)}</span>
                </div>
              ))
            )}
          </div>
        )}

        {/* Chess.com Coach Speech Bubble + Explain · Best · Next */}
        {(guessing || recap) && !scanning && !sandboxFen ? (
          <div className="hidden lg:block">{guessing ? turnQuestionCard : recapCard}</div>
        ) : !guessing ? (
        <ReviewCoachCard
          activeMove={veiled ? null : activeMove}
          activeEval={activeEval}
          bestPreview={activeBestPreview}
          canShowBest={!!availableBestPreview && !scanning}
          showExplain={showExplain}
          onToggleExplain={() => setShowExplain((s) => !s)}
          onToggleBest={handleToggleBest}
          onNext={() => jumpTo(Math.min(moves.length, viewPly + 1))}
          canNext={viewPly < moves.length}
          userColor={userColor}
          onWatchRefutation={(m) =>
            void playLineAnimation('refutation', m.fenBefore, m.replyPv ?? [], m.uci)
          }
          onWatchBestLine={(baseFen, pv) => void playLineAnimation('best', baseFen, pv)}
          onTryIt={tryFromHere}
          onSavePuzzle={async (m) => {
            await savePuzzle(m);
            onNemesisUpdated();
            setNotice('Saved to My Mistakes.');
          }}
          scanning={scanning}
          hasGame={!!game}
          isAtStart={veiled || viewPly === 0}
          openingName={opening?.name}
          clockNote={veiled ? null : activeMove && clockNote(moves, viewPly - 1, userColor, timeControl)}
        />
        ) : null}

        {/* Scrollable Move List OR Full Coach Summary */}
        {rightTab === 'report' && analysed && !veiled ? (
          <CoachPanel
            moves={moves}
            userColor={userColor}
            summary={summary}
            opening={opening}
            puzzleCount={puzzleMoves.length}
            notice={notice}
            onJump={(ply) => {
              setRightTab('moves');
              jumpTo(ply);
            }}
            onMakePuzzles={() => void handleMakePuzzles()}
            onPractice={() => setActiveTab('nemesis')}
            onPractiseOpening={(ucis) => {
              setPendingReplyLaunch({
                deck: { name: opening?.name ?? 'Opening from your game', ucis, color: userColor },
                mode: 'position',
              });
              setActiveTab('openings');
            }}
          />
        ) : (
          <MoveListPanel
            moves={moves}
            activePly={viewPly}
            onSelectPly={jumpTo}
            className="max-h-56 lg:max-h-none"
            emptyText="Pick a game to review..."
            hideAnalysis={veiled}
          />
        )}

        {/* Bottom Dock: Advantage Graph + 5-Button Transport Bar + Spar */}
        <div className="p-3 border-t border-white/[0.07] bg-[#22211d] space-y-2.5">
          {opening?.name && (
            <div className="text-[11px] text-zinc-400 truncate flex items-center gap-1.5">
              <span className="text-[#c4a46c] font-bold">Opening:</span>
              <span className="text-zinc-200 truncate">{opening.name}</span>
            </div>
          )}

          {!veiled && <AdvantageGraph moves={moves} viewPly={viewPly} onJump={jumpTo} />}

          <div className="hidden lg:block">
            <TransportBar
              canPrev={viewPly > 0}
              canNext={viewPly < moves.length}
              autoPlaying={autoPlaying}
              onFirst={() => jumpTo(0)}
              onPrev={() => jumpTo(Math.max(0, viewPly - 1))}
              onTogglePlay={() => {
                stopPlayback();
                setShowingBest(false);
                setSandboxFen(null);
                setAutoPlaying((a) => !a);
              }}
              onNext={() => jumpTo(Math.min(moves.length, viewPly + 1))}
              onLast={() => jumpTo(moves.length)}
            />
          </div>

          {puzzleMoves.length > 0 && !scanning && !recap && !guessing && (
            <button
              onClick={startRetry}
              className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" /> Retry your {puzzleMoves.length} mistake{puzzleMoves.length === 1 ? '' : 's'}
            </button>
          )}

          <button
            onClick={handleSparCurrentPosition}
            disabled={moves.length === 0 || guessing}
            className="w-full py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-40 text-zinc-100 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Swords className="w-4 h-4 text-[#81b64c]" /> Play this position against Stockfish
          </button>
        </div>
      </div>
        </>
      )}
    </div>
  );
};

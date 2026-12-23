import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  RotateCcw,
  Lightbulb,
  Undo2,
  Flag,
  FlipVertical2,
  Eye,
  Shuffle,
  BookOpen,
  FileSearch,
  Trophy,
  Star,
  Check,
  ChevronDown,
  GraduationCap,
  Shield,
} from 'lucide-react';
import { detectImmediateThreats } from '../../analysis/tacticalMotifs';
import type { AnalyzedMove, Color, EvalScore } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { EvalBar } from '../../components/board/EvalBar';
import { MoveListPanel } from '../../components/board/MoveListPanel';
import { MobileTopBar, ResponsiveSidebar } from '../../components/layout/MobileDrawer';
import { stockfishEngine } from '../../engine/stockfishController';
import {
  classifyMove,
  computeSharpness,
  evalToPlayerWinPercent,
  formatEvalScore,
} from '../../engine/moveClassifier';
import { loadOpeningTree, type ChildInfo, type OpeningTree } from '../../data/openingTree';
import { playMoveSound, tryMove, uciToSan } from '../../utils/chessHelpers';
import { ConsequenceList } from '../../components/training/ConsequenceList';
import type { MoveToExplain } from '../../analysis/consequences';
import { coachMistake, nextTimeTip } from '../../analysis/mistakeCoach';
import { addNemesisMistake } from '../../db/database';
import { soundFX } from '../../utils/sound';
import {
  SOUND_TOLERANCE_CP,
  coverage as computeCoverage,
  loadVisits,
  saveVisits,
  visitKey,
} from './openingStats';
import { fetchHuman, getBracketId } from './humanExplorer';
import { removeSaved, saveOpening, savedId, useSavedOpenings } from './savedOpenings';
import type { ImportedGame } from '../review/chesscom';

export interface PlayRequest {
  /** Moves that define the opening (the position the game starts from). */
  ucis: string[];
  color: Color;
  name: string;
  /** Changes on every request so the same opening can be re-launched. */
  nonce: number;
}

interface Props {
  active: boolean;
  request: PlayRequest | null;
  onNemesisUpdated: () => void;
  /** Go to the Courses tab to choose an opening. */
  onBrowse: () => void;
  onReviewGame?: (game: ImportedGame) => void;
}

type Variety = 'fresh' | 'main' | 'random' | 'human';

interface Game {
  chess: Chess;
  moves: AnalyzedMove[];
  /** Book node after each ply (index 0 = start position). null = out of book. */
  trail: (number | null)[];
  color: Color;
  setupPly: number;
  token: number;
  over: boolean;
}

interface OppOptions {
  atMove: number;
  rows: {
    san: string;
    uci: string;
    delta: number;
    eval: number;
    name: string | null;
    size: number;
    chosen: boolean;
  }[];
}

export const OpeningPlayView: React.FC<Props> = ({ active, request, onNemesisUpdated, onBrowse, onReviewGame }) => {
  const { boardTheme, showEvalBar } = useAppStore();
  const savedOpenings = useSavedOpenings();

  const [tree, setTree] = useState<OpeningTree | null>(null);
  const [loadError, setLoadError] = useState('');

  // ── setup ──
  const [scopeUcis, setScopeUcis] = useState<string[]>([]);
  const [scopeName, setScopeName] = useState('');
  const [color, setColor] = useState<Color>('b');
  const [elo, setElo] = useState(1600);
  const [variety, setVariety] = useState<Variety>('fresh');
  const [soundOnly, setSoundOnly] = useState(true);
  const [showBook, setShowBook] = useState(true);
  const [exploreBothSides, setExploreBothSides] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // ── game ──
  const gameRef = useRef<Game | null>(null);
  const tokenRef = useRef(0);
  const [fen, setFen] = useState(new Chess().fen());
  const [moves, setMoves] = useState<AnalyzedMove[]>([]);
  const [viewPly, setViewPly] = useState(0);
  const [node, setNode] = useState<number | null>(0);
  const [phase, setPhase] = useState<'idle' | 'playing' | 'over'>('idle');
  const [result, setResult] = useState('');
  const [thinking, setThinking] = useState(false);
  const [engineEval, setEngineEval] = useState<EvalScore | null>(null);
  const [hint, setHint] = useState<BoardArrow | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'info' | 'success' | 'warning' | 'error';
    text: string;
    move?: MoveToExplain;
  } | null>(null);
  const [lastOpp, setLastOpp] = useState<OppOptions | null>(null);
  const [orientation, setOrientation] = useState<'white' | 'black'>('black');
  const [revealBook, setRevealBook] = useState(false);
  const [visitsTick, setVisitsTick] = useState(0);
  const [gamesThisSession, setGamesThisSession] = useState(0);
  const [coachMode, setCoachMode] = useState(false);
  const [blunderPause, setBlunderPause] = useState<{
    san: string;
    drop: number;
    hint: string;
    proceed: () => void;
  } | null>(null);

  // Load the opening tree once.
  useEffect(() => {
    let cancelled = false;
    loadOpeningTree()
      .then((t) => !cancelled && setTree(t))
      .catch(() => !cancelled && setLoadError('Could not load the opening book.'));
    return () => {
      cancelled = true;
      tokenRef.current += 1;
      stockfishEngine.stop();
    };
  }, []);

  useEffect(() => {
    if (active) return;
    tokenRef.current += 1;
    if (gameRef.current) gameRef.current.token = tokenRef.current;
    stockfishEngine.stop();
    setThinking(false);
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const game = gameRef.current;
    if (game && phase === 'playing' && !game.over && game.chess.turn() !== game.color) {
      void opponentTurn(game, tokenRef.current);
    }
  }, [active]);

  // ───────── helpers over the authoritative game object ─────────
  const sync = useCallback(() => {
    const g = gameRef.current;
    if (!g) return;
    setFen(g.chess.fen());
    setMoves([...g.moves]);
    setViewPly(g.moves.length);
    setNode(g.trail[g.trail.length - 1]);
  }, []);

  const applyMove = useCallback(
    (g: Game, from: string, to: string, promo?: string | null) => {
      if (!tree) return null;
      const fenBefore = g.chess.fen();
      const mv = tryMove(g.chess, from, to, promo);
      if (!mv) return null;
      const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
      const cur = g.trail[g.trail.length - 1];
      const hit = cur !== null ? tree.children(cur).find((c) => c.uci === uci) : undefined;
      const next = hit ? hit.node : null;
      const entry: AnalyzedMove = {
        ply: g.moves.length + 1,
        san: mv.san,
        uci,
        fenBefore,
        fenAfter: g.chess.fen(),
        color: mv.color,
        classification: next !== null ? 'book' : undefined,
      };
      g.moves.push(entry);
      g.trail.push(next);
      playMoveSound(mv, g.chess.inCheck());
      return { mv, entry, inBook: next !== null, childInfo: hit ?? null };
    },
    [tree]
  );

  const finishIfOver = useCallback((g: Game): boolean => {
    const c = g.chess;
    if (!c.isGameOver()) return false;
    g.over = true;
    let text = 'Draw.';
    if (c.isCheckmate()) {
      const winner: Color = c.turn() === 'w' ? 'b' : 'w';
      text = winner === g.color ? 'Checkmate — you won!' : 'Checkmate — you lost.';
      if (winner === g.color) soundFX.playSuccess();
    } else if (c.isStalemate()) text = 'Draw by stalemate.';
    else if (c.isThreefoldRepetition()) text = 'Draw by repetition.';
    else if (c.isInsufficientMaterial()) text = 'Draw — insufficient material.';
    setResult(text);
    setPhase('over');
    setThinking(false);
    setGamesThisSession((n) => n + 1);
    return true;
  }, []);

  // ───────── opponent policy: choose a book reply ─────────
  const pickReply = useCallback(
    (cur: number, human?: Map<string, number>): { pick: ChildInfo; all: ChildInfo[]; pool: ChildInfo[] } | null => {
      if (!tree) return null;
      const all = tree.children(cur);
      if (all.length === 0) return null;
      let pool = all;
      if (soundOnly) {
        const sound = all.filter((c) => c.delta >= -SOUND_TOLERANCE_CP);
        pool = sound.length > 0 ? sound : [all[0]];
      }
      const visits = loadVisits();
      const key = (c: ChildInfo) => visitKey(tree, cur, c.uci);
      const weight = (c: ChildInfo) => {
        if (variety === 'random') return 1;
        if (variety === 'human' && human && human.size > 0) return (human.get(c.uci) ?? 0) + 0.2;
        if (variety === 'main') return c.size + 1;
        return Math.sqrt(c.size + 1) / (1 + 3 * (visits[key(c)] ?? 0)); // fresh
      };
      const total = pool.reduce((s, c) => s + weight(c), 0);
      let r = Math.random() * total;
      let pick = pool[pool.length - 1];
      for (const c of pool) {
        r -= weight(c);
        if (r <= 0) {
          pick = c;
          break;
        }
      }
      visits[key(pick)] = (visits[key(pick)] ?? 0) + 1;
      saveVisits(visits);
      setVisitsTick((t) => t + 1);
      return { pick, all, pool };
    },
    [tree, soundOnly, variety]
  );

  const opponentTurn = useCallback(
    async (g: Game, token: number) => {
      if (!tree || g.over) return;
      setThinking(true);
      await new Promise((r) => setTimeout(r, 380));
      if (token !== tokenRef.current) return;

      const cur = g.trail[g.trail.length - 1];
      let humanWeights: Map<string, number> | undefined;
      if (variety === 'human' && cur !== null) {
        // Real-player frequencies (needs the Lichess token from Settings); falls back to book variety.
        const r = await Promise.race([
          fetchHuman(g.chess.fen(), getBracketId()),
          new Promise<null>((res) => setTimeout(() => res(null), 2500)),
        ]);
        if (token !== tokenRef.current) return;
        if (r && r.ok) humanWeights = new Map(r.data.moves.map((m) => [m.uci, m.pct]));
      }
      const choice = cur !== null ? pickReply(cur, humanWeights) : null;

      if (choice) {
        const fenBefore = g.chess.fen();
        const res = applyMove(g, choice.pick.uci.slice(0, 2), choice.pick.uci.slice(2, 4), choice.pick.uci[4]);
        if (res) {
          setLastOpp({
            atMove: Math.ceil(res.entry.ply / 2),
            rows: choice.all.map((c) => ({
              san: uciToSan(fenBefore, c.uci),
              uci: c.uci,
              delta: c.delta,
              eval: c.eval,
              name: c.name ? c.name.n : null,
              size: c.size,
              chosen: c.uci === choice.pick.uci,
            })),
          });
          const nowName = choice.pick.name?.n;
          setFeedback({
            type: 'info',
            text:
              choice.all.length > 1
                ? `Opponent chose ${res.mv.san}${nowName ? ` (${nowName})` : ''} — one of ${choice.pool.length} ${soundOnly ? 'sound ' : ''}book replies.`
                : `Opponent played ${res.mv.san} (only book move).`,
          });
          sync();
          if (finishIfOver(g)) return;
          const after = g.trail[g.trail.length - 1];
          if (after !== null && tree.children(after).length === 0) {
            setFeedback({
              type: 'info',
              text: `End of book theory after ${res.mv.san}. From here it's a real game — Stockfish plays the opponent.`,
            });
          }
          setThinking(false);
          return;
        }
      }

      // Out of book (or leaf): Stockfish takes over the opponent's moves.
      // (Retry once: another view starting its own search can interrupt this one.)
      let bot = await stockfishEngine.getBotMove({
        fen: g.chess.fen(),
        elo,
        style: 'standard',
        movetimeMs: 450,
      });
      if (token !== tokenRef.current) return;
      if (!bot.move && !g.chess.isGameOver()) {
        bot = await stockfishEngine.getBotMove({ fen: g.chess.fen(), elo, style: 'standard', movetimeMs: 450 });
        if (token !== tokenRef.current) return;
      }
      if (bot.move) {
        const res = applyMove(g, bot.move.slice(0, 2), bot.move.slice(2, 4), bot.move[4]);
        if (res) {
          setLastOpp(null);
          sync();
          if (finishIfOver(g)) return;
          const quick = await stockfishEngine.analyze({ fen: g.chess.fen(), depth: 10, multipv: 1 });
          if (token !== tokenRef.current) return;
          if (quick.lines[0]) setEngineEval(quick.lines[0].score);
        }
      }
      setThinking(false);
    },
    [tree, pickReply, applyMove, finishIfOver, sync, elo, soundOnly, variety]
  );

  // ───────── start a game ─────────
  const startGame = useCallback(
    (ucis: string[], name: string, myColor: Color) => {
      if (!tree) return;
      tokenRef.current += 1;
      const token = tokenRef.current;
      stockfishEngine.stop();

      const g: Game = {
        chess: new Chess(),
        moves: [],
        trail: [0],
        color: myColor,
        setupPly: 0,
        token,
        over: false,
      };
      gameRef.current = g;

      // Pre-play the moves that define the opening.
      for (const u of ucis) {
        const res = applyMove(g, u.slice(0, 2), u.slice(2, 4), u[4]);
        if (!res) break;
        res.entry.classification = 'book';
      }
      g.setupPly = g.moves.length;

      setScopeUcis(ucis);
      setScopeName(name);
      setColor(myColor);
      setOrientation(myColor === 'w' ? 'white' : 'black');
      setPhase('playing');
      setResult('');
      setHint(null);
      setLastOpp(null);
      setEngineEval(null);
      setRevealBook(false);
      setBlunderPause(null);
      setThinking(false);
      setFeedback({
        type: 'info',
        text: exploreBothSides
          ? `Explore mode: move either White or Black in the ${name}. Take back at any time to test a different branch.`
          : `You are ${myColor === 'w' ? 'White' : 'Black'} in the ${name}. Play on — every game the opponent can pick a different variation.`,
      });
      sync();

      if (!exploreBothSides && g.chess.turn() !== myColor) void opponentTurn(g, token);
    },
    [tree, applyMove, sync, opponentTurn, exploreBothSides]
  );

  // Launch from outside (the Explorer's "Play this opening").
  const lastNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!tree || !request || lastNonce.current === request.nonce) return;
    lastNonce.current = request.nonce;
    startGame(request.ucis, request.name, request.color);
  }, [tree, request, startGame]);

  // ───────── user move ─────────
  const handleUserMove = useCallback(
    async (from: string, to: string, promotion?: string) => {
      const g = gameRef.current;
      if (!tree || !g || g.over || thinking || (!exploreBothSides && g.chess.turn() !== g.color)) return;
      const token = tokenRef.current;
      g.token = token;
      const fenBefore = g.chess.fen();
      const curNode = g.trail[g.trail.length - 1];
      const kidsBefore = curNode !== null ? tree.children(curNode) : [];

      const res = applyMove(g, from, to, promotion);
      if (!res) return;
      setHint(null);
      sync();

      if (exploreBothSides) {
        if (finishIfOver(g)) return;
        setFeedback({ type: 'info', text: `${res.mv.color === 'w' ? 'White' : 'Black'} played ${res.mv.san}. Choose either side's next move to explore another branch.` });
        return;
      }

      if (res.inBook && res.childInfo) {
        const d = res.childInfo.delta;
        setFeedback({
          type: d >= -SOUND_TOLERANCE_CP ? 'success' : 'warning',
          text:
            d >= -SOUND_TOLERANCE_CP
              ? `${res.mv.san} — book move${res.childInfo.name ? `: ${res.childInfo.name.n}` : ''}.`
              : `${res.mv.san} is in the book but ${(-d / 100).toFixed(1)} pawns worse than the best book move.`,
        });
      } else if (curNode !== null) {
        const top = kidsBefore
          .slice(0, 3)
          .map((c) => uciToSan(fenBefore, c.uci))
          .join(', ');
        setFeedback({
          type: 'warning',
          text: `${res.mv.san} leaves the book${top ? ` (book moves: ${top})` : ''}. You're on your own — Stockfish will judge it.`,
        });
      }

      if (finishIfOver(g)) return;
      setThinking(true);

      try {
        // Off-book moves get a Stockfish verdict (and bad ones go to My Mistakes).
        if (!res.inBook) {
          const pre = await stockfishEngine.analyze({ fen: fenBefore, depth: 10, multipv: 2 });
          if (token !== tokenRef.current) return;
          const post = await stockfishEngine.analyze({ fen: g.chess.fen(), depth: 10, multipv: 1 });
          if (token !== tokenRef.current) return;
          if (post.lines[0]) setEngineEval(post.lines[0].score);
          if (pre.lines[0] && post.lines[0]) {
            const winBefore = evalToPlayerWinPercent(pre.lines[0].score, g.color);
            const winAfter = evalToPlayerWinPercent(post.lines[0].score, g.color);
            const bestUci = pre.lines[0].uciMove;
            const bestSan = uciToSan(fenBefore, bestUci);
            const { classification, drop } = classifyMove({
              winProbBefore: winBefore,
              winProbAfter: winAfter,
              playedUci: res.entry.uci,
              bestUci,
              sharpness: computeSharpness(pre.lines, g.color),
            });
            res.entry.classification = classification;
            res.entry.winProbDrop = drop;
            res.entry.bestMoveUci = bestUci;
            res.entry.bestMoveSan = bestSan;
            res.entry.evalAfter = post.lines[0].score;
            sync();
            const move: MoveToExplain = {
              fen: fenBefore,
              playedUci: res.entry.uci,
              replyPv: post.lines[0].pv.slice(0, 6),
              bestUci,
            };
            const explain = () =>
              coachMistake({
                fen: fenBefore,
                playedUci: res.entry.uci,
                bestUci,
                bestPv: pre.lines[0].pv.slice(0, 6),
                replyPv: post.lines[0].pv.slice(0, 6),
                evalBefore: pre.lines[0].score,
                evalAfter: post.lines[0].score,
              });
            // Smaller slips are explained too, but only real mistakes are saved.
            if (drop >= 5 && drop < 12 && bestUci !== res.entry.uci) {
              setFeedback({
                type: 'warning',
                text: explain()?.why ?? `${res.mv.san} is a small slip. ${bestSan} was better.`,
                move,
              });
            }
            if (drop >= 12 && bestUci !== res.entry.uci) {
              const coaching = explain();
              await addNemesisMistake({
                fen: fenBefore,
                playerColor: g.color,
                bestMoveUci: bestUci,
                bestMoveSan: bestSan,
                yourBadMoveSan: res.mv.san,
                yourBadMoveUci: res.entry.uci,
                bestPv: pre.lines[0].pv.slice(0, 6),
                replyPv: post.lines[0].pv.slice(0, 6),
                why: coaching?.why,
                tags: coaching?.tags,
                winProbDrop: drop,
                sourceModule: 'openings',
                sourceTitle: scopeName || 'Opening game',
              });
              onNemesisUpdated();

              if (coachMode && drop >= 15) {
                soundFX.playError();
                const oppCol: Color = g.color === 'w' ? 'b' : 'w';
                const threats = detectImmediateThreats(g.chess.fen(), oppCol);
                const hintText =
                  threats[0]?.text ??
                  `opponent can answer with ${uciToSan(g.chess.fen(), post.lines[0].uciMove)}`;
                setThinking(false);
                setBlunderPause({
                  san: res.mv.san,
                  drop: Math.round(drop),
                  hint: hintText,
                  proceed: () => {
                    setBlunderPause(null);
                    void opponentTurn(g, token);
                  },
                });
                setFeedback({
                  type: 'warning',
                  text: `${res.mv.san} loses ${Math.round(drop)}% of your winning chances: ${hintText}. Take it back or continue below.`,
                  move: { ...move, bestUci: undefined },
                });
                return;
              }

              setFeedback({
                type: 'error',
                text: `${coaching?.why ?? `${res.mv.san} was a mistake. Best was ${bestSan}.`} Next time: ${coaching?.nextTime ?? nextTimeTip()} Saved to My Mistakes.`,
                move,
              });
            }
          }
        }

        await opponentTurn(g, token);
      } catch {
        if (token === tokenRef.current) {
          setThinking(false);
          setFeedback({ type: 'error', text: 'Stockfish stopped answering. Try again or restart the game.' });
        }
      }
    },
    [tree, thinking, coachMode, exploreBothSides, applyMove, sync, finishIfOver, opponentTurn, onNemesisUpdated, scopeName]
  );

  // ───────── controls ─────────
  const handleTakeback = useCallback(() => {
    const g = gameRef.current;
    if (!g || !tree) return;
    if (g.moves.length <= g.setupPly) return;
    tokenRef.current += 1;
    stockfishEngine.stop();
    g.token = tokenRef.current;
    g.over = false;

    // Remove the opponent's reply (if any) and your move.
    const popCount = g.moves[g.moves.length - 1].color === g.color ? 1 : 2;
    const keep = Math.max(g.setupPly, g.moves.length - popCount);
    const kept = g.moves.slice(0, keep);
    const ch = new Chess();
    for (const m of kept) tryMove(ch, m.uci.slice(0, 2), m.uci.slice(2, 4), m.uci[4]);
    g.chess = ch;
    g.moves = kept;
    g.trail = g.trail.slice(0, keep + 1);
    setPhase('playing');
    setResult('');
    setThinking(false);
    setHint(null);
    setBlunderPause(null);
    setLastOpp(null);
    setFeedback({ type: 'info', text: 'Move taken back — try something different.' });
    sync();
    if (ch.turn() !== g.color) void opponentTurn(g, g.token);
  }, [tree, sync, opponentTurn]);

  const handleResign = () => {
    const g = gameRef.current;
    if (!g || g.over) return;
    tokenRef.current += 1;
    stockfishEngine.stop();
    g.over = true;
    setThinking(false);
    setPhase('over');
    setResult('You resigned.');
    setGamesThisSession((n) => n + 1);
  };

  const handleHint = async () => {
    const g = gameRef.current;
    if (!g || !tree || g.over || thinking || g.chess.turn() !== g.color) return;
    const cur = g.trail[g.trail.length - 1];
    if (cur !== null) {
      const kids = tree.children(cur);
      if (kids.length > 0) {
        const best = kids[0];
        setHint({ from: best.uci.slice(0, 2), to: best.uci.slice(2, 4), color: '#f59e0b', label: '!' });
        setFeedback({ type: 'info', text: `Book hint: ${uciToSan(g.chess.fen(), best.uci)}.` });
        return;
      }
    }
    const res = await stockfishEngine.analyze({ fen: g.chess.fen(), depth: 13, multipv: 1 });
    if (res.bestMove) {
      setHint({ from: res.bestMove.slice(0, 2), to: res.bestMove.slice(2, 4), color: '#81b64c', label: '★' });
      setFeedback({ type: 'info', text: `Stockfish suggests ${uciToSan(g.chess.fen(), res.bestMove)}.` });
    }
  };

  // ───────── derived UI data ─────────
  const scopeNode = useMemo(() => (tree ? tree.walk(scopeUcis) : null), [tree, scopeUcis]);

  const coverage = useMemo(() => {
    if (!tree || scopeNode === null || phase === 'idle') return null;
    return computeCoverage(tree, scopeNode, color, soundOnly);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, scopeNode, color, soundOnly, phase, visitsTick]);

  const currentName = useMemo(() => {
    const g = gameRef.current;
    if (!tree || !g) return null;
    for (let i = g.trail.length - 1; i >= 0; i--) {
      const n = g.trail[i];
      if (n === null) continue;
      const nm = tree.nameAt(n);
      if (nm) return nm;
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, moves.length, node]);

  const bookRows = useMemo(() => {
    if (!tree || node === null || phase !== 'playing') return [];
    if (new Chess(fen).turn() !== color) return [];
    return tree.children(node).map((c) => ({
      ...c,
      san: uciToSan(fen, c.uci),
    }));
  }, [tree, node, fen, color, phase]);

  if (loadError)
    return <div className="h-full flex items-center justify-center text-sm text-rose-300">{loadError}</div>;
  if (!tree)
    return (
      <div className="h-full flex items-center justify-center">
        <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
      </div>
    );

  const scopeSaved = savedOpenings.some((s) => s.id === savedId(color, scopeUcis));
  const toggleSaveScope = async () => {
    if (!tree || scopeUcis.length === 0) return;
    const id = savedId(color, scopeUcis);
    try {
      if (savedOpenings.some((s) => s.id === id)) await removeSaved(id);
      else await saveOpening(tree, { name: scopeName || 'Custom opening', ucis: scopeUcis, color });
    } catch (err) {
      console.error(err);
    }
  };

  const displayedFen =
    viewPly === moves.length ? fen : viewPly === 0 ? new Chess().fen() : moves[viewPly - 1]?.fenAfter ?? fen;
  const lastMoveSquares: [string, string] | null =
    viewPly > 0 && moves[viewPly - 1]
      ? [moves[viewPly - 1].uci.slice(0, 2), moves[viewPly - 1].uci.slice(2, 4)]
      : null;
  const boardEval: EvalScore | null = node !== null ? { type: 'cp', value: tree.evalOf(node) } : engineEval;
  const myTurn = phase === 'playing' && (exploreBothSides || new Chess(fen).turn() === color);
  const canMove = phase === 'playing' && !thinking && !blunderPause && myTurn && viewPly === moves.length;
  const coachThreats =
    coachMode && canMove
      ? detectImmediateThreats(displayedFen, color === 'w' ? 'b' : 'w')
          .filter((t) => t.severity !== 'pawn')
          .slice(0, 2)
      : [];
  const arrows: BoardArrow[] = [
    ...(hint && viewPly === moves.length ? [hint] : []),
    ...coachThreats.map((t) => ({ from: t.attackerSq, to: t.targetSq, color: '#ef4444', label: '!' })),
  ];

  return (
    <div className="h-full min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden bg-[#161512] text-[#e8e6e1] relative">
      <MobileTopBar
        buttonLabel="Setup"
        title={currentName ? currentName.n : scopeName || 'Play vs bot'}
        subtitle={phase === 'playing' ? (node !== null ? 'In book' : `Stockfish ${elo}`) : `Bot ${elo} · ${color === 'w' ? 'White' : 'Black'}`}
        onOpen={() => setDrawerOpen(true)}
        rightSlot={
          scopeUcis.length > 0 ? (
            <button
              onClick={() => startGame(scopeUcis, scopeName, color)}
              className="px-2.5 py-1 rounded-lg bg-[#81b64c] text-[#161512] text-xs font-extrabold flex items-center gap-1 cursor-pointer"
            >
              <Shuffle className="w-3 h-3" /> {phase === 'idle' ? 'Start' : 'New'}
            </button>
          ) : undefined
        }
      />

      {/* ───────── Setup column ───────── */}
      <ResponsiveSidebar
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Game Setup"
        desktopWidthClass="lg:w-[280px] xl:w-[300px]"
      >
        <div className="p-3.5 border-b border-white/[0.07]">
          <h2 className="hidden lg:block text-sm font-bold text-white tracking-tight">Play</h2>
          <p className="text-xs text-zinc-400">A full game from your opening. The opponent varies its replies.</p>
        </div>

        <div className="p-3 space-y-4 overflow-y-auto min-h-0 flex-1">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">Opening</div>
            {scopeName ? (
              <div className="rounded-xl bg-[#262522] border border-[#81b64c]/30 px-3 py-2.5 flex items-center gap-2">
                <span className="text-xs font-semibold text-white leading-snug flex-1 min-w-0">{scopeName}</span>
                {phase !== 'playing' && (
                  <button
                    onClick={() => setPickerOpen((o) => !o)}
                    className="text-[11px] font-bold text-[#9ad163] hover:text-white shrink-0 flex items-center gap-0.5 cursor-pointer"
                  >
                    Change <ChevronDown className={`w-3 h-3 transition ${pickerOpen ? 'rotate-180' : ''}`} />
                  </button>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-white/[0.12] px-3 py-2.5 text-xs text-zinc-400">
                No opening chosen yet
              </div>
            )}

            {((pickerOpen && phase !== 'playing') || !scopeName) && (
              <div className="mt-2 rounded-xl border border-white/[0.06] bg-[#1a1917] overflow-hidden">
                {savedOpenings.length > 0 && (
                  <div className="max-h-48 overflow-y-auto">
                    <div className="px-2.5 pt-2 pb-1 text-[11px] font-bold uppercase tracking-wider text-amber-400/80 flex items-center gap-1">
                      <Star className="w-3 h-3" /> My openings
                    </div>
                    {savedOpenings.map((s) => (
                      <button
                        key={s.id}
                        onClick={() => {
                          setScopeUcis(s.saved.ucis);
                          setScopeName(s.name);
                          setColor(s.color);
                          setOrientation(s.color === 'w' ? 'white' : 'black');
                          setPickerOpen(false);
                        }}
                        className="w-full text-left px-2.5 py-1.5 text-xs hover:bg-[#2a2925] cursor-pointer flex items-center gap-2"
                      >
                        <span
                          className={`w-2.5 h-2.5 rounded-full shrink-0 border ${
                            s.color === 'w' ? 'bg-zinc-100 border-zinc-400' : 'bg-zinc-900 border-zinc-500'
                          }`}
                        />
                        <span className="text-zinc-200 truncate">{s.name}</span>
                      </button>
                    ))}
                  </div>
                )}
                {savedOpenings.length === 0 && (
                  <div className="px-2.5 py-2 text-xs text-zinc-500 leading-relaxed">
                    Nothing saved yet. Save an opening from its course page and it will be listed here.
                  </div>
                )}
                <button
                  onClick={onBrowse}
                  className="w-full px-2.5 py-2 text-xs font-bold text-[#9ad163] hover:bg-[#2a2925] border-t border-white/[0.06] flex items-center gap-1.5 cursor-pointer"
                >
                  <GraduationCap className="w-3.5 h-3.5" /> Browse all openings
                </button>
              </div>
            )}
          </div>

          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">I play</div>
            <div className="grid grid-cols-2 gap-1.5">
              {(['w', 'b'] as const).map((c) => (
                <button
                  key={c}
                  disabled={phase === 'playing'}
                  onClick={() => {
                    setColor(c);
                    setOrientation(c === 'w' ? 'white' : 'black');
                  }}
                  className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer transition disabled:cursor-default ${
                    color === c ? 'bg-[#81b64c] text-[#161512]' : 'bg-[#262522] text-zinc-300 hover:bg-[#2f2d29] disabled:opacity-50'
                  }`}
                >
                  {c === 'w' ? 'White' : 'Black'}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-start gap-2 rounded-xl bg-[#262522] border border-white/[0.06] p-2.5 text-xs text-zinc-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={exploreBothSides}
              onChange={(e) => {
                const enabled = e.target.checked;
                setExploreBothSides(enabled);
                if (phase !== 'playing') return;
                tokenRef.current += 1;
                if (gameRef.current) gameRef.current.token = tokenRef.current;
                stockfishEngine.stop();
                setThinking(false);
                setBlunderPause(null);
                const game = gameRef.current;
                if (!enabled && game && !game.over && game.chess.turn() !== game.color) {
                  void opponentTurn(game, tokenRef.current);
                }
              }}
              className="accent-[#81b64c] mt-0.5"
            />
            <span><strong className="text-white">Explore both sides</strong><br />Move White and Black yourself to try different branches.</span>
          </label>

          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5 flex justify-between">
              <span>Opponent after book</span>
              <span className="text-zinc-300 normal-case font-mono">{elo}</span>
            </div>
            <input
              type="range"
              min={600}
              max={2600}
              step={50}
              value={elo}
              onChange={(e) => setElo(Number(e.target.value))}
              className="w-full accent-[#81b64c]"
            />
          </div>

          <div>
            <button
              onClick={() => setMoreOpen((o) => !o)}
              className="text-xs font-semibold text-zinc-400 hover:text-zinc-200 flex items-center gap-1 cursor-pointer"
            >
              <ChevronDown className={`w-3.5 h-3.5 transition ${moreOpen ? '' : '-rotate-90'}`} /> More options
            </button>
            {moreOpen && (
              <div className="mt-2.5 space-y-3">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">
                    Opponent variety
                  </div>
                  <select
                    value={variety}
                    onChange={(e) => setVariety(e.target.value as Variety)}
                    className="w-full bg-[#262522] border border-white/[0.08] rounded-lg px-2 py-1.5 text-xs outline-none cursor-pointer"
                  >
                    <option value="fresh">Favour variations I haven't faced</option>
                    <option value="main">Main lines first</option>
                    <option value="random">Totally random</option>
                    <option value="human">Like real players at my level (needs Lichess token)</option>
                  </select>
                </div>
                <label className="flex items-start gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={soundOnly}
                    onChange={(e) => setSoundOnly(e.target.checked)}
                    className="accent-[#81b64c] mt-0.5"
                  />
                  <span>
                    Sound replies only <span className="text-zinc-500">— turn off to face traps and sidelines.</span>
                  </span>
                </label>
                <label className="flex items-start gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showBook}
                    onChange={(e) => setShowBook(e.target.checked)}
                    className="accent-[#81b64c] mt-0.5"
                  />
                  <span>
                    Show book moves on my turn <span className="text-zinc-500">— turn off to test your memory.</span>
                  </span>
                </label>
              </div>
            )}
          </div>

          {coverage && coverage.total > 0 && (
            <div className="rounded-xl bg-[#23221e] border border-white/[0.06] p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-zinc-200 flex items-center gap-1">
                  <Trophy className="w-3.5 h-3.5 text-[#81b64c]" /> Variations faced
                </span>
                <span className="font-mono text-zinc-300">
                  {coverage.done} / {coverage.total}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[#2b2a26] mt-2 overflow-hidden">
                <div
                  className="h-full bg-[#81b64c]"
                  style={{ width: `${(coverage.done / coverage.total) * 100}%` }}
                />
              </div>
              <button
                onClick={() => {
                  if (!window.confirm('Reset the variations-faced progress for every opening?')) return;
                  saveVisits({});
                  setVisitsTick((t) => t + 1);
                }}
                className="mt-2 text-[11px] text-zinc-500 hover:text-zinc-300 cursor-pointer"
              >
                Reset progress
              </button>
            </div>
          )}
        </div>

        <div className="p-3 border-t border-white/[0.07]">
          <button
            disabled={scopeUcis.length === 0}
            onClick={() => {
              setDrawerOpen(false);
              startGame(scopeUcis, scopeName, color);
            }}
            className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] disabled:opacity-40 text-[#161512] text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Shuffle className="w-4 h-4" /> {phase === 'idle' ? 'Start game' : 'New game — different variation'}
          </button>
        </div>
      </ResponsiveSidebar>

      {/* ───────── Board column ───────── */}
      <div className="shrink-0 lg:flex-1 min-w-0 lg:min-h-0 flex flex-col items-center p-2.5 sm:p-4 lg:p-6 lg:overflow-y-auto">
        {phase === 'idle' ? (
          <div className="py-10 lg:h-full flex flex-col items-center justify-center text-center gap-3 max-w-md">
            <BookOpen className="w-8 h-8 text-[#81b64c]" />
            <h3 className="text-lg font-extrabold text-white">
              {scopeName ? scopeName : 'Choose an opening to practise'}
            </h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              {scopeName
                ? exploreBothSides
                  ? 'Choose a side and press Start game. Move either colour yourself to explore the opening tree branch by branch.'
                  : 'Pick your side and press Start game. The opponent answers with a different book variation each game, and when the book runs out Stockfish keeps playing, so you always finish a whole game.'
                : 'Open an opening course to see every variation, or play one of your saved openings.'}
            </p>
            {scopeName ? (
              <div className="flex flex-wrap justify-center gap-2 lg:hidden">
                <button
                  onClick={() => startGame(scopeUcis, scopeName, color)}
                  className="px-4 py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <Shuffle className="w-4 h-4" /> Start game
                </button>
                <button
                  onClick={() => setDrawerOpen(true)}
                  className="px-4 py-2 rounded-xl bg-[#262522] hover:bg-[#33312d] text-zinc-100 text-xs font-bold cursor-pointer"
                >
                  Game setup
                </button>
              </div>
            ) : (
              <button
                onClick={onBrowse}
                className="px-4 py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <GraduationCap className="w-4 h-4" /> Browse openings
              </button>
            )}
          </div>
        ) : (
          <div className="w-full max-w-[min(62dvh,560px)] lg:max-w-[640px] space-y-2.5 sm:space-y-3">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <div className="text-sm font-extrabold text-white truncate">
                  {currentName ? currentName.n : scopeName}
                </div>
                <div className="text-xs text-zinc-400">
                  {currentName ? `${currentName.e} · ` : ''}
                  {node !== null ? 'in book' : `out of book — Stockfish ${elo}`}
                  {thinking && ' · thinking…'}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {boardEval && showEvalBar && (
                  <div className="text-xs font-mono text-zinc-300 px-2 py-1 rounded-lg bg-[#23221e]">
                    {formatEvalScore(boardEval)}
                  </div>
                )}
                <button
                  onClick={() => void toggleSaveScope()}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer ${
                    scopeSaved
                      ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]/40'
                      : 'bg-[#262522] hover:bg-[#33312d] text-zinc-200'
                  }`}
                  title={scopeSaved ? 'Remove from my openings' : 'Save to my openings (adds drills)'}
                >
                  {scopeSaved ? <Check className="w-3.5 h-3.5" /> : <Star className="w-3.5 h-3.5" />}
                  {scopeSaved ? 'Saved' : 'Save'}
                </button>
              </div>
            </div>

            <div className="flex gap-1.5 sm:gap-2.5">
              {showEvalBar && (
                <div className="w-5 sm:w-7 shrink-0 self-stretch">
                  <EvalBar score={boardEval} orientation={orientation} />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <ChessBoardStage
                  fen={displayedFen}
                  orientation={orientation}
                  theme={boardTheme}
                  interactive={canMove}
                  allowedColor={exploreBothSides ? 'both' : color}
                  lastMove={lastMoveSquares}
                  onMove={handleUserMove}
                  customArrows={arrows}
                />
              </div>
            </div>

            {blunderPause && (
              <div className="rounded-xl px-3.5 py-2.5 bg-amber-500/15 border border-amber-500/40 space-y-2">
                <div className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
                  <Shield className="w-4 h-4" /> Coach Shield: {blunderPause.san} drops {blunderPause.drop}% ({blunderPause.hint})
                </div>
                {feedback?.move && <ConsequenceList {...feedback.move} />}
                <div className="flex gap-2">
                  <button
                    onClick={handleTakeback}
                    className="px-3 py-1.5 rounded-lg bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold cursor-pointer"
                  >
                    Take Back & Rethink
                  </button>
                  <button
                    onClick={blunderPause.proceed}
                    className="px-3 py-1.5 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-xs font-bold cursor-pointer"
                  >
                    Play Anyway
                  </button>
                </div>
              </div>
            )}

            {feedback && !blunderPause && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed border ${
                  feedback.type === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                    : feedback.type === 'warning'
                    ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                    : feedback.type === 'error'
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                    : 'bg-sky-500/10 border-sky-500/25 text-sky-100'
                }`}
              >
                {feedback.text}
                {feedback.move && (
                  <div className="mt-2">
                    <ConsequenceList {...feedback.move} reason={feedback.text} />
                  </div>
                )}
              </div>
            )}

            {phase === 'over' && (
              <div className="rounded-xl bg-[#1f1e1a] border border-[#81b64c]/40 p-4 text-center space-y-2.5">
                <div className="text-sm font-extrabold text-white">{result}</div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    onClick={() => startGame(scopeUcis, scopeName, color)}
                    className="px-4 py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Shuffle className="w-4 h-4" /> Play again — different variation
                  </button>
                  {onReviewGame && moves.length > 0 && (
                    <button
                      onClick={() => {
                        const pgn = moves
                          .map((m, idx) => (idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ${m.san}` : m.san))
                          .join(' ');
                        onReviewGame({
                          id: `opening-play-${Date.now()}`,
                          url: '',
                          pgn,
                          white: color === 'w' ? 'You' : `Stockfish (${elo})`,
                          black: color === 'b' ? 'You' : `Stockfish (${elo})`,
                          userColor: color,
                          result: result.toLowerCase().includes('you win')
                            ? 'win'
                            : result.toLowerCase().includes('draw')
                            ? 'draw'
                            : 'loss',
                          how: result || 'finished',
                          timeControl: 'untimed',
                          timeClass: 'opening',
                          rated: false,
                          endTime: Date.now(),
                          opening: currentName?.n ?? scopeName,
                        });
                      }}
                      className="px-3.5 py-2 rounded-xl bg-[#262522] hover:bg-[#33312d] text-zinc-100 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileSearch className="w-4 h-4 text-[#81b64c]" /> Review this game
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <CtlBtn onClick={handleHint} disabled={!canMove} icon={<Lightbulb className="w-4 h-4" />} label="Hint" />
              <CtlBtn
                onClick={handleTakeback}
                disabled={moves.length <= (gameRef.current?.setupPly ?? 0)}
                icon={<Undo2 className="w-4 h-4" />}
                label="Take back"
              />
              <CtlBtn
                onClick={() => setCoachMode((v) => !v)}
                icon={<Shield className={`w-4 h-4 ${coachMode ? 'text-amber-400' : ''}`} />}
                label={coachMode ? 'Coach: ON' : 'Coach'}
              />
              <CtlBtn
                onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
                icon={<FlipVertical2 className="w-4 h-4" />}
                label="Flip"
              />
              <CtlBtn onClick={handleResign} disabled={phase !== 'playing'} icon={<Flag className="w-4 h-4" />} label="Resign" />
              <span className="ml-auto text-[11px] text-zinc-500">Games this session: {gamesThisSession}</span>
            </div>
          </div>
        )}
      </div>

      {/* ───────── Book + moves column ───────── */}
      <div className="w-full lg:w-[320px] xl:w-[350px] shrink-0 bg-[#1e1d1a] border-t lg:border-t-0 lg:border-l border-white/[0.07] flex flex-col lg:min-h-0">
        <div className="p-3 border-b border-white/[0.07] space-y-2.5 lg:overflow-y-auto lg:max-h-[58%]">
          {phase === 'idle' ? (
            <div className="text-xs text-zinc-500">
              The book panel shows every move the opening theory allows once a game starts.
            </div>
          ) : (
            <>
              {lastOpp && lastOpp.rows.length > 1 && (
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-sky-400 mb-1.5">
                    Their options at move {lastOpp.atMove}
                  </div>
                  <div className="space-y-1">
                    {lastOpp.rows.map((r) => (
                      <div
                        key={r.uci}
                        className={`flex items-center gap-2 px-2 py-1 rounded-md text-xs border ${
                          r.chosen ? 'bg-sky-500/10 border-sky-500/30' : 'bg-[#23221e] border-white/[0.05]'
                        }`}
                      >
                        <span className="font-mono font-bold text-zinc-100 w-12 shrink-0">{r.san}</span>
                        <span className="text-zinc-400 truncate flex-1">{r.name ?? `${r.size} lines`}</span>
                        <DeltaTag delta={r.delta} />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {bookRows.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#9ad163]">
                      Book moves for you
                    </div>
                    {!showBook && !revealBook && (
                      <button
                        onClick={() => setRevealBook(true)}
                        className="text-[11px] text-zinc-400 hover:text-white flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" /> Reveal
                      </button>
                    )}
                  </div>
                  {showBook || revealBook ? (
                    <div className="space-y-1">
                      {bookRows.map((r) => (
                        <button
                          key={r.uci}
                          disabled={!canMove}
                          onClick={() => handleUserMove(r.uci.slice(0, 2), r.uci.slice(2, 4), r.uci[4])}
                          className="w-full flex items-center gap-2 px-2 py-1 rounded-md text-xs bg-[#23221e] border border-white/[0.05] hover:bg-[#2c2b26] disabled:cursor-default cursor-pointer text-left"
                        >
                          <span className="font-mono font-bold text-zinc-100 w-12 shrink-0">{r.san}</span>
                          <span className="text-zinc-400 truncate flex-1">{r.name ? r.name.n : `${r.size} lines`}</span>
                          <DeltaTag delta={r.delta} />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="text-xs text-zinc-500 italic">Hidden — recall the theory, or press Hint.</div>
                  )}
                </div>
              )}

              {bookRows.length === 0 && node !== null && phase === 'playing' && !myTurn && (
                <div className="text-xs text-zinc-500">Waiting for the opponent…</div>
              )}
              {node === null && (
                <div className="text-xs text-zinc-400 flex items-start gap-1.5">
                  <RotateCcw className="w-3.5 h-3.5 mt-0.5 shrink-0" /> Out of book. Every move you make is now
                  graded by Stockfish; big mistakes are saved to My Mistakes.
                </div>
              )}
            </>
          )}
        </div>
        <div className="flex-1 min-h-0 flex flex-col">
          <MoveListPanel moves={moves} activePly={viewPly} onSelectPly={(p) => setViewPly(p)} />
        </div>
      </div>
    </div>
  );
};

const DeltaTag: React.FC<{ delta: number }> = ({ delta }) => {
  if (delta >= -10) return <span className="text-[11px] font-bold text-[#9ad163] shrink-0">best</span>;
  const bad = delta < -SOUND_TOLERANCE_CP;
  return (
    <span className={`text-[11px] font-mono shrink-0 ${bad ? 'text-rose-300' : 'text-zinc-400'}`}>
      {(delta / 100).toFixed(1)}
    </span>
  );
};

const CtlBtn: React.FC<{
  onClick: () => void;
  disabled?: boolean;
  icon: React.ReactNode;
  label: string;
}> = ({ onClick, disabled, icon, label }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    className="px-3 py-2 rounded-xl bg-[#262522] hover:bg-[#33312d] disabled:opacity-40 disabled:cursor-default text-zinc-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
  >
    {icon} {label}
  </button>
);

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Bot,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ClipboardPaste,
  Copy,
  Cpu,
  Eye,
  FileSearch,
  FlipVertical2,
  Lightbulb,
  Link2,
  LogOut,
  RotateCcw,
  Shield,
  Undo2,
  Users,
} from 'lucide-react';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { EvalBar } from '../../components/board/EvalBar';
import { detectImmediateThreats } from '../../analysis/tacticalMotifs';
import { hashText } from '../review/analyzeGame';
import { shortcutBlocked } from '../../utils/shortcuts';
import type { ImportedGame } from '../review/chesscom';
import { stockfishEngine } from '../../engine/stockfishController';
import { keepRowInView } from '../../utils/scroll';
import { formatEvalScore } from '../../engine/moveClassifier';
import { loadOpeningTree, type NameEntry, type OpeningTree } from '../../data/openingTree';
import { getOpeningInfo } from '../../data/openingEncyclopedia';
import { playMoveSound, tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { useAppStore } from '../../store/useAppStore';
import type { Color, EngineLine } from '../../types/chess';
import {
  START_FEN,
  emptyState,
  fenAtCursor,
  gameStatus,
  resultFor,
  parsePosition,
  playMove,
  replay,
  sanitizeBoard,
  takeBack,
  toPgn,
  type BoardState,
  type Ply,
} from './gameState';
import {
  isNewer,
  isValidRoomCode,
  joinRoom,
  loadRoomBoard,
  newRoomCode,
  normalizeRoomCode,
  roomLink,
  roomsConfigured,
  saveRoomBoard,
  type RoomConnection,
  type RoomMember,
  type RoomStatus,
  type SyncedState,
} from './room';

interface PlaygroundViewProps {
  /** Room code from a shared link (?room=CODE). */
  initialRoom?: string | null;
  onConsumeInitialRoom?: () => void;
  onPracticeOpening: () => void;
  onReviewGame?: (game: ImportedGame) => void;
}

const NAME_KEY = 'kf-player-name';
const BOARD_KEY = 'kf-playground-board';

function loadSavedBoard(): BoardState {
  try {
    return sanitizeBoard(JSON.parse(localStorage.getItem(BOARD_KEY) ?? 'null')) ?? emptyState();
  } catch {
    return emptyState();
  }
}
// Not crypto.randomUUID: browsers only offer it on https and localhost, so it breaks on a phone opening the dev server by IP.
const CLIENT_ID = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/** With engine lines off: how deep each position is searched in advance, and how long it must stay on the board first. */
const PREPARE_DEPTH = 10;
const PREPARE_DELAY_MS = 300;

const btn =
  'px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const card = 'rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-4 space-y-3';

function pvToSan(fen: string, pv: string[], max = 8): string {
  try {
    const chess = new Chess(fen);
    const out: string[] = [];
    for (const uci of pv.slice(0, max)) {
      const mv = tryMoveUci(chess, uci);
      if (!mv) break;
      out.push(mv.san);
    }
    return out.join(' ');
  } catch {
    return '';
  }
}

function defaultName(): string {
  try {
    const saved = localStorage.getItem(NAME_KEY);
    if (saved?.trim()) return saved.trim().slice(0, 30);
  } catch {
    /* storage blocked */
  }
  return `Guest ${CLIENT_ID.slice(0, 4).toUpperCase()}`;
}

export const PlaygroundView: React.FC<PlaygroundViewProps> = ({
  initialRoom = null,
  onConsumeInitialRoom,
  onPracticeOpening,
  onReviewGame,
}) => {
  const { boardTheme, showEvalBar, showBoardVision, setShowBoardVision } = useAppStore();

  // ── board ──
  const [board, setBoard] = useState<BoardState>(loadSavedBoard);
  const plies = useMemo(() => replay(board), [board]);
  const fen = fenAtCursor(board, plies);
  const turn: Color = fen.split(' ')[1] === 'b' ? 'b' : 'w';
  const atEnd = board.cursor >= plies.length;
  const status = useMemo(() => gameStatus(board, plies), [board, plies]);
  /** Previous board snapshot so overwritten or taken-back moves can be undone. */
  const [undoState, setUndoState] = useState<{ board: BoardState; label: string } | null>(null);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const activeMoveRef = useRef<HTMLButtonElement | null>(null);

  // ── engine ──
  const [showLines, setShowLines] = useState(false);
  const [lines, setLines] = useState<EngineLine[]>([]);
  const [linesFen, setLinesFen] = useState('');
  const [bestArrow, setBestArrow] = useState<{ fen: string; uci: string } | null>(null);
  /** "Best move" was pressed while the engine lines were still starting for this position. */
  const [bestWanted, setBestWanted] = useState('');
  const [vsEngine, setVsEngine] = useState(false);
  const [engineColor, setEngineColor] = useState<Color>('b');
  const [elo, setElo] = useState(1200);
  const [thinking, setThinking] = useState(false);
  const [showThreats, setShowThreats] = useState(false);

  // ── openings ──
  const [tree, setTree] = useState<OpeningTree | null>(null);

  // ── position input ──
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState('');
  const [copied, setCopied] = useState('');

  // ── room ──
  const [playerName, setPlayerName] = useState(() => defaultName());
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [pendingInvite, setPendingInvite] = useState<string | null>(() => {
    if (!initialRoom || !roomsConfigured()) return null;
    const code = normalizeRoomCode(initialRoom);
    return isValidRoomCode(code) ? code : null;
  });
  const [joinInput, setJoinInput] = useState(() =>
    initialRoom ? normalizeRoomCode(initialRoom) : ''
  );
  const [roomStatus, setRoomStatus] = useState<RoomStatus | null>(null);
  const [roomError, setRoomError] = useState('');
  const [copyError, setCopyError] = useState('');
  const [members, setMembers] = useState<RoomMember[]>([]);
  const connRef = useRef<RoomConnection | null>(null);
  const roomReqRef = useRef(0);
  const mountedRef = useRef(true);
  const syncRef = useRef<SyncedState>({ ...board, rev: 0, by: '' });
  const inRoom = roomCode !== null;

  // Keep the latest synced copy for answering "hello" from new joiners.
  syncRef.current = { ...syncRef.current, ...board };

  /** Every local change goes through here so rooms stay in sync. */
  const commit = useCallback((next: BoardState, undo: { board: BoardState; label: string } | null = null) => {
    setBoard(next);
    setUndoState(undo);
    const synced: SyncedState = { ...next, rev: syncRef.current.rev + 1, by: CLIENT_ID };
    syncRef.current = synced;
    connRef.current?.send(synced);
  }, []);

  /** Plays a move; if it overwrites later moves, keeps the old line so it can be undone. */
  const applyMove = useCallback(
    (base: BoardState, from: string, to: string, promotion?: string) => {
      const res = playMove(base, replay(base), from, to, promotion);
      if (!res) return false;
      playMoveSound(res.move, res.move.san.includes('+') || res.move.san.includes('#'));
      const dropped = base.moves.length - base.cursor;
      const branched = dropped > 0 && res.state.moves.length === base.cursor + 1;
      commit(
        res.state,
        branched
          ? { board: base, label: `Replaced ${dropped} later move${dropped === 1 ? '' : 's'}.` }
          : null
      );
      return true;
    },
    [commit]
  );

  const onMove = useCallback(
    (from: string, to: string, promotion?: string) => {
      applyMove(board, from, to, promotion);
    },
    [board, applyMove]
  );

  // Remember the board across reloads and tab switches (per room while in one).
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (roomCode) saveRoomBoard(roomCode, board);
      else {
        try {
          localStorage.setItem(BOARD_KEY, JSON.stringify(board));
        } catch {
          /* storage full or blocked */
        }
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [board, roomCode]);

  const goTo = useCallback(
    (cursor: number) => {
      const c = Math.max(0, Math.min(plies.length, cursor));
      if (c !== board.cursor) commit({ ...board, cursor: c });
    },
    [board, plies.length, commit]
  );

  // When playing vs Stockfish at the end of the line on your turn, take back both Stockfish's
  // reply and your move so the engine doesn't immediately move again.
  const handleTakeBack = useCallback(() => {
    if (board.cursor === 0 || thinking) return;
    const count = vsEngine && !inRoom && atEnd && turn !== engineColor && board.cursor >= 2 ? 2 : 1;
    const next = takeBack(board, count);
    const removed = board.moves.length - next.moves.length;
    commit(next, {
      board,
      label: `Took back ${removed} move${removed === 1 ? '' : 's'}.`,
    });
  }, [board, thinking, vsEngine, inRoom, atEnd, turn, engineColor, commit]);

  // Keep the active move visible in the scrollable move list.
  useEffect(() => {
    const row = activeMoveRef.current;
    keepRowInView(row?.closest<HTMLElement>('.overflow-y-auto'), row);
  }, [board.cursor]);

  // Keyboard: ←/Backspace and → to step, Home/End to jump, Ctrl/Cmd+Z to take back or undo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return;
      const undoKey = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey;
      if (!undoKey && shortcutBlocked(e)) return;
      if (undoKey) {
        if (undoState) commit(undoState.board);
        else handleTakeBack();
      } else if (e.key === 'ArrowLeft' || e.key === 'Backspace') {
        goTo(board.cursor - 1);
      } else if (e.key === 'ArrowRight') {
        goTo(board.cursor + 1);
      } else if (e.key === 'Home') {
        goTo(0);
      } else if (e.key === 'End') {
        goTo(plies.length);
      } else {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [board.cursor, plies.length, goTo, undoState, commit, handleTakeBack]);

  // Opening names come from the bundled opening tree.
  useEffect(() => {
    loadOpeningTree().then(setTree, () => setTree(null));
  }, []);

  const openingName = useMemo((): NameEntry | null => {
    if (!tree || board.startFen !== START_FEN) return null;
    let last: NameEntry | null = null;
    for (let i = 1; i <= board.cursor; i++) {
      const node = tree.walk(board.moves.slice(0, i));
      if (node === null) break;
      last = tree.nameAt(node) ?? last;
    }
    return last;
  }, [tree, board]);

  const bookChoices = useMemo(() => {
    if (!tree || board.startFen !== START_FEN || status) return [];
    const node = tree.walk(board.moves.slice(0, board.cursor));
    if (node === null) return [];
    return tree.children(node).filter((child) => child.size > 0).slice(0, 6).map((child) => {
      const san = uciToSan(fen, child.uci);
      const info = child.name ? getOpeningInfo(child.name.n, { defaultColor: turn }) : null;
      return { ...child, san, info };
    }).filter((child) => child.san);
  }, [tree, board, fen, status, turn]);

  // Continuous engine lines for the position on the board. A single move is analysed at once; only
  // quick scrubbing through positions waits for the board to settle.
  // With the lines switched off, one short search per position is kept ready, so switching them on has
  // something to show at once.
  const lastLinesAt = useRef(0);
  const findingBest = useRef(false);
  const reached = useRef({ fen: '', depth: 0 });
  useEffect(() => {
    if (thinking || status) return;
    if (!showLines) {
      stockfishEngine.stop();
      const known = reached.current.fen === fen && reached.current.depth >= PREPARE_DEPTH;
      if (known || inRoom || (vsEngine && turn === engineColor)) return;
    }
    let stale = false;
    const now = performance.now();
    const settle = !showLines ? PREPARE_DELAY_MS : now - lastLinesAt.current < 250 ? 120 : 0;
    lastLinesAt.current = now;
    const show = (ls: EngineLine[]) => {
      const depth = ls[0]?.depth ?? 0;
      // A new search starts again at depth 1: keep the deeper lines until it has caught up.
      if (stale || (reached.current.fen === fen && depth < reached.current.depth)) return;
      reached.current = { fen, depth };
      setLines(ls);
      setLinesFen(fen);
    };
    const timer = window.setTimeout(() => {
      if (!showLines && findingBest.current) return;
      void stockfishEngine
        .analyze({
          fen,
          depth: showLines ? 18 : PREPARE_DEPTH,
          multipv: 3,
          onUpdate: showLines ? show : undefined,
        })
        .then((res) => show(res.lines))
        .catch(() => {});
    }, settle);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
    // `turn` and the opponent settings only matter together with the position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, showLines, thinking, status, vsEngine, engineColor, inRoom]);

  const shownLines = linesFen === fen ? lines : [];

  // Stockfish as the opponent (solo only).
  const boardRef = useRef(board);
  boardRef.current = board;
  const [engineFailed, setEngineFailed] = useState(false);
  const [engineRetry, setEngineRetry] = useState(0);
  useEffect(() => {
    setEngineFailed(false);
    if (!vsEngine || inRoom || !atEnd || status || turn !== engineColor || thinking) return;
    const snapshot = board;
    setThinking(true);
    void stockfishEngine
      .getBotMove({ fen, elo, style: 'standard' })
      .then(({ move }) => {
        if (!move || boardRef.current !== snapshot) return;
        applyMove(snapshot, move.slice(0, 2), move.slice(2, 4), move[4]);
      })
      .catch(() => {
        if (mountedRef.current && boardRef.current === snapshot) setEngineFailed(true);
      })
      .finally(() => setThinking(false));
    // Deliberately keyed on the position, not on `board`/`elo`, so it fires once per turn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vsEngine, inRoom, atEnd, status, turn, engineColor, fen, engineRetry]);

  const showBestMove = async () => {
    if (showLines) {
      // Read it from the running analysis instead of interrupting it.
      if (shownLines[0]) setBestArrow({ fen, uci: shownLines[0].uciMove });
      else setBestWanted(fen);
      return;
    }
    const target = fen;
    findingBest.current = true;
    try {
      const res = await stockfishEngine.analyze({ fen: target, depth: 16, multipv: 1 });
      if (res.bestMove && mountedRef.current) setBestArrow({ fen: target, uci: res.bestMove });
    } catch {
      /* ignore engine error */
    } finally {
      findingBest.current = false;
    }
  };

  // Lines arrived for a position where "Best move" was waiting on them.
  useEffect(() => {
    if (bestWanted && bestWanted === fen && shownLines[0]) {
      setBestArrow({ fen, uci: shownLines[0].uciMove });
      setBestWanted('');
    }
  }, [bestWanted, fen, shownLines]);

  const arrows = useMemo(() => {
    const list: BoardArrow[] = [];
    if (showThreats && !status) {
      const oppColor: Color = turn === 'w' ? 'b' : 'w';
      for (const t of detectImmediateThreats(fen, oppColor).filter((x) => x.severity !== 'pawn').slice(0, 3)) {
        list.push({ from: t.attackerSq, to: t.targetSq, color: '#ef4444', label: '!' });
      }
    }
    if (bestArrow && bestArrow.fen === fen) {
      list.push({ from: bestArrow.uci.slice(0, 2), to: bestArrow.uci.slice(2, 4), color: '#81b64c' });
    }
    return list;
  }, [showThreats, status, turn, fen, bestArrow]);
  const bestSan = bestArrow && bestArrow.fen === fen ? uciToSan(fen, bestArrow.uci) : '';
  const lastPly = board.cursor > 0 ? plies[board.cursor - 1] : null;
  const lastMove: [string, string] | null = lastPly ? [lastPly.uci.slice(0, 2), lastPly.uci.slice(2, 4)] : null;
  const evalScore = shownLines[0]?.score ?? null;

  // ── position input ──
  const loadPasted = () => {
    const parsed = parsePosition(pasteText);
    if (!parsed) {
      setPasteError('That is not a valid FEN or PGN.');
      return;
    }
    setPasteError('');
    setPasteText('');
    commit(parsed);
  };

  const copy = async (label: string, text: string) => {
    setCopyError('');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      window.setTimeout(() => setCopied(''), 1500);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) {
          setCopied(label);
          window.setTimeout(() => setCopied(''), 1500);
          return;
        }
      } catch {
        /* fallback failed */
      }
      setCopied('');
      setCopyError('Could not copy to clipboard in this browser context.');
    }
  };

  // ── rooms ──
  const setUrlRoom = (code: string | null) => {
    const url = new URL(window.location.href);
    if (code) url.searchParams.set('room', code);
    else url.searchParams.delete('room');
    window.history.replaceState(window.history.state, '', url.toString());
  };

  const leaveRoom = useCallback(async () => {
    roomReqRef.current += 1;
    const conn = connRef.current;
    connRef.current = null;
    setRoomCode(null);
    setMembers([]);
    setRoomStatus(null);
    setUrlRoom(null);
    await conn?.leave();
  }, []);

  const enterRoom = useCallback(
    async (code: string, creating: boolean) => {
      if (connRef.current) await leaveRoom();
      const myReq = ++roomReqRef.current;
      setPendingInvite(null);
      onConsumeInitialRoom?.();
      setRoomError('');
      setVsEngine(false);
      // The creator's board wins. A joiner adopts whatever the room already has; if the room is
      // empty, they get the board this device last saw in it (or a fresh one).
      if (creating) {
        syncRef.current = { ...boardRef.current, rev: syncRef.current.rev + 1, by: CLIENT_ID };
      } else {
        const saved = sanitizeBoard(loadRoomBoard(code)) ?? emptyState();
        setBoard(saved);
        setUndoState(null);
        syncRef.current = { ...saved, rev: 0, by: CLIENT_ID };
      }
      setRoomCode(code);
      setUrlRoom(code);
      const cleanName = playerName.trim().slice(0, 30) || 'Guest';
      try {
        localStorage.setItem(NAME_KEY, cleanName);
      } catch {
        /* storage blocked */
      }
      try {
        const conn = await joinRoom(
          code,
          { clientId: CLIENT_ID, name: cleanName },
          {
            getState: () => syncRef.current,
            onState: (incoming) => {
              if (!mountedRef.current || myReq !== roomReqRef.current) return;
              if (!isNewer(incoming, syncRef.current)) return;
              const safeBoard = sanitizeBoard({
                startFen: incoming.startFen,
                moves: incoming.moves,
                cursor: incoming.cursor,
              });
              if (!safeBoard) return;
              const prev = syncRef.current;
              syncRef.current = { ...safeBoard, rev: incoming.rev, by: incoming.by };
              setBoard(safeBoard);
              setUndoState(null);
              // A single new move from the other player: play its sound.
              if (
                safeBoard.cursor === prev.cursor + 1 &&
                safeBoard.startFen === prev.startFen &&
                safeBoard.moves.length >= safeBoard.cursor
              ) {
                const played = replay(safeBoard)[safeBoard.cursor - 1];
                if (played) {
                  const chess = new Chess(played.fenBefore);
                  const mv = tryMoveUci(chess, played.uci);
                  if (mv) playMoveSound(mv, chess.inCheck());
                }
              }
            },
            onMembers: (m) => {
              if (mountedRef.current && myReq === roomReqRef.current) setMembers(m);
            },
            onStatus: (s, message) => {
              if (!mountedRef.current || myReq !== roomReqRef.current) return;
              setRoomStatus(s);
              if (s === 'error') setRoomError(message ?? 'Connection problem.');
            },
          }
        );
        if (!mountedRef.current || myReq !== roomReqRef.current) {
          await conn.leave();
          return;
        }
        connRef.current = conn;
      } catch (err) {
        if (!mountedRef.current || myReq !== roomReqRef.current) return;
        setRoomStatus('error');
        setRoomError(err instanceof Error ? err.message : 'Could not connect to the room.');
      }
    },
    [leaveRoom, onConsumeInitialRoom, playerName]
  );

  // Leave the room and stop any running Stockfish search when the view unmounts.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      roomReqRef.current += 1;
      stockfishEngine.stop();
      void connRef.current?.leave();
    };
  }, []);

  const handleReviewCurrentGame = () => {
    if (!onReviewGame || plies.length === 0) return;
    const pgn = toPgn(board, plies);
    const playerCol: Color = vsEngine ? (engineColor === 'w' ? 'b' : 'w') : orientation === 'white' ? 'w' : 'b';
    onReviewGame({
      // The same moves reviewed twice stay one saved game.
      id: `play-${hashText(pgn + playerCol)}`,
      url: '',
      pgn,
      white: vsEngine && engineColor === 'w' ? `Stockfish (${elo})` : 'White',
      black: vsEngine && engineColor === 'b' ? `Stockfish (${elo})` : 'Black',
      userColor: playerCol,
      result: resultFor(board, plies, playerCol),
      how: status || 'in_progress',
      timeControl: 'untimed',
      timeClass: 'playground',
      rated: false,
      endTime: Date.now(),
      opening: openingName?.n,
    });
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const code = normalizeRoomCode(joinInput);
    if (!isValidRoomCode(code)) {
      setRoomError('Room codes are 4 to 12 letters or numbers.');
      return;
    }
    void enterRoom(code, false);
  };

  const startGame = (playAs: Color) => {
    commit(emptyState(), plies.length > 0 ? { board, label: 'Started a new game.' } : null);
    setVsEngine(true);
    setEngineColor(playAs === 'w' ? 'b' : 'w');
    setOrientation(playAs === 'w' ? 'white' : 'black');
    setShowLines(false);
  };

  // ── move list rows ──
  const rows: { no: string; white?: Ply; black?: Ply }[] = [];
  for (const p of plies) {
    const no = p.fenBefore.split(' ')[5] ?? '1';
    if (p.color === 'w') rows.push({ no, white: p });
    else if (rows.length === 0) rows.push({ no, black: p });
    else rows[rows.length - 1].black = p;
  }

  const canMove = !thinking && !(vsEngine && !inRoom && turn === engineColor && atEnd);

  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-3 sm:p-4 lg:p-8">
      <div className="max-w-6xl mx-auto flex flex-col lg:flex-row gap-4 sm:gap-5">
        {/* Board column */}
        <div className="w-full max-w-[min(62dvh,560px)] mx-auto lg:mx-0 lg:max-w-[600px] space-y-2.5 sm:space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2 sm:gap-3">
            <div className="min-w-0">
              <h1 className="text-xl font-extrabold text-white tracking-tight">Play</h1>
              <p className="text-xs text-zinc-400 truncate">
                {openingName ? `${openingName.e} · ${openingName.n}` : board.startFen === START_FEN ? 'Starting position' : 'Custom position'}
                {thinking && ' · Stockfish is thinking…'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={onPracticeOpening}
                className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5 text-[#9ad163]" /> Opening practice
              </button>
            {showLines && evalScore && (
              <div className="text-xs font-mono text-zinc-300 px-2 py-1 rounded-lg bg-[#23221e] shrink-0">
                {formatEvalScore(evalScore)}
              </div>
            )}
            </div>
          </div>

          <div className="flex gap-1.5 sm:gap-2.5">
            {showEvalBar && showLines && (
              <div className="w-5 sm:w-7 shrink-0 self-stretch">
                <EvalBar score={evalScore} orientation={orientation} />
              </div>
            )}
            <div className="flex-1 min-w-0">
              <ChessBoardStage
                fen={fen}
                orientation={orientation}
                theme={boardTheme}
                interactive={canMove && !status}
                allowedColor="both"
                lastMove={lastMove}
                onMove={onMove}
                showBoardVision={showBoardVision}
                customArrows={arrows}
              />
            </div>
          </div>

          {pendingInvite && !inRoom && (
            <div className="rounded-xl px-3.5 py-2.5 bg-sky-500/10 border border-sky-500/35 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-sky-100">
                Room invite <strong className="font-mono">{pendingInvite}</strong>? Join as <strong>{playerName.trim() || 'Guest'}</strong>?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => void enterRoom(pendingInvite, false)}
                  className="px-3 py-1 rounded-lg bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold cursor-pointer"
                >
                  Join room
                </button>
                <button
                  onClick={() => {
                    setPendingInvite(null);
                    setUrlRoom(null);
                    onConsumeInitialRoom?.();
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-300 text-xs font-semibold cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {status && (
            <div className="rounded-xl px-3.5 py-2 bg-[#81b64c]/15 border border-[#81b64c]/40 text-xs text-zinc-100 font-semibold flex flex-wrap items-center justify-between gap-2">
              <span>{status}</span>
              {onReviewGame && plies.length > 0 && (
                <button
                  onClick={handleReviewCurrentGame}
                  className="px-2.5 py-1 rounded-lg bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                >
                  <FileSearch className="w-3.5 h-3.5" /> Review this game
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            <button className={btn} onClick={() => goTo(0)} disabled={board.cursor === 0} title="Start (Home)" aria-label="Go to start">
              <ChevronsLeft className="w-4 h-4" />
            </button>
            <button className={btn} onClick={() => goTo(board.cursor - 1)} disabled={board.cursor === 0} title="Back one move (← or Backspace)" aria-label="Back one move">
              <ChevronLeft className="w-4 h-4" /> Back
            </button>
            <button className={btn} onClick={() => goTo(board.cursor + 1)} disabled={atEnd} title="Forward one move (→)" aria-label="Forward one move">
              <ChevronRight className="w-4 h-4" />
            </button>
            <button className={btn} onClick={() => goTo(plies.length)} disabled={atEnd} title="End (End)" aria-label="Go to end">
              <ChevronsRight className="w-4 h-4" />
            </button>
            <button className={btn} onClick={handleTakeBack} disabled={board.cursor === 0 || thinking} title="Remove last move (Ctrl+Z)">
              <Undo2 className="w-4 h-4" /> Take back
            </button>
            <button className={btn} onClick={() => void showBestMove()} disabled={!!status || thinking}>
              <Lightbulb className="w-4 h-4" /> Best move
            </button>
            <button className={btn} onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}>
              <FlipVertical2 className="w-4 h-4" /> Flip
            </button>
            <button
              aria-pressed={showThreats}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer border ${
                showThreats
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                  : 'bg-[#262522] hover:bg-[#33312d] border-transparent text-zinc-200'
              }`}
              onClick={() => setShowThreats((v) => !v)}
              title="Highlight opponent’s immediate threats on the board"
            >
              <Shield className="w-4 h-4" /> Threats
            </button>
            <button
              aria-pressed={showBoardVision}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer border ${
                showBoardVision
                  ? 'bg-rose-500/20 border-rose-500/50 text-rose-200'
                  : 'bg-[#262522] hover:bg-[#33312d] border-transparent text-zinc-200'
              }`}
              onClick={() => setShowBoardVision(!showBoardVision)}
              title="Highlight undefended (loose) pieces on the board"
            >
              <Eye className="w-4 h-4" /> X-Ray
            </button>
            <button className={btn} onClick={() => commit(emptyState())} disabled={thinking}>
              <RotateCcw className="w-4 h-4" /> New
            </button>
          </div>
          {undoState && (
            <div className="flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 bg-[#23221e] border border-white/[0.06] text-xs text-zinc-300">
              <span>{undoState.label}</span>
              <button className={btn} onClick={() => commit(undoState.board)}>
                <Undo2 className="w-3.5 h-3.5" /> Undo
              </button>
            </div>
          )}
          {bestSan && (
            <p className="text-xs text-zinc-300">
              Best move here: <span className="font-mono font-bold text-[#9ad163]">{bestSan}</span>
            </p>
          )}
        </div>

        {/* Side panel */}
        <div className="flex-1 min-w-0 space-y-4">
          {/* Opponent */}
          {!inRoom && (
            <div className={card}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                    <Bot className="w-5 h-5 text-[#81b64c]" /> Play the computer
                  </h2>
                  <p className="text-[13px] text-zinc-300 mt-1">
                    {vsEngine
                      ? `You have ${engineColor === 'b' ? 'White' : 'Black'} against Stockfish at about ${elo}.`
                      : 'Right now you move both sides. Choose a level and a color to start a game.'}
                  </p>
                </div>
                {vsEngine && (
                  <button className={btn} onClick={() => setVsEngine(false)}>
                    Stop
                  </button>
                )}
              </div>
              {vsEngine && engineFailed && (
                <div role="alert" className="flex items-center justify-between gap-3 rounded-xl bg-rose-500/15 border border-rose-500/40 p-3 text-[13px] text-rose-100">
                  <span>Stockfish did not answer. Your game is still here.</span>
                  <button className={btn} onClick={() => setEngineRetry((n) => n + 1)}>
                    Try again
                  </button>
                </div>
              )}
              <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Level">
                {[
                  { label: 'Beginner', val: 700 },
                  { label: 'Casual', val: 1000 },
                  { label: 'Club', val: 1400 },
                  { label: 'Strong', val: 2000 },
                ].map((p) => (
                  <button
                    key={p.val}
                    type="button"
                    aria-pressed={elo === p.val}
                    onClick={() => setElo(p.val)}
                    className={`py-2 rounded-lg text-xs font-bold cursor-pointer transition ${
                      elo === p.val
                        ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]/50'
                        : 'bg-[#262522] text-zinc-300 hover:text-white'
                    }`}
                  >
                    {p.label}
                    <span className="block font-mono font-normal opacity-80">{p.val}</span>
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                Exact strength <span className="font-mono w-9">{elo}</span>
                <input
                  type="range"
                  min={600}
                  max={3190}
                  step={50}
                  value={elo}
                  onChange={(e) => setElo(Number(e.target.value))}
                  className="flex-1 min-w-0 accent-[#81b64c]"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(['w', 'b'] as const).map((c) => (
                  <button
                    key={c}
                    onClick={() => startGame(c)}
                    className={`py-2.5 rounded-xl text-sm font-extrabold cursor-pointer ${
                      c === 'w' ? 'bg-[#81b64c] hover:bg-[#95c961] text-[#161512]' : 'bg-[#2c2a26] hover:bg-[#383631] text-zinc-100'
                    }`}
                  >
                    {vsEngine ? 'New game as' : 'Play'} {c === 'w' ? 'White' : 'Black'}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Moves */}
          <div className={card}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-white">Moves</h2>
              <div className="flex flex-wrap items-center gap-1">
                <button className={btn} onClick={() => goTo(0)} disabled={board.cursor === 0} title="Start (Home)" aria-label="Go to start">
                  <ChevronsLeft className="w-3.5 h-3.5" />
                </button>
                <button className={btn} onClick={() => goTo(board.cursor - 1)} disabled={board.cursor === 0} title="Back one move (←)" aria-label="Back one move">
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button className={btn} onClick={() => goTo(board.cursor + 1)} disabled={atEnd} title="Forward one move (→)" aria-label="Forward one move">
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button className={btn} onClick={() => goTo(plies.length)} disabled={atEnd} title="End (End)" aria-label="Go to end">
                  <ChevronsRight className="w-3.5 h-3.5" />
                </button>
                <button className={btn} onClick={() => void copy('pgn', toPgn(board, plies))} disabled={plies.length === 0}>
                  <Copy className="w-3.5 h-3.5" /> {copied === 'pgn' ? 'Copied' : 'PGN'}
                </button>
                <button className={btn} onClick={() => void copy('fen', fen)}>
                  <Copy className="w-3.5 h-3.5" /> {copied === 'fen' ? 'Copied' : 'FEN'}
                </button>
                {onReviewGame && (
                  <button className={btn} onClick={handleReviewCurrentGame} disabled={plies.length === 0}>
                    <FileSearch className="w-3.5 h-3.5 text-[#81b64c]" /> Review
                  </button>
                )}
              </div>
            </div>
            {copyError && <p className="text-xs text-rose-400">{copyError}</p>}
            <div className="max-h-56 overflow-y-auto font-mono text-xs space-y-0.5">
              {rows.length === 0 && <p className="text-zinc-500 font-sans">Make a move on the board to start.</p>}
              {rows.map((r, i) => (
                <div key={i} className="grid grid-cols-[36px_1fr_1fr] items-center">
                  <span className="text-zinc-500">{r.no}.</span>
                  {[r.white, r.black].map((p, j) =>
                    p ? (
                      <button
                        key={j}
                        ref={p.ply === board.cursor ? activeMoveRef : null}
                        onClick={() => goTo(p.ply)}
                        className={`text-left px-1.5 py-0.5 rounded cursor-pointer ${
                          p.ply === board.cursor ? 'bg-[#81b64c]/25 text-white' : 'text-zinc-300 hover:bg-white/5'
                        } ${p.ply > board.cursor ? 'opacity-50' : ''}`}
                      >
                        {p.san}
                      </button>
                    ) : (
                      <span key={j} className="px-1.5 text-zinc-600">{j === 0 ? '…' : ''}</span>
                    )
                  )}
                </div>
              ))}
            </div>
          </div>

          {bookChoices.length > 0 && !(vsEngine && !inRoom) && (
            <div className={card}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-white flex items-center gap-2"><BookOpen className="w-4 h-4 text-[#81b64c]" /> Opening moves for {turn === 'w' ? 'White' : 'Black'}</h2>
                  <p className="text-xs text-zinc-400 mt-1">Known moves in this position. Choose one to play it.</p>
                </div>
                <span className="text-[11px] text-zinc-500">{bookChoices.length} options</span>
              </div>
              <div className="space-y-1.5">
                {bookChoices.map((choice) => (
                  <button key={choice.uci} onClick={() => { applyMove(board, choice.uci.slice(0, 2), choice.uci.slice(2, 4), choice.uci[4]); }} disabled={!canMove || inRoom} className="w-full rounded-xl bg-[#161512] border border-white/[0.07] hover:border-[#81b64c]/50 px-3 py-2 text-left disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer">
                    <span className="flex items-center justify-between gap-2"><span className="font-mono font-bold text-[#9ad163]">{turn === 'b' ? '…' : ''}{choice.san}</span><span className="text-[11px] text-zinc-500">{choice.size.toLocaleString()} lines</span></span>
                    {choice.info && <span className="block text-xs text-zinc-200 mt-0.5">{choice.info.name}</span>}
                    {!choice.info && choice.name && <span className="block text-xs text-zinc-400 mt-0.5">{choice.name.n}</span>}
                    <span className="block text-[11px] text-zinc-500 mt-0.5">{choice.delta >= -15 ? 'Top book choice' : 'Playable alternative'}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <RoomCard
            configured={roomsConfigured()}
            roomCode={roomCode}
            status={roomStatus}
            error={roomError}
            members={members}
            playerName={playerName}
            setPlayerName={setPlayerName}
            joinInput={joinInput}
            setJoinInput={setJoinInput}
            onCreate={() => void enterRoom(newRoomCode(), true)}
            onJoin={handleJoin}
            onLeave={() => void leaveRoom()}
            onCopyLink={() => roomCode && void copy('link', roomLink(roomCode))}
            copied={copied === 'link'}
          />

          {/* Engine */}
          <div className={card}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#81b64c]" /> Engine lines
              </h2>
              <button
                aria-pressed={showLines}
                onClick={() => setShowLines((v) => !v)}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  showLines ? 'bg-[#81b64c]/20 text-[#9ad163] border border-[#81b64c]/40' : 'bg-[#2b2a26] text-zinc-400 border border-white/10'
                }`}
              >
                {showLines ? 'On' : 'Off'}
              </button>
            </div>
            {showLines && (
              <div className="space-y-1.5">
                {shownLines.length === 0 && <p className="text-xs text-zinc-500">{status ? 'Game over.' : 'Analysing…'}</p>}
                {shownLines.map((ln) => (
                  <div key={ln.multipv} className="flex gap-2 text-xs">
                    <span className="font-mono font-bold text-zinc-100 w-14 shrink-0">{formatEvalScore(ln.score)}</span>
                    <span className="font-mono text-zinc-400 truncate">{pvToSan(fen, ln.pv)}</span>
                  </div>
                ))}
                {shownLines[0] && <p className="text-[11px] text-zinc-500">Depth {shownLines[0].depth}</p>}
              </div>
            )}
          </div>

          {/* Position input */}
          <div className={card}>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <ClipboardPaste className="w-4 h-4 text-[#81b64c]" /> Load a position
            </h2>
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Paste a FEN or a PGN"
              rows={2}
              spellCheck={false}
              className="w-full rounded-xl bg-[#161512] border border-white/10 px-3 py-2 text-xs font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#81b64c]"
            />
            <div className="flex items-center gap-2">
              <button className={btn} onClick={loadPasted} disabled={!pasteText.trim()}>
                Load
              </button>
              {pasteError && <span className="text-xs text-rose-300">{pasteError}</span>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface RoomCardProps {
  configured: boolean;
  roomCode: string | null;
  status: RoomStatus | null;
  error: string;
  members: RoomMember[];
  playerName: string;
  setPlayerName: (v: string) => void;
  joinInput: string;
  setJoinInput: (v: string) => void;
  onCreate: () => void;
  onJoin: (e: React.FormEvent) => void;
  onLeave: () => void;
  onCopyLink: () => void;
  copied: boolean;
}

const RoomCard: React.FC<RoomCardProps> = ({
  configured,
  roomCode,
  status,
  error,
  members,
  playerName,
  setPlayerName,
  joinInput,
  setJoinInput,
  onCreate,
  onJoin,
  onLeave,
  onCopyLink,
  copied,
}) => {
  const input =
    'rounded-xl bg-[#161512] border border-white/10 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#81b64c]';

  return (
    <div className={card}>
      <h2 className="text-sm font-bold text-white flex items-center gap-2">
        <Users className="w-4 h-4 text-[#81b64c]" /> Study with a friend
      </h2>

      {!configured ? (
        <p className="text-xs text-zinc-400">Your browser does not support shared rooms.</p>
      ) : roomCode ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-zinc-400">Room</span>
            <span className="font-mono text-base font-extrabold tracking-widest text-white">{roomCode}</span>
            <span
              className={`text-[11px] font-bold uppercase tracking-wider ${
                status === 'connected' ? 'text-[#9ad163]' : status === 'error' ? 'text-rose-300' : 'text-amber-300'
              }`}
            >
              {status === 'connected' ? 'Live' : status === 'error' ? 'Offline' : 'Connecting…'}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button className={btn} onClick={onCopyLink}>
              <Link2 className="w-3.5 h-3.5" /> {copied ? 'Link copied' : 'Copy invite link'}
            </button>
            <button className={btn} onClick={onLeave}>
              <LogOut className="w-3.5 h-3.5" /> Leave
            </button>
          </div>
          <div className="text-xs text-zinc-300">
            <span className="text-zinc-500">In the room: </span>
            {members.length <= 1 ? 'just you so far' : members.map((m) => m.name).join(', ')}
          </div>
          <p className="text-xs text-zinc-500 leading-relaxed">
            Everyone can move either side, take back, and step through moves; the board stays in sync for all.
            Engine lines and best-move arrows are only shown on your own screen.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          <p className="text-xs text-zinc-400">
            Make a room and send the link. Your friend connects straight to you, with no account, and either of you can move the pieces.
          </p>
          <label className="flex items-center gap-2 text-xs text-zinc-300">
            Your name
            <input
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value.slice(0, 30))}
              className={`${input} flex-1`}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={onCreate}
              className="px-4 py-1.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold cursor-pointer"
            >
              Create room
            </button>
            <span className="text-xs text-zinc-500">or</span>
            <form onSubmit={onJoin} className="flex items-center gap-1.5">
              <input
                value={joinInput}
                onChange={(e) => setJoinInput(e.target.value)}
                placeholder="Room code"
                className={`${input} w-28 font-mono uppercase`}
              />
              <button type="submit" className={btn}>
                Join
              </button>
            </form>
          </div>
        </div>
      )}
      {error && <p className="text-xs text-rose-300">{error}</p>}
    </div>
  );
};

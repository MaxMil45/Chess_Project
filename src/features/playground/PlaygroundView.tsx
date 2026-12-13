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
  FlipVertical2,
  Lightbulb,
  Link2,
  LogOut,
  RotateCcw,
  Undo2,
  Users,
} from 'lucide-react';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { EvalBar } from '../../components/board/EvalBar';
import { stockfishEngine } from '../../engine/stockfishController';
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
  onPracticeOpening: () => void;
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
const CLIENT_ID = crypto.randomUUID();

const btn =
  'px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const card = 'rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-4 space-y-3';

function pvToSan(fen: string, pv: string[], max = 8): string {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of pv.slice(0, max)) {
    const mv = tryMoveUci(chess, uci);
    if (!mv) break;
    out.push(mv.san);
  }
  return out.join(' ');
}

function defaultName(account: string | undefined): string {
  try {
    const saved = localStorage.getItem(NAME_KEY);
    if (saved?.trim()) return saved.trim();
  } catch {
    /* storage blocked */
  }
  return account || `Guest ${CLIENT_ID.slice(0, 4).toUpperCase()}`;
}

export const PlaygroundView: React.FC<PlaygroundViewProps> = ({ initialRoom = null, onPracticeOpening }) => {
  const { boardTheme, showEvalBar, defaultAccount } = useAppStore();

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
  const [elo, setElo] = useState(1600);
  const [thinking, setThinking] = useState(false);

  // ── openings ──
  const [tree, setTree] = useState<OpeningTree | null>(null);

  // ── position input ──
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState('');
  const [copied, setCopied] = useState('');

  // ── room ──
  const [playerName, setPlayerName] = useState(() => defaultName(defaultAccount?.username));
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [joinInput, setJoinInput] = useState('');
  const [roomStatus, setRoomStatus] = useState<RoomStatus | null>(null);
  const [roomError, setRoomError] = useState('');
  const [members, setMembers] = useState<RoomMember[]>([]);
  const connRef = useRef<RoomConnection | null>(null);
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
    activeMoveRef.current?.scrollIntoView({ block: 'nearest' });
  }, [board.cursor]);

  // Keyboard: ←/Backspace and → to step, Home/End to jump, Ctrl/Cmd+Z to take back or undo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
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

  // Continuous engine lines for the position on the board.
  useEffect(() => {
    if (!showLines || thinking || status) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      void stockfishEngine
        .analyze({
          fen,
          depth: 18,
          multipv: 3,
          onUpdate: (ls) => {
            if (stale) return;
            setLines(ls);
            setLinesFen(fen);
          },
        })
        .then((res) => {
          if (stale) return;
          setLines(res.lines);
          setLinesFen(fen);
        })
        .catch(() => {});
    }, 120);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [fen, showLines, thinking, status]);

  useEffect(() => {
    if (!showLines) stockfishEngine.stop();
  }, [showLines]);

  const shownLines = linesFen === fen ? lines : [];

  // Stockfish as the opponent (solo only).
  const boardRef = useRef(board);
  boardRef.current = board;
  useEffect(() => {
    if (!vsEngine || inRoom || !atEnd || status || turn !== engineColor || thinking) return;
    const snapshot = board;
    setThinking(true);
    void stockfishEngine
      .getBotMove({ fen, elo, style: 'standard' })
      .then(({ move }) => {
        if (!move || boardRef.current !== snapshot) return;
        applyMove(snapshot, move.slice(0, 2), move.slice(2, 4), move[4]);
      })
      .catch(() => {})
      .finally(() => setThinking(false));
    // Deliberately keyed on the position, not on `board`/`elo`, so it fires once per turn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vsEngine, inRoom, atEnd, status, turn, engineColor, fen]);

  const showBestMove = async () => {
    if (showLines) {
      // Read it from the running analysis instead of interrupting it.
      if (shownLines[0]) setBestArrow({ fen, uci: shownLines[0].uciMove });
      else setBestWanted(fen);
      return;
    }
    const target = fen;
    const res = await stockfishEngine.analyze({ fen: target, depth: 16, multipv: 1 });
    if (res.bestMove) setBestArrow({ fen: target, uci: res.bestMove });
  };

  // Lines arrived for a position where "Best move" was waiting on them.
  useEffect(() => {
    if (bestWanted && bestWanted === fen && shownLines[0]) {
      setBestArrow({ fen, uci: shownLines[0].uciMove });
      setBestWanted('');
    }
  }, [bestWanted, fen, shownLines]);

  const arrows: BoardArrow[] = [];
  if (bestArrow && bestArrow.fen === fen) {
    arrows.push({ from: bestArrow.uci.slice(0, 2), to: bestArrow.uci.slice(2, 4), color: '#81b64c' });
  }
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
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      window.setTimeout(() => setCopied(''), 1500);
    } catch {
      setCopied('');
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
      try {
        localStorage.setItem(NAME_KEY, playerName.trim());
      } catch {
        /* storage blocked */
      }
      try {
        connRef.current = await joinRoom(
          code,
          { clientId: CLIENT_ID, name: playerName.trim() || 'Guest' },
          {
            getState: () => syncRef.current,
            onState: (incoming) => {
              if (!isNewer(incoming, syncRef.current)) return;
              const prev = syncRef.current;
              syncRef.current = incoming;
              const next: BoardState = {
                startFen: incoming.startFen,
                moves: incoming.moves,
                cursor: incoming.cursor,
              };
              setBoard(next);
              setUndoState(null);
              // A single new move from the other player: play its sound.
              if (
                incoming.cursor === prev.cursor + 1 &&
                incoming.startFen === prev.startFen &&
                incoming.moves.length >= incoming.cursor
              ) {
                const played = replay(next)[incoming.cursor - 1];
                if (played) {
                  const chess = new Chess(played.fenBefore);
                  const mv = tryMoveUci(chess, played.uci);
                  if (mv) playMoveSound(mv, chess.inCheck());
                }
              }
            },
            onMembers: setMembers,
            onStatus: (s, message) => {
              setRoomStatus(s);
              if (s === 'error') setRoomError(message ?? 'Connection problem.');
            },
          }
        );
      } catch (err) {
        setRoomStatus('error');
        setRoomError(err instanceof Error ? err.message : 'Could not connect to the room.');
      }
    },
    [leaveRoom, playerName]
  );

  // Join from a shared link once.
  const autoJoined = useRef(false);
  useEffect(() => {
    if (autoJoined.current || !initialRoom || !roomsConfigured()) return;
    const code = normalizeRoomCode(initialRoom);
    if (!isValidRoomCode(code)) return;
    autoJoined.current = true;
    void enterRoom(code, false);
  }, [initialRoom, enterRoom]);

  // Leave the room when the tab closes or the view unmounts.
  useEffect(() => () => void connRef.current?.leave(), []);

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const code = normalizeRoomCode(joinInput);
    if (!isValidRoomCode(code)) {
      setRoomError('Room codes are 4 to 12 letters or numbers.');
      return;
    }
    void enterRoom(code, false);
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
    <div className="h-full overflow-y-auto bg-[#161512] p-4 lg:p-8">
      <div className="max-w-6xl mx-auto flex flex-col lg:flex-row gap-5">
        {/* Board column */}
        <div className="w-full lg:max-w-[600px] space-y-3">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-xl font-extrabold text-white tracking-tight">Play</h1>
              <p className="text-[11px] text-zinc-400 truncate">
                {openingName ? `${openingName.e} · ${openingName.n}` : board.startFen === START_FEN ? 'Starting position' : 'Custom position'}
                {thinking && ' · Stockfish is thinking…'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={onPracticeOpening}
                className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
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

          <div className="flex gap-2.5">
            {showEvalBar && showLines && (
              <div className="w-7 shrink-0 self-stretch">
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
                customArrows={arrows}
              />
            </div>
          </div>

          {status && (
            <div className="rounded-xl px-3.5 py-2 bg-[#81b64c]/15 border border-[#81b64c]/40 text-xs text-zinc-100 font-semibold">
              {status}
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
          {bookChoices.length > 0 && (
            <div className={card}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-white flex items-center gap-2"><BookOpen className="w-4 h-4 text-[#81b64c]" /> Opening moves for {turn === 'w' ? 'White' : 'Black'}</h2>
                  <p className="text-[11px] text-zinc-400 mt-1">Choose a book move for this exact position. Click one to play it.</p>
                </div>
                <span className="text-[10px] text-zinc-500">{bookChoices.length} options</span>
              </div>
              <div className="space-y-1.5">
                {bookChoices.map((choice) => (
                  <button key={choice.uci} onClick={() => { const move = new Chess(fen).move({ from: choice.uci.slice(0, 2), to: choice.uci.slice(2, 4), promotion: choice.uci[4] }); if (move) applyMove(board, move.from, move.to, move.promotion); }} disabled={!canMove || inRoom} className="w-full rounded-xl bg-[#161512] border border-white/[0.07] hover:border-[#81b64c]/50 px-3 py-2 text-left disabled:opacity-50 disabled:cursor-not-allowed">
                    <span className="flex items-center justify-between gap-2"><span className="font-mono font-bold text-[#9ad163]">{turn === 'b' ? '…' : ''}{choice.san}</span><span className="text-[10px] text-zinc-500">{choice.size.toLocaleString()} lines</span></span>
                    {choice.info && <span className="block text-[11px] text-zinc-200 mt-0.5">{choice.info.name}: {choice.info.whyPlay}</span>}
                    {!choice.info && choice.name && <span className="block text-[11px] text-zinc-400 mt-0.5">{choice.name.n}</span>}
                    <span className="block text-[10px] text-zinc-500 mt-0.5">{choice.delta >= -15 ? 'Top book choice' : 'Playable alternative'} · click to try this move</span>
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
                onClick={() => setShowLines((v) => !v)}
                className={`px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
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
                {shownLines[0] && <p className="text-[10px] text-zinc-500">Depth {shownLines[0].depth}</p>}
              </div>
            )}
          </div>

          {/* Opponent */}
          <div className={card}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Bot className="w-4 h-4 text-[#81b64c]" /> Play against Stockfish
              </h2>
              <button
                onClick={() => setVsEngine((v) => !v)}
                disabled={inRoom}
                className={`px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  vsEngine ? 'bg-[#81b64c]/20 text-[#9ad163] border border-[#81b64c]/40' : 'bg-[#2b2a26] text-zinc-400 border border-white/10'
                }`}
              >
                {vsEngine ? 'On' : 'Off'}
              </button>
            </div>
            {inRoom ? (
              <p className="text-xs text-zinc-500">Not available in a room. Both of you move the pieces.</p>
            ) : (
              <>
                <p className="text-xs text-zinc-400">
                  Off: you move both sides. On: Stockfish answers for one side, and you can still take back or step through moves.
                </p>
                <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-300">
                  <label className="flex items-center gap-1.5">
                    Stockfish plays
                    <select
                      value={engineColor}
                      onChange={(e) => setEngineColor(e.target.value as Color)}
                      className="rounded-lg bg-[#161512] border border-white/10 px-2 py-1 text-xs"
                    >
                      <option value="b">Black</option>
                      <option value="w">White</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2 flex-1 min-w-[180px]">
                    Strength {elo}
                    <input
                      type="range"
                      min={1320}
                      max={3190}
                      step={10}
                      value={elo}
                      onChange={(e) => setElo(Number(e.target.value))}
                      className="flex-1 accent-[#81b64c]"
                    />
                  </label>
                </div>
              </>
            )}
          </div>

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
              </div>
            </div>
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
        <p className="text-xs text-zinc-400">Rooms aren't switched on for this site yet.</p>
      ) : roomCode ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-zinc-400">Room</span>
            <span className="font-mono text-base font-extrabold tracking-widest text-white">{roomCode}</span>
            <span
              className={`text-[10px] font-bold uppercase tracking-wider ${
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
          <p className="text-[11px] text-zinc-500 leading-relaxed">
            Everyone can move either side, take back, and step through moves; the board stays in sync for all.
            Engine lines and best-move arrows are only shown on your own screen.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          <p className="text-xs text-zinc-400">
            Make a room and send the link. Your friend sees the same board, and either of you can move the pieces.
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
            <span className="text-[11px] text-zinc-500">or</span>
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

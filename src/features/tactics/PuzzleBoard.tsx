import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Eye, Lightbulb } from 'lucide-react';
import type { BankPuzzle } from '../../data/puzzleBank';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { useAppStore } from '../../store/useAppStore';
import { playMoveSound, tryMove, tryMoveUci } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';

/** The moment a puzzle went wrong. */
export interface PuzzleMiss {
  fen: string;
  /** The wrong move, or undefined when the move was shown instead (second hint or solution). */
  playedUci?: string;
  bestUci: string;
  /** The rest of the solution from this position. */
  pv: string[];
}

export interface PuzzleResult {
  solved: boolean;
  hinted?: boolean;
  ms: number;
  miss?: PuzzleMiss;
}

interface Props {
  puzzle: BankPuzzle;
  /**
   * Strict (Puzzle Rush): the first wrong move ends the puzzle at once. Otherwise a wrong move is
   * recorded as a miss but you can keep trying, with hints and the solution available.
   */
  strict?: boolean;
  /** Fires exactly once per puzzle: solved first time, or the first mistake / second hint / solution reveal. */
  onResult: (r: PuzzleResult) => void;
  /** Fires on every wrong move in training, with the reason text to show once it is known. */
  onWrong?: (miss: PuzzleMiss) => void;
  /** Fires when the puzzle is over (solved, or the solution is on the board). */
  onComplete: (r: { solved: boolean }) => void;
  /** Pauses input and the clock (e.g. rush time ran out). */
  frozen?: boolean;
}

type Status = 'intro' | 'yourMove' | 'waiting' | 'done';

/**
 * Plays one Lichess-bank puzzle. The opponent's first move is played automatically, then you must
 * find each solver move in turn. Any checkmate also counts (as on Lichess).
 */
export const PuzzleBoard: React.FC<Props> = ({ puzzle, strict = false, onResult, onWrong, onComplete, frozen = false }) => {
  const { boardTheme } = useAppStore();
  const solverColor = useMemo(() => (new Chess(puzzle.fen).turn() === 'w' ? 'b' : 'w'), [puzzle.fen]);

  const chessRef = useRef(new Chess(puzzle.fen));
  const stepRef = useRef(0);
  const startRef = useRef(0);
  const failedRef = useRef(false);
  const hinted = useRef(false);
  const sentRef = useRef(false);
  const timers = useRef<number[]>([]);
  const onResultRef = useRef(onResult);
  const onCompleteRef = useRef(onComplete);
  onResultRef.current = onResult;
  onCompleteRef.current = onComplete;

  const [fen, setFen] = useState(puzzle.fen);
  const [lastMove, setLastMove] = useState<[string, string] | null>(null);
  const [status, setStatus] = useState<Status>('intro');
  const [solved, setSolved] = useState(false);
  const [wrong, setWrong] = useState(false);
  const [hintLevel, setHintLevel] = useState(0);
  const [arrow, setArrow] = useState<BoardArrow | null>(null);

  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);

  const send = useCallback((ok: boolean, miss?: PuzzleMiss) => {
    if (sentRef.current) return;
    sentRef.current = true;
    onResultRef.current({ solved: ok, hinted: hinted.current, ms: Date.now() - startRef.current, miss });
  }, []);

  const playUci = useCallback((uci: string): boolean => {
    const chess = chessRef.current;
    const mv = tryMoveUci(chess, uci);
    if (!mv) return false;
    playMoveSound(mv, chess.inCheck());
    setFen(chess.fen());
    setLastMove([mv.from, mv.to]);
    return true;
  }, []);

  // Start: the opponent's move arrives, then it is your turn.
  useEffect(() => {
    later(() => {
      playUci(puzzle.moves[0]);
      stepRef.current = 1;
      startRef.current = Date.now();
      setStatus('yourMove');
    }, 550);
    const list = timers.current;
    return () => list.forEach((t) => window.clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = useCallback(
    (ok: boolean) => {
      setStatus('done');
      setSolved(ok);
      setArrow(null);
      if (ok) soundFX.playSuccess();
      onCompleteRef.current({ solved: ok && !failedRef.current });
    },
    []
  );

  const expectedUci = () => puzzle.moves[stepRef.current];

  const missNow = (playedUci?: string): PuzzleMiss => ({
    fen: chessRef.current.fen(),
    playedUci,
    bestUci: expectedUci(),
    pv: puzzle.moves.slice(stepRef.current),
  });

  const handleMove = (from: string, to: string, promotion?: string) => {
    if (status !== 'yourMove' || frozen) return;
    const probe = new Chess(chessRef.current.fen());
    const mv = tryMove(probe, from, to, promotion);
    if (!mv) return;
    const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
    const correct = uci === expectedUci() || probe.isCheckmate();

    if (!correct) {
      soundFX.playError();
      failedRef.current = true;
      const miss = missNow(uci);
      send(false, miss);
      onWrong?.(miss);
      setHintLevel(0);
      if (strict) {
        // Show what it was and end the puzzle.
        const exp = expectedUci();
        setArrow({ from: exp.slice(0, 2), to: exp.slice(2, 4), color: '#81b64c', label: '★' });
        setWrong(true);
        setStatus('done');
        setSolved(false);
        onCompleteRef.current({ solved: false });
      } else {
        setWrong(true);
        setFen(chessRef.current.fen()); // forces the board back to the position
      }
      return;
    }

    setWrong(false);
    setHintLevel(0);
    setArrow(null);
    playUci(uci);
    stepRef.current += 1;

    if (probe.isCheckmate() || stepRef.current >= puzzle.moves.length) {
      send(true);
      finish(true);
      return;
    }
    // The opponent's forced reply, then it is your move again.
    setStatus('waiting');
    later(() => {
      playUci(puzzle.moves[stepRef.current]);
      stepRef.current += 1;
      setStatus('yourMove');
    }, 380);
  };

  const showSolution = () => {
    if (status !== 'yourMove') return;
    failedRef.current = true;
    send(false, missNow());
    setWrong(false);
    setHintLevel(0);
    setStatus('waiting');
    const play = () => {
      if (stepRef.current >= puzzle.moves.length) {
        finish(false);
        return;
      }
      const uci = puzzle.moves[stepRef.current];
      setArrow({ from: uci.slice(0, 2), to: uci.slice(2, 4), color: '#81b64c', label: '★' });
      later(() => {
        playUci(uci);
        stepRef.current += 1;
        setArrow(null);
        later(play, 520);
      }, 650);
    };
    play();
  };

  const hint = () => {
    if (status !== 'yourMove') return;
    setWrong(false);
    hinted.current = true;
    // The first hint only points at the piece. The second shows the move, so solving it proves nothing.
    if (hintLevel >= 1) {
      failedRef.current = true;
      send(false, missNow());
    }
    setHintLevel(Math.min(2, hintLevel + 1));
  };

  const exp = status === 'yourMove' ? expectedUci() : undefined;
  const highlights = hintLevel >= 1 && exp ? [{ square: exp.slice(0, 2), color: 'rgba(129,182,76,0.55)' }] : [];
  const arrows: BoardArrow[] = arrow
    ? [arrow]
    : hintLevel >= 2 && exp
    ? [{ from: exp.slice(0, 2), to: exp.slice(2, 4), color: '#81b64c', label: '★' }]
    : [];

  const sideName = solverColor === 'w' ? 'White' : 'Black';
  const banner =
    status === 'intro'
      ? { tone: 'bg-[#21201d] text-zinc-300', text: 'Opponent is moving…' }
      : status === 'done' && solved && !failedRef.current
      ? { tone: 'bg-emerald-500/15 text-emerald-200 border-emerald-500/35', text: 'Solved!' }
      : status === 'done' && solved
      ? { tone: 'bg-amber-500/15 text-amber-200 border-amber-500/35', text: 'Found it, but not on your own first try, so it counts as a miss.' }
      : status === 'done'
      ? { tone: 'bg-rose-500/15 text-rose-200 border-rose-500/35', text: strict ? 'Missed. The arrow shows the move.' : 'Solution shown.' }
      : wrong
      ? { tone: 'bg-rose-500/15 text-rose-200 border-rose-500/35', text: 'Not that one. Try again.' }
      : { tone: 'bg-[#21201d] text-zinc-100', text: `${sideName} to move. Find the best move` };

  return (
    <div className="w-full max-w-[min(62dvh,560px)] lg:max-w-[min(74vh,620px)] space-y-2 sm:space-y-2.5">
      <div role="status"
        className={`px-3 py-2 rounded-xl border border-white/[0.07] text-[13px] font-bold flex items-center gap-2 ${banner.tone}`}>
        <span
          className={`w-3 h-3 rounded-full border shrink-0 ${
            solverColor === 'w' ? 'bg-zinc-100 border-zinc-400' : 'bg-zinc-900 border-zinc-500'
          }`}
        />
        {banner.text}
      </div>
      <ChessBoardStage
        fen={fen}
        orientation={solverColor === 'w' ? 'white' : 'black'}
        theme={boardTheme}
        interactive={status === 'yourMove' && !frozen}
        allowedColor={solverColor}
        lastMove={lastMove}
        onMove={handleMove}
        customArrows={arrows}
        highlightedSquares={highlights}
      />
      {!strict && status !== 'done' && (
        <div className="flex gap-2">
          <button
            onClick={hint}
            disabled={status !== 'yourMove' || hintLevel >= 2}
            className="flex-1 py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-40 text-zinc-100 text-[13px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Lightbulb className="w-4 h-4 text-amber-400" />
            {hintLevel === 0 ? 'Hint' : failedRef.current ? 'Show the move' : 'Show the move (counts as a miss)'}
          </button>
          <button
            onClick={showSolution}
            disabled={status !== 'yourMove'}
            className="flex-1 py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-40 text-zinc-100 text-[13px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Eye className="w-4 h-4 text-sky-400" />
            <span>Show solution{!failedRef.current && <span className="block text-xs font-normal">(counts as a miss)</span>}</span>
          </button>
        </div>
      )}
    </div>
  );
};

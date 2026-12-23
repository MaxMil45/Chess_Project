import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Crosshair,
  Compass,
  Grid3X3,
  Play,
  RotateCcw,
  Trophy,
  Timer,
  CheckCircle2,
  XCircle,
  EyeOff,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import { analyzePawnGeometry } from '../../analysis/pawnGeometry';
import { analyzeBoardVision } from '../../analysis/boardVision';
import { STARTER_REPERTOIRES } from '../../data/openings';
import { SITUATION_DRILLS } from '../../data/situations';
import { soundFX } from '../../utils/sound';
import { db, recordVisionScore } from '../../db/database';

type GymMode = 'square' | 'sniper' | 'coord';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Generates an instant, razor-sharp Rule-of-the-Square flash position:
 * 1 White passed pawn (rank 2..6) vs Black king near the edge of the square,
 * and White (you) to move.
 */
function makeSquareFlashPosition(): {
  fen: string;
  inside: boolean;
  turn: 'w' | 'b';
  pawnSq: string;
} {
  for (let tries = 0; tries < 50; tries++) {
    const pFile = randInt(0, 7);
    const pRank = randInt(2, 6);
    const turn: 'w' | 'b' = 'w'; // you always move, as White
    const effDist = 8 - (pRank === 2 ? 3 : pRank);
    const radius = turn === 'w' ? Math.max(1, effDist - 1) : effDist;

    // Place enemy king deliberately close to the square boundary (radius - 1 .. radius + 1)
    const dir = pFile <= 3 ? 1 : -1;
    const offset = radius + randInt(-1, 1);
    const bkFile = Math.max(0, Math.min(7, pFile + dir * offset));
    const bkRank = Math.max(1, Math.min(8, 8 - randInt(0, Math.min(7, radius + 1))));

    // Place White king out of the way on rank 1..2
    const wkFile = pFile <= 3 ? randInt(5, 7) : randInt(0, 2);
    const wkRank = randInt(1, 2);

    if (
      (wkFile === pFile && wkRank === pRank) ||
      (bkFile === pFile && bkRank === pRank) ||
      (Math.abs(wkFile - bkFile) <= 1 && Math.abs(wkRank - bkRank) <= 1)
    ) {
      continue;
    }

    const grid: string[][] = Array.from({ length: 8 }, () => Array(8).fill(''));
    grid[8 - wkRank][wkFile] = 'K';
    grid[8 - bkRank][bkFile] = 'k';
    grid[8 - pRank][pFile] = 'P';

    const rows = grid.map((r) => {
      let out = '';
      let emp = 0;
      for (const c of r) {
        if (!c) emp++;
        else {
          if (emp > 0) {
            out += emp;
            emp = 0;
          }
          out += c;
        }
      }
      if (emp > 0) out += emp;
      return out;
    });

    const fen = `${rows.join('/')} ${turn} - - 0 1`;
    try {
      const test = new Chess(fen);
      if (test.isGameOver() || test.inCheck()) continue;
      // Also make sure Black king isn't immediately capturing pawn if it's Black's turn
      const geo = analyzePawnGeometry(fen);
      const pp = geo.passedPawns[0];
      if (!pp) continue;
      return {
        fen,
        inside: pp.enemyKingInsideSquare,
        turn,
        pawnSq: pp.square,
      };
    } catch {
      continue;
    }
  }

  return {
    fen: '8/8/8/8/6k1/8/P7/6K1 w - - 0 1',
    inside: false,
    turn: 'w',
    pawnSq: 'a2',
  };
}

/**
 * Generates a realistic position containing 1 to 3 genuinely undefended/loose pieces
 * for Hanging Piece Sniper!
 */
let cachedSniperSeeds: string[] | null = null;

function getSniperSeeds(): string[] {
  if (cachedSniperSeeds) return cachedSniperSeeds;
  const seeds: string[] = SITUATION_DRILLS.map((s) => s.fen);
  for (const rep of STARTER_REPERTOIRES) {
    for (const ln of rep.lines) {
      const ch = new Chess();
      for (const u of ln.movesUci) {
        ch.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] as any });
      }
      seeds.push(ch.fen());
    }
  }
  cachedSniperSeeds = seeds;
  return seeds;
}

function makeHangingSniperPosition(): { fen: string; targets: string[] } {
  const seeds = getSniperSeeds();

  for (let tries = 0; tries < 60; tries++) {
    const base = seeds[randInt(0, seeds.length - 1)];
    const ch = new Chess(base);
    const steps = randInt(1, 4);
    for (let s = 0; s < steps; s++) {
      const mvs = ch.moves();
      if (mvs.length === 0) break;
      ch.move(mvs[randInt(0, mvs.length - 1)]);
    }
    if (ch.isGameOver()) continue;
    const vision = analyzeBoardVision(ch.fen());
    const targets = vision.loosePieces
      .filter((lp) => lp.reason === 'undefended')
      .map((lp) => lp.square);
    if (targets.length >= 1 && targets.length <= 3) {
      return { fen: ch.fen(), targets };
    }
  }

  // After 1.e4 e5 2.Nf3 Black's e5 pawn is attacked and undefended.
  const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
  return {
    fen,
    targets: analyzeBoardVision(fen)
      .loosePieces.filter((lp) => lp.reason === 'undefended')
      .map((lp) => lp.square),
  };
}

function randomSquare(): string {
  return `${FILES[randInt(0, 7)]}${randInt(1, 8)}`;
}

export const VisionGymView: React.FC = () => {
  const { boardTheme } = useAppStore();
  const [mode, setMode] = useState<GymMode>('square');
  const [running, setRunning] = useState(false);
  const [timeLeft, setTimeLeft] = useState(45);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [mistakes, setMistakes] = useState(0);
  const [bests, setBests] = useState({ coord: 0, square: 0, sniper: 0 });

  // Mode-specific states
  const [squareDrill, setSquareDrill] = useState(() => makeSquareFlashPosition());
  const [revealSquareOverlay, setRevealSquareOverlay] = useState(false);
  const [lastFlashResult, setLastFlashResult] = useState<'correct' | 'wrong' | null>(null);

  const [sniperDrill, setSniperDrill] = useState(() => makeHangingSniperPosition());
  const [snipedSquares, setSnipedSquares] = useState<string[]>([]);
  const [wrongSquare, setWrongSquare] = useState<string | null>(null);

  const [coordTarget, setCoordTarget] = useState<string>(() => randomSquare());
  const [coordOrientation, setCoordOrientation] = useState<'white' | 'black'>('white');
  const [hideCoords, setHideCoords] = useState(true);
  const [coordFlash, setCoordFlash] = useState<{ sq: string; color: string } | null>(null);

  const revealTimeoutRef = useRef<number | null>(null);
  const sniperTimeoutRef = useRef<number | null>(null);
  const deadlineRef = useRef<number | null>(null);
  const scoreRef = useRef(0);
  const modeRef = useRef<GymMode>('square');
  scoreRef.current = score;
  modeRef.current = mode;

  useEffect(
    () => () => {
      if (revealTimeoutRef.current) window.clearTimeout(revealTimeoutRef.current);
      if (sniperTimeoutRef.current) window.clearTimeout(sniperTimeoutRef.current);
    },
    []
  );

  // Load personal bests
  const loadBests = useCallback(async () => {
    const rows = await db.activityLog.toArray();
    setBests({
      coord: Math.max(0, ...rows.map((r) => r.visionBestCoord ?? 0)),
      square: Math.max(0, ...rows.map((r) => r.visionBestSquare ?? 0)),
      sniper: Math.max(0, ...rows.map((r) => r.visionBestSniper ?? 0)),
    });
  }, []);

  useEffect(() => {
    loadBests();
  }, [loadBests]);

  const stopSession = useCallback(
    async (finalScore: number, activeMode: GymMode) => {
      setRunning(false);
      if (finalScore > 0) {
        soundFX.playSuccess();
        await recordVisionScore(activeMode, finalScore);
        loadBests();
      }
    },
    [loadBests]
  );

  // Countdown timer driven by a fixed deadline so scoring never resets/freezes the clock
  useEffect(() => {
    if (!running || deadlineRef.current === null) return;
    let finished = false;
    const id = window.setInterval(() => {
      if (finished || deadlineRef.current === null) return;
      const left = Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000));
      setTimeLeft(left);
      if (left <= 0) {
        finished = true;
        window.clearInterval(id);
        void stopSession(scoreRef.current, modeRef.current);
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [running, stopSession]);

  const startGym = (selectedMode: GymMode = mode) => {
    if (revealTimeoutRef.current) window.clearTimeout(revealTimeoutRef.current);
    if (sniperTimeoutRef.current) window.clearTimeout(sniperTimeoutRef.current);
    const secs = selectedMode === 'coord' ? 30 : 45;
    deadlineRef.current = Date.now() + secs * 1000;
    scoreRef.current = 0;
    modeRef.current = selectedMode;
    setMode(selectedMode);
    setScore(0);
    setStreak(0);
    setMistakes(0);
    setTimeLeft(secs);
    setRevealSquareOverlay(false);
    setLastFlashResult(null);
    setSnipedSquares([]);
    setWrongSquare(null);
    setCoordFlash(null);

    if (selectedMode === 'square') setSquareDrill(makeSquareFlashPosition());
    if (selectedMode === 'sniper') setSniperDrill(makeHangingSniperPosition());
    if (selectedMode === 'coord') setCoordTarget(randomSquare());

    setRunning(true);
  };

  // Answer handler for Rule-of-the-Square Flash Quiz
  const handleSquareAnswer = useCallback(
    (guessInside: boolean) => {
      if (!running || revealSquareOverlay) return;
      const correct = guessInside === squareDrill.inside;
      setRevealSquareOverlay(true);
      setLastFlashResult(correct ? 'correct' : 'wrong');

      if (correct) {
        soundFX.playMove();
        setScore((s) => s + 1);
        setStreak((st) => st + 1);
      } else {
        soundFX.playError();
        setMistakes((m) => m + 1);
        setStreak(0);
      }

      // A miss stays on screen long enough to see why, and the clock waits for it.
      const pause = correct ? 650 : 2600;
      if (!correct && deadlineRef.current !== null) deadlineRef.current += pause;
      revealTimeoutRef.current = window.setTimeout(() => {
        setRevealSquareOverlay(false);
        setLastFlashResult(null);
        setSquareDrill(makeSquareFlashPosition());
      }, pause);
    },
    [running, revealSquareOverlay, squareDrill.inside]
  );

  // You move a piece: pushing the pawn means "it can run", anything else means "the king catches it".
  const handleSquareMove = (from: string) => {
    handleSquareAnswer(from !== squareDrill.pawnSq);
  };

  // Square click handler for Hanging Sniper & Coordinate Blitz
  const handleBoardSquareClick = (sq: string) => {
    if (!running) return;

    if (mode === 'coord') {
      if (sq === coordTarget) {
        soundFX.playMove();
        setScore((s) => s + 1);
        setStreak((st) => st + 1);
        setCoordFlash({ sq, color: '#22c55e' });
        let next = randomSquare();
        while (next === sq) next = randomSquare();
        setCoordTarget(next);
      } else {
        soundFX.playError();
        setMistakes((m) => m + 1);
        setStreak(0);
        setCoordFlash({ sq, color: '#ef4444' });
      }
      return;
    }

    if (mode === 'sniper') {
      if (snipedSquares.includes(sq)) return;
      if (sniperDrill.targets.includes(sq)) {
        soundFX.playCapture();
        const nextSniped = [...snipedSquares, sq];
        setSnipedSquares(nextSniped);
        setWrongSquare(null);
        setScore((s) => s + 1);
        setStreak((st) => st + 1);
        if (nextSniped.length === sniperDrill.targets.length) {
          if (sniperTimeoutRef.current) window.clearTimeout(sniperTimeoutRef.current);
          sniperTimeoutRef.current = window.setTimeout(() => {
            setSnipedSquares([]);
            setSniperDrill(makeHangingSniperPosition());
          }, 260);
        }
      } else {
        soundFX.playError();
        setMistakes((m) => m + 1);
        setStreak(0);
        setWrongSquare(sq);
      }
    }
  };

  const activeFen =
    mode === 'square'
      ? squareDrill.fen
      : mode === 'sniper'
      ? sniperDrill.fen
      : '8/8/8/8/8/8/8/8 w - - 0 1';

  const highlights = useMemo(() => {
    const out: { square: string; color: string }[] = [];
    if (mode === 'sniper') {
      for (const s of snipedSquares) out.push({ square: s, color: '#22c55e' });
      if (wrongSquare) out.push({ square: wrongSquare, color: '#ef4444' });
    }
    if (mode === 'coord' && coordFlash) {
      out.push({ square: coordFlash.sq, color: coordFlash.color });
    }
    return out;
  }, [mode, snipedSquares, wrongSquare, coordFlash]);

  return (
    <div className="h-full flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
      {/* Mobile Mode Selector Strip */}
      <div className="lg:hidden shrink-0 px-3 py-2 bg-[#1d1c19] border-b border-white/[0.07] space-y-2">
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#161512]">
          {(
            [
              { id: 'square' as const, label: 'Race Pawn', icon: Compass, best: bests.square },
              { id: 'sniper' as const, label: 'Sniper', icon: Crosshair, best: bests.sniper },
              { id: 'coord' as const, label: 'Coords', icon: Grid3X3, best: bests.coord },
            ]
          ).map((item) => {
            const Icon = item.icon;
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setRunning(false);
                  setMode(item.id);
                }}
                className={`py-1.5 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition ${
                  active ? 'bg-[#2a2925] text-white ring-1 ring-[#81b64c]/50' : 'text-zinc-400'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#81b64c]' : ''}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
        {mode === 'coord' && (
          <div className="flex items-center justify-between gap-2 text-xs">
            <button
              onClick={() => setHideCoords((v) => !v)}
              className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 cursor-pointer ${
                hideCoords ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40' : 'bg-[#262522] text-zinc-300'
              }`}
            >
              <EyeOff className="w-3.5 h-3.5" /> Blind Coords: {hideCoords ? 'ON' : 'OFF'}
            </button>
            <div className="flex gap-1">
              {(['white', 'black'] as const).map((o) => (
                <button
                  key={o}
                  onClick={() => setCoordOrientation(o)}
                  className={`px-2.5 py-1 rounded-lg font-bold capitalize border cursor-pointer ${
                    coordOrientation === o
                      ? 'bg-[#81b64c]/20 border-[#81b64c] text-[#9ad163]'
                      : 'bg-[#181714] border-white/10 text-zinc-400'
                  }`}
                >
                  {o}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Left Mode Selector (desktop) */}
      <div className="hidden lg:flex w-[275px] shrink-0 bg-[#1d1c19] border-r border-white/[0.07] p-3.5 flex-col gap-3 overflow-y-auto">
        <div>
          <h2 className="text-sm font-bold text-white tracking-tight">Vision</h2>
          <p className="text-xs text-zinc-400">
            Short games for seeing the board faster
          </p>
        </div>

        <div className="space-y-2">
          {(
            [
              {
                id: 'square' as const,
                title: 'Race the Pawn',
                desc: 'You move as White. Push the pawn if it outruns the king, otherwise move your own king.',
                icon: Compass,
                best: bests.square,
              },
              {
                id: 'sniper' as const,
                title: 'Hanging Piece Sniper',
                desc: 'Tap every piece that can be taken for free before time runs out.',
                icon: Crosshair,
                best: bests.sniper,
              },
              {
                id: 'coord' as const,
                title: 'Coordinate Blitz',
                desc: 'Find named squares quickly, so reading moves becomes automatic.',
                icon: Grid3X3,
                best: bests.coord,
              },
            ]
          ).map((item) => {
            const Icon = item.icon;
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setRunning(false);
                  setMode(item.id);
                }}
                className={`w-full text-left p-3 rounded-xl border transition cursor-pointer ${
                  active
                    ? 'bg-[#2a2925] border-[#81b64c]/60'
                    : 'bg-[#21201d] border-white/[0.04] hover:bg-[#262522]'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Icon className="w-4 h-4 text-[#81b64c]" />
                    {item.title}
                  </span>
                  <span className="text-[11px] font-mono text-amber-400 flex items-center gap-0.5">
                    <Trophy className="w-3 h-3" /> {item.best}
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">{item.desc}</p>
              </button>
            );
          })}
        </div>

        {mode === 'coord' && (
          <div className="p-3 rounded-xl bg-[#23221e] border border-white/[0.06] space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-zinc-300 font-semibold flex items-center gap-1.5">
                <EyeOff className="w-3.5 h-3.5 text-sky-400" /> Blind Coords
              </span>
              <button
                onClick={() => setHideCoords((v) => !v)}
                className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                  hideCoords ? 'bg-sky-500/20 text-sky-300' : 'bg-zinc-700 text-zinc-300'
                }`}
              >
                {hideCoords ? 'ON' : 'OFF'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {(['white', 'black'] as const).map((o) => (
                <button
                  key={o}
                  onClick={() => setCoordOrientation(o)}
                  className={`py-1 rounded-lg text-xs font-bold capitalize border cursor-pointer ${
                    coordOrientation === o
                      ? 'bg-[#81b64c]/20 border-[#81b64c] text-[#9ad163]'
                      : 'bg-[#181714] border-white/10 text-zinc-400'
                  }`}
                >
                  {o} view
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Center Interactive Board */}
      <div className="flex-1 flex flex-col items-center lg:justify-center p-2.5 sm:p-4 bg-[#161512] min-w-0">
        <div className="w-full max-w-[min(62dvh,560px)] lg:max-w-[min(74vh,620px)] flex flex-col gap-2.5 sm:gap-3">
          {/* Top HUD */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl bg-[#21201d] border border-white/[0.07]">
            <div className="flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-1">
              <div className="flex items-center gap-1.5 font-mono text-base sm:text-lg font-black text-white">
                <Timer className={`w-4 h-4 sm:w-5 sm:h-5 ${timeLeft <= 8 && running ? 'text-rose-400 animate-pulse' : 'text-[#81b64c]'}`} />
                {timeLeft}s
              </div>
              <div className="text-xs text-zinc-300">
                Score: <strong className="text-[#9ad163] font-mono text-sm">{score}</strong>
              </div>
              <div className="text-xs text-zinc-400">
                Streak: <strong className="text-amber-300 font-mono">{streak}</strong>
              </div>
              <div className="text-xs text-zinc-500">
                Misses: <strong className="text-rose-400 font-mono">{mistakes}</strong>
              </div>
            </div>

            <button
              onClick={() => startGym(mode)}
              className="px-3 sm:px-3.5 py-1.5 rounded-lg bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-extrabold text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {running ? (
                <>
                  <RotateCcw className="w-3.5 h-3.5" /> Restart
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" /> Start
                </>
              )}
            </button>
          </div>

          {/* Board + Floating Prompt Overlay */}
          <div className="relative">
            <ChessBoardStage
              fen={activeFen}
              orientation={mode === 'coord' ? coordOrientation : 'white'}
              theme={boardTheme}
              interactive={mode === 'square' && running && !revealSquareOverlay}
              allowedColor="w"
              onMove={(from) => handleSquareMove(from)}
              showPawnGeometry={mode === 'square' && revealSquareOverlay}
              highlightedSquares={highlights}
              onSquareClick={handleBoardSquareClick}
              hideCoordinates={mode === 'coord' && hideCoords}
            />

            {/* Coordinate Target Pill */}
            {mode === 'coord' && running && (
              <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
                <div className="px-6 py-3 rounded-2xl bg-black/75 border border-white/20 backdrop-blur-xs shadow-2xl">
                  <span className="text-5xl font-black font-mono tracking-wider text-white">
                    {coordTarget}
                  </span>
                </div>
              </div>
            )}

            {/* Pre-start overlay */}
            {!running && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 backdrop-blur-[2px] rounded-md">
                <div className="text-center p-6 rounded-2xl bg-[#22211d] border border-white/15 shadow-2xl max-w-xs space-y-3">
                  <div className="text-base font-extrabold text-white">
                    {timeLeft === 0
                      ? `Time’s up. You scored ${score}`
                      : mode === 'square'
                      ? 'Race the Pawn'
                      : mode === 'sniper'
                      ? 'Hanging Piece Sniper'
                      : 'Coordinate Blitz'}
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    {mode === 'square'
                      ? 'You are White and it is your move. If your pawn can outrun the black king, drag the pawn forward. If the king would catch it, drag your own king instead.'
                      : mode === 'sniper'
                      ? 'Tap every piece that can be taken for free: attacked, with no defender. Both colors count.'
                      : 'Tap the square that is named, as fast as you can.'}
                  </p>
                  <button
                    onClick={() => startGym(mode)}
                    className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" /> {timeLeft === 0 ? 'Go again' : 'Start'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Bottom Interactive Controls per Mode */}
          {mode === 'square' && (
            <div className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-[#21201d] border border-white/[0.07] text-xs">
              <span className="text-zinc-200">
                <strong className="text-emerald-300">White to move.</strong> Pawn can run? Drag the{' '}
                <strong>pawn</strong>. King catches it? Drag your <strong>king</strong>.
              </span>
              {lastFlashResult && (
                <span
                  role="status"
                  className={`font-bold flex items-center gap-1 ${
                    lastFlashResult === 'correct' ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {lastFlashResult === 'correct' ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" /> Correct!
                    </>
                  ) : (
                    <>
                      <XCircle className="w-4 h-4" />{' '}
                      {squareDrill.inside
                        ? 'The king steps into the marked square, so it catches the pawn.'
                        : 'The king cannot step into the marked square, so the pawn queens.'}
                    </>
                  )}
                </span>
              )}
            </div>
          )}

          {mode === 'sniper' && running && (
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#21201d] border border-white/[0.07] text-xs">
              <span className="text-zinc-200">
                Find{' '}
                <strong className="text-rose-400">
                  {sniperDrill.targets.length - snipedSquares.length}
                </strong>{' '}
                more undefended piece
                {sniperDrill.targets.length - snipedSquares.length === 1 ? '' : 's'}.
              </span>
              <button
                onClick={() => {
                  setSnipedSquares([]);
                  setWrongSquare(null);
                  setSniperDrill(makeHangingSniperPosition());
                }}
                className="text-zinc-400 hover:text-white underline cursor-pointer"
              >
                Skip
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

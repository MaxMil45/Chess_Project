import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Eye,
  GraduationCap,
  Lightbulb,
  Puzzle,
  RotateCcw,
  Swords,
  Target,
  Users,
  X,
} from 'lucide-react';
import type { Color } from '../../types/chess';
import { getOpeningInfo } from '../../data/openingEncyclopedia';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { loadOpeningTree, type OpeningTree } from '../../data/openingTree';
import { playMoveSound, tryMoveUci } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { SOUND_TOLERANCE_CP, verdict } from './openingStats';
import {
  buildLesson,
  developmentChecklist,
  explainBookMove,
  findOpeningGuide,
  makeQuestion,
  sideName,
  type ChecklistItem,
  type LessonStep,
  type Question,
} from './learn';
import { logDailyActivity } from '../../db/database';
import { stockfishEngine } from '../../engine/stockfishController';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import type { PlayLaunch } from './courses';
import {
  BRACKETS,
  fetchHuman,
  getBracketId,
  setBracketId,
  type ExplorerResult,
  type HumanMove,
} from './humanExplorer';

export interface LearnRequest extends PlayLaunch {
  nonce: number;
}

interface Props {
  request: LearnRequest | null;
  onPlay: (launch: PlayLaunch) => void;
}

type View = 'pick' | 'lesson' | 'quiz';

interface LessonState {
  steps: LessonStep[];
  base: string[];
  name: string;
}

const START_FEN = new Chess().fen();

function replay(ucis: string[]): { fen: string; last: [string, string] | null } {
  const ch = new Chess();
  let last: [string, string] | null = null;
  for (const u of ucis) {
    const m = tryMoveUci(ch, u);
    if (!m) break;
    last = [m.from, m.to];
  }
  return { fen: ch.fen(), last };
}

/** "1.e4 e5 2.Nf3" style text for a UCI path. */
function pathText(ucis: string[]): string {
  const ch = new Chess();
  const out: string[] = [];
  for (const u of ucis) {
    const m = tryMoveUci(ch, u);
    if (!m) break;
    out.push(m.color === 'w' ? `${Math.ceil(out.length / 2) + 1}.${m.san}` : m.san);
  }
  return out.join(' ');
}

export const LearnView: React.FC<Props> = ({ request, onPlay }) => {
  const [tree, setTree] = useState<OpeningTree | null>(null);
  const [loadError, setLoadError] = useState('');
  const [view, setView] = useState<View>('pick');
  const [color, setColor] = useState<Color>('b');
  const [path, setPath] = useState<string[]>([]);
  const [lesson, setLesson] = useState<LessonState | null>(null);
  const [quizBase, setQuizBase] = useState<string[]>([]);
  const lastNonce = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadOpeningTree()
      .then((t) => !cancelled && setTree(t))
      .catch(() => !cancelled && setLoadError('Could not load the opening book.'));
    return () => {
      cancelled = true;
    };
  }, []);

  const startLesson = useCallback(
    (base: string[], c: Color, name?: string) => {
      if (!tree) return;
      const steps = buildLesson(tree, base, c);
      if (steps.length === 0) return;
      let title = name ?? '';
      if (!title) {
        for (let i = steps.length - 1; i >= 0; i--) {
          if (steps[i].name) {
            title = steps[i].name!.n;
            break;
          }
        }
      }
      setColor(c);
      setLesson({ steps, base, name: title || 'Opening lesson' });
      setView('lesson');
    },
    [tree]
  );

  // Launched from a Course page: go straight into the lesson.
  useEffect(() => {
    if (!tree || !request || lastNonce.current === request.nonce) return;
    lastNonce.current = request.nonce;
    setPath(request.ucis);
    startLesson(request.ucis, request.color, request.name);
  }, [tree, request, startLesson]);

  if (loadError)
    return <div className="h-full flex items-center justify-center text-sm text-rose-300">{loadError}</div>;
  if (!tree)
    return (
      <div className="h-full flex items-center justify-center">
        <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
      </div>
    );

  if (view === 'lesson' && lesson) {
    return (
      <LessonPane
        key={lesson.steps.map((s) => s.uci).join('')}
        lesson={lesson}
        color={color}
        onExit={() => setView('pick')}
        onQuiz={() => {
          setQuizBase(lesson.base);
          setView('quiz');
        }}
        onPlay={() => onPlay({ ucis: lesson.base, color, name: lesson.name })}
      />
    );
  }
  if (view === 'quiz') {
    return <QuizPane tree={tree} base={quizBase} color={color} onExit={() => setView('pick')} />;
  }
  return (
    <PickPane
      tree={tree}
      color={color}
      setColor={(c) => {
        setColor(c);
        setPath([]);
      }}
      path={path}
      setPath={setPath}
      onLesson={(base) => startLesson(base, color)}
      onQuiz={(base) => {
        setQuizBase(base);
        setView('quiz');
      }}
    />
  );
};

// ─────────────────────────────── shared bits ───────────────────────────────

const Checklist: React.FC<{ items: ChecklistItem[]; title?: string }> = ({ items, title = 'Still to bring out' }) => (
  <div>
    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">{title}</div>
    <div className="flex flex-wrap gap-1.5">
      {items.map((it) => (
        <span
          key={it.label}
          className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 border ${
            it.done
              ? 'bg-[#81b64c]/10 border-[#81b64c]/30 text-[#9ad163]'
              : 'bg-[#262522] border-white/[0.08] text-zinc-300'
          }`}
        >
          {it.done ? <Check className="w-3 h-3" /> : <span className="w-3 h-3 rounded-full border border-zinc-500" />}
          {it.label}
        </span>
      ))}
    </div>
  </div>
);

const Shell: React.FC<{
  title: string;
  subtitle?: string;
  onBack?: () => void;
  board: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, subtitle, onBack, board, children }) => (
  <div className="h-full overflow-y-auto bg-[#161512] text-[#e8e6e1]">
    <div className="max-w-6xl mx-auto p-4 lg:p-6">
      <div className="flex items-center gap-3 mb-4">
        {onBack && (
          <button
            onClick={onBack}
            className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back
          </button>
        )}
        <div className="min-w-0">
          <h2 className="text-base font-extrabold text-white truncate">{title}</h2>
          {subtitle && <p className="text-[11px] text-zinc-400 truncate">{subtitle}</p>}
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)] gap-5 items-start">
        <div className="w-full max-w-[520px] mx-auto lg:mx-0">{board}</div>
        <div className="space-y-3 min-w-0">{children}</div>
      </div>
    </div>
  </div>
);

const Card: React.FC<{ tone?: 'plain' | 'good' | 'bad' | 'info'; children: React.ReactNode }> = ({
  tone = 'plain',
  children,
}) => (
  <div
    className={`rounded-xl border px-4 py-3 text-xs leading-relaxed ${
      tone === 'good'
        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-100'
        : tone === 'bad'
        ? 'bg-rose-500/10 border-rose-500/30 text-rose-100'
        : tone === 'info'
        ? 'bg-sky-500/10 border-sky-500/25 text-sky-100'
        : 'bg-[#1e1d1a] border-white/[0.07] text-zinc-200'
    }`}
  >
    {children}
  </div>
);

const Btn: React.FC<{
  onClick: () => void;
  children: React.ReactNode;
  primary?: boolean;
  disabled?: boolean;
}> = ({ onClick, children, primary, disabled }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-default ${
      primary ? 'bg-[#81b64c] hover:bg-[#8fc455] text-[#161512]' : 'bg-[#262522] hover:bg-[#33312d] text-zinc-100'
    }`}
  >
    {children}
  </button>
);

// ─────────────────────────────── picker ───────────────────────────────

const HumanBar: React.FC<{ m: HumanMove; color: Color }> = ({ m, color }) => {
  const t = Math.max(1, m.white + m.draws + m.black);
  const mine = color === 'w' ? m.white : m.black;
  const theirs = color === 'w' ? m.black : m.white;
  return (
    <div className="mt-2" title="Real players at this rating">
      <div className="flex items-center justify-between text-[10px] text-zinc-400 mb-1">
        <span>
          <b className="text-sky-300">{m.pct.toFixed(m.pct < 10 ? 1 : 0)}%</b> of players choose this
        </span>
        <span>
          you win {Math.round((mine / t) * 100)}% · draw {Math.round((m.draws / t) * 100)}% · lose{' '}
          {Math.round((theirs / t) * 100)}%
        </span>
      </div>
      <div className="flex h-1.5 rounded-full overflow-hidden bg-[#2b2a26]">
        <div className="bg-[#81b64c]" style={{ width: `${(mine / t) * 100}%` }} />
        <div className="bg-zinc-500" style={{ width: `${(m.draws / t) * 100}%` }} />
        <div className="bg-rose-500/80" style={{ width: `${(theirs / t) * 100}%` }} />
      </div>
    </div>
  );
};

const PickPane: React.FC<{
  tree: OpeningTree;
  color: Color;
  setColor: (c: Color) => void;
  path: string[];
  setPath: (p: string[]) => void;
  onLesson: (base: string[]) => void;
  onQuiz: (base: string[]) => void;
}> = ({ tree, color, setColor, path, setPath, onLesson, onQuiz }) => {
  const { boardTheme } = useAppStore();
  const { fen, last } = useMemo(() => replay(path), [path]);
  const node = tree.walk(path);
  const turn = new Chess(fen).turn() as Color;
  const myTurn = turn === color;
  const kids = useMemo(() => (node === null ? [] : tree.children(node)), [tree, node]);
  const shown = useMemo(() => {
    const list = myTurn ? kids : [...kids].sort((a, b) => b.size - a.size);
    return list.slice(0, 8);
  }, [kids, myTurn]);
  const maxSize = Math.max(1, ...shown.map((k) => k.size));

  const [bracket, setBracket] = useState(getBracketId);
  const [human, setHuman] = useState<ExplorerResult | null>(null);
  useEffect(() => {
    let cancelled = false;
    setHuman(null);
    fetchHuman(fen, bracket).then((r) => !cancelled && setHuman(r));
    return () => {
      cancelled = true;
    };
  }, [fen, bracket]);
  const humanBy = useMemo(() => {
    const map = new Map<string, HumanMove>();
    if (human?.ok) for (const m of human.data.moves) map.set(m.uci, m);
    return map;
  }, [human]);

  const cards = useMemo(
    () =>
      shown.map((k) => {
        const ex = explainBookMove(fen, k.uci);
        let plan = '';
        if (myTurn) {
          const steps = buildLesson(tree, [...path, k.uci], color, path.length + 8).slice(path.length);
          plan = steps
            .filter((s) => s.mine)
            .slice(0, 4)
            .map((s) => s.san)
            .join(' → ');
        }
        return { k, ex, plan };
      }),
    [shown, fen, myTurn, tree, path, color]
  );
  if (!myTurn && humanBy.size > 0) {
    cards.sort((a, b) => (humanBy.get(b.k.uci)?.pct ?? -1) - (humanBy.get(a.k.uci)?.pct ?? -1));
  }

  const heading =
    path.length === 0 && color === 'b'
      ? 'What did White open with?'
      : myTurn
      ? 'Your move — what do you bring out?'
      : 'What did they play?';

  const hint =
    path.length === 0 && color === 'b'
      ? 'Pick the move your opponent just played. You will see your best answers and why.'
      : myTurn
      ? 'Each option shows the reason behind it and the next moves of the plan. Open one to keep going, or press Learn to be walked through the whole opening.'
      : 'Pick what they played (the most common ones are first) to see how you should respond.';

  return (
    <Shell
      title="Learn an opening"
      subtitle="See what your opponent played, find out what to bring out, then practise it."
      board={
        <div className="space-y-2.5">
          <ChessBoardStage
            fen={fen}
            orientation={color === 'w' ? 'white' : 'black'}
            theme={boardTheme}
            interactive={false}
            lastMove={last}
          />
          <div className="flex items-center gap-2">
            <Btn onClick={() => setPath(path.slice(0, -1))} disabled={path.length === 0}>
              <RotateCcw className="w-3.5 h-3.5" /> Undo
            </Btn>
            <Btn onClick={() => setPath([])} disabled={path.length === 0}>
              Start over
            </Btn>
          </div>
          {path.length > 0 && (
            <div className="text-[11px] font-mono text-zinc-400 leading-relaxed">{pathText(path)}</div>
          )}
        </div>
      }
    >
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">I play</span>
        {(['w', 'b'] as const).map((c) => (
          <button
            key={c}
            onClick={() => setColor(c)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
              color === c ? 'bg-[#81b64c] text-[#161512]' : 'bg-[#262522] text-zinc-300 hover:bg-[#2f2d29]'
            }`}
          >
            {sideName(c)}
          </button>
        ))}
      </div>

      <div>
        <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
          <GraduationCap className="w-4 h-4 text-[#81b64c]" /> {heading}
        </h3>
        <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">{hint}</p>
      </div>

      {myTurn && path.length > 0 && <Checklist items={developmentChecklist(fen, color)} />}

      <div className="rounded-xl bg-[#1a1917] border border-white/[0.06] px-3 py-2 flex flex-wrap items-center gap-2 text-[11px]">
        <span className="font-bold text-zinc-300 flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-sky-400" /> Real players rated
        </span>
        <select
          value={bracket}
          onChange={(e) => {
            setBracket(e.target.value);
            setBracketId(e.target.value);
          }}
          className="bg-[#262522] border border-white/[0.08] rounded-md px-2 py-1 text-[11px] outline-none cursor-pointer"
        >
          {BRACKETS.map((b) => (
            <option key={b.id} value={b.id}>
              {b.label}
            </option>
          ))}
        </select>
        <span className="text-zinc-500">
          {human === null
            ? 'loading…'
            : human.ok
            ? `${human.data.total.toLocaleString()} games here`
            : human.reason === 'no-token'
            ? 'Add a free Lichess token in Settings to see what real players choose.'
            : human.reason === 'rate-limited'
            ? 'Lichess is busy — try again in a minute.'
            : 'Could not reach Lichess (offline?).'}
        </span>
      </div>

      {node === null ? (
        <Card>This position is outside the opening book.</Card>
      ) : shown.length === 0 ? (
        <Card>
          That is the end of the book line. From here it is a normal game — press Learn to see the whole line, or play
          it out against the computer.
        </Card>
      ) : (
        <div className="space-y-2">
          {cards.map(({ k, ex, plan }, i) => {
            const v = verdict(k.eval, color);
            const dubious = k.delta < -SOUND_TOLERANCE_CP;
            const best = myTurn && i === 0 && !dubious;
            const info = k.name ? getOpeningInfo(k.name.n, { evalCp: k.eval }) : null;
            return (
              <div
                key={k.uci}
                onClick={() => setPath([...path, k.uci])}
                className={`rounded-xl border px-3.5 py-3 cursor-pointer transition ${
                  best
                    ? 'bg-[#81b64c]/[0.07] border-[#81b64c]/40 hover:bg-[#81b64c]/[0.12]'
                    : 'bg-[#1e1d1a] border-white/[0.07] hover:bg-[#252420]'
                } ${dubious ? 'opacity-70' : ''}`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="font-mono font-extrabold text-sm text-white w-14 shrink-0">{ex.san}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-zinc-100 truncate">
                      {k.name ? k.name.n : ex.headline || 'Book move'}
                    </div>
                    {k.name && ex.headline && <div className="text-[10px] text-zinc-500">{ex.headline}</div>}
                  </div>
                  {best && (
                    <span className="text-[10px] font-extrabold text-[#9ad163] bg-[#81b64c]/15 px-1.5 py-0.5 rounded">
                      Best
                    </span>
                  )}
                  {dubious && (
                    <span className="text-[10px] font-bold text-rose-300 bg-rose-500/10 px-1.5 py-0.5 rounded">
                      Dubious
                    </span>
                  )}
                  {myTurn && (
                    <span className="text-[10px] font-semibold shrink-0" style={{ color: v.color }}>
                      {v.text}
                    </span>
                  )}
                  <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
                </div>
                {ex.text && <p className="mt-1.5 text-[11px] text-zinc-400 leading-relaxed">{ex.text}</p>}
                {humanBy.get(k.uci) && (
                  <HumanBar m={humanBy.get(k.uci)!} color={color} />
                )}
                {info && (
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-zinc-400 bg-[#161512]/80 rounded-lg px-2.5 py-1.5 border border-white/[0.04]">
                    <span className="font-mono text-zinc-300">
                      W {info.wdl[0]}% · D {info.wdl[1]}% · B {info.wdl[2]}%
                    </span>
                    <span className="text-zinc-500">·</span>
                    <span className="font-semibold text-[#9ad163]">{info.style}</span>
                    <span className="text-zinc-500">·</span>
                    <span className="flex items-center gap-1 truncate">
                      <Users className="w-3 h-3 text-zinc-500 shrink-0" />
                      {info.famousPlayers.slice(0, 2).join(', ')}
                    </span>
                  </div>
                )}
                {!myTurn && (
                  <div className="mt-2 h-1 rounded-full bg-[#2b2a26] overflow-hidden" title="How much theory follows">
                    <div className="h-full bg-sky-400/60" style={{ width: `${Math.max(6, (k.size / maxSize) * 100)}%` }} />
                  </div>
                )}
                {myTurn && plan && (
                  <div className="mt-2 text-[11px] text-zinc-300">
                    <span className="text-zinc-500">Plan:</span> <span className="font-mono">{plan}</span>
                  </div>
                )}
                {myTurn && (
                  <div className="mt-2.5 flex gap-2" onClick={(e) => e.stopPropagation()}>
                    <Btn primary onClick={() => onLesson([...path, k.uci])}>
                      <GraduationCap className="w-3.5 h-3.5" /> Learn this
                    </Btn>
                    <Btn onClick={() => onQuiz([...path, k.uci])}>
                      <Puzzle className="w-3.5 h-3.5" /> Quiz me
                    </Btn>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {path.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1">
          <Btn onClick={() => onLesson(path)}>
            <GraduationCap className="w-3.5 h-3.5" /> Walk me through from here
          </Btn>
          <Btn onClick={() => onQuiz(path)}>
            <Puzzle className="w-3.5 h-3.5" /> Quiz me from here
          </Btn>
        </div>
      )}
    </Shell>
  );
};

// ─────────────────────────────── lesson ───────────────────────────────

const LessonPane: React.FC<{
  lesson: LessonState;
  color: Color;
  onExit: () => void;
  onQuiz: () => void;
  onPlay: () => void;
}> = ({ lesson, color, onExit, onQuiz, onPlay }) => {
  const { boardTheme } = useAppStore();
  const { steps } = lesson;
  const [mode, setMode] = useState<'watch' | 'test'>('watch');
  const [idx, setIdx] = useState(0);
  const [tries, setTries] = useState(0);
  const [stats, setStats] = useState({ right: 0, first: 0, total: steps.filter((s) => s.mine).length });
  const [note, setNote] = useState<{ tone: 'good' | 'bad' | 'info'; text: string } | null>(null);
  const [showHint, setShowHint] = useState(false);

  const done = idx >= steps.length;
  const loggedRef = useRef(false);
  useEffect(() => {
    if (done && !loggedRef.current) {
      loggedRef.current = true;
      void logDailyActivity(1);
    }
    if (!done) loggedRef.current = false;
  }, [done]);
  const guide = useMemo(() => findOpeningGuide(lesson.name), [lesson.name]);
  const cur = idx > 0 ? steps[idx - 1] : null;
  const next = steps[idx];
  const fen = cur ? cur.fenAfter : START_FEN;
  const last: [string, string] | null = cur ? [cur.uci.slice(0, 2), cur.uci.slice(2, 4)] : null;
  const awaiting = mode === 'test' && !done && !!next?.mine;

  // Test mode: the opponent's moves play themselves.
  useEffect(() => {
    if (mode !== 'test' || done || !next || next.mine) return;
    const t = setTimeout(() => {
      soundFX.playMove();
      setIdx((i) => i + 1);
      setNote({
        tone: 'info',
        text: `They played ${next.san}${next.name ? ` — ${next.name.n}` : ''}. ${next.text}`,
      });
    }, 650);
    return () => clearTimeout(t);
  }, [mode, idx, done, next]);

  const restart = (m: 'watch' | 'test') => {
    setMode(m);
    setIdx(0);
    setTries(0);
    setShowHint(false);
    setNote(null);
    setStats((s) => ({ ...s, right: 0, first: 0 }));
  };

  const handleMove = (from: string, to: string, promotion?: string) => {
    if (!awaiting || !next) return;
    const uci = `${from}${to}${promotion ?? ''}`;
    if (uci === next.uci) {
      const m = tryMoveUci(new Chess(next.fenBefore), uci);
      if (m) playMoveSound(m, m.san.includes('+'));
      setStats((s) => ({ ...s, right: s.right + 1, first: s.first + (tries === 0 ? 1 : 0) }));
      setNote({
        tone: 'good',
        text: `${next.san} — correct${next.name ? ` (${next.name.n})` : ''}. ${next.text}`,
      });
      setTries(0);
      setShowHint(false);
      setIdx((i) => i + 1);
      return;
    }
    const alt = next.alternatives.find((a) => a.uci === uci);
    setTries((t) => t + 1);
    if (alt && alt.delta >= -SOUND_TOLERANCE_CP) {
      setNote({
        tone: 'info',
        text: `${alt.san} is a good book move${alt.name ? ` (${alt.name})` : ''} too, but this lesson follows ${next.san}. Try ${next.san}.`,
      });
    } else {
      setNote({
        tone: 'bad',
        text: `Not the book move. Think about what is still to bring out${tries >= 1 ? ' — a hint is shown on the board' : ''}.`,
      });
    }
    if (tries >= 1) setShowHint(true);
  };

  const arrows: BoardArrow[] =
    awaiting && showHint && next
      ? [{ from: next.uci.slice(0, 2), to: next.uci.slice(2, 4), color: '#f59e0b', label: '!' }]
      : [];

  const myColorChecklist = developmentChecklist(fen, color);

  return (
    <Shell
      title={lesson.name}
      subtitle={`You play ${sideName(color)} · ${steps.length} moves`}
      onBack={onExit}
      board={
        <div className="space-y-2.5">
          <ChessBoardStage
            fen={fen}
            orientation={color === 'w' ? 'white' : 'black'}
            theme={boardTheme}
            interactive={awaiting}
            allowedColor={color}
            lastMove={last}
            onMove={handleMove}
            customArrows={arrows}
          />
          <div className="flex flex-wrap items-center gap-2">
            {mode === 'watch' ? (
              <>
                <Btn onClick={() => setIdx((i) => Math.max(0, i - 1))} disabled={idx === 0}>
                  <ArrowLeft className="w-3.5 h-3.5" /> Back
                </Btn>
                <Btn primary onClick={() => setIdx((i) => Math.min(steps.length, i + 1))} disabled={done}>
                  Next move <ChevronRight className="w-3.5 h-3.5" />
                </Btn>
              </>
            ) : (
              <Btn onClick={() => setShowHint(true)} disabled={!awaiting}>
                <Lightbulb className="w-3.5 h-3.5" /> Hint
              </Btn>
            )}
            <Btn onClick={() => restart(mode)}>
              <RotateCcw className="w-3.5 h-3.5" /> Restart
            </Btn>
          </div>
        </div>
      }
    >
      <div className="flex items-center gap-2">
        {(['watch', 'test'] as const).map((m) => (
          <button
            key={m}
            onClick={() => restart(m)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer flex items-center gap-1.5 ${
              mode === m ? 'bg-[#2c2a26] text-white ring-1 ring-white/15' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {m === 'watch' ? <Eye className="w-3.5 h-3.5 text-[#81b64c]" /> : <Target className="w-3.5 h-3.5 text-[#81b64c]" />}
            {m === 'watch' ? 'Watch & learn' : 'Test me'}
          </button>
        ))}
        {mode === 'test' && (
          <span className="ml-auto text-[11px] font-mono text-zinc-400">
            {stats.right}/{stats.total} correct
          </span>
        )}
      </div>

      {mode === 'watch' ? (
        <>
          {cur ? (
            <Card>
              <div className="flex items-center gap-2 mb-1">
                <span
                  className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded ${
                    cur.mine ? 'bg-[#81b64c]/20 text-[#9ad163]' : 'bg-sky-500/15 text-sky-300'
                  }`}
                >
                  {cur.mine ? 'You' : 'Opponent'}
                </span>
                <span className="font-mono font-extrabold text-sm text-white">
                  {Math.ceil(cur.ply / 2)}.{cur.color === 'b' ? '..' : ''}
                  {cur.san}
                </span>
                {cur.headline && <span className="text-[11px] text-zinc-400">· {cur.headline}</span>}
              </div>
              {cur.name && <div className="text-[11px] font-bold text-[#9ad163] mb-1">{cur.name.n}</div>}
              <p className="text-zinc-300">{cur.text}</p>
              {cur.alternatives.length > 0 && (
                <div className="mt-2.5 pt-2.5 border-t border-white/[0.06]">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
                    {cur.mine ? 'Other moves you could have chosen' : 'Other things they could have played'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {cur.alternatives.map((a) => (
                      <span
                        key={a.uci}
                        title={a.name ?? ''}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-mono border ${
                          a.delta < -SOUND_TOLERANCE_CP
                            ? 'border-rose-500/20 text-rose-300/80'
                            : 'border-white/[0.08] text-zinc-300'
                        }`}
                      >
                        {a.san}
                        {a.name ? ` · ${a.name.split(':').pop()?.trim()}` : ''}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          ) : (
            <Card tone="info">
              Press <b>Next move</b> to walk through {lesson.name} from the first move. Every move comes with the reason
              behind it.
            </Card>
          )}
          {!done && next && (
            <Card>
              <span className="text-zinc-400">Coming up: </span>
              {next.mine ? 'your move' : 'their reply'}. {next.mine && 'Before you press next, think: what would you bring out?'}
            </Card>
          )}
        </>
      ) : (
        <>
          {awaiting && next && (
            <Card tone="info">
              <b>Your move.</b> {cur ? 'What do you bring out in reply?' : 'Make your first move.'}
            </Card>
          )}
          {note && <Card tone={note.tone}>{note.text}</Card>}
        </>
      )}

      <Checklist items={myColorChecklist} title={mode === 'test' ? 'Your checklist' : 'Your development'} />

      {guide && (
        <Card>
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-400 mb-1">
            Opening Plan & Traps
          </div>
          <p className="text-zinc-200">{guide.plan}</p>
          <p className="mt-1 text-zinc-400">
            <strong className="text-zinc-300">Watch out:</strong> {guide.watchOut}
          </p>
        </Card>
      )}

      {done && (
        <Card tone="good">
          <div className="text-sm font-extrabold text-white mb-1">Lesson complete</div>
          {mode === 'test' ? (
            <p>
              You found {stats.first} of {stats.total} of your moves first try. Run it again until it is automatic, then
              try the quiz — it shows positions from this opening in a different move order.
            </p>
          ) : (
            <p>Now try Test me, where you play your side from memory, or take the quiz.</p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {mode === 'watch' && (
              <Btn primary onClick={() => restart('test')}>
                <Target className="w-3.5 h-3.5" /> Test me
              </Btn>
            )}
            <Btn primary={mode === 'test'} onClick={onQuiz}>
              <Puzzle className="w-3.5 h-3.5" /> Quiz me
            </Btn>
            <Btn onClick={onPlay}>
              <Swords className="w-3.5 h-3.5" /> Play a full game
            </Btn>
          </div>
        </Card>
      )}

      <div>
        <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">The line</div>
        <div className="flex flex-wrap gap-x-1 gap-y-1">
          {steps.map((s, i) => {
            const hidden = mode === 'test' && s.mine && i >= idx;
            return (
              <button
                key={i}
                disabled={mode === 'test'}
                onClick={() => setIdx(i + 1)}
                className={`px-1.5 py-0.5 rounded text-[11px] font-mono cursor-pointer disabled:cursor-default ${
                  i === idx - 1 ? 'bg-[#81b64c] text-[#161512] font-bold' : 'text-zinc-300 hover:bg-[#2a2925]'
                } ${i >= idx && mode === 'test' ? 'opacity-50' : ''}`}
              >
                {s.color === 'w' && <span className="text-zinc-500 mr-0.5">{Math.ceil(s.ply / 2)}.</span>}
                {hidden ? '?' : s.san}
              </button>
            );
          })}
        </div>
      </div>
    </Shell>
  );
};

// ─────────────────────────────── quiz ───────────────────────────────

type Confidence = 'guessing' | 'likely' | 'certain';

const CONFIDENCE_OPTIONS: { value: Confidence; label: string }[] = [
  { value: 'guessing', label: 'Guessing' },
  { value: 'likely', label: 'Likely' },
  { value: 'certain', label: 'Certain' },
];

const QuizPane: React.FC<{
  tree: OpeningTree;
  base: string[];
  color: Color;
  onExit: () => void;
}> = ({ tree, base, color, onExit }) => {
  const { boardTheme } = useAppStore();
  const sessionLength = 10;
  const [q, setQ] = useState<Question | null>(null);
  const [answer, setAnswer] = useState<{ uci: string; ok: boolean; text: string } | null>(null);
  const [score, setScore] = useState({ right: 0, total: 0, streak: 0 });
  const [askConfidence, setAskConfidence] = useState(false);
  const [confidence, setConfidence] = useState<Confidence | null>(null);
  const [checkingEngine, setCheckingEngine] = useState(false);
  const [confidenceStats, setConfidenceStats] = useState<Record<Confidence, { right: number; total: number }>>({
    guessing: { right: 0, total: 0 },
    likely: { right: 0, total: 0 },
    certain: { right: 0, total: 0 },
  });
  const [asked, setAsked] = useState(0);
  const [missed, setMissed] = useState<Question[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [reviewQueue, setReviewQueue] = useState<Question[]>([]);
  const [finished, setFinished] = useState(false);
  const [empty, setEmpty] = useState(false);

  const nextQuestion = useCallback(() => {
    const nq = makeQuestion(tree, base, color, q?.fen);
    if (!nq) setEmpty(true);
    setQ(nq);
    if (nq) setAsked((n) => n + 1);
    setAnswer(null);
    setConfidence(null);
  }, [tree, base, color, q?.fen]);

  const advance = () => {
    if (reviewing) {
      const next = reviewQueue[0];
      if (next) {
        setQ(next);
        setReviewQueue((items) => items.slice(1));
        setAnswer(null);
        setConfidence(null);
      } else {
        setQ(null);
        setFinished(true);
      }
      return;
    }
    if (asked >= sessionLength) {
      setQ(null);
      setFinished(true);
      void logDailyActivity(1);
      return;
    }
    nextQuestion();
  };

  useEffect(() => {
    nextQuestion();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleMove = async (from: string, to: string, promotion?: string) => {
    if (!q || answer || checkingEngine) return;
    if (askConfidence && !confidence) return;
    const uci = `${from}${to}${promotion ?? ''}`;
    const ch = new Chess(q.fen);
    const m = tryMoveUci(ch, uci);
    if (!m) return;
    playMoveSound(m, m.san.includes('+'));
    const hit = q.accepted.find((a) => a.uci === uci);
    const names = q.accepted.map((a) => a.san).join(', ');
    let passed = Boolean(hit);

    if (hit) {
      const own = explainBookMove(q.fen, uci);
      soundFX.playSuccess();
      setAnswer({
        uci,
        ok: true,
        text: `${hit.san} is right${hit.name ? ` — ${hit.name}` : ''}. ${own.text}${
          q.accepted.length > 1 ? ` (Good book moves here: ${names}.)` : ''
        }`,
      });
      if (reviewing) setMissed((items) => items.filter((item) => item.fen !== q.fen));
    } else {
      // Fallback: check with Stockfish 19 so sound non-book moves aren't unfairly penalized!
      setCheckingEngine(true);
      let engineSound = false;
      try {
        const [pre, post] = await Promise.all([
          stockfishEngine.analyze({ fen: q.fen, depth: 10, multipv: 1 }),
          stockfishEngine.analyze({ fen: ch.fen(), depth: 10, multipv: 1 }),
        ]);
        const s1 = pre.lines[0]?.score;
        const s2 = post.lines[0]?.score;
        if (s1 && s2) {
          const drop = evalToPlayerWinPercent(s1, color) - evalToPlayerWinPercent(s2, color);
          if (drop <= 3.5) engineSound = true;
        }
      } finally {
        setCheckingEngine(false);
      }

      if (engineSound) {
        passed = true;
        soundFX.playSuccess();
        setAnswer({
          uci,
          ok: true,
          text: `${m.san} is completely sound according to Stockfish 19! The main book move here is ${q.best.san}${
            q.best.name ? ` (${q.best.name})` : ''
          }.`,
        });
        if (reviewing) setMissed((items) => items.filter((item) => item.fen !== q.fen));
      } else {
        soundFX.playError();
        setAnswer({
          uci,
          ok: false,
          text: `${m.san} isn’t ideal here. The best book reply is ${q.best.san}${
            q.best.name ? ` (${q.best.name})` : ''
          }. ${q.why.text}`,
        });
      }
    }
    if (!reviewing) {
      if (askConfidence && confidence) {
        setConfidenceStats((stats) => ({
          ...stats,
          [confidence]: {
            right: stats[confidence].right + (passed ? 1 : 0),
            total: stats[confidence].total + 1,
          },
        }));
      }
      if (!passed) setMissed((items) => (items.some((item) => item.fen === q.fen) ? items : [...items, q]));
      setScore((s) => ({
        right: s.right + (passed ? 1 : 0),
        total: s.total + 1,
        streak: passed ? s.streak + 1 : 0,
      }));
    }
  };

  const arrows: BoardArrow[] =
    answer && q
      ? [
          {
            from: q.best.uci.slice(0, 2),
            to: q.best.uci.slice(2, 4),
            color: answer.ok ? '#81b64c' : '#f59e0b',
          },
        ]
      : [];

  if (empty && !q) {
    return (
      <Shell
        title="Spot the move"
        onBack={onExit}
        board={<div />}
      >
        <Card>There are no quiz positions below that opening. Go back and choose a bigger one.</Card>
      </Shell>
    );
  }

  if (finished) {
    const accuracy = score.total > 0 ? Math.round((score.right / score.total) * 100) : 0;
    return (
      <Shell
        title={reviewing ? 'Missed-move review' : 'Quiz complete'}
        onBack={onExit}
        board={
          <Card tone={missed.length > 0 ? 'info' : 'good'}>
            <div className="text-sm font-extrabold text-white mb-1">
              {reviewing ? 'Review finished' : `${score.right} of ${score.total} correct · ${accuracy}%`}
            </div>
            <p>
              {missed.length > 0
                ? `${missed.length} position${missed.length === 1 ? '' : 's'} still to review. Try them again after studying the explanations.`
                : 'No missed positions. Nice work.'}
            </p>
          </Card>
        }
      >
        {!reviewing && (
          <Card>
            <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2">Confidence check</div>
            <div className="flex flex-wrap gap-2">
              {CONFIDENCE_OPTIONS.map(({ value, label }) => {
                const result = confidenceStats[value];
                const pct = result.total > 0 ? `${Math.round((result.right / result.total) * 100)}%` : '—';
                return (
                  <span key={value} className="px-2.5 py-1.5 rounded-lg bg-[#262522] text-[11px] text-zinc-300">
                    {label}: <b className="text-white">{pct}</b> ({result.right}/{result.total})
                  </span>
                );
              })}
            </div>
          </Card>
        )}
        {missed.length > 0 && (
          <div className="space-y-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Missed positions</div>
            {missed.map((item) => (
              <Card key={item.fen}>
                <div>
                  They played <span className="font-mono font-bold">{item.theirSan}</span> — best reply{' '}
                  <span className="font-mono font-bold text-[#9ad163]">{item.best.san}</span>
                </div>
                <p className="mt-1 text-zinc-400">{item.why.text}</p>
              </Card>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {missed.length > 0 && (
            <Btn
              primary
              onClick={() => {
                const queue = [...missed];
                setReviewing(true);
                setReviewQueue(queue.slice(1));
                setQ(queue[0]);
                setConfidence(null);
                setFinished(false);
              }}
            >
              <Target className="w-3.5 h-3.5" /> Retry missed positions
            </Btn>
          )}
          <Btn onClick={onExit}>Done</Btn>
        </div>
      </Shell>
    );
  }

  return (
    <Shell
      title="Spot the move"
      subtitle={
        reviewing
          ? `Retrying missed positions · ${reviewQueue.length + (q && !answer ? 1 : 0)} left`
          : `You play ${sideName(color)} · question ${asked} of ${sessionLength}`
      }
      onBack={onExit}
      board={
        <div className="space-y-2.5">
          {q && (
            <ChessBoardStage
              fen={q.fen}
              orientation={color === 'w' ? 'white' : 'black'}
              theme={boardTheme}
              allowedColor={color}
              lastMove={q.lastMove}
              onMove={handleMove}
              customArrows={arrows}
              interactive={!answer && !checkingEngine && (!askConfidence || confidence !== null)}
            />
          )}
        </div>
      }
    >
      <div className="flex items-center gap-4 text-xs">
        <span className="font-mono text-zinc-300">
          {score.right}/{score.total} right
        </span>
        {!reviewing && <span className="font-mono text-amber-300">Streak {score.streak}</span>}
        <button
          onClick={() => {
            setAskConfidence((v) => !v);
            setConfidence(null);
          }}
          className={`ml-auto px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer ${
            askConfidence ? 'bg-sky-500/20 text-sky-300' : 'bg-[#262522] text-zinc-400 hover:text-zinc-200'
          }`}
          title="Optionally rate your confidence before each move"
        >
          Confidence check: {askConfidence ? 'ON' : 'OFF'}
        </button>
      </div>

      {q && (
        <Card tone="info">
          <div className="text-sm font-extrabold text-white mb-0.5">
            They played <span className="font-mono">{q.theirSan}</span>
          </div>
          {q.theirName && <div className="text-[11px] text-sky-200/80">{q.theirName}</div>}
          <p className="mt-1">
            {checkingEngine
              ? 'Checking move with Stockfish 19…'
              : answer
              ? ''
              : !askConfidence || confidence
                ? 'Find a good reply — drag a piece on the board.'
                : 'Rate your confidence before choosing a move.'}
          </p>
        </Card>
      )}

      {q && !answer && askConfidence && (
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">
            How sure are you?
          </div>
          <div className="flex flex-wrap gap-2">
            {CONFIDENCE_OPTIONS.map(({ value, label }) => (
              <button
                key={value}
                onClick={() => setConfidence(value)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  confidence === value
                    ? 'bg-[#81b64c] text-[#161512]'
                    : 'bg-[#262522] text-zinc-300 hover:bg-[#33312d]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {q && <Checklist items={q.checklist} />}

      {answer && (
        <>
          <Card tone={answer.ok ? 'good' : 'bad'}>
            <div className="flex items-center gap-1.5 font-extrabold text-sm text-white mb-1">
              {answer.ok ? <Check className="w-4 h-4" /> : <X className="w-4 h-4" />}
              {answer.ok ? 'Correct' : 'Not quite'}
            </div>
            {answer.text}
          </Card>
          <div className="flex gap-2">
            <Btn primary onClick={advance}>
              {reviewing ? (reviewQueue.length > 0 ? 'Next missed position' : 'Finish review') : asked >= sessionLength ? 'See results' : 'Next puzzle'}
              <ChevronRight className="w-3.5 h-3.5" />
            </Btn>
            <Btn onClick={onExit}>Done</Btn>
          </div>
        </>
      )}
      {!answer && q && (
        <div className="flex gap-2">
          <Btn onClick={advance}>{reviewing ? 'Skip position' : 'Skip'}</Btn>
        </div>
      )}
    </Shell>
  );
};

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  Flame,
  GitBranch,
  History,
  Lightbulb,
  ListChecks,
  RotateCcw,
  Shuffle,
  Swords,
  Target,
  X,
} from 'lucide-react';
import type { Color, ReplyDeckRef } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { ConsequenceList } from '../../components/training/ConsequenceList';
import type { MoveToExplain } from '../../analysis/consequences';
import { describeRefutation } from '../../analysis/mistakeCoach';
import { playMoveSound, tryMoveUci } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { stockfishEngine } from '../../engine/stockfishController';
import { logDailyActivity } from '../../db/database';
import type { OpeningTree } from '../../data/openingTree';
import { sideName, type VariationDeck } from './learn';
import { initReplyStore } from './replyStore';
import { ideasFor } from './openingIdeas';
import { bestReply, chooseOpponentMove, gradeMove, GRADE_TONE } from './offBook';
import { cheatSheetText, downloadCheatSheet } from './cheatSheet';
import { IdeasPane } from './IdeasPane';
import { MyGamesPane } from './MyGamesPane';
import { ReplyQuizPane } from './ReplyQuizPane';
import {
  buildRepertoire,
  cardStatus,
  collectCards,
  findRepNode,
  loadCardProgress,
  loadChoices,
  moveLabel,
  pickOpponentEdge,
  recordCardResult,
  repertoireStats,
  saveChoice,
  scheduleCards,
  type CardRecord,
  type RepEdge,
  type RepNode,
} from './replyTrainer';

export type ReplyTab = 'map' | 'drill' | 'quiz' | 'games' | 'ideas';

interface Props {
  tree: OpeningTree;
  deck: VariationDeck;
  initialTab?: ReplyTab;
  onExit?: () => void;
  onPlayFullGame: () => void;
  /** Inside the opening page: no own header or tab bar; the page controls the tab. */
  embedded?: boolean;
  tab?: ReplyTab;
  onTabChange?: (t: ReplyTab) => void;
}

const PIECE_WORD: Record<string, string> = { N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king', O: 'king (castle)' };

const shortName = (name: string | null) => (name ? (name.includes(':') ? name.split(':').slice(1).join(':').trim() : name) : null);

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

function lineText(ucis: string[]): string {
  const ch = new Chess();
  const out: string[] = [];
  ucis.forEach((u, i) => {
    const m = tryMoveUci(ch, u);
    if (m) out.push(m.color === 'w' ? `${Math.floor(i / 2) + 1}.${m.san}` : i === 0 ? `1...${m.san}` : m.san);
  });
  return out.join(' ');
}

type Tab = ReplyTab;
type StartMode = 'book' | 'offbook';

const TABS: { id: Tab; label: string; Icon: React.FC<{ className?: string }> }[] = [
  { id: 'map', label: 'Reply map', Icon: GitBranch },
  { id: 'drill', label: 'Surprise drill', Icon: Shuffle },
  { id: 'quiz', label: 'Quiz', Icon: ListChecks },
  { id: 'games', label: 'My games', Icon: History },
  { id: 'ideas', label: 'Ideas', Icon: Lightbulb },
];

/** Loads saved progress from the database first, then renders the trainer. */
export const ReplyTrainerPane: React.FC<Props> = (props) => {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void initReplyStore().finally(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  if (!ready) {
    return (
      <div className="h-full flex items-center justify-center bg-[#161512]">
        <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
      </div>
    );
  }
  return <ReplyTrainerInner {...props} />;
};

const ReplyTrainerInner: React.FC<Props> = ({
  tree,
  deck,
  initialTab = 'map',
  onExit,
  onPlayFullGame,
  embedded = false,
  tab: controlledTab,
  onTabChange,
}) => {
  const color = deck.color;
  const [localTab, setLocalTab] = useState<Tab>(initialTab);
  const tab = controlledTab ?? localTab;
  const setTab = useCallback(
    (t: Tab) => {
      setLocalTab(t);
      onTabChange?.(t);
    },
    [onTabChange]
  );
  const [choices, setChoices] = useState<Record<string, string>>(loadChoices);
  const [progress, setProgress] = useState<Record<string, CardRecord>>(loadCardProgress);
  const [focus, setFocus] = useState<{ ucis: string[] | null; mode: StartMode }>({ ucis: null, mode: 'book' });
  const [drillNonce, setDrillNonce] = useState(0);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');

  const copyCheatSheet = useCallback(async (text: string) => {
    setCopyError('');
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (!ok) throw new Error('Copy blocked');
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopyError('Could not copy to clipboard. Use Download cheat sheet instead.');
    }
  }, []);

  const root = useMemo(() => buildRepertoire(tree, deck.baseUcis, color, choices), [tree, deck.baseUcis, color, choices]);
  const cards = useMemo(() => (root ? collectCards(root) : []), [root]);
  const stats = useMemo(() => repertoireStats(cards, progress), [cards, progress]);
  const ideas = useMemo(() => ideasFor(deck.name, color, deck.plan, deck.watchOut), [deck.name, color, deck.plan, deck.watchOut]);
  const deckRef = useMemo<ReplyDeckRef>(() => ({ name: deck.name, ucis: deck.baseUcis, color }), [deck.name, deck.baseUcis, color]);

  const choose = useCallback(
    (node: RepNode, uci: string | null) => setChoices(saveChoice(color, node.fen, uci)),
    [color]
  );

  const startDrill = useCallback((ucis: string[] | null, mode: StartMode = 'book') => {
    setFocus({ ucis, mode });
    setDrillNonce((n) => n + 1);
    setTab('drill');
  }, [setTab]);

  const sheetInput = root
    ? { name: deck.name, color, plan: deck.plan, watchOut: deck.watchOut, ideas, root }
    : null;

  return (
    <div className="h-full overflow-y-auto bg-[#161512] text-[#e8e6e1]">
      <div className="max-w-6xl mx-auto p-4 lg:p-6">
        {!embedded && (
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <button
            onClick={onExit}
            className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Deck
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-extrabold text-white truncate">{deck.name} · Reply Trainer</h2>
            <p className="text-xs text-zinc-400 truncate">
              You play {sideName(color)} · {cards.length} positions to know · what to play against <em>every</em> common reply
            </p>
          </div>
          {sheetInput && (
            <div className="flex gap-1.5">
              <button
                onClick={() => downloadCheatSheet(sheetInput)}
                title="Download a one-page, print-ready cheat sheet"
                className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Cheat sheet
              </button>
              <button
                onClick={() => void copyCheatSheet(cheatSheetText(sheetInput))}
                className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : 'Copy text'}
              </button>
            </div>
          )}
        </div>
        )}
        {embedded && sheetInput && tab === 'map' && (
          <div className="flex flex-wrap justify-end gap-1.5 mb-3">
            <button
              onClick={() => downloadCheatSheet(sheetInput)}
              title="Download a one-page, print-ready cheat sheet"
              className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Download cheat sheet
            </button>
            <button
              onClick={() => void copyCheatSheet(cheatSheetText(sheetInput))}
              className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : 'Copy as text'}
            </button>
          </div>
        )}
        {copyError && <p className="text-xs text-rose-400 mb-3">{copyError}</p>}

        {!embedded && (
        <div className="flex flex-wrap rounded-xl bg-[#1e1d1a] border border-white/[0.08] p-0.5 text-xs font-bold mb-4 w-fit max-w-full">
          {TABS.map(({ id, label, Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer ${
                tab === id ? 'bg-[#81b64c] text-[#161512]' : 'text-zinc-300 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>
        )}

        {!root || cards.length === 0 ? (
          <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-6 text-sm text-zinc-300">
            The opening book has no replies from this position, so there is nothing to build a reply map from yet.
          </div>
        ) : tab === 'map' ? (
          <ReplyMap
            root={root}
            deck={deck}
            stats={stats}
            progress={progress}
            onChoose={choose}
            onDrill={(ucis) => startDrill(ucis)}
          />
        ) : tab === 'drill' ? (
          <ReplyDrill
            key={drillNonce}
            root={root}
            color={color}
            deckRef={deckRef}
            startUcis={focus.ucis}
            startMode={focus.mode}
            stats={stats}
            progress={progress}
            onProgress={setProgress}
            onShowMap={() => setTab('map')}
            onPlayFullGame={onPlayFullGame}
            onResetFocus={() => startDrill(null)}
          />
        ) : tab === 'quiz' ? (
          <ReplyQuizPane tree={tree} root={root} cards={cards} ideas={ideas} color={color} />
        ) : tab === 'games' ? (
          <MyGamesPane
            root={root}
            deck={deck}
            onPractise={(ucis) => startDrill(ucis)}
            onSchedule={(ids) => setProgress(scheduleCards(ids, deckRef))}
            onOffBook={(ucis) => startDrill(ucis, 'offbook')}
          />
        ) : (
          <IdeasPane ideas={ideas} onQuiz={() => setTab('quiz')} />
        )}
      </div>
    </div>
  );
};

// ─────────────────────────────── Reply Map (cheat sheet) ───────────────────────────────

/** Plain-language frequency instead of percentages. */
function freqLabel(share: number, sound: boolean): { text: string; cls: string } {
  if (!sound || share < 0.15) return { text: 'Rare', cls: 'bg-zinc-500/20 text-zinc-300' };
  if (share < 0.45) return { text: 'Common', cls: 'bg-sky-500/15 text-sky-300' };
  return { text: 'Very common', cls: 'bg-[#81b64c]/20 text-[#9ad163]' };
}

const STATUS_TEXT: Record<string, { text: string; cls: string }> = {
  new: { text: 'Not practised yet', cls: 'bg-[#2a2925] text-zinc-400' },
  due: { text: 'Time to review', cls: 'bg-amber-500/15 text-amber-300' },
  learning: { text: 'Learning', cls: 'bg-sky-500/15 text-sky-300' },
  solid: { text: 'You know this', cls: 'bg-[#81b64c]/20 text-[#9ad163]' },
};

const StatPills: React.FC<{ stats: ReturnType<typeof repertoireStats> }> = ({ stats }) => (
  <div className="flex flex-wrap gap-1.5 text-[11px] font-extrabold">
    <span className="px-2 py-0.5 rounded-full bg-[#2a2925] text-zinc-300">{stats.fresh} to learn</span>
    <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300">{stats.due} to review</span>
    <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300">{stats.learning} learning</span>
    <span className="px-2 py-0.5 rounded-full bg-[#81b64c]/20 text-[#9ad163]">{stats.solid} known</span>
  </div>
);

const Step: React.FC<{ n: number; title: string; children: React.ReactNode }> = ({ n, title, children }) => (
  <div className="flex gap-2.5">
    <span className="w-6 h-6 rounded-full bg-[#81b64c]/20 text-[#9ad163] text-xs font-extrabold flex items-center justify-center shrink-0">
      {n}
    </span>
    <div className="min-w-0">
      <div className="text-xs font-extrabold text-white">{title}</div>
      <div className="text-xs text-zinc-400 leading-relaxed">{children}</div>
    </div>
  </div>
);

/** One rule: "If they play X, you play Y", with a board that shows the move. */
const RuleCard: React.FC<{
  color: Color;
  their: RepEdge | null;
  parent: RepNode | null;
  mine: RepNode;
  progress: Record<string, CardRecord>;
  level: number;
  onChoose: (node: RepNode, uci: string | null) => void;
  onDrill: (ucis: string[] | null) => void;
}> = ({ color, their, parent, mine, progress, level, onChoose, onDrill }) => {
  const { boardTheme } = useAppStore();
  const [more, setMore] = useState(false);
  const answer = mine.edges[0];
  if (!answer) return null;
  const status = STATUS_TEXT[cardStatus(progress[mine.key])];
  const freq = their ? freqLabel(their.share, their.sound) : null;
  const next = answer.child && answer.child.edges.length > 0 ? answer.child : null;
  const last: [string, string] | null = their ? [their.uci.slice(0, 2), their.uci.slice(2, 4)] : null;
  const theirName = their ? shortName(their.name) : null;
  const myName = shortName(answer.name);

  return (
    <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-3.5 space-y-3">
      <div className="flex flex-col sm:flex-row gap-3.5">
        <div className="w-full sm:w-44 shrink-0 mx-auto sm:mx-0 max-w-[220px]">
          <ChessBoardStage
            fen={mine.fen}
            orientation={color === 'w' ? 'white' : 'black'}
            theme={boardTheme}
            interactive={false}
            lastMove={last}
            customArrows={[{ from: answer.uci.slice(0, 2), to: answer.uci.slice(2, 4), color: '#81b64c' }]}
          />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {their ? (
              <>
                <span className="text-xs text-zinc-400">If they play</span>
                <span className="px-2 py-0.5 rounded-lg bg-[#2c2a26] text-sm font-extrabold text-white">
                  {moveLabel(parent?.ucis ?? [], their.san)}
                </span>
                {freq && <span className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold ${freq.cls}`}>{freq.text}</span>}
              </>
            ) : (
              <span className="text-xs text-zinc-400">Your first move</span>
            )}
            <span className={`ml-auto px-2 py-0.5 rounded-full text-[11px] font-extrabold ${status.cls}`}>{status.text}</span>
          </div>
          {theirName && <div className="text-xs text-zinc-500 -mt-1">This is called the {theirName}.</div>}

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-zinc-400">You play</span>
            <span className="px-2.5 py-1 rounded-lg bg-[#81b64c] text-[#161512] text-base font-extrabold">
              {moveLabel(mine.ucis, answer.san)}
            </span>
            {answer.headline && <span className="text-xs font-bold text-[#9ad163]">{answer.headline}</span>}
          </div>
          {myName && <div className="text-xs text-zinc-500 -mt-1">{myName}</div>}

          <p className="text-xs text-zinc-200 leading-relaxed">
            <strong className="text-white">Why: </strong>
            {answer.text || 'This is the book move here. It keeps your pieces developing and the centre under control.'}
          </p>

          {mine.alternatives.length > 0 && (
            <div className="rounded-xl bg-sky-500/[0.07] border border-sky-500/20 p-2.5 space-y-2">
              <div className="text-xs font-extrabold text-sky-200">You have a choice here</div>
              {mine.choiceNote && <p className="text-xs text-sky-100/90 leading-relaxed">{mine.choiceNote}</p>}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-2 py-1 rounded-lg bg-[#81b64c]/25 border border-[#81b64c]/50 text-xs font-extrabold text-[#9ad163] flex items-center gap-1">
                  <Check className="w-3 h-3" /> {answer.san} (current)
                </span>
                {mine.alternatives.map((a) => (
                  <button
                    key={a.uci}
                    onClick={() => onChoose(mine, a.uci)}
                    className="px-2 py-1 rounded-lg bg-[#262522] hover:bg-[#33312d] border border-white/10 text-xs font-bold text-zinc-100 cursor-pointer"
                  >
                    Use {a.san} instead
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-0.5">
            <button
              onClick={() => onDrill(mine.ucis)}
              className="px-3 py-1.5 rounded-lg bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <Target className="w-3.5 h-3.5" /> Practise this
            </button>
            {next && (
              <button
                onClick={() => setMore((v) => !v)}
                className="px-3 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-bold text-zinc-100 flex items-center gap-1.5 cursor-pointer"
              >
                {more ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                {more ? 'Hide what comes next' : `What comes next (${next.edges.length} ${next.edges.length === 1 ? 'reply' : 'replies'})`}
              </button>
            )}
          </div>
        </div>
      </div>

      {more && next && (
        <div className="ml-2 pl-3 border-l-2 border-[#81b64c]/30 space-y-3">
          <div className="text-xs text-zinc-500">After {moveLabel(mine.ucis, answer.san)}, the opponent can play:</div>
          {next.edges.map((e) =>
            e.child && e.child.mine && e.child.edges.length > 0 ? (
              <RuleCard
                key={e.uci}
                color={color}
                their={e}
                parent={next}
                mine={e.child}
                progress={progress}
                level={level + 1}
                onChoose={onChoose}
                onDrill={onDrill}
              />
            ) : null
          )}
        </div>
      )}
    </div>
  );
};

const ReplyMap: React.FC<{
  root: RepNode;
  deck: VariationDeck;
  stats: ReturnType<typeof repertoireStats>;
  progress: Record<string, CardRecord>;
  onChoose: (node: RepNode, uci: string | null) => void;
  onDrill: (ucis: string[] | null) => void;
}> = ({ root, deck, stats, progress, onChoose, onDrill }) => {
  const color = deck.color;
  const rules: React.ReactNode[] = root.mine
    ? [
        <RuleCard
          key="first"
          color={color}
          their={null}
          parent={null}
          mine={root}
          progress={progress}
          level={0}
          onChoose={onChoose}
          onDrill={onDrill}
        />,
      ]
    : root.edges.flatMap((e) =>
        e.child && e.child.mine && e.child.edges.length > 0
          ? [
              <RuleCard
                key={e.uci}
                color={color}
                their={e}
                parent={root}
                mine={e.child}
                progress={progress}
                level={0}
                onChoose={onChoose}
                onDrill={onDrill}
              />,
            ]
          : []
      );

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-extrabold text-white">How to learn {deck.name}</div>
          <StatPills stats={stats} />
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <Step n={1} title="Read the rules below">
            Each card says: <em>if they play this, you play that</em>, and why. The green arrow on the board is your move.
          </Step>
          <Step n={2} title="Open &quot;What comes next&quot;">
            Go deeper one move at a time. You don't need to learn it all at once. Start with the "Very common" cards.
          </Step>
          <Step n={3} title="Practise">
            Press <strong className="text-[#9ad163]">Practise this</strong> on a card, or start the random drill to test yourself.
          </Step>
        </div>
        <div className="grid sm:grid-cols-2 gap-3 text-xs leading-relaxed">
          <p className="rounded-xl bg-[#161512] p-3 text-zinc-300">
            <strong className="text-sky-300">Your plan: </strong>
            {deck.plan}
          </p>
          <p className="rounded-xl bg-[#161512] p-3 text-zinc-300">
            <strong className="text-amber-300">Careful: </strong>
            {deck.watchOut}
          </p>
        </div>
        <button
          onClick={() => onDrill(null)}
          className="px-4 py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-sm font-extrabold flex items-center gap-2 cursor-pointer"
        >
          <Shuffle className="w-4 h-4" /> Test me: random replies
        </button>
      </div>

      <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">
        {root.mine ? 'Your first move' : `After ${lineText(root.ucis) || 'the start'}, the opponent can play…`}
      </div>
      {rules}

      <div className="rounded-xl bg-[#1e1d1a] border border-white/[0.07] p-3 text-xs text-zinc-400 leading-relaxed">
        <strong className="text-zinc-200">Opponent plays something not shown here?</strong> It is outside the opening book. Keep to your
        plan above (develop your pieces, fight for the centre, castle), then try it in a full game against the bot.
      </div>
    </div>
  );
};

// ─────────────────────────────── Surprise Drill ───────────────────────────────

type Phase = 'opp' | 'you' | 'done' | 'think' | 'free';

interface FacedReply {
  label: string;
  name: string | null;
  answer: string;
  firstTry: boolean;
}

interface TheirTag {
  label: string;
  name: string | null;
  share: number;
  sound: boolean;
  off?: boolean;
}

const ReplyDrill: React.FC<{
  root: RepNode;
  color: Color;
  deckRef: ReplyDeckRef;
  startUcis: string[] | null;
  startMode: StartMode;
  stats: ReturnType<typeof repertoireStats>;
  progress: Record<string, CardRecord>;
  onProgress: (p: Record<string, CardRecord>) => void;
  onShowMap: () => void;
  onPlayFullGame: () => void;
  onResetFocus: () => void;
}> = ({ root, color, deckRef, startUcis, startMode, stats, progress, onProgress, onShowMap, onPlayFullGame, onResetFocus }) => {
  const { boardTheme } = useAppStore();
  const opponent: Color = color === 'w' ? 'b' : 'w';
  const offStart = useMemo(
    () => (startMode === 'offbook' && startUcis ? replay(startUcis) : null),
    [startMode, startUcis]
  );
  const start = useMemo(() => (startUcis && !offStart ? findRepNode(root, startUcis) ?? root : root), [root, startUcis, offStart]);

  const initialPhase = (): Phase => {
    if (offStart) return new Chess(offStart.fen).turn() === color ? 'free' : 'think';
    return start.mine ? 'you' : 'opp';
  };

  const [cur, setCur] = useState<RepNode>(start);
  const [fen, setFen] = useState(offStart ? offStart.fen : start.fen);
  const [last, setLast] = useState<[string, string] | null>(() => (offStart ? offStart.last : replay(start.ucis).last));
  const [phase, setPhase] = useState<Phase>(initialPhase);
  const [theirTag, setTheirTag] = useState<TheirTag | null>(null);
  const [missed, setMissed] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [textHint, setTextHint] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: 'info' | 'good' | 'bad';
    headline: string;
    text: string;
    move?: MoveToExplain;
  }>(
    offStart
      ? {
          tone: 'info',
          headline: 'Off-book practice',
          text: 'There is no book answer here. Play the best move you can; Stockfish grades each move and explains a better one.',
        }
      : {
          tone: 'info',
          headline: 'Surprise drill',
          text: 'The opponent will pick any common reply at random. Answer from memory.',
        }
  );
  const [streak, setStreak] = useState(0);
  const [faced, setFaced] = useState<FacedReply[]>([]);
  const [lineSoFar, setLineSoFar] = useState<string[]>(offStart ? startUcis ?? [] : start.ucis);
  const [surprises, setSurprises] = useState(true);
  const [blind, setBlind] = useState(false);
  const [peek, setPeek] = useState(false);
  const [blindText, setBlindText] = useState('');
  const [blindError, setBlindError] = useState('');
  const [busy, setBusy] = useState(false);
  const [freeStats, setFreeStats] = useState({ mine: 0, good: 0 });
  const [freeHint, setFreeHint] = useState<{ from: string; to: string } | null>(null);
  const avoidRef = useRef<string[]>([]);
  const drillTokenRef = useRef(0);
  const replyTimerRef = useRef<number | null>(null);

  const clearReplyTimer = useCallback(() => {
    if (replyTimerRef.current !== null) {
      window.clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      drillTokenRef.current += 1;
      clearReplyTimer();
      stockfishEngine.stop();
    },
    [clearReplyTimer]
  );

  const answer = cur.mine ? cur.edges[0] : undefined;
  const finishIfLeaf = (node: RepNode): Phase => (node.edges.length === 0 ? 'done' : node.mine ? 'you' : 'opp');

  /** Leave the book: from the current board position the engine plays the opponent and grades you. */
  const startFree = (fenNow: string, ucisNow: string[], avoid: string[]) => {
    avoidRef.current = avoid;
    setFen(fenNow);
    setLineSoFar(ucisNow);
    setFreeStats({ mine: 0, good: 0 });
    setFreeHint(null);
    setPhase(new Chess(fenNow).turn() === color ? 'free' : 'think');
  };

  // Opponent picks a random reply (weighted by popularity and by what you have not mastered yet).
  useEffect(() => {
    if (phase !== 'opp') return;
    const t = window.setTimeout(() => {
      // Sometimes the opponent does something unexpected and leaves the book.
      if (surprises && Math.random() < 0.25) {
        setTheirTag(null);
        setFeedback({
          tone: 'info',
          headline: 'The opponent is leaving the book…',
          text: 'There will be no memorised answer. Use the plan from the Ideas tab.',
        });
        startFree(cur.fen, cur.ucis, cur.edges.map((e) => e.uci));
        return;
      }
      const edge = pickOpponentEdge(cur, progress);
      if (!edge || !edge.child) {
        setPhase('done');
        return;
      }
      const mv = tryMoveUci(new Chess(cur.fen), edge.uci);
      if (mv) playMoveSound(mv, mv.san.includes('+') || mv.san.includes('#'));
      const label = moveLabel(cur.ucis, edge.san);
      setTheirTag({ label, name: edge.name, share: edge.share, sound: edge.sound });
      setFen(edge.child.fen);
      setLast(mv ? [mv.from, mv.to] : null);
      setLineSoFar((l) => [...l, edge.uci]);
      setCur(edge.child);
      setMissed(false);
      setShowHint(false);
      setTextHint(false);
      setPeek(false);
      const next = finishIfLeaf(edge.child);
      setPhase(next);
      setFeedback({
        tone: 'info',
        headline: next === 'done' ? `They played ${label}` : `They played ${label}. Your turn!`,
        text:
          next === 'done'
            ? 'That is the end of the book for this line.'
            : `${shortName(edge.name) ? `This is the ${shortName(edge.name)}. ` : ''}Play your answer on the board. Stuck? Press Hint.`,
      });
    }, 550);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, cur]);

  // Engine plays the opponent's move once we are off-book.
  useEffect(() => {
    if (phase !== 'think') return;
    let cancelled = false;
    (async () => {
      try {
        const mv = await chooseOpponentMove(fen, opponent, avoidRef.current);
        if (cancelled) return;
        if (!mv) {
          setPhase('done');
          return;
        }
        const ch = new Chess(fen);
        const played = tryMoveUci(ch, mv.uci);
        if (!played) {
          setPhase('done');
          return;
        }
        playMoveSound(played, played.san.includes('+') || played.san.includes('#'));
        const label = moveLabel(lineSoFar, played.san);
        setTheirTag({ label, name: null, share: 0, sound: true, off: true });
        setFen(ch.fen());
        setLast([played.from, played.to]);
        setLineSoFar((l) => [...l, mv.uci]);
        setPeek(false);
        setFeedback({
          tone: 'info',
          headline: `They played ${label}. Off the book!`,
          text: 'No memorised answer here. Think about the plan: develop, fight for the centre, keep your king safe. I will grade your move.',
        });
        setPhase(ch.isGameOver() ? 'done' : 'free');
      } catch {
        if (!cancelled) setPhase('done');
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const record = (firstTry: boolean) => {
    onProgress(recordCardResult(cur.key, firstTry, deckRef));
    void logDailyActivity(1);
  };

  const handleFreeMove = async (from: string, to: string, promotion?: string) => {
    if (busy) return;
    const uci = `${from}${to}${promotion ?? ''}`;
    const ch = new Chess(fen);
    const played = tryMoveUci(ch, uci);
    if (!played) return;
    playMoveSound(played, played.san.includes('+') || played.san.includes('#'));
    const fenBefore = fen;
    const labelBefore = lineSoFar;
    setBusy(true);
    setFreeHint(null);
    setFen(ch.fen());
    setLast([played.from, played.to]);
    setLineSoFar((l) => [...l, uci]);
    setFeedback({ tone: 'info', headline: `${played.san}…`, text: 'Checking your move with Stockfish…' });
    const token = ++drillTokenRef.current;
    clearReplyTimer();
    try {
      const g = await gradeMove(fenBefore, uci, color);
      if (token !== drillTokenRef.current) return;
      const ok = g.grade === 'great' || g.grade === 'good';
      setFreeStats((s) => ({ mine: s.mine + 1, good: s.good + (ok ? 1 : 0) }));
      setStreak((s) => (ok ? s + 1 : 0));
      setFeedback({
        tone: GRADE_TONE[g.grade],
        headline: `${g.label}: ${moveLabel(labelBefore, played.san)}`,
        text:
          g.grade === 'great'
            ? 'That matches the engine\'s top choice. Nice.'
            : `${ok ? '' : `${describeRefutation(fenBefore, uci, g.replyPv, g.evalAfter) ?? ''} `}Better was ${g.bestSan ?? 'another move'}.${g.idea ? ` ${g.idea}` : ''}`.trim(),
        move: ok ? undefined : { fen: fenBefore, playedUci: uci, replyPv: g.replyPv },
      });
      if (ch.isGameOver() || freeStats.mine + 1 >= 5) {
        setPhase('done');
        return;
      }
      const reply = await bestReply(ch.fen());
      if (token !== drillTokenRef.current) return;
      if (!reply) {
        setPhase('done');
        return;
      }
      const after = new Chess(ch.fen());
      const rm = tryMoveUci(after, reply.uci);
      if (!rm) {
        setPhase('done');
        return;
      }
      replyTimerRef.current = window.setTimeout(() => {
        replyTimerRef.current = null;
        if (token !== drillTokenRef.current) return;
        playMoveSound(rm, rm.san.includes('+') || rm.san.includes('#'));
        setFen(after.fen());
        setLast([rm.from, rm.to]);
        setLineSoFar((l) => [...l, reply.uci]);
        setPeek(false);
        setPhase(after.isGameOver() ? 'done' : 'free');
      }, 450);
    } catch {
      if (token === drillTokenRef.current) {
        setFeedback({ tone: 'info', headline: 'Engine unavailable', text: 'Stockfish could not check that move. Try again.' });
      }
    } finally {
      if (token === drillTokenRef.current) setBusy(false);
    }
  };

  const handleMove = (from: string, to: string, promotion?: string) => {
    if (phase === 'free') {
      void handleFreeMove(from, to, promotion);
      return;
    }
    if (phase !== 'you' || !answer) return;
    const uci = `${from}${to}${promotion ?? ''}`;
    const ch = new Chess(cur.fen);
    const played = tryMoveUci(ch, uci);
    if (!played) return;
    const token = ++drillTokenRef.current; // drops the check of an earlier wrong try

    if (uci === answer.uci) {
      playMoveSound(played, played.san.includes('+') || played.san.includes('#'));
      const firstTry = !missed;
      record(firstTry);
      setStreak((s) => (firstTry ? s + 1 : 0));
      setFaced((f) => [
        ...f,
        {
          label: theirTag?.label ?? 'Start',
          name: theirTag?.name ?? null,
          answer: moveLabel(cur.ucis, answer.san),
          firstTry,
        },
      ]);
      if (firstTry) soundFX.playSuccess();
      setFen(answer.child ? answer.child.fen : ch.fen());
      setLast([played.from, played.to]);
      setLineSoFar((l) => [...l, answer.uci]);
      setShowHint(false);
      setTextHint(false);
      setFeedback({
        tone: 'good',
        headline: `${firstTry ? 'Correct!' : 'Got it.'} ${answer.san}${answer.headline ? ` (${answer.headline})` : ''}`,
        text: `${theirTag ? `Remember: when they play ${theirTag.label}, you play ${answer.san}. ` : ''}${
          answer.text || 'It is the book move here.'
        }`,
      });
      if (answer.child) {
        setCur(answer.child);
        setPhase(finishIfLeaf(answer.child) === 'done' ? 'done' : 'opp');
      } else setPhase('done');
      return;
    }

    if (cur.alternatives.some((a) => a.uci === uci)) {
      soundFX.playMove();
      setFeedback({
        tone: 'info',
        headline: `${played.san} is also a sound book move`,
        text: `Your repertoire plays ${answer.san} here (no penalty). You can switch your repertoire move in the Reply map.`,
      });
      return;
    }

    soundFX.playError();
    setMissed(true);
    setStreak(0);
    const tryAgain = 'Try again, or press Hint (first it only describes the move, then it shows it).';
    const fenBefore = cur.fen;
    setFeedback({
      tone: 'bad',
      headline: `Not ${played.san}`,
      text: `Not the move from your repertoire. ${tryAgain}`,
      move: { fen: fenBefore, playedUci: uci },
    });
    // Then say what is actually wrong with it, or admit that it is fine and just not your line.
    void gradeMove(fenBefore, uci, color)
      .then((g) => {
        if (token !== drillTokenRef.current || g.replyPv.length === 0) return;
        const fine = g.grade === 'great' || g.grade === 'good';
        setFeedback({
          tone: fine ? 'info' : 'bad',
          headline: fine ? `${played.san} is playable, but not your line` : `Not ${played.san}`,
          text: fine
            ? `Stockfish sees little or no harm in it. You are training a different answer here, so learn that one first. ${tryAgain}`
            : `${describeRefutation(fenBefore, uci, g.replyPv, g.evalAfter) ?? ''} ${tryAgain}`.trim(),
          move: fine ? undefined : { fen: fenBefore, playedUci: uci, replyPv: g.replyPv },
        });
      })
      .catch(() => {
        /* No engine: the first explanation stays. */
      });
  };

  /** Blindfold input: type the move in algebraic notation (for example Nf3 or O-O). */
  const submitBlind = (e: React.FormEvent) => {
    e.preventDefault();
    const text = blindText.trim();
    if (!text) return;
    try {
      const ch = new Chess(fen);
      const m = ch.move(text);
      setBlindText('');
      setBlindError('');
      handleMove(m.from, m.to, m.promotion);
    } catch {
      setBlindError(`"${text}" is not a legal move here. Try notation like Nf3, exd5 or O-O.`);
    }
  };

  const onHint = async () => {
    if (busy) return;
    setMissed(true);
    if (phase === 'free') {
      const token = ++drillTokenRef.current;
      setBusy(true);
      try {
        const b = await bestReply(fen);
        if (token === drillTokenRef.current && b) {
          setFreeHint({ from: b.uci.slice(0, 2), to: b.uci.slice(2, 4) });
        }
      } finally {
        if (token === drillTokenRef.current) setBusy(false);
      }
      return;
    }
    if (!textHint) setTextHint(true);
    else setShowHint(true);
  };

  const arrows: BoardArrow[] = useMemo(() => {
    if (phase === 'you' && showHint && answer) {
      return [{ from: answer.uci.slice(0, 2), to: answer.uci.slice(2, 4), color: '#f59e0b', label: '?' }];
    }
    if (phase === 'free' && freeHint) return [{ ...freeHint, color: '#f59e0b', label: '?' }];
    return [];
  }, [phase, showHint, answer, freeHint]);

  const reset = () => {
    drillTokenRef.current += 1;
    clearReplyTimer();
    stockfishEngine.stop();
    setBusy(false);
    setCur(start);
    setFen(offStart ? offStart.fen : start.fen);
    setLast(offStart ? offStart.last : replay(start.ucis).last);
    setPhase(initialPhase());
    setTheirTag(null);
    setMissed(false);
    setShowHint(false);
    setTextHint(false);
    setPeek(false);
    setFaced([]);
    setFreeStats({ mine: 0, good: 0 });
    setFreeHint(null);
    avoidRef.current = [];
    setLineSoFar(offStart ? startUcis ?? [] : start.ucis);
    setFeedback({ tone: 'info', headline: 'New run', text: 'A different reply may come this time.' });
  };

  const firstTryCount = faced.filter((f) => f.firstTry).length;
  const toneClass =
    feedback.tone === 'bad'
      ? 'bg-rose-500/10 border-rose-500/35'
      : feedback.tone === 'good'
      ? 'bg-emerald-500/10 border-emerald-500/30'
      : 'bg-[#1e1d1a] border-white/[0.08]';
  const canMove = (phase === 'you' || phase === 'free') && !busy;
  const boardHidden = blind && !peek && (phase === 'you' || phase === 'free');
  const gameOver = new Chess(fen).isGameOver();

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)] gap-5 items-start">
      <div className="w-full max-w-[520px] mx-auto lg:mx-0 space-y-2.5">
        {boardHidden ? (
          <div className="aspect-square rounded-md bg-[#1e1d1a] border border-white/[0.08] p-5 flex flex-col justify-center gap-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Blindfold mode: the board is hidden</div>
            <div className="text-sm font-mono text-zinc-100 leading-relaxed">{lineText(lineSoFar) || 'Start position'}</div>
            <form onSubmit={submitBlind} className="flex gap-2">
              <input
                value={blindText}
                onChange={(e) => setBlindText(e.target.value)}
                placeholder="Type your move, e.g. Nf3"
                autoFocus
                className="flex-1 px-3 py-2 rounded-lg bg-[#161512] border border-white/10 text-sm text-white outline-none focus:border-[#81b64c]/60"
              />
              <button type="submit" className="px-3 py-2 rounded-lg bg-[#81b64c] text-[#161512] text-xs font-extrabold cursor-pointer">
                Play
              </button>
            </form>
            {blindError && <div className="text-xs text-rose-300">{blindError}</div>}
          </div>
        ) : (
          <ChessBoardStage
            fen={fen}
            orientation={color === 'w' ? 'white' : 'black'}
            theme={boardTheme}
            allowedColor={color}
            lastMove={last}
            onMove={handleMove}
            customArrows={arrows}
            interactive={canMove}
          />
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {(phase === 'you' || phase === 'free') && (
            <button
              onClick={() => void onHint()}
              className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-amber-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5" />{' '}
              {phase === 'free' ? 'Show best move' : !textHint ? 'Hint' : showHint ? 'Hint shown' : 'Show the move'}
            </button>
          )}
          <button
            onClick={() => {
              setBlind((b) => !b);
              setPeek(false);
              setBlindError('');
            }}
            title="Hide the board and type your moves: trains real memory"
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              blind ? 'bg-sky-500/20 text-sky-200' : 'bg-[#262522] hover:bg-[#33312d] text-zinc-200'
            }`}
          >
            {blind ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />} Blindfold {blind ? 'on' : 'off'}
          </button>
          {blind && (phase === 'you' || phase === 'free') && (
            <button
              onClick={() => {
                setPeek((p) => !p);
                setMissed(true);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-xs font-semibold cursor-pointer"
            >
              {peek ? 'Hide board' : 'Peek (counts as a hint)'}
            </button>
          )}
          <button
            onClick={reset}
            className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> New run
          </button>
          {startUcis && (
            <button
              onClick={onResetFocus}
              className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-xs font-semibold cursor-pointer"
            >
              Drill whole repertoire
            </button>
          )}
          <span className="ml-auto px-2.5 py-1 rounded-lg bg-[#1e1d1a] border border-white/[0.08] text-xs font-mono font-bold text-amber-300 flex items-center gap-1">
            <Flame className="w-3.5 h-3.5 text-amber-400" /> {streak}
          </span>
        </div>
        <label className="flex items-center gap-2 text-xs text-zinc-400 cursor-pointer w-fit">
          <input type="checkbox" checked={surprises} onChange={(e) => setSurprises(e.target.checked)} className="accent-[#81b64c]" />
          Surprise me: sometimes the opponent leaves the book
        </label>
      </div>

      <div className="space-y-3 min-w-0">
        <div className={`rounded-2xl border p-4 space-y-2.5 ${toneClass}`}>
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[#81b64c]/20 border border-[#81b64c]/35 flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4 text-[#9ad163]" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                {phase === 'opp'
                  ? 'Opponent is choosing…'
                  : phase === 'think'
                  ? 'Opponent is thinking…'
                  : phase === 'you'
                  ? `Your move as ${sideName(color)}`
                  : phase === 'free'
                  ? `Off-book: your move as ${sideName(color)}`
                  : 'Run complete'}
              </div>
              <div className="text-sm font-extrabold text-white truncate">{feedback.headline}</div>
            </div>
            {theirTag && (
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold shrink-0 ${
                  theirTag.off
                    ? 'bg-violet-500/20 text-violet-200'
                    : theirTag.sound
                    ? 'bg-sky-500/15 text-sky-300'
                    : 'bg-zinc-500/20 text-zinc-300'
                }`}
                title="How often this reply appears in opening theory"
              >
                {theirTag.off ? 'Off-book' : freqLabel(theirTag.share, theirTag.sound).text}
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-200 leading-relaxed">{feedback.text}</p>
          {feedback.move && <ConsequenceList {...feedback.move} />}
          {phase === 'you' && textHint && answer && (
            <p className="text-xs text-amber-200 leading-relaxed rounded-lg bg-amber-500/10 border border-amber-500/25 p-2">
              <strong>Hint:</strong> move your {PIECE_WORD[answer.san[0]] ?? 'pawn'}
              {answer.headline ? ` (${answer.headline.toLowerCase()})` : ''}.
            </p>
          )}
          {phase === 'you' && cur.choiceNote && (
            <p className="text-xs text-sky-200 leading-relaxed rounded-lg bg-sky-500/10 border border-sky-500/20 p-2">
              <strong>Note:</strong> {cur.choiceNote}
            </p>
          )}
        </div>

        <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-3.5 space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Line so far</div>
          <div className="text-xs font-mono text-zinc-200 leading-relaxed">
            {blind && !peek && (phase === 'you' || phase === 'free') ? 'Hidden in blindfold mode (shown on the left)' : lineText(lineSoFar) || 'Start position'}
          </div>
        </div>

        {phase === 'done' && (
          <div className="rounded-2xl bg-gradient-to-br from-[#81b64c]/15 to-[#1e1d1a] border border-[#81b64c]/35 p-4 space-y-3">
            <div className="text-sm font-extrabold text-white">
              {faced.length === 0 ? 'End of the line' : `${firstTryCount}/${faced.length} book moves right first try`}
            </div>
            {freeStats.mine > 0 && (
              <div className="text-xs text-zinc-300">
                Off-book: {freeStats.good} of {freeStats.mine} of your moves were good or great.
              </div>
            )}
            {faced.length > 0 && (
              <div className="space-y-1">
                {faced.map((f, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs">
                    {f.firstTry ? <Check className="w-3.5 h-3.5 text-[#9ad163]" /> : <X className="w-3.5 h-3.5 text-amber-400" />}
                    <span className="text-zinc-400">{f.label}</span>
                    <span className="text-zinc-500">→</span>
                    <span className="font-bold text-zinc-100">{f.answer}</span>
                    {shortName(f.name) && <span className="text-zinc-500 truncate">{shortName(f.name)}</span>}
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                onClick={reset}
                className="px-3.5 py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Shuffle className="w-3.5 h-3.5" /> Another run (new replies)
              </button>
              {freeStats.mine === 0 && !gameOver && (
                <button
                  onClick={() => {
                    setFeedback({
                      tone: 'info',
                      headline: 'Off-book practice',
                      text: 'The book is over. Play the best move you can; Stockfish grades each move.',
                    });
                    startFree(fen, lineSoFar, []);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-violet-500/25 hover:bg-violet-500/35 text-violet-100 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <Swords className="w-3.5 h-3.5" /> Keep playing against the engine
                </button>
              )}
              <button
                onClick={onShowMap}
                className="px-3.5 py-2 rounded-xl bg-[#262522] hover:bg-[#33312d] text-xs font-bold text-zinc-100 flex items-center gap-1.5 cursor-pointer"
              >
                <GitBranch className="w-3.5 h-3.5" /> Back to map
              </button>
              <button
                onClick={onPlayFullGame}
                className="px-3.5 py-2 rounded-xl bg-[#262522] hover:bg-[#33312d] text-xs font-bold text-zinc-100 flex items-center gap-1.5 cursor-pointer"
              >
                <Swords className="w-3.5 h-3.5" /> Play full game vs Bot
              </button>
            </div>
          </div>
        )}

        <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-3.5 space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Repertoire progress</div>
          <StatPills stats={stats} />
          <p className="text-[11px] text-zinc-500">
            Replies and branches you have not mastered come up more often. Positions you miss return sooner. Progress is saved in your
            backup.
          </p>
        </div>
      </div>
    </div>
  );
};

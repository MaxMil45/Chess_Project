import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Crown, Heart, RefreshCcw, ScanEye } from 'lucide-react';
import { enginePool } from '../../engine/enginePool';
import { useAppStore } from '../../store/useAppStore';
import type { Color } from '../../types/chess';
import { useReviewedGames } from '../review/useReviewedGames';
import { loadRecords, type GameId, type Verdict } from './arcadeStore';
import type { Level } from './bot';
import { EndgameView } from './EndgameView';
import { HistoryLoader } from './HistoryLoader';
import { MatchGame } from './MatchGame';
import { findMoments, loadProgress } from './moments';
import { bestScore, loadQuick, QUICK_MOVES, quickStart, type QuickSeconds, type QuickStart } from './quick';
import { QuickCheck } from './QuickCheckView';
import { SecondChance } from './SecondChanceView';
import { btn, primary } from './ui';

const FLIP_RULES = [
  'Play a full game. When your move looks like a mistake, the board flips and you play the opponent.',
  'Find the punishment and you get your move back. A wrong try gives you a hint, never the answer.',
  'You have three rescues. One is used only when you need to be shown the piece.',
  'Some flips are fakes. If the move was fine, press “It’s safe”.',
  'The bot makes mistakes too, and nothing tells you when.',
];

const VERDICT: Record<Verdict, string> = { no: 'Not for me', maybe: 'Maybe', yes: 'Want more' };

export const ArcadeView: React.FC = () => {
  const { activeSection, setActiveSection } = useAppStore();
  const back = () => setActiveSection(null);

  // The first move should not wait for the engine to start.
  useEffect(() => {
    enginePool.warm(1).catch(() => {});
  }, []);

  if (activeSection === 'check') return <QuickCheck onBack={back} />;
  if (activeSection === 'second') return <SecondChance onBack={back} />;
  if (activeSection === 'endgame') return <EndgameView onBack={back} />;
  if (activeSection === 'flip') return <FullGame onBack={back} />;
  return <Hub onPick={setActiveSection} />;
};

const Hub: React.FC<{ onPick: (id: GameId) => void }> = ({ onPick }) => {
  const saved = useReviewedGames();
  const moments = useMemo(() => findMoments(saved), [saved]);
  const [records, setRecords] = useState(loadRecords);
  const [scores, setScores] = useState(loadQuick);
  const [round, setRound] = useState<{ n: number; seconds: QuickSeconds; start: QuickStart } | null>(null);

  const play = (seconds: QuickSeconds) =>
    setRound((r) => ({
      n: (r?.n ?? 0) + 1,
      seconds,
      start: quickStart(moments, loadProgress(), seconds, r?.start.moment?.id ?? null, Date.now(), Math.random),
    }));

  if (round) {
    return (
      <MatchGame
        key={round.n}
        name="Flip Side"
        color={round.start.color}
        level="normal"
        quick={{ start: round.start, seconds: round.seconds }}
        onAgain={() => play(round.seconds)}
        onLeave={() => {
          setRecords(loadRecords());
          setScores(loadQuick());
          setRound(null);
        }}
      />
    );
  }

  const status = (id: GameId) => {
    const r = records[id];
    return `${r?.plays ? `Played ${r.plays} time${r.plays === 1 ? '' : 's'}` : 'Not played yet'}${r?.verdict ? ` · ${VERDICT[r.verdict]}` : ''}`;
  };
  const best = (seconds: QuickSeconds) => bestScore(scores, seconds);
  const card = 'text-left rounded-xl bg-[#21201d] border border-white/[0.07] hover:border-[#81b64c]/60 hover:bg-[#262521] transition cursor-pointer flex flex-col gap-1.5 p-4';
  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-4 sm:p-6 lg:p-8">
      <div className="max-w-2xl mx-auto space-y-4">
        <h1 className="text-xl font-extrabold text-white">Arcade</h1>
        <section className="rounded-xl bg-[#21201d] border border-[#81b64c]/50 p-5 space-y-4">
          <div className="space-y-1.5">
            <h2 className="flex items-center gap-2.5 text-xl font-extrabold text-white">
              <RefreshCcw className="w-6 h-6 text-[#81b64c]" /> Flip Side
            </h2>
            <p className="text-sm text-zinc-200">
              {moments.length > 0
                ? `Start where one of your real games turned, and play ${QUICK_MOVES} moves against the clock.`
                : `Play ${QUICK_MOVES} moves against the clock.`}
            </p>
          </div>
          <ul className="space-y-1.5 text-sm text-zinc-300 list-disc pl-5">
            <li>Good moves in a row are worth more and more.</li>
            <li>The bot slips up too. Punish it for a big bonus.</li>
            <li>If you blunder, the board flips. Punish your own move to get it back.</li>
            <li>Some flips are fakes. If your move was fine, press “It’s safe”.</li>
            <li>You have three lives. You lose one only when you need to be shown the piece.</li>
          </ul>
          <div className="grid grid-cols-2 gap-2">
            {([180, 60] as const).map((seconds) => (
              <button key={seconds} className={`${seconds === 180 ? primary : btn} flex-col py-3 text-base`} onClick={() => play(seconds)}>
                {seconds / 60} minute{seconds === 60 ? '' : 's'}
                <span className="text-xs font-semibold opacity-80">{best(seconds) ? `Best: ${best(seconds)}` : seconds === 60 ? 'For real time trouble' : 'Start here'}</span>
              </button>
            ))}
          </div>
          <button className="text-xs font-bold text-zinc-300 hover:text-white underline underline-offset-2 cursor-pointer" onClick={() => onPick('flip')}>
            Play a full game with no clock
          </button>
          {moments.length === 0 && (
            <div className="border-t border-white/[0.07] pt-3 space-y-2">
              <p className="text-xs text-zinc-300">To start from your own mistakes, let it search your games first. You can play without this.</p>
              <HistoryLoader saved={saved} prominent={false} />
            </div>
          )}
        </section>
        <button onClick={() => onPick('endgame')} className={`${card} w-full`}>
          <span className="flex items-center gap-2 text-base font-extrabold text-white">
            <Crown className="w-5 h-5 text-[#81b64c]" /> Endgames
          </span>
          <span className="text-sm text-zinc-200">Learn to finish the job, with positions picked from your own games.</span>
          <span className="text-xs text-zinc-500">{status('endgame')}</span>
        </button>
        <button onClick={() => onPick('check')} className={`${card} w-full`}>
          <span className="flex items-center gap-2 text-base font-extrabold text-white">
            <ScanEye className="w-5 h-5 text-[#81b64c]" /> Quick Check
          </span>
          <span className="text-sm text-zinc-200">Is this move safe? Did they slip? Ten quick looks at your own games.</span>
          <span className="text-xs text-zinc-500">{status('check')}</span>
        </button>
        <button onClick={() => onPick('second')} className={`${card} w-full`}>
          <span className="flex items-center gap-2 text-base font-extrabold text-white">
            <Heart className="w-5 h-5 text-[#81b64c]" /> Second Chance
          </span>
          <span className="text-sm text-zinc-200">Slower practice: five of your own mistakes, one after another.</span>
          <span className="text-xs text-zinc-500">{status('second')}</span>
        </button>
      </div>
    </div>
  );
};

type Side = Color | 'random';

const FullGame: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const [side, setSide] = useState<Side>('random');
  const [level, setLevel] = useState<Level>('normal');
  const [round, setRound] = useState<{ n: number; color: Color } | null>(null);

  const begin = () =>
    setRound((r) => ({
      n: (r?.n ?? 0) + 1,
      color: side === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : side,
    }));

  if (round) {
    return <MatchGame key={round.n} name="Flip Side" color={round.color} level={level} onAgain={begin} onLeave={() => setRound(null)} />;
  }

  const pick = <T extends string>(label: string, value: T, set: (v: T) => void, options: [T, string][]) => (
    <div role="group" aria-label={label} className="space-y-1.5">
      <div className="text-xs font-bold text-zinc-400">{label}</div>
      <div className="flex gap-1.5">
        {options.map(([v, text]) => (
          <button
            key={v}
            aria-pressed={value === v}
            onClick={() => set(v)}
            className={`flex-1 py-2 rounded-lg text-xs font-bold border cursor-pointer transition ${
              value === v
                ? 'bg-[#81b64c]/20 border-[#81b64c] text-[#9ad163]'
                : 'bg-[#252420] border-white/[0.06] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-4 sm:p-6 lg:p-8">
      <div className="max-w-lg mx-auto space-y-5">
        <button onClick={onBack} className="text-xs font-bold text-zinc-400 hover:text-white flex items-center gap-1.5 cursor-pointer">
          <ArrowLeft className="w-4 h-4" /> All games
        </button>
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <RefreshCcw className="w-6 h-6 text-[#81b64c]" /> Flip Side: full game
          </h1>
          <p className="text-sm text-zinc-300 mt-1">Blunder, and you have to punish yourself.</p>
        </div>
        <ul className="space-y-2 text-sm text-zinc-300 list-disc pl-5">
          {FLIP_RULES.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        {pick<Side>('Play as', side, setSide, [
          ['w', 'White'],
          ['random', 'Random'],
          ['b', 'Black'],
        ])}
        {pick<Level>('Opponent', level, setLevel, [
          ['easy', 'Loose'],
          ['normal', 'Solid'],
          ['hard', 'Sharp'],
        ])}
        <button className={`${primary} w-full py-3 text-sm`} onClick={begin}>
          Play
        </button>
      </div>
    </div>
  );
};

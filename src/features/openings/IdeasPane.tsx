import React from 'react';
import { Castle, Lightbulb, ShieldAlert, Sparkles } from 'lucide-react';
import type { OpeningIdeas } from './openingIdeas';

const Section: React.FC<{ icon: React.ReactNode; title: string; children: React.ReactNode }> = ({ icon, title, children }) => (
  <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-4 space-y-2">
    <div className="flex items-center gap-2 text-xs font-extrabold text-white">
      <span className="w-6 h-6 rounded-lg bg-[#81b64c]/20 text-[#9ad163] flex items-center justify-center">{icon}</span>
      {title}
    </div>
    {children}
  </div>
);

const Bullets: React.FC<{ items: string[] }> = ({ items }) => (
  <ul className="space-y-1.5 text-xs text-zinc-200 leading-relaxed list-disc pl-4 marker:text-[#81b64c]">
    {items.map((t, i) => (
      <li key={i}>{t}</li>
    ))}
  </ul>
);

export const IdeasPane: React.FC<{ ideas: OpeningIdeas; onQuiz: () => void }> = ({ ideas, onQuiz }) => (
  <div className="space-y-4 max-w-3xl">
    <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-4 space-y-1">
      <div className="text-sm font-extrabold text-white">{ideas.title}: the ideas behind the moves</div>
      <p className="text-[11px] text-zinc-400 leading-relaxed">
        Moves are easy to forget. These are the plans and habits that tell you what to do when the opponent leaves the book.
        {ideas.generic && ' (General guidance: a hand-written card has not been added for this opening yet.)'}
      </p>
    </div>

    <Section icon={<Sparkles className="w-3.5 h-3.5" />} title="Your plan">
      <Bullets items={ideas.plan} />
    </Section>

    {ideas.pieces.length > 0 && (
      <Section icon={<Lightbulb className="w-3.5 h-3.5" />} title="Where the pieces go">
        <div className="grid sm:grid-cols-2 gap-2">
          {ideas.pieces.map((p) => (
            <div key={p.piece} className="rounded-xl bg-[#161512] p-3 space-y-0.5">
              <div className="text-xs font-extrabold text-white">{p.piece}</div>
              <div className="text-xs font-bold text-[#9ad163]">{p.where}</div>
              <div className="text-[11px] text-zinc-400 leading-relaxed">{p.why}</div>
            </div>
          ))}
        </div>
      </Section>
    )}

    {ideas.pawns.length > 0 && (
      <Section icon={<Sparkles className="w-3.5 h-3.5" />} title="Pawn moves to know">
        <Bullets items={ideas.pawns} />
      </Section>
    )}

    <Section icon={<Castle className="w-3.5 h-3.5" />} title="Castling">
      <p className="text-xs text-zinc-200 leading-relaxed">{ideas.castling}</p>
    </Section>

    {ideas.mistakes.length > 0 && (
      <Section icon={<ShieldAlert className="w-3.5 h-3.5" />} title="Common mistakes to avoid">
        <Bullets items={ideas.mistakes} />
      </Section>
    )}

    {ideas.questions.length > 0 && (
      <button
        onClick={onQuiz}
        className="px-4 py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-sm font-extrabold cursor-pointer"
      >
        Test yourself on these ideas
      </button>
    )}
  </div>
);

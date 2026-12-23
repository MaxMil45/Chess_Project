import React from 'react';
import { BookmarkCheck, Eye, X } from 'lucide-react';
import type { MoveToExplain } from '../../analysis/consequences';
import { ConsequenceList } from './ConsequenceList';

interface MistakeNoteProps {
  /** The move that was played, in SAN. */
  played?: string;
  /** Leave out while the player can still try again. */
  best?: string;
  why?: string | null;
  nextTime?: string | null;
  /** The wrong move itself, to spell out what it leads to. Leave `bestUci` out while another try is allowed. */
  move?: MoveToExplain | null;
  /** True once the position is in My Mistakes. */
  saved?: boolean;
  title?: string;
  children?: React.ReactNode;
}

/** The one way KnightForge explains a wrong move: what went wrong, then what to look for next time. */
export const MistakeNote: React.FC<MistakeNoteProps> = ({ played, best, why, nextTime, move, saved, title, children }) => (
  <section
    role="status"
    aria-label="Mistake explained"
    className="shrink-0 rounded-xl bg-[#2a201f] border border-rose-400/30 overflow-hidden text-sm leading-relaxed"
  >
    <div className="p-3.5 space-y-1.5">
      <h3 className="font-extrabold text-white flex items-center gap-2">
        <span className="w-5 h-5 rounded-full bg-rose-500 text-white flex items-center justify-center shrink-0">
          <X className="w-3.5 h-3.5" strokeWidth={3} aria-hidden="true" />
        </span>
        {title ?? (played ? `${played} was not the move` : 'Not this time')}
      </h3>
      {why && <p className="text-[13px] text-zinc-200">{why}</p>}
      {best && (
        <p className="text-[13px] text-zinc-300">
          Best was <span className="font-mono font-bold text-[#9ad163]">{best}</span>.
        </p>
      )}
      {move && <ConsequenceList {...move} reason={`${why ?? ''} ${best ?? ''}`} />}
    </div>
    {nextTime && (
      <div className="px-3.5 py-3 bg-amber-300/[0.07] border-t border-amber-300/15">
        <p className="text-[13px] text-amber-100 flex gap-2">
          <Eye className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            <b>Next time:</b> {nextTime}
          </span>
        </p>
      </div>
    )}
    {(saved || children) && (
      <div className="px-3.5 py-2.5 border-t border-white/[0.07] space-y-2">
        {saved && (
          <p className="text-xs text-zinc-300 flex items-center gap-1.5">
            <BookmarkCheck className="w-4 h-4 text-[#9ad163] shrink-0" aria-hidden="true" /> Saved to My Mistakes, so it
            comes back for another try.
          </p>
        )}
        {children}
      </div>
    )}
  </section>
);

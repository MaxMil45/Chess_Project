import React, { useEffect, useMemo } from 'react';
import { explainConsequences, type MoveToExplain } from '../../analysis/consequences';
import { useBoardMarks } from '../../store/useBoardMarks';

interface Props extends MoveToExplain {
  /** The main explanation shown above. The better move is only explained here if that did not name it. */
  reason?: string | null;
  /** `light` is for the coach's speech bubble in Review. */
  tone?: 'dark' | 'light';
}

/** The follow-up to "why was this wrong": what the move leaves behind and what happens next. */
export const ConsequenceList: React.FC<Props> = ({ fen, playedUci, replyPv, bestUci, reason, tone = 'dark' }) => {
  const { risks, line: next, better } = useMemo(
    () => explainConsequences({ fen, playedUci, replyPv, bestUci }),
    [fen, playedUci, replyPv, bestUci]
  );
  const { topic, board, open, close, pick } = useBoardMarks();
  useEffect(() => {
    if (risks.length > 0) open(fen, playedUci, risks);
  }, [fen, playedUci, risks, open]);
  // Another explanation (the retry screen over Review) has closed: this one is being read again.
  const free = topic === null;
  useEffect(() => {
    if (free && risks.length > 0) open(fen, playedUci, risks);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [free]);
  useEffect(() => () => close(fen, playedUci), [fen, playedUci, close]);
  const mine = topic?.before === fen && topic.key.endsWith(` ${playedUci}`) && board !== null;
  const isShown = (text: string) => mine && topic.selected === text && (topic.picked || board === 'after');

  // The reason already plays a forced mate out to the end.
  const line = next && !reason?.includes(next) ? next : null;
  const showBetter = better && !reason?.includes(better.san);
  if (risks.length === 0 && !line && !showBetter) return null;
  const strong = tone === 'light' ? 'text-[#1f1e1a]' : 'text-white';

  return (
    <div className={`space-y-1.5 text-[13px] leading-snug ${tone === 'light' ? 'text-[#33312d]' : 'text-zinc-200'}`}>
      {risks.length > 0 && (
        <>
          <p className={`font-bold ${strong}`}>What it leads to</p>
          <ul className="space-y-1">
            {risks.map(({ text }) => (
              <li key={text} className="flex gap-2">
                <span aria-hidden="true">•</span>
                {mine ? (
                  <button
                    type="button"
                    aria-pressed={isShown(text)}
                    title={isShown(text) ? 'Hide on the board' : 'Show on the board'}
                    onClick={() => pick(isShown(text) ? null : text)}
                    className={`text-left cursor-pointer rounded px-1 -mx-1 transition ${
                      isShown(text) ? 'bg-amber-500/25' : 'hover:bg-amber-500/15'
                    }`}
                  >
                    {text}
                  </button>
                ) : (
                  <span>{text}</span>
                )}
              </li>
            ))}
          </ul>
          {mine && (
            <p className={`text-xs ${tone === 'light' ? 'text-[#5c5952]' : 'text-zinc-400'}`}>
              Tap a point to see it on the board.
              {topic.picked && board === 'before' && ' Touch the board to go back to your position.'}
            </p>
          )}
        </>
      )}
      {line && (
        <p>
          <b className={strong}>Likely next:</b> <span className="font-mono text-xs">{line}</span>
        </p>
      )}
      {showBetter && (
        <p>
          <b className={strong}>Why {better.san} is better:</b> {better.text}
        </p>
      )}
    </div>
  );
};

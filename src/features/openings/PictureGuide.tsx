import React, { useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import type { Color } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import { tryMoveUci } from '../../utils/chessHelpers';
import { sideName } from './learn';
import { cardStatus, type CardRecord } from './replyTrainer';
import type { DeckCard, Prep } from './trainerPrep';
import { FreqTag, StatusDot, THEIR_ARROW, YOUR_ARROW } from './trainerUi';

const GROUPS_AT_ONCE = 4;
const CARDS_PER_GROUP = 6;

function lineText(moves: string[]): string {
  const ch = new Chess();
  return moves
    .map((u, i) => {
      const san = tryMoveUci(ch, u)?.san ?? u;
      return i % 2 === 0 ? `${i / 2 + 1}.${san}` : san;
    })
    .join(' ');
}

/** The whole opening as pictures: their move in red, your answer in green. A picture opens that position. */
export const PictureGuide: React.FC<{
  prep: Prep;
  color: Color;
  progress: Record<string, CardRecord>;
  onPractise: (card: DeckCard) => void;
}> = ({ prep, color, progress, onPractise }) => {
  const them = sideName(color === 'w' ? 'b' : 'w');
  const [groupLimit, setGroupLimit] = useState(GROUPS_AT_ONCE);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const groups = useMemo(() => {
    const m = new Map<string, DeckCard[]>();
    for (const c of prep.deck) {
      if (!c.parent || !c.reply || prep.inOpening(c.parent)) continue;
      const k = c.parent.moves.join(' ');
      const list = m.get(k);
      if (list) list.push(c);
      else m.set(k, [c]);
    }
    return [...m.entries()];
  }, [prep]);

  return (
    <div className="space-y-8">
      <p className="text-sm text-zinc-300 max-w-2xl">
        <strong style={{ color: '#f87171' }}>Red arrow</strong>: their move.{' '}
        <strong className="text-[#9ad163]">Green arrow</strong>: your answer. Click a picture to practise it.
      </p>
      {groups.slice(0, groupLimit).map(([key, cards]) => {
        const all = open.has(key);
        return (
          <section key={key} className="space-y-3">
            <h2 className="text-base font-extrabold text-white">
              After {lineText(cards[0].parent!.moves)}, {them} can play:
            </h2>
            <div className="grid grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-3 gap-4">
              {(all ? cards : cards.slice(0, CARDS_PER_GROUP)).map((c) => (
                <Picture key={c.key} card={c} prep={prep} color={color} progress={progress} onClick={() => onPractise(c)} />
              ))}
            </div>
            {cards.length > CARDS_PER_GROUP && (
              <button
                onClick={() =>
                  setOpen((s) => {
                    const next = new Set(s);
                    if (!next.delete(key)) next.add(key);
                    return next;
                  })
                }
                className="px-3 py-2 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-bold text-zinc-100 cursor-pointer"
              >
                {all ? 'Show fewer' : `Show all ${cards.length}`}
              </button>
            )}
          </section>
        );
      })}
      {groups.length > groupLimit && (
        <button
          onClick={() => setGroupLimit((n) => n + GROUPS_AT_ONCE)}
          className="w-full py-3 rounded-xl bg-[#262522] hover:bg-[#33312d] text-sm font-bold text-[#9ad163] cursor-pointer"
        >
          Go deeper ({groups.length - groupLimit} more positions)
        </button>
      )}
    </div>
  );
};

const Picture: React.FC<{
  card: DeckCard;
  prep: Prep;
  color: Color;
  progress: Record<string, CardRecord>;
  onClick: () => void;
}> = ({ card, prep, color, progress, onClick }) => {
  const { boardTheme } = useAppStore();
  const answer = useMemo(() => prep.answerAt(card.pos), [prep, card]);
  const reply = card.reply!;
  if (!answer) return null;
  return (
    <button
      onClick={onClick}
      aria-label={`${reply.san}: you play ${answer.san}. ${answer.why} Practise this position.`}
      className="text-left rounded-xl bg-[#1e1d1a] border border-white/[0.08] hover:border-[#81b64c]/60 p-3 flex flex-col gap-2 cursor-pointer"
    >
      <div className="pointer-events-none w-full" aria-hidden="true">
        <ChessBoardStage
          fen={card.pos.fen}
          orientation={color === 'w' ? 'white' : 'black'}
          theme={boardTheme}
          interactive={false}
          hideCoordinates
          lastMove={[reply.uci.slice(0, 2), reply.uci.slice(2, 4)]}
          customArrows={[
            { from: reply.uci.slice(0, 2), to: reply.uci.slice(2, 4), color: THEIR_ARROW },
            { from: answer.uci.slice(0, 2), to: answer.uci.slice(2, 4), color: YOUR_ARROW },
          ]}
        />
      </div>
      <div className="flex items-center gap-1.5 text-base font-extrabold">
        <span className="text-zinc-300">
          They play <span style={{ color: '#f87171' }}>{reply.san}</span>, you play{' '}
          <span className="text-[#9ad163]">{answer.san}</span>
        </span>
        <span className="ml-auto flex">
          <StatusDot status={cardStatus(progress[card.key])} />
        </span>
      </div>
      <p className="text-sm text-zinc-200 leading-snug">{answer.why}</p>
      <div className="mt-auto">
        <FreqTag freq={reply.freq} />
      </div>
    </button>
  );
};

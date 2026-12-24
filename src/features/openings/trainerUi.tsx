import React from 'react';
import type { CardStatus } from './replyTrainer';
import type { Freq } from './trainerPrep';

/** Both colours have an arrow head in ChessBoardStage. Arrows are also numbered: 1 is theirs, 2 is yours. */
export const THEIR_ARROW = '#ef4444';
export const YOUR_ARROW = '#81b64c';

const FREQ: Record<Freq, { text: string; cls: string }> = {
  often: { text: 'Often', cls: 'text-[#9ad163]' },
  sometimes: { text: 'Sometimes', cls: 'text-sky-300' },
  rare: { text: 'Rare', cls: 'text-zinc-400' },
};

export const FreqTag: React.FC<{ freq: Freq }> = ({ freq }) => (
  <span className={`text-xs font-bold ${FREQ[freq].cls}`}>{FREQ[freq].text}</span>
);

export const STATUS: Record<CardStatus, { text: string; cls: string }> = {
  new: { text: 'New', cls: 'border border-zinc-500' },
  learning: { text: 'Learning', cls: 'bg-[linear-gradient(90deg,#81b64c_50%,transparent_50%)] border border-[#81b64c]' },
  known: { text: 'Known', cls: 'bg-[#81b64c]' },
  review: { text: 'Review today', cls: 'bg-amber-400' },
};

export const StatusDot: React.FC<{ status: CardStatus }> = ({ status }) => (
  <span role="img" aria-label={STATUS[status].text} title={STATUS[status].text} className={`w-2.5 h-2.5 rounded-full shrink-0 ${STATUS[status].cls}`} />
);

const PIECE: Record<string, string> = { N: 'Knight', B: 'Bishop', R: 'Rook', Q: 'Queen', K: 'King' };

/** "Knight to c3", "Pawn takes d5", "Castles". */
export function moveInWords(san: string): string {
  const end = san.endsWith('#') ? ', checkmate' : san.endsWith('+') ? ', check' : '';
  if (san.startsWith('O-O')) return `Castles${san.startsWith('O-O-O') ? ' long' : ''}${end}`;
  const to = san.match(/[a-h][1-8](?=(=[NBRQ])?[+#]?$)/)?.[0] ?? san;
  const queen = san.match(/=([NBRQ])/)?.[1];
  return `${PIECE[san[0]] ?? 'Pawn'} ${san.includes('x') ? 'takes' : 'to'} ${to}${queen ? `, becomes a ${PIECE[queen].toLowerCase()}` : ''}${end}`;
}

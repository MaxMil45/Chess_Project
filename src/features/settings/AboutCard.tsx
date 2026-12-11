import React from 'react';
import { Info } from 'lucide-react';

const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Credits and licence links for bundled third-party code and data. */
export const AboutCard: React.FC = () => {
  const link = 'text-[#9ad163] hover:underline';
  return (
    <div className="rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-5 space-y-2">
      <h2 className="text-sm font-bold text-white flex items-center gap-2">
        <Info className="w-4 h-4 text-[#81b64c]" /> About &amp; licences
      </h2>
      <ul className="text-xs text-zinc-400 leading-relaxed space-y-1 list-disc pl-4">
        <li>KnightForge is free software under the GNU GPL v3.0 or later.</li>
        <li>
          Source code:{' '}
          <a className={link} href="https://github.com/MaxMil45/Chess_Project" target="_blank" rel="noreferrer">
            github.com/MaxMil45/Chess_Project
          </a>
        </li>
        <li>
          Engine: Stockfish {__STOCKFISH_VERSION__} (GPL-3.0).{' '}
          {!isDesktop && (
            <a
              className={link}
              href={`${import.meta.env.BASE_URL}stockfish/${__STOCKFISH_VERSION__}/Copying.txt`}
              target="_blank"
              rel="noreferrer"
            >
              Licence text
            </a>
          )}{' '}
          <a className={link} href="https://github.com/official-stockfish/Stockfish" target="_blank" rel="noreferrer">
            Source
          </a>
        </li>
        <li>Board: chessground (GPL-3.0-or-later).</li>
        <li>Puzzles and opening names: Lichess open databases (CC0), lichess.org.</li>
        <li>Chess.com and Lichess data come from their public APIs. KnightForge is not affiliated with either.</li>
      </ul>
    </div>
  );
};

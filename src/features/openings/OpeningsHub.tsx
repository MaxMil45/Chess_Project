import React, { Suspense, lazy, useState } from 'react';
import { BookOpen, Library, Swords } from 'lucide-react';
import { OpeningsView } from './OpeningsView';
import type { PlayRequest } from './OpeningPlayView';

const OpeningPlayView = lazy(() =>
  import('./OpeningPlayView').then((m) => ({ default: m.OpeningPlayView }))
);
const OpeningExplorerView = lazy(() =>
  import('../explorer/OpeningExplorerView').then((m) => ({ default: m.OpeningExplorerView }))
);

type Section = 'play' | 'explore' | 'drills';

interface Props {
  onNemesisUpdated: () => void;
  initialLine: { repId: string; lineId: string } | null;
  onTrainLine: (repId: string, lineId: string) => void;
}

/**
 * Openings: Play (full games vs a varied opponent), Explore (every opening & variation with
 * engine ratings) and Drills (the exact-line repertoire trainer).
 * Sections stay mounted once opened so a game in progress survives a peek at the Explorer.
 */
export const OpeningsHub: React.FC<Props> = ({ onNemesisUpdated, initialLine, onTrainLine }) => {
  const [section, setSection] = useState<Section>(initialLine ? 'drills' : 'play');
  const [opened, setOpened] = useState<Set<Section>>(new Set([initialLine ? 'drills' : 'play']));
  const [request, setRequest] = useState<PlayRequest | null>(null);

  const go = (s: Section) => {
    setSection(s);
    setOpened((prev) => (prev.has(s) ? prev : new Set(prev).add(s)));
  };

  const tab = (id: Section, label: string, Icon: React.FC<{ className?: string }>) => (
    <button
      onClick={() => go(id)}
      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
        section === id ? 'bg-[#2c2a26] text-white ring-1 ring-white/15' : 'text-zinc-400 hover:text-zinc-200'
      }`}
    >
      <Icon className="w-4 h-4 text-[#81b64c]" /> {label}
    </button>
  );

  const pane = (id: Section, node: React.ReactNode) =>
    opened.has(id) ? <div className={section === id ? 'h-full' : 'hidden'}>{node}</div> : null;

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="shrink-0 flex items-center gap-1.5 px-3 py-2 bg-[#1b1a17] border-b border-white/[0.07]">
        {tab('play', 'Play', Swords)}
        {tab('explore', 'Explore', Library)}
        {tab('drills', 'Drills', BookOpen)}
      </div>
      <div className="flex-1 min-h-0">
        {pane(
          'play',
          <Suspense fallback={null}>
            <OpeningPlayView request={request} onNemesisUpdated={onNemesisUpdated} />
          </Suspense>
        )}
        {pane(
          'explore',
          <Suspense fallback={null}>
            <OpeningExplorerView
              onPlay={(launch) => {
                setRequest({ ...launch, nonce: Date.now() });
                go('play');
              }}
              onTrainLine={(repId, lineId) => {
                onTrainLine(repId, lineId);
                go('drills');
              }}
            />
          </Suspense>
        )}
        {pane('drills', <OpeningsView onNemesisUpdated={onNemesisUpdated} initialLine={initialLine} />)}
      </div>
    </div>
  );
};

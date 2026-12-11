import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, GraduationCap, Lightbulb, Swords } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { OpeningsView } from './OpeningsView';
import { LearnView, type LearnRequest } from './LearnView';
import { CoursesView } from './CoursesView';
import type { PlayRequest } from './OpeningPlayView';
import type { StudyRequest } from '../explorer/OpeningExplorerView';

const OpeningPlayView = lazy(() =>
  import('./OpeningPlayView').then((m) => ({ default: m.OpeningPlayView }))
);
const OpeningExplorerView = lazy(() =>
  import('../explorer/OpeningExplorerView').then((m) => ({ default: m.OpeningExplorerView }))
);

type Section = 'learn' | 'courses' | 'play' | 'study' | 'drills';

const OPENINGS_SECTIONS = new Set<Section>(['learn', 'courses', 'play', 'study', 'drills']);
const isOpeningsSection = (s: string | null): s is Section =>
  s !== null && OPENINGS_SECTIONS.has(s as Section);

interface Props {
  onNemesisUpdated: () => void;
  initialLine: { repId: string; lineId: string } | null;
  initialCourse?: { name: string; nonce: number } | null;
  onTrainLine: (repId: string, lineId: string) => void;
}

/**
 * Streamlined 4-tab Openings Hub (Learn · Courses · Play · Drills) with the Move Tree explorer
 * accessible directly from any course so the top bar stays clean and uncluttered.
 */
export const OpeningsHub: React.FC<Props> = ({
  onNemesisUpdated,
  initialLine,
  initialCourse,
  onTrainLine,
}) => {
  const { activeSection, setActiveSection } = useAppStore();
  const initialSection: Section = isOpeningsSection(activeSection) ? activeSection : 'learn';
  const [section, setSection] = useState<Section>(initialSection);
  const [opened, setOpened] = useState<Set<Section>>(new Set<Section>([initialSection]));
  const [playRequest, setPlayRequest] = useState<PlayRequest | null>(null);
  const [learnRequest, setLearnRequest] = useState<LearnRequest | null>(null);
  const [studyRequest, setStudyRequest] = useState<StudyRequest | null>(null);

  const go = useCallback(
    (s: Section, recordHistory = true) => {
      setSection(s);
      setOpened((prev) => (prev.has(s) ? prev : new Set(prev).add(s)));
      if (recordHistory) setActiveSection(s === 'learn' ? null : s);
    },
    [setActiveSection]
  );

  // Sync when Browser Back/Forward changes the sub-section hash.
  useEffect(() => {
    const next: Section = isOpeningsSection(activeSection) ? activeSection : 'learn';
    if (next !== section) {
      setSection(next);
      setOpened((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
    }
  }, [activeSection, section]);

  useEffect(() => {
    if (initialCourse) {
      go('courses');
    }
  }, [initialCourse, go]);

  const tab = (id: Section, label: string, Icon: React.FC<{ className?: string }>) => (
    <button
      onClick={() => go(id)}
      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
        section === id || (id === 'courses' && section === 'study')
          ? 'bg-[#2c2a26] text-white ring-1 ring-white/15'
          : 'text-zinc-400 hover:text-zinc-200'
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
        {tab('learn', 'Learn', Lightbulb)}
        {tab('courses', 'Courses', GraduationCap)}
        {tab('play', 'Play', Swords)}
        {tab('drills', 'Drills', BookOpen)}
        {section === 'study' && (
          <button
            onClick={() => go('courses')}
            className="ml-auto px-2.5 py-1 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Courses
          </button>
        )}
      </div>
      <div className="flex-1 min-h-0">
        {pane(
          'learn',
          <LearnView
            request={learnRequest}
            onPlay={(launch) => {
              setPlayRequest({ ...launch, nonce: Date.now() });
              go('play');
            }}
          />
        )}
        {pane(
          'courses',
          <CoursesView
            active={section === 'courses'}
            initialCourse={initialCourse}
            onLearn={(launch) => {
              setLearnRequest({ ...launch, nonce: Date.now() });
              go('learn');
            }}
            onPlay={(launch) => {
              setPlayRequest({ ...launch, nonce: Date.now() });
              go('play');
            }}
            onStudy={(ucis) => {
              setStudyRequest({ ucis, nonce: Date.now() });
              go('study');
            }}
            onDrill={(repId, lineId) => {
              onTrainLine(repId, lineId);
              go('drills');
            }}
          />
        )}
        {pane(
          'play',
          <Suspense fallback={null}>
            <OpeningPlayView
              active={section === 'play'}
              request={playRequest}
              onNemesisUpdated={onNemesisUpdated}
              onBrowse={() => go('courses')}
            />
          </Suspense>
        )}
        {pane(
          'study',
          <Suspense fallback={null}>
            <OpeningExplorerView
              request={studyRequest}
              onPlay={(launch) => {
                setPlayRequest({ ...launch, nonce: Date.now() });
                go('play');
              }}
            />
          </Suspense>
        )}
        {pane('drills', <OpeningsView active={section === 'drills'} onNemesisUpdated={onNemesisUpdated} initialLine={initialLine} />)}
      </div>
    </div>
  );
};

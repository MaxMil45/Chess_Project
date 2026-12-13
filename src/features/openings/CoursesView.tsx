import React, { useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  GraduationCap,
  Play,
  Puzzle,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  Star,
  Swords,
  Target,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import { loadOpeningTree, type OpeningTree } from '../../data/openingTree';
import { tryMoveUci } from '../../utils/chessHelpers';
import {
  BLACK_STARTERS,
  buildCourses,
  WHITE_STARTERS,
  type Course,
  type PlayLaunch,
} from './courses';
import { buildVariationDeck, type VariationLine } from './learn';
import { loadAllMastery, type VariationMastery } from './mastery';
import { matchOpeningQuery } from './openingSearch';
import { findPlaybookByName } from './playbooks';
import { coverage, loadVisits, pgnToUcis } from './openingStats';
import { removeSaved, saveOpening, savedId, useSavedOpenings, type SavedOpening } from './savedOpenings';
import { getOpeningInfo, type OpeningInfo, type OpeningStyle } from '../../data/openingEncyclopedia';
import { buildOpeningAdvisor, normalizeOpeningKey, type PersonalRecord } from '../../analysis/openingAdvisor';
import { scoreOf } from '../stats/allTime';
import { useReviewedGames } from '../review/useReviewedGames';
import { db } from '../../db/database';
import type { ArchiveGame, Color } from '../../types/chess';

export type CourseLearnLaunch = PlayLaunch & {
  mode?: 'deck' | 'lesson' | 'quiz';
  variationId?: string;
};

interface Props {
  /** True while this tab is on screen (progress is re-read each time it is shown). */
  active: boolean;
  initialCourse?: { name: string; nonce: number } | null;
  onPlay: (launch: PlayLaunch) => void;
  onLearn: (launch: CourseLearnLaunch) => void;
  onStudy: (ucis: string[]) => void;
  onDrill: (repId: string, lineId: string) => void;
}

const compactMoves = (pgn: string) => pgn.replace(/(\d+)\.\s+/g, '$1.');

type SideFilter = 'all' | 'w' | 'b';
type SubFilter = 'all' | 'playbooks' | 'beginner' | 'gambit' | 'vs-e4' | 'vs-d4';
type MoveGroup = 'all' | 'e4' | 'd4' | 'flank' | 'other';

const STYLE_BADGE: Record<OpeningStyle, string> = {
  Solid: 'bg-sky-500/15 text-sky-300 border-sky-500/25',
  Universal: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25',
  Positional: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/25',
  Tactical: 'bg-amber-500/15 text-amber-300 border-amber-500/25',
  Aggressive: 'bg-rose-500/15 text-rose-300 border-rose-500/25',
  Gambit: 'bg-orange-500/15 text-orange-300 border-orange-500/25',
};

function formatUcisPreview(ucis: string[], maxPlies = 12): string {
  const ch = new Chess();
  const out: string[] = [];
  for (let i = 0; i < Math.min(ucis.length, maxPlies); i++) {
    const m = tryMoveUci(ch, ucis[i]);
    if (!m) break;
    out.push(m.color === 'w' ? `${Math.floor(i / 2) + 1}.${m.san}` : m.san);
  }
  return out.join(' ') + (ucis.length > maxPlies ? ' …' : '');
}

function replayUcis(ucis: string[]): { fen: string; last: [string, string] | null } {
  const ch = new Chess();
  let last: [string, string] | null = null;
  for (const u of ucis) {
    const m = tryMoveUci(ch, u);
    if (!m) break;
    last = [m.from, m.to];
  }
  return { fen: ch.fen(), last };
}

function sideDescription(role: OpeningInfo['role'], defaultColor: Color): string {
  if (defaultColor === 'b') {
    if (role === 'Black vs 1.e4') return 'Black opening · Played against 1.e4';
    if (role === 'Black vs 1.d4') return 'Black opening · Played against 1.d4';
    return 'Black opening · Universal defense';
  }
  if (role === 'White 1.e4') return 'White opening · Starts with 1.e4';
  if (role === 'White 1.d4') return 'White opening · Starts with 1.d4';
  return 'White opening · Flank system';
}

export const CoursesView: React.FC<Props> = ({
  active,
  initialCourse,
  onPlay,
  onLearn,
  onStudy,
  onDrill,
}) => {
  const { boardTheme, defaultAccount } = useAppStore();
  const saved = useSavedOpenings();

  const [tree, setTree] = useState<OpeningTree | null>(null);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [sideFilter, setSideFilter] = useState<SideFilter>('all');
  const [subFilter, setSubFilter] = useState<SubFilter>('all');
  const [moveGroup, setMoveGroup] = useState<MoveGroup>('all');
  const [limit, setLimit] = useState(36);
  const [courseName, setCourseName] = useState<string | null>(null);
  const [color, setColor] = useState<Color>('w');
  const [previewVarIdx, setPreviewVarIdx] = useState(0);
  const [showAllEco, setShowAllEco] = useState(false);
  const [chapterQuery, setChapterQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [archiveGames, setArchiveGames] = useState<ArchiveGame[]>([]);
  const [mastery, setMastery] = useState<Record<string, VariationMastery>>(loadAllMastery);
  const reviewedGames = useReviewedGames();

  // Refresh variation mastery whenever returning to Courses.
  useEffect(() => {
    if (active) setMastery(loadAllMastery());
  }, [active]);

  // Load locally cached Chess.com archive games for the user's default account.
  useEffect(() => {
    let cancelled = false;
    const savedUser = (
      (defaultAccount?.site === 'chesscom' ? defaultAccount.username : '') ||
      localStorage.getItem('kf-chesscom-user') ||
      ''
    )
      .trim()
      .toLowerCase();
    const load = savedUser
      ? db.archiveGames.where('user').equals(savedUser).toArray()
      : db.archiveGames.limit(2000).toArray();
    load
      .then((rows) => {
        if (!cancelled) setArchiveGames(rows);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [active, defaultAccount]);

  const advisor = useMemo(() => buildOpeningAdvisor(archiveGames, reviewedGames), [archiveGames, reviewedGames]);

  useEffect(() => {
    let cancelled = false;
    loadOpeningTree()
      .then((t) => !cancelled && setTree(t))
      .catch((err) => {
        console.error(err);
        if (!cancelled) setLoadError('Could not load the opening book.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const courses = useMemo(() => (tree ? buildCourses(tree) : []), [tree]);
  const byName = useMemo(() => new Map(courses.map((c) => [c.name, c])), [courses]);
  const courseInfoMap = useMemo(() => {
    const m = new Map<string, OpeningInfo>();
    if (!tree) return m;
    for (const c of courses) {
      m.set(
        c.name,
        getOpeningInfo(c.name, {
          defaultColor: c.defaultColor,
          evalCp: tree.evalOf(c.entry.node),
          pgn: c.entry.p,
        })
      );
    }
    return m;
  }, [courses, tree]);

  // Quick mastery count per curated playbook for catalog cards.
  const playbookMasteryMap = useMemo(() => {
    const m = new Map<string, { mastered: number; total: number }>();
    for (const c of courses) {
      const pb = findPlaybookByName(c.name);
      if (!pb) continue;
      const done = pb.variations.filter((v) => mastery[v.id]?.status === 'mastered').length;
      m.set(c.name, { mastered: done, total: pb.variations.length });
    }
    return m;
  }, [courses, mastery]);

  const course = courseName ? byName.get(courseName) ?? null : null;

  // Deep-link directly into a course (e.g., from Progress & Plan "Study the Sicilian Defense").
  const appliedCourseNonce = React.useRef<number | null>(null);
  useEffect(() => {
    if (!initialCourse || courses.length === 0 || appliedCourseNonce.current === initialCourse.nonce) return;
    appliedCourseNonce.current = initialCourse.nonce;
    const q = initialCourse.name.trim().toLowerCase().replace(/\bengland\b/g, 'englund');
    const hit =
      byName.get(initialCourse.name.trim()) ??
      courses.find((c) => c.name.toLowerCase().includes(q) || q.includes(c.name.toLowerCase()));
    if (hit) {
      setCourseName(hit.name);
      setColor(saved.find((s) => s.name.split(':')[0].trim() === hit.name)?.color ?? hit.defaultColor);
      setPreviewVarIdx(0);
      setShowAllEco(false);
      setChapterQuery('');
    }
  }, [initialCourse, courses, byName, saved]);

  const whiteStarters = useMemo(
    () => WHITE_STARTERS.map((n) => byName.get(n)).filter((c): c is Course => !!c),
    [byName]
  );
  const blackStarters = useMemo(
    () => BLACK_STARTERS.map((n) => byName.get(n)).filter((c): c is Course => !!c),
    [byName]
  );

  // Filtered catalog list using smart fuzzy, alias, diacritic-insensitive, and move-based search.
  const matches = useMemo(() => {
    const q = query.trim();
    const all = [...courses].sort((a, b) => {
      const aPb = findPlaybookByName(a.name) ? 0 : 1;
      const bPb = findPlaybookByName(b.name) ? 0 : 1;
      return aPb - bPb || a.name.localeCompare(b.name);
    });

    const filtered = all.filter((c) => {
      const info = courseInfoMap.get(c.name);
      if (sideFilter !== 'all' && c.defaultColor !== sideFilter) return false;
      const group = info?.role === 'White 1.e4' ? 'e4' : info?.role === 'White 1.d4' ? 'd4' : info?.role === 'White Flank' ? 'flank' : info?.role === 'Black vs 1.e4' ? 'e4' : info?.role === 'Black vs 1.d4' ? 'd4' : 'other';
      if (moveGroup !== 'all' && group !== moveGroup) return false;
      if (subFilter === 'playbooks' && !findPlaybookByName(c.name)) return false;
      if (subFilter === 'beginner' && info?.difficulty !== 'Beginner') return false;
      if (subFilter === 'gambit' && info?.style !== 'Gambit' && !/gambit/i.test(c.name)) return false;
      if (subFilter === 'vs-e4' && info?.role !== 'Black vs 1.e4' && info?.role !== 'Black Universal') return false;
      if (subFilter === 'vs-d4' && info?.role !== 'Black vs 1.d4' && info?.role !== 'Black Universal') return false;
      return true;
    });

    if (!q) return { list: filtered, via: new Map<string, string>() };
    const via = new Map<string, string>();
    const scored: { course: Course; score: number }[] = [];
    for (const c of filtered) {
      const info = courseInfoMap.get(c.name);
      const m = matchOpeningQuery(
        {
          name: c.name,
          eco: c.eco,
          pgn: c.entry.p,
          chapters: c.chapters.map((ch) => ch.title),
          famousPlayers: info?.famousPlayers,
          style: info?.style,
          whyPlay: info?.whyPlay,
          hasPlaybook: Boolean(findPlaybookByName(c.name)),
        },
        q
      );
      if (m) {
        if (m.reason) via.set(c.name, m.reason);
        scored.push({ course: c, score: m.score });
      }
    }
    scored.sort((a, b) => b.score - a.score || b.course.lineCount - a.course.lineCount);
    return { list: scored.map((s) => s.course), via };
  }, [courses, courseInfoMap, query, sideFilter, subFilter, moveGroup]);

  useEffect(() => setLimit(36), [query, sideFilter, subFilter, moveGroup]);

  const openCourse = (c: Course, side?: Color) => {
    setCourseName(c.name);
    setColor(side ?? c.defaultColor);
    setPreviewVarIdx(0);
    setShowAllEco(false);
    setChapterQuery('');
  };

  // Build the live Coach Variation Deck for the currently open course & perspective!
  const courseBaseUcis = useMemo(() => (course ? pgnToUcis(course.entry.p) : []), [course]);
  const courseDeck = useMemo(() => {
    if (!tree || !course) return null;
    return buildVariationDeck(tree, courseBaseUcis, color, course.name);
  }, [tree, course, courseBaseUcis, color]);

  const savedProgress = useMemo(() => {
    const m = new Map<string, { total: number; done: number }>();
    if (!tree) return m;
    const v = loadVisits();
    for (const s of saved) {
      const node = tree.walk(s.saved.ucis);
      if (node !== null) m.set(s.id, coverage(tree, node, s.color, true, v));
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, saved, active]);

  const isSaved = (ucis: string[], side: Color = color) => saved.some((s) => s.id === savedId(side, ucis));

  const toggleSave = async (name: string, ucis: string[]) => {
    if (!tree || ucis.length === 0 || busy) return;
    setBusy(true);
    try {
      const id = savedId(color, ucis);
      if (saved.some((s) => s.id === id)) await removeSaved(id);
      else await saveOpening(tree, { name, ucis, color });
    } catch (err) {
      console.error(err);
    } finally {
      setBusy(false);
    }
  };

  const drillSaved = (s: SavedOpening) => {
    if (s.lines[0]) onDrill(s.id, s.lines[0].id);
  };

  if (loadError) return <div className="h-full flex items-center justify-center text-sm text-rose-300">{loadError}</div>;
  if (!tree)
    return (
      <div className="h-full flex items-center justify-center">
        <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
      </div>
    );

  // ───────────────────────── Course Detail Page ─────────────────────────
  if (course && courseDeck) {
    const ownerColor = course.defaultColor;
    const isOwnerSide = color === ownerColor;
    const counterColor: Color = ownerColor === 'w' ? 'b' : 'w';
    const courseInfo =
      courseInfoMap.get(course.name) ??
      getOpeningInfo(course.name, {
        defaultColor: course.defaultColor,
        evalCp: tree.evalOf(course.entry.node),
        pgn: course.entry.p,
      });
    const personal = advisor.personalByOpening.get(normalizeOpeningKey(course.name));
    const variations = courseDeck.variations;
    const activeVariation = variations[previewVarIdx] ?? variations[0];
    const previewBoard = replayUcis(activeVariation?.ucis ?? courseBaseUcis);
    const masteredCount = variations.filter((v) => mastery[v.id]?.status === 'mastered').length;
    const masteryPct = Math.round((masteredCount / Math.max(1, variations.length)) * 100);
    const courseSaved = isSaved(courseBaseUcis);

    const filteredEcoChapters = course.chapters.filter(
      (c) => !chapterQuery.trim() || c.title.toLowerCase().includes(chapterQuery.trim().toLowerCase())
    );

    return (
      <div className="h-full overflow-y-auto bg-[#161512] text-[#e8e6e1]">
        <div className="max-w-[1100px] mx-auto p-5 lg:p-7 space-y-5">
          {/* Top bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              onClick={() => setCourseName(null)}
              className="px-3 py-1.5 rounded-lg bg-[#23221e] hover:bg-[#2f2d28] text-xs font-semibold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> All Courses
            </button>

            {/* Crystal-clear perspective switcher: Learn to play it vs Learn to beat it */}
            <div className="flex items-center gap-1.5 rounded-xl bg-[#1e1d1a] border border-white/[0.08] p-1 text-[11px] font-bold">
              <button
                onClick={() => {
                  setColor(ownerColor);
                  setPreviewVarIdx(0);
                }}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition ${
                  isOwnerSide ? 'bg-[#81b64c] text-[#161512]' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span className="text-sm leading-none">{ownerColor === 'w' ? '♔' : '♚'}</span>
                Learn as {ownerColor === 'w' ? 'White' : 'Black'}
              </button>
              <button
                onClick={() => {
                  setColor(counterColor);
                  setPreviewVarIdx(0);
                }}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition ${
                  !isOwnerSide ? 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/40' : 'text-zinc-400 hover:text-zinc-200'
                }`}
                title={`Practice playing ${counterColor === 'w' ? 'White' : 'Black'} to counter ${course.name}`}
              >
                <Shield className="w-3.5 h-3.5" />
                Beat it as {counterColor === 'w' ? 'White' : 'Black'}
              </button>
            </div>
          </div>

          {/* Course Hero Card */}
          <div className="rounded-2xl bg-[#1d1c19] border border-white/[0.08] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <ColorBadge color={ownerColor} label={sideDescription(courseInfo.role, ownerColor)} />
                  {courseDeck.curated && (
                    <span className="px-2 py-0.5 rounded-full bg-[#81b64c]/20 text-[#9ad163] border border-[#81b64c]/35 text-[10px] font-extrabold flex items-center gap-1">
                      <Bot className="w-3 h-3" /> Coach Playbook
                    </span>
                  )}
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${STYLE_BADGE[courseInfo.style]}`}>
                    {courseInfo.style}
                  </span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#262522] text-zinc-300">
                    {courseInfo.difficulty}
                  </span>
                  <span className="text-[11px] font-mono text-zinc-500">{course.eco}</span>
                </div>
                <h1 className="text-2xl font-extrabold text-white tracking-tight">{course.name}</h1>
                <p className="text-xs text-zinc-200 font-medium leading-relaxed max-w-2xl">{courseInfo.whyPlay}</p>
              </div>

              <button
                onClick={() => void toggleSave(course.name, courseBaseUcis)}
                disabled={busy}
                className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 transition ${
                  courseSaved
                    ? 'bg-amber-500/15 text-amber-300 border border-amber-500/35'
                    : 'bg-[#262522] hover:bg-[#312f2b] text-zinc-200 border border-white/[0.07]'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${courseSaved ? 'fill-amber-400 text-amber-400' : ''}`} />
                {courseSaved ? 'Saved in My Openings' : 'Save Course'}
              </button>
            </div>

            {!isOwnerSide && (
              <div className="rounded-xl bg-sky-500/10 border border-sky-500/25 px-3.5 py-2 text-xs text-sky-100 flex items-center gap-2">
                <Shield className="w-4 h-4 text-sky-300 shrink-0" />
                <span>
                  <b>Counter mode:</b> {course.name} is a{' '}
                  <b>{ownerColor === 'w' ? 'White' : 'Black'}</b> opening — you’re currently practicing how to{' '}
                  <b>beat it as {counterColor === 'w' ? 'White' : 'Black'}</b>.
                </span>
              </div>
            )}

            {/* Mastery Progress + Primary Learning Actions */}
            <div className="rounded-xl bg-[#161512] border border-white/[0.06] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <GraduationCap className="w-4 h-4 text-[#81b64c]" />
                  Course Progress ({color === 'w' ? 'as White' : 'as Black'})
                </span>
                <span className="font-mono text-[#9ad163] font-bold">
                  {masteredCount} / {variations.length} variations mastered ({masteryPct}%)
                </span>
              </div>
              <div className="h-2 rounded-full bg-[#24231f] overflow-hidden">
                <div
                  className="h-full bg-[#81b64c] transition-all duration-500"
                  style={{ width: `${masteryPct}%` }}
                />
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  onClick={() =>
                    onLearn({ ucis: courseBaseUcis, color, name: course.name, mode: 'quiz' })
                  }
                  className="px-4 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <Puzzle className="w-4 h-4" /> Quiz All Variations (Move 1)
                </button>
                <button
                  onClick={() =>
                    onLearn({ ucis: courseBaseUcis, color, name: course.name, mode: 'lesson' })
                  }
                  className="px-4 py-2.5 rounded-xl bg-[#262522] hover:bg-[#32302b] text-zinc-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Bot className="w-4 h-4 text-[#81b64c]" /> Study with Coach
                </button>
                <button
                  onClick={() => onPlay({ ucis: courseBaseUcis, color, name: course.name })}
                  className="px-4 py-2.5 rounded-xl bg-[#262522] hover:bg-[#32302b] text-zinc-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Swords className="w-4 h-4 text-sky-400" /> Play Full Game
                </button>
              </div>
            </div>

            {/* Why Play This Opening — Concrete Goals & Traps BEFORE memorizing moves */}
            <div className="space-y-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#9ad163] flex items-center gap-1.5">
                <Target className="w-3.5 h-3.5" /> Why play {course.name}? — What you’re hunting for
              </div>
              <div className="grid sm:grid-cols-3 gap-2.5">
                {courseInfo.keyGoals.map((g, i) => (
                  <div key={g.label} className="rounded-xl bg-[#161512] border border-white/[0.06] p-3 space-y-1">
                    <div className="text-xs font-extrabold text-white flex items-center gap-1.5">
                      <span className="w-4 h-4 rounded-md bg-[#81b64c]/20 text-[#9ad163] text-[10px] font-mono font-bold flex items-center justify-center shrink-0">
                        {i + 1}
                      </span>
                      <span className="truncate">{g.label}</span>
                    </div>
                    <p className="text-[11px] text-zinc-400 leading-snug">{g.detail}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* The Big Idea & Watch Out */}
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="rounded-xl bg-[#161512] border border-white/[0.05] p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300 mb-1">
                  Core Setup & Plan
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">{courseDeck.plan}</p>
              </div>
              <div className="rounded-xl bg-[#161512] border border-white/[0.05] p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-amber-400 mb-1">
                  Watch Out For
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">{courseDeck.watchOut}</p>
              </div>
            </div>
          </div>

          {/* Two-column curriculum + sticky board preview */}
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-5 items-start">
            {/* Left: Core Variations Deck */}
            <div className="space-y-4 min-w-0">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[#81b64c]" />
                    Core Variations to Master ({variations.length})
                  </h2>
                  <span className="text-[11px] text-zinc-500">Click Study or Drill on any line</span>
                </div>

                {variations.map((v, idx) => {
                  const m = mastery[v.id];
                  const status = m?.status ?? 'new';
                  const selected = idx === previewVarIdx;
                  return (
                    <div
                      key={v.id}
                      onMouseEnter={() => setPreviewVarIdx(idx)}
                      onClick={() => setPreviewVarIdx(idx)}
                      className={`rounded-2xl border p-4 transition cursor-pointer ${
                        selected
                          ? 'bg-[#24231f] border-[#81b64c]/45'
                          : 'bg-[#1d1c19] border-white/[0.07] hover:bg-[#22211d]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <VariationTag tag={v.tag} />
                        <span className="text-xs font-extrabold text-white flex-1 min-w-0 truncate">{v.title}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
                            status === 'mastered'
                              ? 'bg-[#81b64c]/20 text-[#9ad163]'
                              : status === 'learning'
                              ? 'bg-sky-500/15 text-sky-300'
                              : 'bg-[#2a2925] text-zinc-400'
                          }`}
                        >
                          {status === 'mastered' ? 'Mastered ✓' : status === 'learning' ? 'Learning' : 'New'}
                        </span>
                      </div>

                      <p className="mt-1.5 text-[11px] text-zinc-400 leading-relaxed">{v.subtitle}</p>
                      <div className="mt-1.5 text-[11px] font-mono text-zinc-500 truncate">
                        {formatUcisPreview(v.ucis, 12)}
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() =>
                            onLearn({
                              ucis: courseBaseUcis,
                              color,
                              name: course.name,
                              mode: 'lesson',
                              variationId: v.id,
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-[#2b2a26] hover:bg-[#37352f] text-zinc-100 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <BookOpen className="w-3.5 h-3.5 text-[#81b64c]" /> Study with Coach
                        </button>
                        <button
                          onClick={() =>
                            onLearn({
                              ucis: courseBaseUcis,
                              color,
                              name: course.name,
                              mode: 'quiz',
                              variationId: v.id,
                            })
                          }
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 cursor-pointer ${
                            status !== 'mastered'
                              ? 'bg-[#81b64c] hover:bg-[#8fc455] text-[#161512]'
                              : 'bg-[#2b2a26] hover:bg-[#37352f] text-zinc-100'
                          }`}
                        >
                          <Target className="w-3.5 h-3.5" /> Drill from Move 1
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Optional expandable full ECO sub-lines (cleanly tucked away for deeper exploration) */}
              {course.chapters.length > 0 && (
                <div className="rounded-2xl bg-[#1d1c19] border border-white/[0.07] overflow-hidden">
                  <button
                    onClick={() => setShowAllEco((v) => !v)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-2 text-xs font-bold text-zinc-300 hover:bg-white/[0.03] cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-zinc-400" />
                      Browse all {course.chapters.length} ECO sub-lines ({course.lineCount} book entries)
                    </span>
                    <ChevronDown className={`w-4 h-4 text-zinc-400 transition ${showAllEco ? 'rotate-180' : ''}`} />
                  </button>
                  {showAllEco && (
                    <div className="border-t border-white/[0.06]">
                      {course.chapters.length > 8 && (
                        <div className="p-3 border-b border-white/[0.05]">
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                            <input
                              value={chapterQuery}
                              onChange={(e) => setChapterQuery(e.target.value)}
                              placeholder="Filter sub-lines…"
                              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#161512] border border-white/[0.08] text-xs outline-none focus:border-[#81b64c]/60 placeholder:text-zinc-500"
                            />
                          </div>
                        </div>
                      )}
                      <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.04]">
                        {filteredEcoChapters.map((ch) => {
                          const ucis = pgnToUcis(ch.entry.p);
                          return (
                            <div
                              key={ch.key}
                              className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-white/[0.02]"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="font-semibold text-zinc-100 truncate">{ch.title}</div>
                                <div className="text-[10px] font-mono text-zinc-500 truncate">
                                  {compactMoves(ch.entry.p)}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  onClick={() => onLearn({ ucis, color, name: ch.entry.n, mode: 'deck' })}
                                  className="px-2.5 py-1 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-[11px] font-bold cursor-pointer"
                                >
                                  Learn
                                </button>
                                <button
                                  onClick={() => onStudy(ucis)}
                                  className="px-2.5 py-1 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-400 hover:text-zinc-200 text-[11px] font-semibold cursor-pointer"
                                >
                                  Tree
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right: Sticky Board Preview & Stats */}
            <div className="rounded-2xl bg-[#1d1c19] border border-white/[0.07] p-4 space-y-3.5 lg:sticky lg:top-4">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  Preview ({color === 'w' ? 'White' : 'Black'} at bottom)
                </div>
                <div className="text-sm font-extrabold text-white leading-snug truncate">
                  {activeVariation?.title ?? course.name}
                </div>
              </div>

              <ChessBoardStage
                fen={previewBoard.fen}
                orientation={color === 'w' ? 'white' : 'black'}
                theme={boardTheme}
                interactive={false}
                lastMove={previewBoard.last}
              />

              <div className="text-[11px] font-mono text-zinc-400 leading-relaxed">
                {formatUcisPreview(activeVariation?.ucis ?? courseBaseUcis, 16)}
              </div>

              <button
                onClick={() => onStudy(activeVariation?.ucis ?? courseBaseUcis)}
                className="w-full py-2 rounded-xl bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5" /> Open in Move Tree Explorer
              </button>

              <div className="pt-2 border-t border-white/[0.06] space-y-3">
                <div>
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-1.5">
                    <span>Typical win rates</span>
                    <span className="font-mono text-zinc-500">W / D / B</span>
                  </div>
                  <MasterWdlBar wdl={courseInfo.wdl} />
                </div>

                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1 mb-1">
                    <Users className="w-3 h-3" /> Played by
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {courseInfo.famousPlayers.map((gm) => (
                      <span
                        key={gm}
                        className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-[#262522] text-zinc-200"
                      >
                        {gm}
                      </span>
                    ))}
                  </div>
                </div>

                {personal && personal.total.games > 0 && (
                  <div className="pt-2 border-t border-white/[0.06] space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Your record</div>
                    <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                      {personal.w.games > 0 && (
                        <span className="text-zinc-200">
                          White:{' '}
                          <strong className={scoreOf(personal.w) >= 0.5 ? 'text-emerald-300' : 'text-rose-300'}>
                            {Math.round(scoreOf(personal.w) * 100)}%
                          </strong>{' '}
                          ({personal.w.games}g)
                        </span>
                      )}
                      {personal.b.games > 0 && (
                        <span className="text-zinc-200">
                          Black:{' '}
                          <strong className={scoreOf(personal.b) >= 0.5 ? 'text-emerald-300' : 'text-rose-300'}>
                            {Math.round(scoreOf(personal.b) * 100)}%
                          </strong>{' '}
                          ({personal.b.games}g)
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap" aria-label="Group openings by first move">
            <span className="text-[11px] font-semibold text-zinc-500">Starting move</span>
            {([
              ['all', 'All'], ['e4', sideFilter === 'b' ? 'vs 1.e4' : '1.e4'],
              ['d4', sideFilter === 'b' ? 'vs 1.d4' : '1.d4'],
              ...(sideFilter !== 'b' ? [['flank', 'Flank openings'] as const] : []),
              ...(sideFilter !== 'w' ? [['other', 'Other defenses'] as const] : []),
            ] as [MoveGroup, string][]).map(([id, label]) => (
              <button key={id} onClick={() => setMoveGroup(id)} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${moveGroup === id ? 'bg-[#81b64c]/20 text-[#9ad163] border border-[#81b64c]/40' : 'bg-[#1d1c19] text-zinc-400 border border-white/[0.07] hover:text-zinc-200'}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ───────────────────────── Course Catalog ─────────────────────────
  const shown = matches.list.slice(0, limit);
  const filtering = query.trim().length > 0 || subFilter !== 'all';

  return (
    <div className="h-full overflow-y-auto bg-[#161512] text-[#e8e6e1]">
      <div className="max-w-[1100px] mx-auto p-5 lg:p-7 space-y-7">
        {/* Header + Search + Prominent White vs Black Switcher */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-4">
            <div>
              <h1 className="text-2xl font-extrabold text-white tracking-tight">Opening Courses</h1>
              <p className="text-xs text-zinc-400 mt-0.5">
                Every course is labeled clearly for <b className="text-zinc-200">♔ White</b> or{' '}
                <b className="text-zinc-200">♚ Black</b> — study with the Coach, then drill all variations from Move 1.
              </p>
            </div>
            <div className="relative ml-auto w-full sm:w-96">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name, moves (1.d4 e5), trap (Fried Liver), or GM…"
                className="w-full pl-9 pr-8 py-2 rounded-xl bg-[#262522] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-[#81b64c]/60"
              />
              {query && (
                <button
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Big Binary Side Switcher + Refinement Pills */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-xl bg-[#1d1c19] border border-white/[0.08] p-1 gap-1">
              <button
                onClick={() => setSideFilter('all')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition ${
                  sideFilter === 'all' ? 'bg-[#81b64c] text-[#161512]' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                All Openings
              </button>
              <button
                onClick={() => {
                  setSideFilter('w');
                  if (subFilter === 'vs-e4' || subFilter === 'vs-d4') setSubFilter('all');
                }}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition ${
                  sideFilter === 'w'
                    ? 'bg-zinc-100 text-[#161512] shadow-sm'
                    : 'text-zinc-300 hover:bg-white/[0.05]'
                }`}
              >
                <span className="text-sm leading-none">♔</span> Play as White
              </button>
              <button
                onClick={() => setSideFilter('b')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition ${
                  sideFilter === 'b'
                    ? 'bg-[#2f2e2a] text-white ring-1 ring-white/30'
                    : 'text-zinc-300 hover:bg-white/[0.05]'
                }`}
              >
                <span className="text-sm leading-none">♚</span> Play as Black
              </button>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'all', label: 'All styles' },
                  { id: 'playbooks', label: 'Coach Playbooks' },
                  { id: 'beginner', label: 'Beginner' },
                  { id: 'gambit', label: 'Gambits & Traps' },
                  ...(sideFilter !== 'w'
                    ? [
                        { id: 'vs-e4' as const, label: 'Black vs 1.e4' },
                        { id: 'vs-d4' as const, label: 'Black vs 1.d4' },
                      ]
                    : []),
                ] as { id: SubFilter; label: string }[]
              ).map((pill) => (
                <button
                  key={pill.id}
                  onClick={() => setSubFilter(pill.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                    subFilter === pill.id
                      ? 'bg-[#81b64c]/20 text-[#9ad163] border border-[#81b64c]/40'
                      : 'bg-[#1d1c19] text-zinc-400 hover:text-zinc-200 border border-white/[0.07]'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Personalized Recommendations */}
        {!filtering && sideFilter === 'all' && (
          advisor.hasData && advisor.recommendations.length > 0 ? (
            <section className="rounded-2xl bg-[#1d1c19] border border-[#81b64c]/30 p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#81b64c]" />
                  <h2 className="text-sm font-extrabold text-white">Recommended for you</h2>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#262522] text-zinc-300">
                    {advisor.playerStyle} profile · {advisor.sourceLabel}
                  </span>
                </div>
                {advisor.blackDiagnosis?.isReactionary && (
                  <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" /> Reactionary as Black — starter kit suggested
                  </span>
                )}
              </div>

              {(advisor.strengths.length > 0 || advisor.weaknesses.length > 0) && (
                <div className="grid sm:grid-cols-2 gap-2.5 text-[11px]">
                  {advisor.strengths[0] && (
                    <div className="rounded-xl bg-[#161512] border border-emerald-500/20 px-3 py-2 flex items-start gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-emerald-300">Strength:</span>{' '}
                        <span className="text-zinc-200 font-semibold">{advisor.strengths[0].title}</span>
                        <span className="text-zinc-400"> — {advisor.strengths[0].detail}</span>
                      </div>
                    </div>
                  )}
                  {advisor.weaknesses[0] && (
                    <div className="rounded-xl bg-[#161512] border border-rose-500/20 px-3 py-2 flex items-start gap-2">
                      <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-rose-300">Focus area:</span>{' '}
                        <span className="text-zinc-200 font-semibold">{advisor.weaknesses[0].title}</span>
                        <span className="text-zinc-400"> — {advisor.weaknesses[0].detail}</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5">
                {advisor.recommendations.map((rec) => {
                  const target = byName.get(rec.courseName);
                  return (
                    <button
                      key={`${rec.color}-${rec.courseName}`}
                      onClick={() => target && openCourse(target, rec.color)}
                      disabled={!target}
                      className="text-left rounded-xl bg-[#161512] border border-white/[0.07] hover:border-[#81b64c]/60 p-3 transition cursor-pointer flex flex-col gap-2"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <ColorBadge color={rec.color} compact />
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#81b64c]/15 text-[#9ad163] truncate">
                          {rec.badge}
                        </span>
                      </div>
                      <div className="text-sm font-extrabold text-white leading-snug">{rec.courseName}</div>
                      <p className="text-[11px] text-zinc-400 leading-snug line-clamp-2">{rec.reason}</p>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : (
            <div className="rounded-2xl bg-[#1d1c19] border border-white/[0.07] px-4 py-3 flex items-center gap-3 text-xs text-zinc-400">
              <Compass className="w-4 h-4 text-[#81b64c] shrink-0" />
              <span>
                Import your Chess.com username in <b className="text-zinc-200">Stats</b> (or analyse games in{' '}
                <b className="text-zinc-200">Review</b>) to unlock personalized opening recommendations.
              </span>
            </div>
          )
        )}

        {/* My Saved Openings */}
        {!filtering && saved.length > 0 && (
          <section className="space-y-2.5">
            <SectionTitle icon={<Star className="w-4 h-4 text-amber-400" />} title="My Saved Openings" />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {saved.map((s) => {
                const p = savedProgress.get(s.id);
                const courseFor = byName.get(s.name.split(':')[0].trim());
                return (
                  <div key={s.id} className="rounded-2xl bg-[#1d1c19] border border-white/[0.07] p-3.5 space-y-2.5">
                    <div className="flex items-start gap-2.5">
                      <ColorBadge color={s.color} compact />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-white leading-snug truncate">{s.name}</div>
                        <div className="text-[10px] text-zinc-500">
                          {s.lines.length} drill lines{p && p.total > 0 && ` · faced ${p.done}/${p.total}`}
                        </div>
                      </div>
                      <button
                        onClick={() => void removeSaved(s.id)}
                        title="Remove from my openings"
                        className="text-zinc-500 hover:text-rose-300 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        onClick={() =>
                          onLearn({ ucis: s.saved.ucis, color: s.color, name: s.name, mode: 'quiz' })
                        }
                        className="flex-1 py-1.5 rounded-lg bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-[11px] font-extrabold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Puzzle className="w-3 h-3" /> Quiz
                      </button>
                      <button
                        onClick={() => onPlay({ ucis: s.saved.ucis, color: s.color, name: s.name })}
                        className="flex-1 py-1.5 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Play className="w-3 h-3 fill-current" /> Play
                      </button>
                      <button
                        onClick={() => drillSaved(s)}
                        disabled={s.lines.length === 0}
                        className="flex-1 py-1.5 rounded-lg bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-40 text-zinc-100 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Zap className="w-3 h-3 text-amber-400" /> Drills
                      </button>
                      {courseFor && (
                        <button
                          onClick={() => openCourse(courseFor, s.color)}
                          className="flex-1 py-1.5 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-[11px] font-semibold cursor-pointer"
                        >
                          Course
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Repertoire-First Curated Starter Tracks: clearly separated White vs Black! */}
        {!filtering && (sideFilter === 'all' || sideFilter === 'b') && (
          <section className="space-y-3">
            <SectionTitle
              icon={<span className="text-base leading-none text-zinc-200">♚</span>}
              title="Build Your Black Repertoire"
              hint="Defenses & surprise gambits you play with the Black pieces"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {blackStarters.map((c) => (
                <CourseCard
                  key={c.name}
                  course={c}
                  info={courseInfoMap.get(c.name) ?? getOpeningInfo(c.name, { defaultColor: c.defaultColor })}
                  personal={advisor.personalByOpening.get(normalizeOpeningKey(c.name))}
                  playbookMastery={playbookMasteryMap.get(c.name)}
                  onOpen={() => openCourse(c)}
                />
              ))}
            </div>
          </section>
        )}

        {!filtering && (sideFilter === 'all' || sideFilter === 'w') && (
          <section className="space-y-3">
            <SectionTitle
              icon={<span className="text-base leading-none text-zinc-100">♔</span>}
              title="Build Your White Repertoire"
              hint="First-move weapons you initiate with the White pieces"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {whiteStarters.map((c) => (
                <CourseCard
                  key={c.name}
                  course={c}
                  info={courseInfoMap.get(c.name) ?? getOpeningInfo(c.name, { defaultColor: c.defaultColor })}
                  personal={advisor.personalByOpening.get(normalizeOpeningKey(c.name))}
                  playbookMastery={playbookMasteryMap.get(c.name)}
                  onOpen={() => openCourse(c)}
                />
              ))}
            </div>
          </section>
        )}

        {/* Full Searchable Opening Library */}
        <section className="space-y-3">
          <SectionTitle
            title={
              filtering || sideFilter !== 'all'
                ? `${matches.list.length} opening${matches.list.length === 1 ? '' : 's'}`
                : 'Full Opening Library'
            }
            hint={
              filtering || sideFilter !== 'all'
                ? undefined
                : `${courses.length} merged opening families · every card shows White or Black ownership`
            }
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {shown.map((c) => (
              <CourseCard
                key={c.name}
                course={c}
                info={courseInfoMap.get(c.name) ?? getOpeningInfo(c.name, { defaultColor: c.defaultColor })}
                personal={advisor.personalByOpening.get(normalizeOpeningKey(c.name))}
                playbookMastery={playbookMasteryMap.get(c.name)}
                via={matches.via.get(c.name)}
                onOpen={() => openCourse(c)}
              />
            ))}
          </div>
          {matches.list.length > limit && (
            <button
              onClick={() => setLimit((l) => l + 48)}
              className="w-full py-2.5 rounded-xl bg-[#1d1c19] hover:bg-[#262522] text-xs font-semibold text-[#9ad163] cursor-pointer"
            >
              Show more ({matches.list.length - limit} remaining)
            </button>
          )}
          {matches.list.length === 0 && (
            <div className="py-8 text-center text-xs text-zinc-500">No opening matches “{query}”.</div>
          )}
        </section>
      </div>
    </div>
  );
};

// ───────────────────────── Visual Sub-components ─────────────────────────

const ColorBadge: React.FC<{ color: Color; label?: string; compact?: boolean }> = ({ color, label, compact }) => (
  <span
    className={`inline-flex items-center gap-1 rounded-full font-extrabold shrink-0 ${
      compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'
    } ${
      color === 'w'
        ? 'bg-zinc-100 text-[#161512]'
        : 'bg-[#11100e] text-zinc-100 border border-white/25'
    }`}
  >
    <span className="leading-none">{color === 'w' ? '♔' : '♚'}</span>
    {label ?? (color === 'w' ? 'White' : 'Black')}
  </span>
);

const VariationTag: React.FC<{ tag: VariationLine['tag'] }> = ({ tag }) => {
  const cls =
    tag === 'Trap'
      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
      : tag === 'Main Line'
      ? 'bg-[#81b64c]/15 text-[#9ad163] border-[#81b64c]/30'
      : tag === 'Refutation'
      ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
      : 'bg-sky-500/15 text-sky-300 border-sky-500/25';
  return <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${cls}`}>{tag}</span>;
};

const SectionTitle: React.FC<{ title: string; hint?: string; icon?: React.ReactNode }> = ({ title, hint, icon }) => (
  <div className="flex items-baseline gap-2 flex-wrap">
    {icon}
    <h2 className="text-sm font-extrabold text-white">{title}</h2>
    {hint && <span className="text-[11px] text-zinc-500">{hint}</span>}
  </div>
);

const MasterWdlBar: React.FC<{ wdl: [number, number, number]; compact?: boolean }> = ({ wdl, compact }) => (
  <div className="space-y-1">
    <div className="flex h-1.5 rounded-full overflow-hidden bg-[#2b2a26]">
      <div className="bg-zinc-200" style={{ width: `${wdl[0]}%` }} title={`White wins ${wdl[0]}%`} />
      <div className="bg-zinc-500" style={{ width: `${wdl[1]}%` }} title={`Draws ${wdl[1]}%`} />
      <div className="bg-zinc-800" style={{ width: `${wdl[2]}%` }} title={`Black wins ${wdl[2]}%`} />
    </div>
    <div className={`flex justify-between font-mono text-zinc-500 ${compact ? 'text-[9px]' : 'text-[10px]'}`}>
      <span>W {wdl[0]}%</span>
      <span>D {wdl[1]}%</span>
      <span>B {wdl[2]}%</span>
    </div>
  </div>
);

const CourseCard: React.FC<{
  course: Course;
  info: OpeningInfo;
  personal?: PersonalRecord;
  playbookMastery?: { mastered: number; total: number };
  via?: string;
  onOpen: () => void;
}> = ({ course, info, personal, playbookMastery, via, onOpen }) => {
  const isWhite = course.defaultColor === 'w';
  const shortContext = info.role.replace(/^(White|Black)\s*/i, '').trim();
  const personalScore = personal && personal.total.games > 0 ? Math.round(scoreOf(personal.total) * 100) : null;
  const personalTone =
    personalScore === null
      ? ''
      : personalScore >= 52
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : personalScore < 45
      ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
      : 'bg-amber-500/15 text-amber-300 border-amber-500/30';

  return (
    <button
      onClick={onOpen}
      className="group text-left rounded-2xl bg-[#1d1c19] border border-white/[0.08] hover:border-[#81b64c]/60 hover:bg-[#23221e] overflow-hidden transition cursor-pointer flex flex-col"
    >
      {/* Clear top color accent strip: ivory for White openings, dark slate for Black openings */}
      <div className={`h-1 w-full ${isWhite ? 'bg-zinc-200/80' : 'bg-zinc-700'}`} />

      <div className="p-4 flex flex-col gap-2.5 flex-1">
        {/* Ownership & Playbook row */}
        <div className="flex items-center justify-between gap-1.5 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <ColorBadge
              color={course.defaultColor}
              label={`${isWhite ? 'White' : 'Black'}${shortContext ? ` · ${shortContext}` : ''}`}
              compact
            />
            {playbookMastery && (
              <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded-full bg-[#81b64c]/20 text-[#9ad163] flex items-center gap-0.5">
                <Bot className="w-2.5 h-2.5" /> Coach
              </span>
            )}
          </div>
          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${STYLE_BADGE[info.style]}`}>
            {info.style}
          </span>
        </div>

        {/* Title & opening moves */}
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <div className="text-sm font-extrabold text-white leading-snug group-hover:text-[#9ad163] transition">
              {course.name}
            </div>
            <span className="text-[10px] font-mono text-zinc-600 shrink-0">{course.eco}</span>
          </div>
          <div className="text-[10px] font-mono text-zinc-500 truncate mt-0.5">{compactMoves(course.entry.p)}</div>
        </div>

        <p className="text-[11px] text-zinc-300 leading-snug line-clamp-2">{info.whyPlay}</p>

        {/* Bottom: Mastery bar (for playbooks) or WDL + footer */}
        <div className="mt-auto space-y-2 pt-1">
          {playbookMastery ? (
            <div className="space-y-1">
              <div className="flex justify-between text-[10px]">
                <span className="text-zinc-400 font-semibold">Variation mastery</span>
                <span className="font-mono font-bold text-[#9ad163]">
                  {playbookMastery.mastered}/{playbookMastery.total}
                  {playbookMastery.mastered === playbookMastery.total && playbookMastery.total > 0 ? ' ✓' : ''}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[#2b2a26] overflow-hidden">
                <div
                  className="h-full bg-[#81b64c]"
                  style={{
                    width: `${Math.round((playbookMastery.mastered / Math.max(1, playbookMastery.total)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          ) : (
            <MasterWdlBar wdl={info.wdl} compact />
          )}

          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.05] text-[10px] text-zinc-500">
            <span>{info.difficulty}</span>
            {personalScore !== null && personal ? (
              <span className={`px-1.5 py-0.5 rounded border font-mono font-bold text-[9px] ${personalTone}`}>
                You: {personalScore}% ({personal.total.games}g)
              </span>
            ) : (
              <span className="text-zinc-400 group-hover:text-[#9ad163] font-semibold flex items-center gap-0.5 transition">
                Open course <ChevronRight className="w-3 h-3" />
              </span>
            )}
          </div>
        </div>

        {via && <div className="text-[10px] text-[#9ad163] truncate">Match: {via}</div>}
      </div>
    </button>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import { ArrowLeft, BookOpen, Check, GraduationCap, Play, Search, Shuffle, Star, X, Zap } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import { loadOpeningTree, type OpeningTree } from '../../data/openingTree';
import { tryMoveUci } from '../../utils/chessHelpers';
import { buildCourses, START_HERE, type Course, type PlayLaunch } from './courses';
import { coverage, fmtCp, loadVisits, pgnToUcis, verdict } from './openingStats';
import { removeSaved, saveOpening, savedId, useSavedOpenings, type SavedOpening } from './savedOpenings';
import type { Color } from '../../types/chess';

interface Props {
  /** True while this tab is on screen (progress is re-read each time it is shown). */
  active: boolean;
  initialCourse?: { name: string; nonce: number } | null;
  onPlay: (launch: PlayLaunch) => void;
  onLearn: (launch: PlayLaunch) => void;
  onStudy: (ucis: string[]) => void;
  onDrill: (repId: string, lineId: string) => void;
}

const compactMoves = (pgn: string) => pgn.replace(/(\d+)\.\s+/g, '$1.');
const MAIN = '__main__';

export const CoursesView: React.FC<Props> = ({
  active,
  initialCourse,
  onPlay,
  onLearn,
  onStudy,
  onDrill,
}) => {
  const { boardTheme } = useAppStore();
  const saved = useSavedOpenings();

  const [tree, setTree] = useState<OpeningTree | null>(null);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(48);
  const [courseName, setCourseName] = useState<string | null>(null);
  const [color, setColor] = useState<Color>('w');
  const [chapterKey, setChapterKey] = useState<string>(MAIN);
  const [chapterQuery, setChapterQuery] = useState('');
  const [busy, setBusy] = useState(false);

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
  const course = courseName ? byName.get(courseName) ?? null : null;

  // Deep-link directly into a course (e.g., from Progress & Plan "Study the Sicilian Defense")
  const appliedCourseNonce = React.useRef<number | null>(null);
  useEffect(() => {
    if (!initialCourse || courses.length === 0 || appliedCourseNonce.current === initialCourse.nonce) return;
    appliedCourseNonce.current = initialCourse.nonce;
    const q = initialCourse.name.trim().toLowerCase();
    const hit =
      byName.get(initialCourse.name.trim()) ??
      courses.find((c) => c.name.toLowerCase().includes(q) || q.includes(c.name.toLowerCase()));
    if (hit) {
      setCourseName(hit.name);
      setColor(saved.find((s) => s.name.split(':')[0].trim() === hit.name)?.color ?? hit.defaultColor);
      setChapterKey(MAIN);
      setChapterQuery('');
    }
  }, [initialCourse, courses, byName, saved]);

  // ───────── catalogue ─────────
  const startHere = useMemo(
    () => START_HERE.map((n) => byName.get(n)).filter((c): c is Course => !!c),
    [byName]
  );

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = [...courses].sort((a, b) => a.name.localeCompare(b.name));
    if (!q) return { list: all, via: new Map<string, string>() };
    const via = new Map<string, string>();
    const list = all.filter((c) => {
      if (c.name.toLowerCase().includes(q) || c.eco.toLowerCase() === q) return true;
      const ch = c.chapters.find((x) => x.title.toLowerCase().includes(q));
      if (ch) {
        via.set(c.name, ch.title);
        return true;
      }
      return false;
    });
    // Courses whose own name matches come first.
    list.sort((a, b) => Number(b.name.toLowerCase().includes(q)) - Number(a.name.toLowerCase().includes(q)));
    return { list, via };
  }, [courses, query]);

  useEffect(() => setLimit(48), [query]);

  // ───────── open a course ─────────
  const openCourse = (c: Course, side?: Color) => {
    setCourseName(c.name);
    setColor(side ?? saved.find((s) => s.name.split(':')[0].trim() === c.name)?.color ?? c.defaultColor);
    setChapterKey(MAIN);
    setChapterQuery('');
  };

  const chapterUcis = useMemo(() => {
    const m = new Map<string, string[]>();
    if (course) {
      m.set(MAIN, pgnToUcis(course.entry.p));
      for (const ch of course.chapters) m.set(ch.key, pgnToUcis(ch.entry.p));
    }
    return m;
  }, [course]);

  const progress = useMemo(() => {
    const m = new Map<string, { total: number; done: number }>();
    if (!tree || !course) return m;
    const v = loadVisits();
    m.set(MAIN, coverage(tree, course.entry.node, color, true, v));
    for (const ch of course.chapters) m.set(ch.key, coverage(tree, ch.entry.node, color, true, v));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, course, color, active]);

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

  const selected = useMemo(() => {
    if (!course) return null;
    if (chapterKey === MAIN) return { key: MAIN, title: `${course.name} — starting position`, entry: course.entry };
    const ch = course.chapters.find((c) => c.key === chapterKey);
    return ch ? { key: ch.key, title: ch.entry.n, entry: ch.entry } : null;
  }, [course, chapterKey]);

  const selectedUcis = (selected && chapterUcis.get(selected.key)) || [];
  const preview = useMemo(() => {
    const ch = new Chess();
    let last: [string, string] | null = null;
    for (const u of selectedUcis) {
      const m = tryMoveUci(ch, u);
      if (!m) break;
      last = [m.from, m.to];
    }
    return { fen: ch.fen(), last };
  }, [selectedUcis]);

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

  const playChapter = (key: string, entryName: string) => {
    const ucis = chapterUcis.get(key);
    if (ucis && ucis.length) onPlay({ ucis, color, name: entryName });
  };

  const learnChapter = (key: string, entryName: string) => {
    const ucis = chapterUcis.get(key);
    if (ucis && ucis.length) onLearn({ ucis, color, name: entryName });
  };

  const playRandom = () => {
    if (!course) return;
    if (course.chapters.length === 0) return playChapter(MAIN, course.name);
    // Favour variations you have faced the least.
    const weights = course.chapters.map((ch) => {
      const p = progress.get(ch.key);
      const frac = p && p.total > 0 ? p.done / p.total : 0;
      return 1.1 - frac;
    });
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    let pick = course.chapters[course.chapters.length - 1];
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        pick = course.chapters[i];
        break;
      }
    }
    setChapterKey(pick.key);
    playChapter(pick.key, pick.entry.n);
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

  // ───────────────────────── course page ─────────────────────────
  if (course && selected) {
    const chapters = course.chapters.filter(
      (c) => !chapterQuery.trim() || c.title.toLowerCase().includes(chapterQuery.trim().toLowerCase())
    );
    const selProgress = progress.get(selected.key);
    const selVerdict = verdict(tree.evalOf(selected.entry.node), color);
    const selSaved = isSaved(selectedUcis);
    const mainProgress = progress.get(MAIN);

    return (
      <div className="h-full overflow-y-auto bg-[#161512] text-[#e8e6e1]">
        <div className="max-w-[1080px] mx-auto p-5 lg:p-7 space-y-5">
          <button
            onClick={() => setCourseName(null)}
            className="text-xs text-zinc-400 hover:text-white flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> All openings
          </button>

          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <div className="min-w-0">
              <div className="text-[11px] font-mono text-zinc-500">{course.eco}</div>
              <h1 className="text-2xl font-extrabold text-white tracking-tight">{course.name}</h1>
              <p className="text-xs text-zinc-400 mt-0.5">
                {course.chapters.length > 0
                  ? `${course.chapters.length} ${course.chapters.length === 1 ? 'variation' : 'variations'} · ${course.lineCount} named lines`
                  : 'No named variations — use Study to explore the moves'}
                {mainProgress && mainProgress.total > 0 && ` · faced ${mainProgress.done}/${mainProgress.total} opponent replies`}
              </p>
            </div>
            <div className="flex items-center gap-2 ml-auto">
              <div className="flex rounded-lg bg-[#262522] p-0.5 text-[11px] font-bold">
                {(['w', 'b'] as const).map((c) => (
                  <button
                    key={c}
                    onClick={() => setColor(c)}
                    className={`px-3 py-1.5 rounded-md cursor-pointer transition ${
                      color === c ? 'bg-[#81b64c] text-[#161512]' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    I play {c === 'w' ? 'White' : 'Black'}
                  </button>
                ))}
              </div>
              <button
                onClick={playRandom}
                className="px-4 py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Shuffle className="w-4 h-4" /> Play a random variation
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_370px] gap-5 items-start">
            {/* Chapters */}
            <div className="rounded-2xl bg-[#1d1c19] border border-white/[0.07] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.06] flex items-center gap-3">
                <GraduationCap className="w-4 h-4 text-[#81b64c]" />
                <div className="text-sm font-bold text-white">Variations</div>
                {course.chapters.length > 10 && (
                  <div className="relative ml-auto">
                    <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      value={chapterQuery}
                      onChange={(e) => setChapterQuery(e.target.value)}
                      placeholder="Find a variation…"
                      className="w-44 pl-8 pr-2 py-1.5 rounded-lg bg-[#262522] border border-white/[0.08] text-xs outline-none focus:border-[#81b64c]/60 placeholder:text-zinc-500"
                    />
                  </div>
                )}
              </div>

              <ChapterRow
                active={selected.key === MAIN}
                title="Starting position"
                subtitle={compactMoves(course.entry.p)}
                verdict={verdict(tree.evalOf(course.entry.node), color)}
                prog={progress.get(MAIN)}
                starred={isSaved(chapterUcis.get(MAIN) ?? [])}
                onSelect={() => setChapterKey(MAIN)}
                onPlay={() => playChapter(MAIN, course.name)}
                onStar={() => {
                  setChapterKey(MAIN);
                  void toggleSave(course.name, chapterUcis.get(MAIN) ?? []);
                }}
              />
              {chapters.map((ch) => (
                <ChapterRow
                  key={ch.key}
                  active={selected.key === ch.key}
                  title={ch.title}
                  subtitle={compactMoves(ch.entry.p)}
                  meta={`${ch.lineCount} ${ch.lineCount === 1 ? 'line' : 'lines'}`}
                  verdict={verdict(tree.evalOf(ch.entry.node), color)}
                  prog={progress.get(ch.key)}
                  starred={isSaved(chapterUcis.get(ch.key) ?? [])}
                  onSelect={() => setChapterKey(ch.key)}
                  onPlay={() => playChapter(ch.key, ch.entry.n)}
                  onStar={() => {
                    setChapterKey(ch.key);
                    void toggleSave(ch.entry.n, chapterUcis.get(ch.key) ?? []);
                  }}
                />
              ))}
              {chapters.length === 0 && course.chapters.length > 0 && (
                <div className="p-5 text-xs text-zinc-500 text-center">No variation matches “{chapterQuery}”.</div>
              )}
            </div>

            {/* Selected variation */}
            <div className="rounded-2xl bg-[#1d1c19] border border-white/[0.07] p-4 space-y-3 lg:sticky lg:top-4">
              <div>
                <div className="text-[10px] font-mono text-zinc-500">{selected.entry.e}</div>
                <div className="text-sm font-extrabold text-white leading-snug">{selected.title}</div>
              </div>
              <ChessBoardStage
                fen={preview.fen}
                orientation={color === 'w' ? 'white' : 'black'}
                theme={boardTheme}
                interactive={false}
                lastMove={preview.last}
                onMove={() => undefined}
              />
              <div className="text-[11px] font-mono text-zinc-400 leading-relaxed">{compactMoves(selected.entry.p)}</div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold" style={{ color: selVerdict.color }}>
                  {selVerdict.text}
                </span>
                <span className="text-zinc-500 font-mono">engine {fmtCp(tree.evalOf(selected.entry.node))}</span>
              </div>
              {selProgress && selProgress.total > 0 && (
                <div>
                  <div className="flex justify-between text-[10px] text-zinc-500 mb-1">
                    <span>Opponent replies faced</span>
                    <span className="font-mono">
                      {selProgress.done}/{selProgress.total}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#2b2a26] overflow-hidden">
                    <div className="h-full bg-[#81b64c]" style={{ width: `${(selProgress.done / selProgress.total) * 100}%` }} />
                  </div>
                </div>
              )}

              <button
                onClick={() => learnChapter(selected.key, selected.entry.n)}
                className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
              >
                <GraduationCap className="w-4 h-4" /> Learn this variation
              </button>
              <button
                onClick={() => playChapter(selected.key, selected.entry.n)}
                className="w-full py-2 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" /> Play it against the computer
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => onStudy(selectedUcis)}
                  className="py-2 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" /> Study moves
                </button>
                <button
                  onClick={() => void toggleSave(selected.entry.n, selectedUcis)}
                  disabled={busy}
                  className={`py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                    selSaved
                      ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]/40'
                      : 'bg-[#2c2a26] hover:bg-[#383631] text-zinc-100'
                  }`}
                >
                  {selSaved ? <Check className="w-3.5 h-3.5" /> : <Star className="w-3.5 h-3.5" />}
                  {selSaved ? 'Saved' : 'Save to my openings'}
                </button>
              </div>
              <p className="text-[10px] text-zinc-500 leading-relaxed">
                Saving keeps this on your “My openings” list as {color === 'w' ? 'White' : 'Black'} and adds its exact lines to
                Drills.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ───────────────────────── catalogue ─────────────────────────
  const shown = matches.list.slice(0, limit);
  const searching = query.trim().length > 0;

  return (
    <div className="h-full overflow-y-auto bg-[#161512] text-[#e8e6e1]">
      <div className="max-w-[1080px] mx-auto p-5 lg:p-7 space-y-7">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-white tracking-tight">Openings</h1>
            <p className="text-xs text-zinc-400 mt-0.5">
              Pick an opening to see every variation, then play it against opponents who vary their replies.
            </p>
          </div>
          <div className="relative ml-auto w-full sm:w-80">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search openings (Four Knights, Najdorf, B12…)"
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#262522] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-[#81b64c]/60"
            />
          </div>
        </div>

        {!searching && (
          <section className="space-y-2.5">
            <SectionTitle icon={<Star className="w-4 h-4 text-amber-400" />} title="My openings" />
            {saved.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/[0.1] px-5 py-4 text-xs text-zinc-400 leading-relaxed">
                Nothing saved yet. Open any course and press <b className="text-zinc-200">Save to my openings</b> on the
                variation you want to practise — it will wait here, ready to play, and its exact lines go to Drills.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {saved.map((s) => {
                  const p = savedProgress.get(s.id);
                  const courseFor = byName.get(s.name.split(':')[0].trim());
                  return (
                    <div key={s.id} className="rounded-2xl bg-[#1d1c19] border border-white/[0.07] p-3.5 space-y-2.5">
                      <div className="flex items-start gap-2">
                        <span
                          className={`mt-1 w-3 h-3 rounded-full shrink-0 border ${
                            s.color === 'w' ? 'bg-zinc-100 border-zinc-400' : 'bg-zinc-900 border-zinc-500'
                          }`}
                          title={s.color === 'w' ? 'You play White' : 'You play Black'}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-white leading-snug truncate">{s.name}</div>
                          <div className="text-[10px] text-zinc-500">
                            {s.color === 'w' ? 'As White' : 'As Black'} · {s.lines.length} drill lines
                            {p && p.total > 0 && ` · faced ${p.done}/${p.total}`}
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
                      {p && p.total > 0 && (
                        <div className="h-1 rounded-full bg-[#2b2a26] overflow-hidden">
                          <div className="h-full bg-[#81b64c]" style={{ width: `${(p.done / p.total) * 100}%` }} />
                        </div>
                      )}
                      <div className="flex gap-1.5">
                        <button
                          onClick={() => onPlay({ ucis: s.saved.ucis, color: s.color, name: s.name })}
                          className="flex-1 py-1.5 rounded-lg bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-[11px] font-extrabold flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Play className="w-3 h-3 fill-current" /> Play
                        </button>
                        <button
                          onClick={() => drillSaved(s)}
                          disabled={s.lines.length === 0}
                          className="flex-1 py-1.5 rounded-lg bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-40 text-zinc-100 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Zap className="w-3 h-3 text-amber-400" /> Drill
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
            )}
          </section>
        )}

        {!searching && (
          <section className="space-y-2.5">
            <SectionTitle title="Start here" hint="The most popular openings" />
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5">
              {startHere.map((c) => (
                <CourseCard key={c.name} course={c} onOpen={() => openCourse(c)} />
              ))}
            </div>
          </section>
        )}

        <section className="space-y-2.5">
          <SectionTitle
            title={searching ? `${matches.list.length} result${matches.list.length === 1 ? '' : 's'}` : 'All openings'}
            hint={searching ? undefined : `${courses.length} openings, A–Z`}
          />
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5">
            {shown.map((c) => (
              <CourseCard key={c.name} course={c} via={matches.via.get(c.name)} onOpen={() => openCourse(c)} />
            ))}
          </div>
          {matches.list.length > limit && (
            <button
              onClick={() => setLimit((l) => l + 60)}
              className="w-full py-2.5 rounded-xl bg-[#1d1c19] hover:bg-[#262522] text-xs font-semibold text-[#9ad163] cursor-pointer"
            >
              Show more
            </button>
          )}
          {matches.list.length === 0 && <div className="py-8 text-center text-xs text-zinc-500">No opening matches “{query}”.</div>}
        </section>
      </div>
    </div>
  );
};

const SectionTitle: React.FC<{ title: string; hint?: string; icon?: React.ReactNode }> = ({ title, hint, icon }) => (
  <div className="flex items-baseline gap-2">
    {icon}
    <h2 className="text-sm font-bold text-white">{title}</h2>
    {hint && <span className="text-[11px] text-zinc-500">{hint}</span>}
  </div>
);

const CourseCard: React.FC<{ course: Course; via?: string; onOpen: () => void }> = ({ course, via, onOpen }) => (
  <button
    onClick={onOpen}
    className="text-left rounded-2xl bg-[#1d1c19] border border-white/[0.07] hover:border-[#81b64c]/50 hover:bg-[#22211d] p-3.5 transition cursor-pointer flex flex-col gap-1.5 min-h-[96px]"
  >
    <div className="text-sm font-bold text-white leading-snug">{course.name}</div>
    <div className="text-[10px] font-mono text-zinc-500 truncate">{compactMoves(course.entry.p)}</div>
    <div className="mt-auto flex items-center justify-between text-[10px] text-zinc-400">
      <span>
        {course.chapters.length > 0 ? `${course.chapters.length} ${course.chapters.length === 1 ? 'variation' : 'variations'}` : `${course.lineCount} ${course.lineCount === 1 ? 'line' : 'lines'}`}
      </span>
      <span className="font-mono text-zinc-600">{course.eco}</span>
    </div>
    {via && <div className="text-[10px] text-[#9ad163] truncate">has: {via}</div>}
  </button>
);

const ChapterRow: React.FC<{
  active: boolean;
  title: string;
  subtitle: string;
  meta?: string;
  verdict: { text: string; color: string };
  prog?: { total: number; done: number };
  starred: boolean;
  onSelect: () => void;
  onPlay: () => void;
  onStar: () => void;
}> = ({ active, title, subtitle, meta, verdict: v, prog, starred, onSelect, onPlay, onStar }) => (
  <div
    onClick={onSelect}
    className={`group flex items-center gap-3 px-4 py-2.5 border-b border-white/[0.04] cursor-pointer transition ${
      active ? 'bg-[#2a2925]' : 'hover:bg-[#232220]'
    }`}
  >
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-2">
        <span className="text-[13px] font-semibold text-zinc-100 truncate">{title}</span>
        {meta && <span className="text-[10px] text-zinc-500 shrink-0">{meta}</span>}
      </div>
      <div className="text-[10px] font-mono text-zinc-500 truncate">{subtitle}</div>
    </div>
    <div className="hidden sm:block w-[84px] shrink-0">
      <div className="text-[10px] font-semibold text-right" style={{ color: v.color }}>
        {v.text}
      </div>
      {prog && prog.total > 0 && (
        <div className="h-1 rounded-full bg-[#2b2a26] overflow-hidden mt-1" title={`${prog.done}/${prog.total} replies faced`}>
          <div className="h-full bg-[#81b64c]" style={{ width: `${(prog.done / prog.total) * 100}%` }} />
        </div>
      )}
    </div>
    <button
      onClick={(e) => {
        e.stopPropagation();
        onStar();
      }}
      title={starred ? 'Remove from my openings' : 'Save to my openings'}
      className="shrink-0 cursor-pointer"
    >
      <Star className={`w-4 h-4 ${starred ? 'fill-amber-400 text-amber-400' : 'text-zinc-600 hover:text-amber-300'}`} />
    </button>
    <button
      onClick={(e) => {
        e.stopPropagation();
        onPlay();
      }}
      className="shrink-0 px-2.5 py-1 rounded-lg bg-[#81b64c]/15 hover:bg-[#81b64c]/30 text-[#9ad163] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
    >
      <Play className="w-3 h-3 fill-current" /> Play
    </button>
  </div>
);

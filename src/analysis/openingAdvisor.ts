/**
 * Deterministic, zero-AI personal repertoire advisor.
 * Analyses the player's local Chess.com archive (and/or Stockfish-reviewed games) to:
 *  - Split normal openings by White vs. Black
 *  - Detect reactionary / unfocused opening play (especially as Black)
 *  - Identify openings you commonly lose to and recommend concrete counter-openings
 *  - Surface personal strengths & weaknesses and tailored opening recommendations
 */
import { hasResult } from '../features/review/gameResult';
import type { ArchiveGame, Color, ReviewedGame } from '../types/chess';
import { computeAllTime, scoreOf, type AllTime, type Tally } from '../features/stats/allTime';
import { aggregatePatterns, TAG_LABEL } from '../features/review/gameStats';
import { detectHabits, HABIT_LABEL, type Habit } from '../features/review/progress';
import { getOpeningInfo, type OpeningInfo } from '../data/openingEncyclopedia';

export interface OpeningStatRow {
  name: string;
  courseName: string;
  tally: Tally;
  score: number;
  share: number;
}

export interface RepertoireDiagnosis {
  color: Color;
  games: number;
  isReactionary: boolean;
  uniqueCount: number;
  topShare: number;
  headline: string;
  detail: string;
}

export interface LosingMatchup {
  color: Color;
  openingName: string;
  courseName: string;
  tally: Tally;
  score: number;
  suggestedCourse: string;
  suggestedColor: Color;
  reason: string;
  info: OpeningInfo;
}

export interface PlayerTrait {
  title: string;
  detail: string;
  metric?: string;
}

export interface OpeningRecommendation {
  courseName: string;
  color: Color;
  badge: string;
  reason: string;
  info: OpeningInfo;
}

export interface PersonalRecord {
  w: Tally;
  b: Tally;
  total: Tally;
}

export interface OpeningAdvisorReport {
  hasData: boolean;
  sourceLabel: string;
  totalGames: number;
  playerStyle: 'Aggressive' | 'Solid' | 'Balanced';
  whiteOpenings: OpeningStatRow[];
  blackOpenings: OpeningStatRow[];
  whiteDiagnosis: RepertoireDiagnosis | null;
  blackDiagnosis: RepertoireDiagnosis | null;
  losingMatchups: LosingMatchup[];
  strengths: PlayerTrait[];
  weaknesses: PlayerTrait[];
  recommendations: OpeningRecommendation[];
  /** Keyed by normalized course/opening name for O(1) lookup on Courses cards. */
  personalByOpening: Map<string, PersonalRecord>;
}

const emptyTally = (): Tally => ({ games: 0, win: 0, draw: 0, loss: 0 });
const addResult = (t: Tally, r: 'win' | 'draw' | 'loss') => {
  t.games++;
  t[r]++;
};

/** Normalize opening names so Chess.com ECO slugs match our OpeningTree course names. */
export function normalizeOpeningKey(raw: string): string {
  return raw
    .split(':')[0]
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`-]/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ALIAS_TO_COURSE: Record<string, string> = {
  'giuoco piano': 'Italian Game',
  'giuoco pianissimo': 'Italian Game',
  'two knights defense': 'Italian Game',
  'evans gambit': 'Italian Game',
  'fried liver attack': 'Italian Game',
  'italian game': 'Italian Game',
  'ruy lopez': 'Ruy Lopez',
  'spanish game': 'Ruy Lopez',
  'four knights game': 'Four Knights Game',
  'three knights opening': 'Four Knights Game',
  'scotch game': 'Scotch Game',
  'scotch gambit': 'Scotch Game',
  'vienna game': 'Vienna Game',
  'vienna gambit': 'Vienna Game',
  'bishops opening': "Bishop's Opening",
  'kings gambit': "King's Gambit",
  'kings gambit accepted': "King's Gambit",
  'kings gambit declined': "King's Gambit",
  'london system': 'London System',
  'queens gambit': "Queen's Gambit",
  'queens gambit declined': "Queen's Gambit Declined",
  'queens gambit accepted': "Queen's Gambit",
  'slav defense': 'Slav Defense',
  'semi slav defense': 'Slav Defense',
  'caro kann defense': 'Caro-Kann Defense',
  'sicilian defense': 'Sicilian Defense',
  'closed sicilian': 'Sicilian Defense',
  'alapin sicilian': 'Sicilian Defense',
  'french defense': 'French Defense',
  'scandinavian defense': 'Scandinavian Defense',
  'center counter defense': 'Scandinavian Defense',
  'petrov defense': "Petrov's Defense",
  'petrovs defense': "Petrov's Defense",
  'russian game': "Petrov's Defense",
  'philidor defense': 'Philidor Defense',
  'pirc defense': 'Pirc Defense',
  'modern defense': 'Pirc Defense',
  'alekhines defense': "Alekhine's Defense",
  'alekhine defense': "Alekhine's Defense",
  'kings indian defense': "King's Indian Defense",
  'nimzo indian defense': 'Nimzo-Indian Defense',
  'queens indian defense': "Queen's Indian Defense",
  'grunfeld defense': 'Grünfeld Defense',
  'benoni defense': 'Benoni Defense',
  'english opening': 'English Opening',
  'reti opening': 'Réti Opening',
  'colle system': 'Colle System',
  'catalan opening': 'Catalan Opening',
};

/** Resolve a raw opening name from Chess.com or PGN into a clean family / course name. */
export function resolveCourseName(raw: string): string {
  const family = raw.split(':')[0].trim();
  const key = normalizeOpeningKey(family);
  if (ALIAS_TO_COURSE[key]) return ALIAS_TO_COURSE[key];
  // Partial checks for Chess.com URL names like "Queens Gambit Declined Exchange"
  for (const [alias, target] of Object.entries(ALIAS_TO_COURSE)) {
    if (key.startsWith(`${alias} `)) return target;
  }
  return family;
}

/** True if this opening name represents a White-dictated system rather than an intentional Black defense. */
function isWhiteNamedOpening(courseName: string): boolean {
  const k = normalizeOpeningKey(courseName);
  if (/defen[cs]e|countergambit|indian|slav|caro kann|sicilian|french|scandinavian|petrov|philidor|pirc|modern|benoni|grunfeld|alekhine|dutch|budapest/.test(k)) {
    return false;
  }
  return true;
}

const D4_SYSTEM_RE = /queen|london|colle|catalan|trompowsky|torre|veresov|stonewall|slav|indian|grunfeld|benoni|dutch|d4/i;
const FLANK_SYSTEM_RE = /english|reti|bird|larsen|nimzo larsen|b3|g3|sokolsky/i;

function pickCounterForLosingOpening(
  openingName: string,
  color: Color,
  style: 'Aggressive' | 'Solid' | 'Balanced'
): { course: string; color: Color; reason: string } {
  const k = normalizeOpeningKey(openingName);

  if (color === 'b') {
    // Losing as Black against 1.d4 structures
    if (D4_SYSTEM_RE.test(k)) {
      if (k.includes('kings indian') || k.includes('benoni')) {
        return {
          course: 'Slav Defense',
          color: 'b',
          reason: `You're dropping games in sharp ${openingName} positions. Switching to the Slav Defense gives you a rock-solid d5/c6 center without locking in your light-squared bishop.`,
        };
      }
      if (style === 'Aggressive') {
        return {
          course: "King's Indian Defense",
          color: 'b',
          reason: `Instead of defending passively against the ${openingName}, the King's Indian lets you counterattack White's king with ...e5 and ...f5.`,
        };
      }
      return {
        course: 'Slav Defense',
        color: 'b',
        reason: `The Slav Defense (1.d4 d5 2.c4 c6) neutralizes the ${openingName} cleanly, keeps your c8 bishop active, and avoids cramped positions.`,
      };
    }

    // Losing as Black against Flank openings (1.c4 / 1.Nf3)
    if (FLANK_SYSTEM_RE.test(k)) {
      return {
        course: "King's Indian Defense",
        color: 'b',
        reason: `A ...Nf6, ...g6, ...Bg7, ...O-O setup works smoothly against the ${openingName} so you never get caught off-guard by move orders.`,
      };
    }

    // Losing as Black in sharp/tricky 1.e4 defenses or reactive 1...e5 games
    if (k.includes('sicilian') || k.includes('pirc') || k.includes('alekhine') || k.includes('philidor')) {
      return {
        course: 'Caro-Kann Defense',
        color: 'b',
        reason: `${openingName} positions get sharp fast. The Caro-Kann (1.e4 c6) gives you an ultra-solid pawn structure and easy piece development with far fewer tactical traps.`,
      };
    }

    if (k.includes('caro kann')) {
      return {
        course: 'French Defense',
        color: 'b',
        reason: `If you're struggling in Caro-Kann lines, try the French Defense (1.e4 e6 2.d4 d5) to immediately fight back against White's center with ...c5.`,
      };
    }

    // Default: losing as Black against 1.e4 weapons (Italian, Scotch, Vienna, Four Knights, Ruy Lopez, King's Gambit, etc.)
    if (style === 'Aggressive') {
      return {
        course: 'Sicilian Defense',
        color: 'b',
        reason: `Playing 1...c5 cuts off the ${openingName} on move 1 and immediately creates asymmetrical counterattacking chances for Black.`,
      };
    }
    return {
      course: 'Caro-Kann Defense',
      color: 'b',
      reason: `Playing 1.e4 c6 completely bypasses the ${openingName} on move 1 — White can't drag you into their favorite traps, and your pieces develop naturally.`,
    };
  }

  // Losing as White
  if (k.includes('sicilian')) {
    return {
      course: 'London System',
      color: 'w',
      reason: `Struggling against the Sicilian Defense? Opening with 1.d4 and the London System sidesteps Sicilian theory altogether and gives you familiar, blunder-resistant plans.`,
    };
  }
  if (k.includes('caro kann') || k.includes('french') || k.includes('scandinavian')) {
    return {
      course: style === 'Aggressive' ? 'Vienna Game' : 'London System',
      color: 'w',
      reason:
        style === 'Aggressive'
          ? `The Vienna Game keeps the position flexible and lets you launch a quick kingside attack before Black gets comfortable.`
          : `The London System gives you a consistent White pyramid against almost any Black defense, cutting out opening surprises.`,
    };
  }
  if (D4_SYSTEM_RE.test(k)) {
    return {
      course: style === 'Aggressive' ? 'Scotch Game' : 'Italian Game',
      color: 'w',
      reason: `If ${openingName} positions feel clunky as White, switching to 1.e4 (${style === 'Aggressive' ? 'Scotch Game' : 'Italian Game'}) gives cleaner piece development and clearer king targets.`,
    };
  }
  return {
    course: style === 'Aggressive' ? 'Scotch Game' : 'London System',
    color: 'w',
    reason:
      style === 'Aggressive'
        ? `The Scotch Game (3.d4) seizes central space immediately and clears out messy ${openingName} sidelines.`
        : `The London System offers a dependable, low-theory White structure that dramatically lowers early opening errors.`,
  };
}

function diagnoseColor(color: Color, rows: OpeningStatRow[], totalGames: number): RepertoireDiagnosis | null {
  if (totalGames < 6 || rows.length === 0) return null;
  const label = color === 'w' ? 'White' : 'Black';
  const top1 = rows[0];
  const top2Share = rows.slice(0, 2).reduce((sum, r) => sum + r.share, 0);
  const top3Share = rows.slice(0, 3).reduce((sum, r) => sum + r.share, 0);

  if (color === 'b') {
    const whiteDictatedGames = rows
      .filter((r) => isWhiteNamedOpening(r.courseName))
      .reduce((sum, r) => sum + r.tally.games, 0);
    const whiteDictatedShare = whiteDictatedGames / totalGames;
    const blackDefenses = rows.filter((r) => !isWhiteNamedOpening(r.courseName));
    const topBlackDefenseShare = blackDefenses[0]?.share ?? 0;

    // Classic reactionary Black signature: most games are named after White's openings (Italian, Scotch, Vienna, Queen's Pawn...)
    // or fragmented across many defenses with no clear go-to weapon.
    const isReactionary =
      (whiteDictatedShare >= 0.48 && topBlackDefenseShare < 0.25) ||
      (top2Share < 0.38 && rows.length >= 5);

    if (isReactionary) {
      return {
        color,
        games: totalGames,
        isReactionary: true,
        uniqueCount: rows.length,
        topShare: top1.share,
        headline: 'Reactionary as Black — no signature defense yet',
        detail:
          whiteDictatedShare >= 0.48
            ? `${Math.round(whiteDictatedShare * 100)}% of your Black games follow White’s openings (like ${top1.courseName}) across ${rows.length} different setups. Picking one go-to reply vs 1.e4 and one vs 1.d4 will immediately stop opponents steering you into their prep.`
            : `Your Black games are spread across ${rows.length} openings with no main weapon (top 2 cover only ${Math.round(top2Share * 100)}%). Locking in 2 reliable Black defenses will simplify your games.`,
      };
    }

    const mainDefense = blackDefenses[0] ?? top1;
    return {
      color,
      games: totalGames,
      isReactionary: false,
      uniqueCount: rows.length,
      topShare: mainDefense.share,
      headline: `Main Black weapon: ${mainDefense.courseName}`,
      detail: `You reach ${mainDefense.courseName} in ${Math.round(mainDefense.share * 100)}% of Black games (${Math.round(mainDefense.score * 100)}% score). Top 3 openings cover ${Math.round(top3Share * 100)}% of your Black repertoire.`,
    };
  }

  // White diagnosis
  const isReactionary = top1.share < 0.22 && top2Share < 0.38 && rows.length >= 5;
  if (isReactionary) {
    return {
      color,
      games: totalGames,
      isReactionary: true,
      uniqueCount: rows.length,
      topShare: top1.share,
      headline: 'Scattered White repertoire',
      detail: `Your ${label} games are spread across ${rows.length} openings (your top opening is only ${Math.round(top1.share * 100)}%). Focusing on one main 1.e4 or 1.d4 system will build deeper pattern recognition faster.`,
    };
  }

  return {
    color,
    games: totalGames,
    isReactionary: false,
    uniqueCount: rows.length,
    topShare: top1.share,
    headline: `Main White weapon: ${top1.courseName}`,
    detail: `You play ${top1.courseName} in ${Math.round(top1.share * 100)}% of White games (${Math.round(top1.score * 100)}% score across ${top1.tally.games} games).`,
  };
}

export function buildOpeningAdvisor(
  archiveGames: ArchiveGame[],
  reviewedGames: ReviewedGame[],
  precomputedAllTime?: AllTime | null
): OpeningAdvisorReport {
  const useArchive = archiveGames.length > 0;
  const scored = reviewedGames.filter(hasResult);
  const totalGames = useArchive ? archiveGames.length : scored.length;

  const empty: OpeningAdvisorReport = {
    hasData: false,
    sourceLabel: '',
    totalGames: 0,
    playerStyle: 'Balanced',
    whiteOpenings: [],
    blackOpenings: [],
    whiteDiagnosis: null,
    blackDiagnosis: null,
    losingMatchups: [],
    strengths: [],
    weaknesses: [],
    recommendations: [],
    personalByOpening: new Map(),
  };

  if (totalGames === 0) return empty;

  const byColorMaps: Record<Color, Map<string, { displayName: string; tally: Tally }>> = {
    w: new Map(),
    b: new Map(),
  };
  const personalByOpening = new Map<string, PersonalRecord>();

  const recordGame = (openingRaw: string | undefined, color: Color, result: 'win' | 'draw' | 'loss') => {
    if (!openingRaw) return;
    const courseName = resolveCourseName(openingRaw);
    const key = normalizeOpeningKey(courseName);
    if (!key) return;

    const cmap = byColorMaps[color];
    const existing = cmap.get(key) ?? { displayName: courseName, tally: emptyTally() };
    addResult(existing.tally, result);
    cmap.set(key, existing);

    const p = personalByOpening.get(key) ?? { w: emptyTally(), b: emptyTally(), total: emptyTally() };
    addResult(p[color], result);
    addResult(p.total, result);
    personalByOpening.set(key, p);
  };

  let whiteGamesTotal = 0;
  let blackGamesTotal = 0;
  const colorTotals: Record<Color, Tally> = { w: emptyTally(), b: emptyTally() };

  if (useArchive) {
    for (const g of archiveGames) {
      if (g.color === 'w') whiteGamesTotal++;
      else blackGamesTotal++;
      addResult(colorTotals[g.color], g.result);
      recordGame(g.opening, g.color, g.result);
    }
  } else {
    for (const g of scored) {
      if (g.userColor === 'w') whiteGamesTotal++;
      else blackGamesTotal++;
      addResult(colorTotals[g.userColor], g.result);
      recordGame(g.opening, g.userColor, g.result);
    }
  }

  const toRows = (color: Color, denom: number): OpeningStatRow[] =>
    [...byColorMaps[color].values()]
      .map(({ displayName, tally }) => ({
        name: displayName,
        courseName: displayName,
        tally,
        score: scoreOf(tally),
        share: denom > 0 ? tally.games / denom : 0,
      }))
      .sort((a, b) => b.tally.games - a.tally.games);

  const whiteOpenings = toRows('w', whiteGamesTotal);
  const blackOpenings = toRows('b', blackGamesTotal);

  // Detect player style & build Strengths / Weaknesses
  const allTime = useArchive
    ? precomputedAllTime !== undefined
      ? precomputedAllTime
      : computeAllTime(archiveGames)
    : null;
  const patterns = reviewedGames.length > 0 ? aggregatePatterns(reviewedGames) : null;

  const strengths: PlayerTrait[] = [];
  const weaknesses: PlayerTrait[] = [];

  let aggressiveSignals = 0;
  let solidNeedSignals = 0;

  // 1. White vs Black balance
  if (colorTotals.w.games >= 8 && colorTotals.b.games >= 8) {
    const ws = scoreOf(colorTotals.w);
    const bs = scoreOf(colorTotals.b);
    const gap = ws - bs;
    if (ws >= 0.54) {
      strengths.push({
        title: 'Strong with the White pieces',
        metric: `${Math.round(ws * 100)}%`,
        detail: `You score ${Math.round(ws * 100)}% across ${colorTotals.w.games} White games.`,
      });
    }
    if (bs >= 0.52) {
      strengths.push({
        title: 'Dangerous as Black',
        metric: `${Math.round(bs * 100)}%`,
        detail: `You hold a strong ${Math.round(bs * 100)}% score playing Black (${colorTotals.b.games} games).`,
      });
    } else if (gap >= 0.06 || bs < 0.45) {
      weaknesses.push({
        title: 'Dropping points as Black',
        metric: `${Math.round(bs * 100)}% vs ${Math.round(ws * 100)}%`,
        detail: `Your Black score (${Math.round(bs * 100)}%) trails your White score (${Math.round(ws * 100)}%). A dedicated Black repertoire is your fastest rating gain.`,
      });
      solidNeedSignals++;
    }
  }

  // 2. Archive termination signals (checkmates, timeouts)
  if (allTime && allTime.total.games >= 10) {
    const totalWins = Math.max(1, allTime.total.win);
    const totalLosses = Math.max(1, allTime.total.loss);
    const mateWins = allTime.wins.find(([k]) => k === 'checkmated')?.[1] ?? 0;
    const mateLosses = allTime.losses.find(([k]) => k === 'checkmated')?.[1] ?? 0;
    const timeoutLosses = allTime.losses.find(([k]) => k === 'timeout')?.[1] ?? 0;
    const mateWinPct = mateWins / totalWins;
    const mateLossPct = mateLosses / totalLosses;
    const timeoutLossPct = timeoutLosses / totalLosses;

    if (mateWinPct >= 0.34) {
      aggressiveSignals += 2;
      strengths.push({
        title: 'Sharp attacking finisher',
        metric: `${Math.round(mateWinPct * 100)}% mates`,
        detail: `${Math.round(mateWinPct * 100)}% of your wins end by checkmate — you press attacks well once you get the initiative.`,
      });
    }

    if (mateLossPct >= 0.30) {
      solidNeedSignals++;
      weaknesses.push({
        title: 'King safety & tactical defense',
        metric: `${Math.round(mateLossPct * 100)}% mated`,
        detail: `${Math.round(mateLossPct * 100)}% of your losses end in checkmate. Castle earlier and double-check opponent threats near your king.`,
      });
    }

    if (timeoutLossPct >= 0.18) {
      solidNeedSignals++;
      weaknesses.push({
        title: 'Clock trouble',
        metric: `${Math.round(timeoutLossPct * 100)}% timeouts`,
        detail: `You lose ${Math.round(timeoutLossPct * 100)}% of lost games on time. Low-theory openings (Caro-Kann, London) save minutes in the first 10 moves.`,
      });
    } else if (timeoutLossPct <= 0.08 && totalLosses >= 10) {
      strengths.push({
        title: 'Disciplined clock management',
        metric: `${Math.round(timeoutLossPct * 100)}% timeouts`,
        detail: `You rarely flag — only ${Math.round(timeoutLossPct * 100)}% of your losses are on time.`,
      });
    }
  }

  // 3. Best performing opening as a clear strength
  const qualifiedWhite = whiteOpenings.filter((o) => o.tally.games >= 4);
  const qualifiedBlack = blackOpenings.filter((o) => o.tally.games >= 4);
  const bestOverall = [...qualifiedWhite.map((o) => ({ ...o, c: 'w' as Color })), ...qualifiedBlack.map((o) => ({ ...o, c: 'b' as Color }))]
    .filter((o) => o.score >= 0.55)
    .sort((a, b) => b.score * Math.log2(b.tally.games + 1) - a.score * Math.log2(a.tally.games + 1))[0];
  if (bestOverall) {
    strengths.push({
      title: `Reliable weapon: ${bestOverall.courseName}`,
      metric: `${Math.round(bestOverall.score * 100)}% (${bestOverall.tally.games}g)`,
      detail: `As ${bestOverall.c === 'w' ? 'White' : 'Black'}, you score ${Math.round(bestOverall.score * 100)}% in the ${bestOverall.courseName}.`,
    });
  }

  // 4. Stockfish reviewed-game signals (phase accuracy, mistake tags, habits)
  if (patterns && patterns.games >= 1) {
    const phaseEntries = (['opening', 'middlegame', 'endgame'] as const)
      .map((p) => {
        const st = patterns.phases[p];
        const errRate = st.moves >= 8 ? st.serious / st.moves : null;
        return { phase: p, moves: st.moves, serious: st.serious, errRate };
      })
      .filter((x): x is { phase: 'opening' | 'middlegame' | 'endgame'; moves: number; serious: number; errRate: number } => x.errRate !== null);

    if (phaseEntries.length >= 2) {
      const sortedByErr = [...phaseEntries].sort((a, b) => a.errRate - b.errRate);
      const bestPhase = sortedByErr[0];
      const worstPhase = sortedByErr[sortedByErr.length - 1];
      if (bestPhase.errRate <= 0.14) {
        strengths.push({
          title: `Solid ${bestPhase.phase} play`,
          metric: `${Math.round(bestPhase.errRate * 100)}% error rate`,
          detail: `Your ${bestPhase.phase} is your cleanest phase across ${patterns.games} Stockfish-reviewed games.`,
        });
      }
      if (worstPhase.errRate >= 0.12 && worstPhase.phase !== bestPhase.phase) {
        weaknesses.push({
          title: `${worstPhase.phase[0].toUpperCase() + worstPhase.phase.slice(1)} mistakes`,
          metric: `${Math.round(worstPhase.errRate * 100)}% error rate`,
          detail: `Most of your serious errors happen in the ${worstPhase.phase} (${worstPhase.serious} mistakes/blunders in ${worstPhase.moves} moves).`,
        });
      }
    }

    const topTag = (Object.entries(patterns.tags) as [keyof typeof TAG_LABEL, number][])
      .filter(([t, n]) => t !== 'positional' && n >= 2)
      .sort((a, b) => b[1] - a[1])[0];
    if (topTag) {
      if (topTag[0] === 'hung-piece' || topTag[0] === 'allowed-mate') solidNeedSignals += 2;
      weaknesses.push({
        title: TAG_LABEL[topTag[0]],
        metric: `${topTag[1]}× in reviews`,
        detail: `The mistake that comes up most in your reviewed games. Practise it in Tactics and My Mistakes.`,
      });
    }

    const habitCounts = new Map<Habit, number>();
    for (const g of reviewedGames) {
      for (const h of detectHabits(g)) habitCounts.set(h, (habitCounts.get(h) ?? 0) + 1);
    }
    const topHabit = [...habitCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (topHabit && topHabit[1] >= 2) {
      solidNeedSignals++;
      weaknesses.push({
        title: HABIT_LABEL[topHabit[0]],
        metric: `${topHabit[1]}/${reviewedGames.length} games`,
        detail: `Detected in ${topHabit[1]} of your reviewed games during the first 10 moves.`,
      });
    }
  }

  const playerStyle: 'Aggressive' | 'Solid' | 'Balanced' =
    solidNeedSignals >= 2 ? 'Solid' : aggressiveSignals >= 2 ? 'Aggressive' : 'Balanced';

  // Diagnosis per color
  const whiteDiagnosis = diagnoseColor('w', whiteOpenings, whiteGamesTotal);
  const blackDiagnosis = diagnoseColor('b', blackOpenings, blackGamesTotal);

  if (blackDiagnosis?.isReactionary) {
    weaknesses.unshift({
      title: 'Reactionary Black opening play',
      metric: `${blackDiagnosis.uniqueCount} openings`,
      detail: `You let White dictate the opening instead of steering into a prepared Black defense.`,
    });
  }

  // Losing matchups (both colors)
  const findLosing = (rows: OpeningStatRow[], color: Color): LosingMatchup[] => {
    const minGames = totalGames >= 25 ? 3 : 2;
    return rows
      .filter((r) => r.tally.games >= minGames && r.tally.loss >= 2 && r.score < 0.48)
      .sort((a, b) => b.tally.loss * (1 - b.score) - a.tally.loss * (1 - a.score))
      .slice(0, 3)
      .map((r) => {
        const fix = pickCounterForLosingOpening(r.courseName, color, playerStyle);
        return {
          color,
          openingName: r.name,
          courseName: r.courseName,
          tally: r.tally,
          score: r.score,
          suggestedCourse: fix.course,
          suggestedColor: fix.color,
          reason: fix.reason,
          info: getOpeningInfo(fix.course),
        };
      });
  };

  const losingMatchups = [
    ...findLosing(blackOpenings, 'b'),
    ...findLosing(whiteOpenings, 'w'),
  ]
    .sort((a, b) => b.tally.loss * (1 - b.score) - a.tally.loss * (1 - a.score))
    .slice(0, 5);

  // Build personalized recommendations (deduplicated, 3–4 crisp picks)
  const recommendations: OpeningRecommendation[] = [];
  const seenRec = new Set<string>();
  const pushRec = (courseName: string, color: Color, badge: string, reason: string) => {
    const key = `${color}:${normalizeOpeningKey(courseName)}`;
    if (seenRec.has(key)) return;
    seenRec.add(key);
    recommendations.push({
      courseName,
      color,
      badge,
      reason,
      info: getOpeningInfo(courseName),
    });
  };

  // Priority 1: If reactionary as Black, immediately offer a clean 2-opening Black starter kit!
  if (blackDiagnosis?.isReactionary) {
    if (playerStyle === 'Aggressive') {
      pushRec(
        'Sicilian Defense',
        'b',
        'Black vs 1.e4 · Starter Kit',
        'Replaces reactive 1...e5 play with an active counterattacking defense that matches your attacking style.'
      );
      pushRec(
        "King's Indian Defense",
        'b',
        'Black vs 1.d4 · Starter Kit',
        'Gives you a repeatable, aggressive Black setup against 1.d4, 1.c4, and 1.Nf3 so you always have a plan.'
      );
    } else {
      pushRec(
        'Caro-Kann Defense',
        'b',
        'Black vs 1.e4 · Starter Kit',
        'Stops reactive Black games vs 1.e4 — one solid move (1...c6) sidesteps Italian, Scotch, and Vienna traps.'
      );
      pushRec(
        'Slav Defense',
        'b',
        'Black vs 1.d4 · Starter Kit',
        'Pairs with the Caro-Kann to give you a rock-solid, easy-to-learn Black answer to 1.d4 and the London.'
      );
    }
  }

  // Priority 2: Direct fixes for the user's top losing matchups
  for (const m of losingMatchups) {
    if (recommendations.length >= 4) break;
    pushRec(
      m.suggestedCourse,
      m.suggestedColor,
      `Fixes ${m.openingName} (${Math.round(m.score * 100)}%)`,
      m.reason
    );
  }

  // Priority 3: Style-matched White or Black weapon to fill out to 4 recommendations
  if (recommendations.length < 4) {
    if (playerStyle === 'Solid') {
      pushRec(
        'London System',
        'w',
        'Fits how you play',
        'Your stats point toward tightening early blunders and clock usage — the London gives you a dependable setup every White game.'
      );
    } else if (playerStyle === 'Aggressive') {
      pushRec(
        'Vienna Game',
        'w',
        'Fits how you play',
        'Your high checkmate finish rate fits the Vienna’s early f2-f4 attacking plans right out of the opening.'
      );
    } else {
      pushRec(
        'Italian Game',
        'w',
        'Core White weapon',
        'Clean, principled development with both quiet positional squeezes and sharp kingside attacks.'
      );
    }
  }

  if (recommendations.length < 4) {
    pushRec(
      'Caro-Kann Defense',
      'b',
      'Reliable Black defense',
      'High club win rate, minimal early trap exposure, and smooth transitions into favorable endgames.'
    );
  }

  return {
    hasData: true,
    sourceLabel: useArchive
      ? `${archiveGames.length.toLocaleString()} archived games${reviewedGames.length ? ` + ${reviewedGames.length} reviewed` : ''}`
      : `${scored.length} reviewed games with results`,
    totalGames,
    playerStyle,
    whiteOpenings,
    blackOpenings,
    whiteDiagnosis,
    blackDiagnosis,
    losingMatchups,
    strengths: strengths.slice(0, 4),
    weaknesses: weaknesses.slice(0, 4),
    recommendations: recommendations.slice(0, 4),
    personalByOpening,
  };
}

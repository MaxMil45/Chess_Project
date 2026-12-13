import type { Color } from '../types/chess';

export type OpeningStyle = 'Solid' | 'Tactical' | 'Aggressive' | 'Positional' | 'Universal' | 'Gambit';
export type OpeningRole = 'White 1.e4' | 'White 1.d4' | 'White Flank' | 'Black vs 1.e4' | 'Black vs 1.d4' | 'Black Universal';

export interface OpeningGoal {
  /** Short punchy title, e.g. "Triple-fork with Qb4+" or "Target the weak f7 pawn". */
  label: string;
  /** Concrete 1-line explanation of how it wins material or creates the advantage. */
  detail: string;
}

export interface OpeningInfo {
  /** Exact or family opening name matching courses.ts */
  name: string;
  role: OpeningRole;
  style: OpeningStyle;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  /** Representative master/club database win-draw-loss % (White / Draw / Black), sums to 100. */
  wdl: [number, number, number];
  /** Famous GMs / World Champions known for championing this opening. */
  famousPlayers: string[];
  tagline: string;
  /** The #1 concrete reason to choose this opening (what makes it dangerous or rewarding). */
  whyPlay: string;
  /** 3 concrete board objectives / traps / weapons you are hunting for. */
  keyGoals: OpeningGoal[];
  plan: string;
  watchOut: string;
  /** Short "why this fits you" pitch used in personalized recommendations. */
  bestFor: string;
}

type RawOpeningInfo = Omit<OpeningInfo, 'whyPlay' | 'keyGoals'>;

const DATA: RawOpeningInfo[] = [
  {
    name: 'Italian Game',
    role: 'White 1.e4',
    style: 'Solid',
    difficulty: 'Beginner',
    wdl: [38, 30, 32],
    famousPlayers: ['Magnus Carlsen', 'Fabiano Caruana', 'Hikaru Nakamura'],
    tagline: 'Classical central control with natural piece development and kingside pressure.',
    plan: 'Develop Nf3 & Bc4, castle quickly, then build a broad center with c3 and d3/d4.',
    watchOut: 'Watch for ...Nd4?! traps (capture on d4, never Nxe5??) and ...Nxe4 fork tricks.',
    bestFor: 'Players who want clean, principled chess with both positional and attacking options.',
  },
  {
    name: 'Ruy Lopez',
    role: 'White 1.e4',
    style: 'Positional',
    difficulty: 'Intermediate',
    wdl: [39, 34, 27],
    famousPlayers: ['Bobby Fischer', 'Anatoly Karpov', 'Magnus Carlsen'],
    tagline: 'The Spanish Torture — long-term pressure against Black’s center and queenside.',
    plan: 'Pin or pressure the c6 knight, castle early, play c3 + d4, and slowly squeeze Black’s space.',
    watchOut: 'Keep your e4 pawn protected once Black plays ...Nf6; learn the basic Morphy Defense replies.',
    bestFor: 'Players who enjoy rich middlegames and long-term positional squeezes.',
  },
  {
    name: 'Four Knights Game',
    role: 'White 1.e4',
    style: 'Solid',
    difficulty: 'Beginner',
    wdl: [35, 36, 29],
    famousPlayers: ['Paul Morphy', 'Alexander Alekhine', 'Magnus Carlsen'],
    tagline: 'Harmonious knight development before committing your bishops or central pawns.',
    plan: 'Bring both knights to f3 & c3 cleanly, then break with d4 (Scotch) or Bb5 (Spanish).',
    watchOut: 'Be ready for symmetrical ...Bb4 pins and sharp sidelines like the Halloween Gambit.',
    bestFor: 'Learners who want low-theory classical setups where every piece develops naturally.',
  },
  {
    name: 'Scotch Game',
    role: 'White 1.e4',
    style: 'Aggressive',
    difficulty: 'Beginner',
    wdl: [40, 29, 31],
    famousPlayers: ['Garry Kasparov', 'Ian Nepomniachtchi', 'Magnus Carlsen'],
    tagline: 'Open the center on move 3 to sidestep slow theory and seize immediate space.',
    plan: 'Play 3.d4 exd4 4.Nxd4 to gain open lines, central dominance, and quick piece activity.',
    watchOut: 'Know how to meet 4...Qh4 (5.Nc3 Bb4 6.Be2!) and 4...Bc5 5.Be3 without blundering e4.',
    bestFor: 'Tactical players who want open, forcing middlegames right out of move 3.',
  },
  {
    name: 'Vienna Game',
    role: 'White 1.e4',
    style: 'Aggressive',
    difficulty: 'Beginner',
    wdl: [42, 24, 34],
    famousPlayers: ['Hikaru Nakamura', 'Levy Rozman', 'Rudolf Spielmann'],
    tagline: 'Flexible 2.Nc3 setup preparing a fierce f2-f4 kingside pawn break.',
    plan: 'Protect e4 with Nc3 first, then unleash f4 (Vienna Gambit) or Bc4 + d3 + f4 to rip open the f-file.',
    watchOut: 'Against 2...Nf6 3.f4, expect 3...d5! — meet it accurately with 4.fxe5 Nxe4.',
    bestFor: 'Club players who want high-winrate attacking games without memorizing 20 moves of Ruy Lopez.',
  },
  {
    name: 'London System',
    role: 'White 1.d4',
    style: 'Universal',
    difficulty: 'Beginner',
    wdl: [39, 31, 30],
    famousPlayers: ['Magnus Carlsen', 'Ding Liren', 'Gata Kamsky'],
    tagline: 'Rock-solid pyramid system you can play against almost any Black setup.',
    plan: 'Build the d4-e3-c3 triangle, plant Bf4 (retreat Bg3 vs ...Bd6), anchor a knight on e5, and attack the kingside.',
    watchOut: 'When Black plays early ...c5 and ...Qb6 targeting b2, stay calm — Nc3 or Qb3 gives strong counterplay.',
    bestFor: 'Players who want a dependable, blunder-resistant White system with clear middlegame plans.',
  },
  {
    name: "Queen's Gambit",
    role: 'White 1.d4',
    style: 'Positional',
    difficulty: 'Intermediate',
    wdl: [41, 33, 26],
    famousPlayers: ['Mikhail Botvinnik', 'Garry Kasparov', 'Ding Liren'],
    tagline: 'Fight for the center immediately with 1.d4 d5 2.c4 and dominate the c-file.',
    plan: 'Challenge d5 right away; against QGD, launch the Carlsbad minority attack or central e4 break.',
    watchOut: 'If Black takes ...dxc4 and tries to hold it with ...b5?, punish it instantly with a4!',
    bestFor: 'Players who love central space, structured plans, and punishing passive Black defenses.',
  },
  {
    name: 'English Opening',
    role: 'White Flank',
    style: 'Positional',
    difficulty: 'Intermediate',
    wdl: [39, 34, 27],
    famousPlayers: ['Mikhail Botvinnik', 'Magnus Carlsen', 'Levon Aronian'],
    tagline: 'Hypermodern 1.c4 flank control that often plays a Sicilian Defense with an extra tempo.',
    plan: 'Control d5 from the side, fianchetto the g2 bishop, and expand on the queenside with Rb1-b4.',
    watchOut: 'Move orders transpose often — stay alert to central ...d5 or ...e5 pawn breaks.',
    bestFor: 'Strategic players who like flexible structures and steering opponents out of their comfort zone.',
  },
  {
    name: 'Réti Opening',
    role: 'White Flank',
    style: 'Positional',
    difficulty: 'Intermediate',
    wdl: [38, 35, 27],
    famousPlayers: ['Richard Réti', 'Vladimir Kramnik', 'Magnus Carlsen'],
    tagline: 'Hypermodern knight-first opening controlling the center from afar with fianchettoed bishops.',
    plan: 'Develop Nf3, g3, Bg2, and O-O before striking the center with c4 or d4.',
    watchOut: 'Don’t become too passive — strike Black’s broad center with c4/d3-e4 before it steamrolls you.',
    bestFor: 'Positional players who prefer piece harmony over memorizing sharp tactical lines.',
  },
  {
    name: 'Caro-Kann Defense',
    role: 'Black vs 1.e4',
    style: 'Solid',
    difficulty: 'Beginner',
    wdl: [35, 32, 33],
    famousPlayers: ['Anatoly Karpov', 'Alireza Firouzja', 'Ding Liren'],
    tagline: 'Bulletproof, low-blunder Black defense vs 1.e4 with rock-solid endgame structure.',
    plan: 'Support ...d5 with ...c6, bring the light-squared bishop OUTSIDE the pawn chain (...Bf5), then strike d4 with ...c5.',
    watchOut: 'Don’t trap your c8 bishop behind ...e6 before developing it, and meet 3.e5 with 3...Bf5 or 3...c5.',
    bestFor: 'Players who feel reactionary as Black vs 1.e4 and want a sturdy, easy-to-remember fortress.',
  },
  {
    name: 'Sicilian Defense',
    role: 'Black vs 1.e4',
    style: 'Tactical',
    difficulty: 'Advanced',
    wdl: [36, 28, 36],
    famousPlayers: ['Garry Kasparov', 'Bobby Fischer', 'Maxime Vachier-Lagrave'],
    tagline: 'The #1 fighting defense vs 1.e4 — create an unbalanced game and play for a win with Black.',
    plan: 'Trade your flank c-pawn for White’s central d-pawn, dominate the c-file, and counterattack the queenside.',
    watchOut: 'Never fall behind in development — White’s kingside attacks arrive quickly if your king stays stuck in the center.',
    bestFor: 'Aggressive, tactical players who want sharp counterplay instead of passive defense.',
  },
  {
    name: 'French Defense',
    role: 'Black vs 1.e4',
    style: 'Solid',
    difficulty: 'Intermediate',
    wdl: [37, 30, 33],
    famousPlayers: ['Mikhail Botvinnik', 'Viktor Korchnoi', 'Ding Liren'],
    tagline: 'Counter-punching pawn chain defense that puts relentless pressure on White’s d4 center.',
    plan: 'Establish ...e6 and ...d5, then hammer White’s d4 base with ...c5, ...Nc6, and ...Qb6.',
    watchOut: 'Your c8 light-squared bishop can become passive behind e6 — plan ...Bd7-b5 or ...f6 to activate it.',
    bestFor: 'Counterattacking players who enjoy locked centers and undermining overextended pawn chains.',
  },
  {
    name: 'Scandinavian Defense',
    role: 'Black vs 1.e4',
    style: 'Solid',
    difficulty: 'Beginner',
    wdl: [39, 27, 34],
    famousPlayers: ['Magnus Carlsen', 'Ian Nepomniachtchi', 'John Bartholomew'],
    tagline: 'Challenge 1.e4 on move 1 with 1...d5 — immediately forces the game onto your turf.',
    plan: 'Play 1...d5 2.exd5 Qxd5 3.Nc3 Qa5 (or Qd6), develop ...Nf6/...Bf5/...c6/...e6, and enjoy zero weaknesses.',
    watchOut: 'Don’t waste tempos moving your queen repeatedly — tuck her safely on a5/d6/c7 and develop your minor pieces.',
    bestFor: 'Reactionary Black players who want a super low-theory answer to 1.e4 that cuts out Italian/Ruy Lopez traps.',
  },
  {
    name: "Petrov's Defense",
    role: 'Black vs 1.e4',
    style: 'Solid',
    difficulty: 'Intermediate',
    wdl: [33, 39, 28],
    famousPlayers: ['Fabiano Caruana', 'Vladimir Kramnik', 'Ian Nepomniachtchi'],
    tagline: 'Counterattack White’s e4 pawn immediately with 2...Nf6 to neutralize sharp gambits.',
    plan: 'Sidestep Italian, Scotch, and Ruy Lopez theory completely by counter-hitting e4 on move 2.',
    watchOut: 'After 3.Nxe5, ALWAYS kick the knight with 3...d6! first — never play 3...Nxe4?? (4.Qe2!).',
    bestFor: 'Players tired of losing to Fried Liver / Italian / Scotch traps who want rock-solid equality.',
  },
  {
    name: "Queen's Gambit Declined",
    role: 'Black vs 1.d4',
    style: 'Solid',
    difficulty: 'Beginner',
    wdl: [37, 36, 27],
    famousPlayers: ['Magnus Carlsen', 'Anatoly Karpov', 'Viswanathan Anand'],
    tagline: 'The gold standard against 1.d4 — ultra-solid, classical development with zero weaknesses.',
    plan: 'Hold d5 with ...e6 and ...Nf6, castle early (...Be7, ...O-O), then break free with ...c5 or ...e5.',
    watchOut: 'Keep an eye on the Bg5 pin and know the classic Elephant Trap if White gets greedy on d5.',
    bestFor: 'Anyone needing a trustworthy, principled defense against 1.d4 that works at every rating.',
  },
  {
    name: 'Slav Defense',
    role: 'Black vs 1.d4',
    style: 'Solid',
    difficulty: 'Beginner',
    wdl: [36, 35, 29],
    famousPlayers: ['Vladimir Kramnik', 'Viswanathan Anand', 'Boris Gelfand'],
    tagline: 'Defend d5 with ...c6 so your light-squared bishop stays free — pairs naturally with the Caro-Kann!',
    plan: 'Support d5 with ...c6, bring your c8 bishop out to f5 or g4 before playing ...e6, and stay rock solid.',
    watchOut: 'Be careful not to play ...Bf5 too early if White can attack b7 with Qb3 without preparation.',
    bestFor: 'Caro-Kann players and learners who want one unified pawn-triangle defense against both 1.e4 and 1.d4.',
  },
  {
    name: "King's Indian Defense",
    role: 'Black vs 1.d4',
    style: 'Aggressive',
    difficulty: 'Intermediate',
    wdl: [39, 27, 34],
    famousPlayers: ['Garry Kasparov', 'Bobby Fischer', 'Hikaru Nakamura'],
    tagline: 'Dynamic, ferocious counterattacking system against 1.d4, 1.c4, and 1.Nf3.',
    plan: 'Fianchetto ...g6/...Bg7, castle fast, strike the center with ...e5 (or ...c5), then launch a ...f5 kingside pawn storm.',
    watchOut: 'Never sit passively if White locks the center — commit to your kingside attack with ...f5-f4!',
    bestFor: 'Aggressive players who want a universal Black weapon against 1.d4/1.c4/1.Nf3 with rich attacking chances.',
  },
  {
    name: 'Nimzo-Indian Defense',
    role: 'Black vs 1.d4',
    style: 'Positional',
    difficulty: 'Intermediate',
    wdl: [33, 37, 30],
    famousPlayers: ['Magnus Carlsen', 'Aron Nimzowitsch', 'Viswanathan Anand'],
    tagline: 'Elite hypermodern defense pinning White’s c3 knight to control e4 and damage White’s structure.',
    plan: 'Pin c3 with ...Bb4, castle rapidly, fight for e4, and double White’s c-pawns when favorable.',
    watchOut: 'If you trade your dark-squared bishop on c3, block the center so White’s bishop pair can’t dominate.',
    bestFor: 'Improving players who want one of the highest-scoring, soundest defenses against 1.d4.',
  },
  {
    name: 'Pirc Defense',
    role: 'Black vs 1.e4',
    style: 'Tactical',
    difficulty: 'Intermediate',
    wdl: [42, 26, 32],
    famousPlayers: ['Vasja Pirc', 'Hikaru Nakamura', 'Gawain Jones'],
    tagline: 'Hypermodern kingside fianchetto inviting White to overextend their center before counterstriking.',
    plan: 'Set up ...d6, ...Nf6, ...g6, ...Bg7, ...O-O, then undermine White’s center with ...e5 or ...c5.',
    watchOut: 'Watch out for White’s Austrian Attack (f4) and 150 Attack (Be3 + Qd2 + Bh6) — counterstrike early!',
    bestFor: 'King’s Indian players who want a matching fianchetto setup against 1.e4.',
  },
  {
    name: 'Modern Defense',
    role: 'Black Universal',
    style: 'Universal',
    difficulty: 'Intermediate',
    wdl: [42, 25, 33],
    famousPlayers: ['Hikaru Nakamura', 'Tiger Hillarp Persson', 'Baadur Jobava'],
    tagline: 'Ultra-flexible 1...g6 + 2...Bg7 system playable against almost anything White tries.',
    plan: 'Delay committing your knights until White reveals their center, then hit the center with ...c5 or ...d5.',
    watchOut: 'Don’t let White build a massive unchallenged center — break with ...c5 or ...e5 in time.',
    bestFor: 'Creative players who hate memorizing forced lines and prefer flexible piece play.',
  },
  {
    name: 'Philidor Defense',
    role: 'Black vs 1.e4',
    style: 'Solid',
    difficulty: 'Beginner',
    wdl: [42, 27, 31],
    famousPlayers: ['François-André Philidor', 'Étienne Bacrot', 'Liviu-Dieter Nisipeanu'],
    tagline: 'Compact, sturdy ...d6 + ...e5 setup avoiding tactical fireworks early.',
    plan: 'Hold e5 solidly with ...d6 and ...Nd7, castle safely, then counterplay with ...c6/...b5 or ...f5.',
    watchOut: 'Slightly cramped — never play 3...f5? hastily or allow traps on f7.',
    bestFor: 'Beginners looking for a quiet, solid structure against 1.e4.',
  },
  {
    name: "King's Gambit",
    role: 'White 1.e4',
    style: 'Gambit',
    difficulty: 'Advanced',
    wdl: [44, 21, 35],
    famousPlayers: ['Boris Spassky', 'Paul Morphy', 'Ian Nepomniachtchi'],
    tagline: 'Romantic-era 2.f4 gambit sacrificing a flank pawn for blazing central control and f-file attack.',
    plan: 'Deflect Black’s e5 pawn with 2.f4, seize d4, castle kingside, and launch a fast assault on f7.',
    watchOut: 'Never hang 3...Qh4+ traps — play 3.Nf3! to cover h4 before recapturing on f4.',
    bestFor: 'Fearless tactical attackers who love chaotic, sharp middlegames.',
  },
  {
    name: 'Catalan Opening',
    role: 'White 1.d4',
    style: 'Positional',
    difficulty: 'Advanced',
    wdl: [40, 38, 22],
    famousPlayers: ['Vladimir Kramnik', 'Magnus Carlsen', 'Ding Liren'],
    tagline: 'Combines the Queen’s Gambit with a deadly g2 bishop slicing across Black’s entire queenside.',
    plan: 'Play d4, c4, g3, Bg2, and O-O to exert relentless long-diagonal pressure on b7 and c6.',
    watchOut: 'Be comfortable sacrificing the c4 pawn temporarily for huge long-term activity.',
    bestFor: 'Positional squeezers who enjoy dominating endgames with an unstoppable bishop.',
  },
  {
    name: 'Grünfeld Defense',
    role: 'Black vs 1.d4',
    style: 'Tactical',
    difficulty: 'Advanced',
    wdl: [35, 38, 27],
    famousPlayers: ['Peter Svidler', 'Garry Kasparov', 'Ian Nepomniachtchi'],
    tagline: 'Hypermodern counterattack giving White a giant center just to blow it apart with ...c5 and ...Bg7.',
    plan: 'Play ...d5 on move 3, attack White’s d4 pawn relentlessly with ...Bg7, ...c5, ...Nc6, and ...Qa5.',
    watchOut: 'Requires accurate tactical calculation — letting White consolidate their center is fatal.',
    bestFor: 'Dynamic, concrete calculators who love piece activity over static pawn structure.',
  },
  {
    name: 'Dutch Defense',
    role: 'Black vs 1.d4',
    style: 'Aggressive',
    difficulty: 'Intermediate',
    wdl: [41, 27, 32],
    famousPlayers: ['Hikaru Nakamura', 'Simon Williams', 'Mikhail Botvinnik'],
    tagline: 'Ambitious 1...f5 fight for the e4 square and a direct kingside attack against 1.d4.',
    plan: 'Control e4 immediately, choose Stonewall (...d5/...e6/...c6) or Leningrad (...g6/...Bg7), and attack the kingside.',
    watchOut: 'Pushing f5 opens the e8–h5 diagonal — watch out for early Qh5+ or Bg5 tactics.',
    bestFor: 'Fighting players who refuse passive draws against 1.d4.',
  },
  {
    name: 'Alekhine Defense',
    role: 'Black vs 1.e4',
    style: 'Tactical',
    difficulty: 'Intermediate',
    wdl: [41, 27, 32],
    famousPlayers: ['Alexander Alekhine', 'Magnus Carlsen', 'Vassily Ivanchuk'],
    tagline: 'Provocative 1...Nf6 luring White’s pawns forward so you can undermine them.',
    plan: 'Let White chase your knight across the board, then chip away at their overextended pawns with ...d6 and ...c5.',
    watchOut: 'If you don’t counterattack White’s center quickly, you’ll get suffocated for space.',
    bestFor: 'Offbeat counterattackers who want to pull 1.e4 players immediately out of their prep.',
  },
  {
    name: 'Bishop\'s Opening',
    role: 'White 1.e4',
    style: 'Solid',
    difficulty: 'Beginner',
    wdl: [38, 30, 32],
    famousPlayers: ['Michael Adams', 'Hikaru Nakamura', 'Garry Kasparov'],
    tagline: 'Direct 2.Bc4 targeting f7 while keeping f2-f4 and Vienna/Italian transpositions open.',
    plan: 'Develop Bc4 before Nf3 to sidestep Petrov’s Defense and prepare either d3+c3 or f4.',
    watchOut: 'Expect 2...Nf6 attacking e4 — defend calmly with 3.d3 or transpose to the Urusov Gambit.',
    bestFor: '1.e4 players who want to avoid Petrov’s Defense while keeping clean, simple plans.',
  },
  {
    name: 'Colle System',
    role: 'White 1.d4',
    style: 'Universal',
    difficulty: 'Beginner',
    wdl: [39, 30, 31],
    famousPlayers: ['Edgard Colle', 'Artur Yusupov', 'Susan Polgar'],
    tagline: 'Coiled-spring d4 + Nf3 + e3 + Bd3 system preparing a sudden e3-e4 central burst.',
    plan: 'Develop solidly behind d4/e3/c3, castle short, then unleash e3-e4 to open diagonals at Black’s king.',
    watchOut: 'Your c1 bishop starts behind e3 — make sure you actually play e4 or b3+Bb2 to free it.',
    bestFor: 'Beginners who want a simple, thematic attacking setup as White.',
  },
  {
    name: 'Benoni Defense',
    role: 'Black vs 1.d4',
    style: 'Aggressive',
    difficulty: 'Advanced',
    wdl: [41, 26, 33],
    famousPlayers: ['Mikhail Tal', 'Bobby Fischer', 'Veselin Topalov'],
    tagline: 'Asymmetric 1.d4 Nf6 2.c4 c5 fighting with a queenside pawn majority and fierce g7 bishop.',
    plan: 'Trade ...cxd4 for an open e-file and queenside majority (...a6, ...b5) while eyeing e4.',
    watchOut: 'White’s central e4-e5 break can be crushing if you neglect piece coordination.',
    bestFor: 'Dynamic players who love imbalanced, double-edged battles against 1.d4.',
  },
  {
    name: 'Englund Gambit',
    role: 'Black vs 1.d4',
    style: 'Gambit',
    difficulty: 'Beginner',
    wdl: [44, 15, 41],
    famousPlayers: ['Fritz Englund', 'Eric Rosen', 'Hikaru Nakamura'],
    tagline: 'Surprise 1...e5 gambit vs 1.d4 packed with deadly Qe7 + Qb4+ forks and quick traps.',
    plan: 'Sacrifice e5 with 1...e5 2.dxe5 Nc6 3.Nf3 Qe7, then punish natural Bf4 moves with ...Qb4+! forking King, bishop, and b2.',
    watchOut: 'Against accurate play (5.Bd2 Qxb2 6.Nc3 Bb4 7.Rb1 Qa3), keep your queen safe and watch for Nd5 forks.',
    bestFor: 'Black players tired of slow London System games who want sharp tactical tricks from move 1.',
  },
  {
    name: 'Evans Gambit',
    role: 'White 1.e4',
    style: 'Gambit',
    difficulty: 'Intermediate',
    wdl: [45, 20, 35],
    famousPlayers: ['Garry Kasparov', 'Paul Morphy', 'Viswanathan Anand'],
    tagline: 'Explosive 4.b4 gambit in the Italian Game trading a wing pawn for lightning-fast attack.',
    plan: 'Deflect Black’s c5 bishop with 4.b4, slam down c3 + d4 with tempo, castle fast, and blast open the centre.',
    watchOut: 'Never trade queens early — your lead in development is worth far more than the b4 pawn.',
    bestFor: 'Attacking 1.e4 players who want thrilling, open tactical battles.',
  },
  {
    name: 'Budapest Defense',
    role: 'Black vs 1.d4',
    style: 'Gambit',
    difficulty: 'Intermediate',
    wdl: [42, 22, 36],
    famousPlayers: ['Richard Rapport', 'Baadur Jobava', 'Simon Williams'],
    tagline: 'Ambitious 1.d4 Nf6 2.c4 e5! countergambit attacking White’s centre with ...Ng4 and ...Bc5.',
    plan: 'Lure White’s pawn to e5, jump ...Ng4 to win it back with active pieces, and aim smothered-mate traps at d3.',
    watchOut: 'Don’t over-commit pieces chasing the e5 pawn if White gives it back to castle safely.',
    bestFor: 'Creative Black players who want dynamic counterplay against 1.d4 without heavy theory.',
  },
];

const WHY_MAP: Record<string, { whyPlay: string; keyGoals: OpeningGoal[] }> = {
  'englund gambit': {
    whyPlay: 'Trap unprepared 1.d4 players early — bait 4.Bf4 and unleash ...Qb4+ to win a free bishop, snatch b2, or mate on c1 by move 8.',
    keyGoals: [
      { label: 'Triple-fork with ...Qb4+', detail: 'After 1.d4 e5 2.dxe5 Nc6 3.Nf3 Qe7 4.Bf4?, Qb4+ forks White’s King, f4 bishop, and b2 pawn at once.' },
      { label: 'Win a free piece or mate on c1', detail: '5.Nc3? hangs the f4 bishop; 5.Bd2 Qxb2 6.Bc3? Bb4! pins it and sets up Qc1# back-rank mate.' },
      { label: 'Destroy London autopilot', detail: '1...e5 immediately pulls quiet 1.d4 players into sharp tactics they rarely prepare for.' },
    ],
  },
  'italian game': {
    whyPlay: 'Aim straight at Black’s weakest square (f7) on move 3 to launch fast tactical attacks or dominate the center with c3 + d4.',
    keyGoals: [
      { label: 'Target the weak f7 square', detail: '3.Bc4 stares directly at f7 — the only pawn defended solely by Black’s king.' },
      { label: 'Punish 3...Nf6 with 4.Ng5', detail: 'Double-attack f7 immediately to win a clean pawn or unleash the Fried Liver Attack.' },
      { label: 'Castle fast & own the center', detail: 'Build a rock-solid c3 + d4 center while tucking your king away safely by move 5.' },
    ],
  },
  'ruy lopez': {
    whyPlay: 'Attack the knight defending Black’s e5 pawn from move 3, creating lasting pressure that squeezes Black for space all game.',
    keyGoals: [
      { label: 'Pressure c6 & undermine e5', detail: '3.Bb5 threatens to remove or pin the c6 knight that guards Black’s central e5 pawn.' },
      { label: 'Build a crushing c3 + d4 center', detail: 'Castle early, play Re1 and c3, then seize the center while Black’s pieces stay cramped.' },
      { label: 'Long-term endgame edge', detail: 'Even when pieces trade off, White keeps a cleaner pawn structure and easier play.' },
    ],
  },
  'four knights game': {
    whyPlay: 'Bring all your knights into the fight cleanly with zero early traps, then strike the center once your pieces are already active.',
    keyGoals: [
      { label: 'Zero early blunders', detail: 'Every piece develops to its most natural square before committing your pawns.' },
      { label: 'Choose your weapon on move 4', detail: 'Open lines with 4.d4 (Scotch) or pin Black’s knight with 4.Bb5 (Spanish).' },
      { label: 'Punish greedy copycats', detail: 'If Black copies blindly with ...Bb4 and ...Nd4, simple central play gives White a big edge.' },
    ],
  },
  'scotch game': {
    whyPlay: 'Blow open the center on move 3 (3.d4) to skip 15 moves of theory and unleash fast knight and bishop attacks immediately.',
    keyGoals: [
      { label: 'Seize instant central space', detail: '3.d4 exd4 4.Nxd4 leaves White with the only central pawn and wide-open diagonals.' },
      { label: 'Skip slow Spanish/Italian theory', detail: 'Forces Black out of comfortable setups on move 3 into concrete open tactics.' },
      { label: 'Fast kingside or queenside attack', detail: 'Your bishops fly to e3/c4 and your queen/rooks line up quickly against Black’s king.' },
    ],
  },
  'vienna game': {
    whyPlay: 'Set up an explosive f2–f4 kingside attack — if Black greedily takes on f4, 4.e5! kicks their knight all the way back to g8.',
    keyGoals: [
      { label: 'Kick Black’s knight home (4.e5!)', detail: 'After 1.e4 e5 2.Nc3 Nf6 3.f4 exf4?!, 4.e5! forces Black’s knight back to g8 with massive space.' },
      { label: 'Blast open the f-file', detail: 'Castle short and use your f1 rook to hammer f7 with a raging kingside attack.' },
      { label: 'Sidestep Petrov & Berlin lines', detail: '2.Nc3 protects e4 first so Black can’t drag you into dry symmetrical draws.' },
    ],
  },
  'london system': {
    whyPlay: 'Use one rock-solid pyramid against almost anything Black plays — anchor a monster knight on e5 and trap greedy queen raids.',
    keyGoals: [
      { label: 'Playable against every defense', detail: 'The d4–e3–c3 + Bf4 setup works reliably without memorizing 20 opening books.' },
      { label: 'Free open h-file attack', detail: 'Tuck Bf4 back to g3 against ...Bd6 — if Black takes ...Bxg3, hxg3 opens the h-file for your rook!' },
      { label: 'Trap greedy ...Qb6/...Qxb2 raids', detail: 'Offer b2 with Nc3! — if Black grabs ...Qxb2?, Nb5! threatens Nc7+ and traps the queen.' },
    ],
  },
  "queen's gambit": {
    whyPlay: 'Deflect Black’s central d5 pawn on move 2 to own the center and c-file — and trap Black’s rook if they greedily cling to the pawn.',
    keyGoals: [
      { label: 'Win a rook against greedy ...b5?', detail: 'After 2...dxc4 3.e3 b5? 4.a4! c6 5.axb5 cxb5 6.Qf3!, Black loses the a8 rook or a full piece!' },
      { label: 'Dominate the center & c-file', detail: 'Trading your flank c-pawn for Black’s central d-pawn gives you a powerful central majority.' },
      { label: 'Clear middlegame attack', detail: 'Launch the classic b4–b5 minority attack to create weak backward pawns in Black’s camp.' },
    ],
  },
  'english opening': {
    whyPlay: 'Control d5 from the flank and play a Sicilian Defense with an extra tempo — pulling 1.e4/1.d4 opponents straight out of their prep.',
    keyGoals: [
      { label: 'Monster g2 bishop diagonal', detail: 'Fianchetto on g2 so your bishop slices straight through d5 all the way to a8.' },
      { label: 'Reversed Sicilian with extra tempo', detail: 'After 1.c4 e5, you play a Sicilian Defense a full move ahead.' },
      { label: 'Queenside pawn avalanche', detail: 'Expand with Rb1 + b4–b5 to crush Black’s queenside defenders.' },
    ],
  },
  'réti opening': {
    whyPlay: 'Control the center from afar with Nf3 + g3 + Bg2, keeping your options completely flexible until Black commits their pawns.',
    keyGoals: [
      { label: 'Hypermodern diagonal control', detail: 'Your fianchettoed bishops slice through the center without giving Black pawn targets.' },
      { label: 'Dodge sharp move-1 gambits', detail: '1.Nf3 sidesteps Englund, King’s Gambit, and early queen attacks right from move 1.' },
      { label: 'Strike when Black overextends', detail: 'Wait for Black to build a big center, then blow it apart with c4 or d4.' },
    ],
  },
  'caro-kann defense': {
    whyPlay: 'Counter 1.e4 with a rock-solid fortress while freeing your light-squared bishop OUTSIDE the pawn chain — and punish sloppy attacks with ...d5!',
    keyGoals: [
      { label: 'Free your c8 bishop (...Bf5)', detail: 'Unlike the French Defense, 1...c6 lets your light-squared bishop escape before you play ...e6.' },
      { label: 'Crush 2.Bc4?! with 2...d5!', detail: 'Punish premature bishop attacks immediately by gaining a tempo and a huge center.' },
      { label: 'Hammer White’s center with ...c5', detail: 'Undermine White’s d4 pawn base and cruise into winning endgames with zero weaknesses.' },
    ],
  },
  'sicilian defense': {
    whyPlay: 'Trade your wing c-pawn for White’s central d-pawn so you finish with an extra central pawn and play for a win with Black.',
    keyGoals: [
      { label: '2-to-1 central pawn majority', detail: 'Trading ...cxd4 leaves you with both e- and d-pawns controlling the middle of the board.' },
      { label: 'Own the half-open c-file', detail: 'Plant your rook on c8 and unleash fierce queenside counterattacks.' },
      { label: 'Unbalanced, fighting games', detail: 'Refuses symmetrical draws and gives Black real winning chances from move 1.' },
    ],
  },
  'french defense': {
    whyPlay: 'Build a resilient pawn chain and relentlessly hammer the base of White’s center (d4) until White’s overextended center collapses.',
    keyGoals: [
      { label: 'Attack White’s d4 base', detail: 'Pile up with ...c5, ...Nc6, and ...Qb6 until White can no longer hold d4.' },
      { label: 'Counterpunch over-eager attacks', detail: 'When White pushes e5 to grab space, their center becomes a juicy target for ...c5 and ...f6.' },
      { label: 'Strong queenside play', detail: 'Seize open files on the queenside while your king stays tucked away.' },
    ],
  },
  'scandinavian defense': {
    whyPlay: 'Challenge 1.e4 on move 1 with 1...d5 to kill White’s Italian, Scotch, and Ruy Lopez prep instantly and steer into a clean, easy setup.',
    keyGoals: [
      { label: 'Dodge all 1...e5 traps', detail: 'No Fried Liver, no Vienna Gambit, no Ruy Lopez — you dictate the structure on move 1.' },
      { label: 'Safe queen + solid ...c6/...e6 wall', detail: 'Tuck your queen on a5 or d6, develop ...Bf5 before ...e6, and enjoy zero pawn weaknesses.' },
      { label: 'Open d-file for your rooks', detail: 'Early central pawn trade gives your rooks fast, active lines.' },
    ],
  },
  "petrov's defense": {
    whyPlay: 'Counterattack White’s e4 pawn on move 2 with 2...Nf6 — shutting down aggressive attacks and trapping greedy opponents who copy moves.',
    keyGoals: [
      { label: 'Trap copycats on move 3', detail: 'After 3.Nxe5 d6! 4.Nf3 Nxe4, if White ever allows ...Qe7 against an exposed knight, tactics erupt.' },
      { label: 'Neutralize Italian & Scotch prep', detail: 'You never have to memorize Fried Liver or Evans Gambit lines.' },
      { label: 'Active knight on e4', detail: 'Quick central development equalizes effortlessly against 1.e4.' },
    ],
  },
  "queen's gambit declined": {
    whyPlay: 'Hold a rock-solid d5 stronghold against 1.d4 and spring the famous Elephant Trap if White gets greedy on d5.',
    keyGoals: [
      { label: 'The Elephant Trap wins a piece', detail: 'If White grabs 6.Nxd5??, ...Nxd5! 7.Bxd8 Bb4+! wins a full piece by force!' },
      { label: 'Zero structural weaknesses', detail: 'Hold d5 solidly, castle early, then strike back with ...c5 or ...e5.' },
      { label: 'Works at every rating level', detail: 'Played by World Champions and beginners alike — impossible to refute.' },
    ],
  },
  'slav defense': {
    whyPlay: 'Defend d5 with ...c6 so your light-squared bishop stays completely free — pairing naturally with the Caro-Kann for one unified Black style.',
    keyGoals: [
      { label: 'Free c8 bishop outside the chain', detail: 'Bring your bishop to f5 or g4 before playing ...e6 so none of your pieces get trapped.' },
      { label: 'Same pawn triangle as Caro-Kann', detail: 'Learn one solid structure that beats both 1.e4 and 1.d4.' },
      { label: 'Threaten ...dxc4 at the right moment', detail: 'Force White to waste time guarding c4 while you develop smoothly.' },
    ],
  },
  "king's indian defense": {
    whyPlay: 'Let White build a giant center, castle safely behind your fianchetto bishop, then smash White’s king with an unstoppable ...f5 pawn storm.',
    keyGoals: [
      { label: 'All-out ...f5–f4 kingside attack', detail: 'When White locks the center with d5, launch ...f5 and checkmate White’s king.' },
      { label: 'Monster g7 dragon bishop', detail: 'Your fianchettoed bishop controls the entire h8–a1 diagonal all game.' },
      { label: 'Playable against 1.d4, 1.c4 & 1.Nf3', detail: 'One dynamic Black weapon covers almost every non-1.e4 opening.' },
    ],
  },
  'nimzo-indian defense': {
    whyPlay: 'Pin White’s c3 knight on move 3 (...Bb4) to permanently control e4 and shatter White’s queenside pawn structure.',
    keyGoals: [
      { label: 'Pin & damage White’s c-pawns', detail: '3...Bb4 threatens ...Bxc3 doubling White’s pawns and creating permanent targets.' },
      { label: 'Iron grip on the e4 square', detail: 'Prevent White from ever easily playing e4 to grab the center.' },
      { label: 'Fast castling & flexible plans', detail: 'Castle by move 4 while keeping ...c5, ...d5, and ...b6 all available.' },
    ],
  },
  'pirc defense': {
    whyPlay: 'Invite White to overextend their pawns in the center, then blow their center apart with ...e5 or ...c5 and your g7 bishop.',
    keyGoals: [
      { label: 'Avoid 1...e5 & Sicilian theory', detail: 'Get a rich, fighting game against 1.e4 with a simple ...d6/...Nf6/...g6/...Bg7 setup.' },
      { label: 'Sniper bishop on g7', detail: 'Your bishop slices right into White’s d4 pawn and queenside.' },
      { label: 'Punish overextended centers', detail: 'Counterstrike with ...c5 or ...e5 the moment White’s pawns push too far.' },
    ],
  },
  'modern defense': {
    whyPlay: 'Stay ultra-flexible with 1...g6 + 2...Bg7 against anything White opens with — keeping your knights back until you see White’s plan.',
    keyGoals: [
      { label: 'One universal setup vs everything', detail: 'Works against 1.e4, 1.d4, 1.c4, and 1.Nf3 alike.' },
      { label: 'Keep your opponent guessing', detail: 'Delay ...Nf6 so you keep ...c5, ...d5, and ...e5 breaks open.' },
      { label: 'Long-diagonal pressure', detail: 'Target White’s center from g7 and ambush over-confident attackers.' },
    ],
  },
  'philidor defense': {
    whyPlay: 'Hold e5 solidly with ...d6 and ...Nd7 so you dodge wild move-3 gambits and steer into a sturdy, easy-to-play middlegame.',
    keyGoals: [
      { label: 'Dodge early tactical traps', detail: 'Avoids Fried Liver, Scotch gambits, and messy 1...e5 main lines.' },
      { label: 'Rock-solid e5 stronghold', detail: 'Defend e5 with ...d6 and ...Nd7 before striking out with ...c6 or ...f5.' },
      { label: 'Safe king & smooth development', detail: 'Get castled cleanly without memorizing sharp forced sequences.' },
    ],
  },
  "king's gambit": {
    whyPlay: 'Sacrifice your f-pawn on move 2 to deflect Black’s e5 pawn, seize the entire center with d4, and open the f-file straight at Black’s king.',
    keyGoals: [
      { label: 'Blast open the f-file at f7', detail: 'After 2...exf4 3.Nf3 and O-O, your rook and bishop laser straight onto f7.' },
      { label: 'Own the entire center with d4', detail: 'Trading your wing f-pawn for Black’s central e-pawn gives you massive space.' },
      { label: 'Thrilling romantic attacks', detail: 'Forces chaotic tactical battles where one slip by Black leads to fast checkmate.' },
    ],
  },
  'catalan opening': {
    whyPlay: 'Pair the Queen’s Gambit with a lethal g2 bishop that slices across Black’s entire queenside and dominates endgames.',
    keyGoals: [
      { label: 'Unstoppable g2 bishop', detail: 'Your bishop pins and pressures b7, c6, and d5 from move 4 all the way to the endgame.' },
      { label: 'Win back c4 with huge initiative', detail: 'Even if Black takes ...dxc4, Qa4+ or Ne5 regains the pawn with crushing activity.' },
      { label: 'Risk-free positional squeeze', detail: 'White enjoys long-term pressure with almost zero risk to their own king.' },
    ],
  },
  'grünfeld defense': {
    whyPlay: 'Dare White to build a massive pawn center — then shred it to pieces with ...c5, ...Bg7, and ...Qa5.',
    keyGoals: [
      { label: 'Target White’s d4 pawn', detail: 'Point your g7 bishop, c5 pawn, c6 knight, and queen straight at d4.' },
      { label: 'Create a winning queenside majority', detail: 'After central trades, your 2-on-1 queenside pawns decide the endgame.' },
      { label: 'Hyper-active pieces', detail: 'Every minor piece gets open lines and concrete tactical targets.' },
    ],
  },
  'dutch defense': {
    whyPlay: 'Fight for the e4 square on move 1 (1...f5) and launch a direct kingside checkmating attack against quiet 1.d4 players.',
    keyGoals: [
      { label: 'Clamp down on e4', detail: '1...f5 immediately stops White from easily playing e4 and opens the f-file.' },
      { label: 'Direct kingside attack', detail: 'Swing your queen and rook over to the g/h files to hunt White’s castled king.' },
      { label: 'Refuse boring 1.d4 draws', detail: 'Pulls positional 1.d4 players into sharp, imbalanced attacks.' },
    ],
  },
  'alekhine defense': {
    whyPlay: 'Bait White’s pawns forward with 1...Nf6 so they overextend their center — then undermine and capture those advanced pawns.',
    keyGoals: [
      { label: 'Lure White’s pawns too far', detail: 'After 2.e5 Nd5 3.c4 Nb6 4.d4, White’s huge center becomes a giant target.' },
      { label: 'Break the center with ...d6 & ...c5', detail: 'Chip away at e5 and d4 until White’s pawns fall apart.' },
      { label: 'Instant surprise value', detail: '1.e4 players rarely face 1...Nf6 and often misplay move 3 or 4.' },
    ],
  },
  "bishop's opening": {
    whyPlay: 'Aim at f7 on move 2 (2.Bc4) before committing your knight — dodging Petrov’s Defense while keeping Vienna and Urusov Gambit tricks alive.',
    keyGoals: [
      { label: 'Target f7 immediately', detail: 'Develops your best attacking bishop on move 2 without allowing 2...Nf6 Petrov lines.' },
      { label: 'Flexible f4 or d4 breaks', detail: 'Keep both Vienna-style f4 attacks and sharp Urusov Gambit (3.Nf3 Nxe4 4.Nc3) traps ready.' },
      { label: 'Simple, clean plans', detail: 'Natural development with great surprise value at club level.' },
    ],
  },
  'colle system': {
    whyPlay: 'Coil up smoothly behind d4 + e3 + Bd3, castle early, then burst open the center with e3–e4 aimed straight at Black’s king.',
    keyGoals: [
      { label: 'The explosive e3–e4 break', detail: 'Everything prepares a sudden e4 push that opens lines for BOTH bishops and your rook.' },
      { label: 'Classic Greek Gift sacrifices', detail: 'With Bd3 aimed at h7 and Nf3 ready to jump to g5, Bxh7+! attacks show up constantly.' },
      { label: 'Easy to learn & remember', detail: 'Consistent piece placement works reliably against almost any Black setup.' },
    ],
  },
  'benoni defense': {
    whyPlay: 'Create an instant pawn imbalance (1.d4 Nf6 2.c4 c5) to unleash a fast queenside pawn majority and a razor-sharp g7 bishop.',
    keyGoals: [
      { label: 'Queenside pawn avalanche (...a6 + ...b5)', detail: 'Use your extra queenside pawns to create a deadly passed pawn.' },
      { label: 'Fierce g7 bishop & open e-file', detail: 'Your bishop slices across the board while your rook pressures e4.' },
      { label: 'Play for a win with Black', detail: 'Sharp, tactical imbalances give Black huge counterattacking chances.' },
    ],
  },
  'evans gambit': {
    whyPlay: 'Sacrifice the b4 pawn on move 4 to gain multiple free tempos on Black’s bishop and launch a devastating central & kingside attack.',
    keyGoals: [
      { label: 'Win tempos with 4.b4 Bxb4 5.c3', detail: 'Force Black’s bishop to move twice while you slam down c3 and d4 for free!' },
      { label: 'Crush an uncastled king', detail: 'Open lines with Qb3 and Ba3 to trap Black’s king in the middle of the board.' },
      { label: 'Overwhelming lead in development', detail: 'Four White pieces join the attack before Black has even castled.' },
    ],
  },
  'budapest defense': {
    whyPlay: 'Surprise 1.d4 players with 2...e5! — win the pawn back with active knights and set up deadly smothered-mate traps on d3.',
    keyGoals: [
      { label: 'Smothered mate trap (...Nd3#)', detail: 'Jump ...Ng4 and ...Nc6 to pressure e5 — careless White replies walk straight into ...Nd3#!' },
      { label: 'Active knights & bishops fast', detail: 'Every piece jumps into White’s camp while White struggles to hang onto e5.' },
      { label: 'Low theory, high chaos', detail: 'Pulls Queen’s Gambit players into wild tactics by move 2.' },
    ],
  },
  'danish gambit': {
    whyPlay: 'Sacrifice TWO pawns (1.e4 e5 2.d4 exd4 3.c3 dxc3 4.Bc4) to aim BOTH monster bishops straight at Black’s kingside for a blistering mate attack.',
    keyGoals: [
      { label: 'Twin laser bishops on c4 & b2', detail: 'Both bishops slice directly at f7 and g7 while Black has zero pieces developed.' },
      { label: 'Lightning-fast checkmate attacks', detail: 'One careless move by Black loses on the spot to Qg4 or Bxf7+.' },
      { label: 'Pure attacking fun', detail: 'You get open files, active pieces, and non-stop initiative from move 4.' },
    ],
  },
  'ponziani opening': {
    whyPlay: 'Prepare a fast d4 center on move 3 (3.c3) and spring sneaky Qa4 / Nxe5 traps that catch 1...e5 players completely off guard.',
    keyGoals: [
      { label: 'Own the center with c3 + d4', detail: 'Supports an instant d4 strike to seize central space.' },
      { label: 'Sneaky Qa4 pin & fork tricks', detail: 'Against careless ...d5 or ...Nf6 replies, Qa4 pins c6 and wins the e5 pawn!' },
      { label: 'Huge club surprise factor', detail: 'Rare enough that most opponents don’t know the right move 3 reply.' },
    ],
  },
  'benko gambit': {
    whyPlay: 'Sacrifice the b5 pawn for permanent, crushing pressure down the open a- and b-files that lasts all the way into the endgame.',
    keyGoals: [
      { label: 'Twin open files (a & b)', detail: 'Your rooks and g7 bishop hammer White’s queenside pawns non-stop.' },
      { label: 'Endgame compensation that lasts forever', detail: 'Unlike flashy traps, even if queens are traded Black stays completely active.' },
      { label: 'Easy, automatic piece squares', detail: 'Every Black piece knows its exact home (...g6, ...Bg7, ...Rb8, ...Qa5).' },
    ],
  },
  'latvian gambit': {
    whyPlay: 'Shock 1.e4 e5 2.Nf3 with 2...f5! — turning a quiet game into a wild tactical shootout where White has to find exact moves or get crushed.',
    keyGoals: [
      { label: 'Rip open the f-file immediately', detail: '2...f5 attacks White’s e4 center and opens attacking lines for your rooks.' },
      { label: 'Punish passive play', detail: 'If White doesn’t know the sharp refutation, Black’s pieces swarm White’s king.' },
      { label: 'Maximum surprise weapon', detail: 'Almost nobody prepares for 2...f5! in rapid or blitz.' },
    ],
  },
  'trompowsky attack': {
    whyPlay: 'Play 2.Bg5 right after 1.d4 Nf6 to threaten doubling Black’s pawns and sidestep every Indian defense (KID, Nimzo, Grünfeld) on move 2.',
    keyGoals: [
      { label: 'Threaten Bxf6 on move 2', detail: 'Forces Black to decide immediately whether to accept doubled pawns or weaken squares.' },
      { label: 'Skip 100 pages of Indian theory', detail: 'Black never gets their cozy King’s Indian or Nimzo-Indian setup.' },
      { label: 'Sharp, creative middlegames', detail: 'Leads to unique structures where the better-prepared player dominates.' },
    ],
  },
};

function deriveFallbackWhy(family: string, pgn: string, isBlack: boolean, isGambit: boolean): { whyPlay: string; keyGoals: OpeningGoal[] } {
  const hasFianchetto = /\b(g3|b3|g6|b6)\b/.test(pgn);
  const hasEarlyPin = /\b(Bb5|Bb4|Bg5|Bg4)\b/.test(pgn);
  const hasCenterStrike = /\b(d4|e4|d5|e5)\b/.test(pgn);
  const hasCapture = /x/.test(pgn);

  if (isGambit) {
    return {
      whyPlay: `Sacrifice a pawn early in ${family} to seize fast development, open attacking files, and pull opponents out of their comfort zone.`,
      keyGoals: [
        { label: 'Trade material for speed', detail: 'Give up a pawn to open diagonals and get your pieces attacking before your opponent castles.' },
        { label: 'Set early tactical traps', detail: 'Greedy opponents who try to cling to the extra pawn often walk into forks, pins, or back-rank mates.' },
        { label: 'Keep the initiative roaring', detail: 'Attack with tempo every move — never let your opponent consolidate quietly.' },
      ],
    };
  }
  if (hasEarlyPin) {
    return {
      whyPlay: `Use an early bishop pin in ${family} to disrupt your opponent’s piece coordination and fight for key central squares immediately.`,
      keyGoals: [
        { label: 'Pin & pressure key defenders', detail: 'Tie down an enemy knight early so your opponent struggles to hold the center.' },
        { label: 'Create pawn weaknesses', detail: 'Be ready to trade bishop for knight when it shatters their pawn structure.' },
        { label: 'Active piece play', detail: 'Castle swiftly and target the weakened squares left behind.' },
      ],
    };
  }
  if (hasFianchetto) {
    return {
      whyPlay: `Aim a fianchettoed bishop across the long diagonal in ${family}, controlling the center from afar while keeping your king super safe.`,
      keyGoals: [
        { label: 'Long-diagonal sniper bishop', detail: 'Your fianchettoed bishop exerts pressure across the entire board from move 3 onward.' },
        { label: 'Safe, castled king shelter', detail: 'The fianchetto pawns build a sturdy fortress around your castled king.' },
        { label: 'Counterstrike the center', detail: 'Wait for your opponent to overcommit, then strike with a timely central pawn break.' },
      ],
    };
  }
  return {
    whyPlay: isBlack
      ? `Steer the game out of memorized main lines with ${family} so you dictate the middlegame battle on your own terms.`
      : `Create an imbalanced position early with ${family} to surprise opponents and claim active piece squares right out of the opening.`,
    keyGoals: [
      {
        label: hasCapture ? 'Open lines early' : hasCenterStrike ? 'Contest the center directly' : 'Flexible flank control',
        detail: hasCapture
          ? 'Early central exchanges open files for your rooks and diagonals for your bishops.'
          : 'Put immediate pressure on central squares while steering away from opponents’ prep.',
      },
      { label: 'Fast development & king safety', detail: 'Bring knights and bishops out toward active squares and castle early.' },
      { label: 'Surprise factor', detail: 'Opponents unfamiliar with this setup often misplace pieces in the first 6 moves.' },
    ],
  };
}

function hydrate(item: RawOpeningInfo, pgn = ''): OpeningInfo {
  const key = item.name.toLowerCase();
  const custom = WHY_MAP[key];
  if (custom) return { ...item, ...custom };
  const isBlack = item.role.startsWith('Black');
  const isGambit = item.style === 'Gambit' || /gambit/i.test(item.name);
  return { ...item, ...deriveFallbackWhy(item.name, pgn, isBlack, isGambit) };
}

const BY_NAME = new Map<string, RawOpeningInfo>(DATA.map((d) => [d.name.toLowerCase(), d]));

/**
 * Returns rich encyclopedia metadata for any opening name (exact lookup + clean deterministic fallback
 * derived from engine eval & move patterns so all courses show why to play them, key goals, and stats).
 */
export function getOpeningInfo(
  name: string,
  fallback?: { defaultColor?: Color; evalCp?: number; pgn?: string }
): OpeningInfo {
  const family = name.split(':')[0].trim();
  const exact = BY_NAME.get(family.toLowerCase());
  if (exact) return hydrate(exact, fallback?.pgn);

  // Partial match (e.g. "Sicilian Defense" inside "Old Sicilian")
  for (const item of DATA) {
    if (
      family.toLowerCase().includes(item.name.toLowerCase()) ||
      item.name.toLowerCase().includes(family.toLowerCase())
    ) {
      return hydrate({ ...item, name: family }, fallback?.pgn);
    }
  }

  // Deterministic fallback for the remaining minor/offbeat openings in the opening tree.
  // Always respect `fallback.defaultColor` so Black gambits (like Englund/Benko/Latvian) are never mislabeled White!
  const pgn = fallback?.pgn ?? '';
  const isGambit = /gambit/i.test(family);
  const isDefense = /defen[cs]e|countergambit/i.test(family);
  const isBlack = fallback?.defaultColor ? fallback.defaultColor === 'b' : isDefense;
  const startsE4 = /^1\.\s*e4\b/.test(pgn);
  const startsD4 = /^1\.\s*d4\b/.test(pgn);
  const role: OpeningRole = isBlack
    ? startsE4
      ? 'Black vs 1.e4'
      : startsD4
      ? 'Black vs 1.d4'
      : 'Black Universal'
    : startsE4
    ? 'White 1.e4'
    : startsD4
    ? 'White 1.d4'
    : 'White Flank';

  // Estimate realistic W/D/L split from engine centipawns
  const cp = Math.max(-150, Math.min(150, fallback?.evalCp ?? 25));
  const drawPct = isGambit ? 20 : 28;
  const whiteShare = Math.round(((100 - drawPct) * (50 + cp * 0.12)) / 100);
  const wPct = Math.max(20, Math.min(60, whiteShare));
  const bPct = 100 - drawPct - wPct;

  const custom = WHY_MAP[family.toLowerCase()];
  const whyBlock = custom ?? deriveFallbackWhy(family, pgn, isBlack, isGambit);

  return {
    name: family,
    role,
    style: isGambit ? 'Gambit' : isDefense ? 'Tactical' : 'Positional',
    difficulty: isGambit ? 'Intermediate' : 'Intermediate',
    wdl: [wPct, drawPct, bPct],
    famousPlayers: isGambit
      ? ['Mikhail Tal', 'Hikaru Nakamura']
      : startsE4
      ? ['Magnus Carlsen', 'Fabiano Caruana']
      : ['Vladimir Kramnik', 'Ding Liren'],
    tagline: whyBlock.whyPlay,
    whyPlay: whyBlock.whyPlay,
    keyGoals: whyBlock.keyGoals,
    plan: 'Develop your minor pieces quickly, contest the central squares, and get your king castled early.',
    watchOut: 'Check the variation coach notes carefully before adopting sidelines — some lines carry tactical risk.',
    bestFor: 'Players looking to surprise opponents with less-trodden positions.',
  };
}

export const ALL_ENCYCLOPEDIA_OPENINGS: OpeningInfo[] = DATA.map((d) => hydrate(d));

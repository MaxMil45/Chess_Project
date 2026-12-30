export type Color = 'w' | 'b';

export type EvalScore =
  | { type: 'cp'; value: number } // centipawns from White's perspective
  | { type: 'mate'; value: number }; // moves to mate (+ for White, - for Black)

export interface EngineLine {
  multipv: number;
  depth: number;
  score: EvalScore;
  pv: string[]; // UCI moves
  uciMove: string;
}

export type MoveClassification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder'
  | 'miss'
  | 'book';

export type GamePhase = 'opening' | 'middlegame' | 'endgame';

/** Why a move was a mistake, in plain language buckets (used for coaching + pattern tracking). */
export type MistakeTag =
  | 'hung-piece'
  | 'missed-win'
  | 'missed-mate'
  | 'allowed-mate'
  | 'missed-forcing'
  | 'time-trouble'
  | 'king-safety'
  | 'piece-activity'
  | 'pawn-structure'
  | 'bad-trade'
  | 'missed-plan'
  | 'positional';

export type TacticMotif =
  | 'Fork'
  | 'Pin'
  | 'Skewer'
  | 'Discovered Attack'
  | 'Back-Rank Mate'
  | 'Removing the Defender'
  | 'Checkmate'
  | 'Mate in 1'
  | 'Mate in 2+';

export interface TacticPuzzle {
  id: string;
  title: string;
  motif: TacticMotif | 'Best move';
  difficulty: 1 | 2 | 3;
  fen: string;
  playerColor: Color;
  solutionUci: string[]; // First critical move(s); verified with Stockfish 19
  hint: string;
  explanation: string;
}

export interface AnalyzedMove {
  ply: number;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  color: Color;
  classification?: MoveClassification;
  winProbBefore?: number;
  winProbAfter?: number;
  winProbDrop?: number;
  /** Win% drop on the standard (rating-neutral) curve; accuracy is computed from this. */
  accuracyDrop?: number;
  /** Centipawns lost versus the engine's best move (for rating estimates). */
  cpLoss?: number;
  bestMoveUci?: string;
  bestMoveSan?: string;
  /** Short UCI line for the best move from fenBefore (for animated playback). */
  bestPv?: string[];
  /** Short UCI line showing opponent's punishment after the played move. */
  replyPv?: string[];
  /** Tactical motif identified by deterministic geometry (fork, pin, skewer, etc.). */
  tacticalMotif?: TacticMotif;
  sharpness?: number; // Win% gap between PV1 and PV2
  evalAfter?: EvalScore;
  phase?: GamePhase;
  /** Plain-language coaching note for this move (mistakes, missed chances, great finds). */
  reason?: string;
  /** The reason says something the grade cannot, so it is shown without being asked for. */
  showReason?: boolean;
  tags?: MistakeTag[];
  /** Seconds left on the mover's clock after this move (chess.com PGNs carry clocks). */
  clockSec?: number;
}

export type NemesisSource = 'situations' | 'pawn-races' | 'openings' | 'review' | 'tactics' | 'middlegame';

/** What we know about a game being reviewed, wherever it came from. */
export interface GameMeta {
  id: string;
  source: 'chesscom' | 'lichess' | 'pgn';
  url?: string;
  pgn: string;
  userColor: Color;
  white: string;
  black: string;
  whiteElo?: number;
  blackElo?: number;
  result: 'win' | 'loss' | 'draw' | 'unknown';
  timeClass?: string;
  playedAt: number;
  opening?: string;
  /** Chess.com's own accuracy for you, when that site reviewed the game. */
  siteAccuracy?: number;
}

/** A game that has been analysed and kept in the library. */
export interface ReviewedGame extends GameMeta {
  depth: number;
  /** Classifier schema version (v2 = Chess.com Expected Points aligned + middlegame coach). */
  analysisVersion?: number;
  /** Revision of the saved move explanations, independent of grading. */
  explanationVersion?: number;
  analyzedAt: number;
  moves: AnalyzedMove[];
}

export type BotStyle = 'standard' | 'swindler' | 'grinder';

export type MasteryTier = 1 | 2 | 3 | 4;

export interface TierConfig {
  tier: MasteryTier;
  name: string;
  elo: number;
  botStyle: BotStyle;
  timeSeconds: number | null; // null = untimed
  incrementSeconds: number;
  allowHints: boolean;
  description: string;
}

export const MASTERY_TIERS: TierConfig[] = [
  {
    tier: 1,
    name: 'Learn',
    elo: 950,
    botStyle: 'standard',
    timeSeconds: null,
    incrementSeconds: 0,
    allowHints: true,
    description: '950 Beginner-Friendly Engine • Untimed • Overlays & hints unlocked',
  },
  {
    tier: 2,
    name: 'Solidify',
    elo: 1650,
    botStyle: 'standard',
    timeSeconds: null,
    incrementSeconds: 0,
    allowHints: false,
    description: '1650 Engine • Untimed • Prove the technique cleanly',
  },
  {
    tier: 3,
    name: 'Swindler',
    elo: 1950,
    botStyle: 'swindler',
    timeSeconds: null,
    incrementSeconds: 0,
    allowHints: false,
    description: '1950 Practical Swindler • Seeks sharp, tricky counterplay',
  },
  {
    tier: 4,
    name: 'Clutch',
    elo: 1800,
    botStyle: 'swindler',
    timeSeconds: 30,
    incrementSeconds: 2,
    allowHints: false,
    description: '1800 Swindler • 30s + 2s clock • Execute under pressure',
  },
];

export type PawnRaceOutcome =
  | 'white-wins'
  | 'black-wins'
  | 'draw';

export interface PawnRacePuzzle {
  id: string;
  title: string;
  category:
    | 'Rule of the Square'
    | 'Opposition & Key Squares'
    | 'Pawn Breakthrough'
    | 'Shouldering & Detours'
    | 'Queen Race & Check'
    | 'Zugzwang & Triangulation';
  difficulty: 1 | 2 | 3;
  fen: string;
  playerColor: Color;
  goal: 'win' | 'draw';
  expectedOutcome: PawnRaceOutcome;
  keyPromotionSquare?: string;
  solutionUci: string[]; // First critical sequence (UCI)
  hintText: string;
  explanation: string;
  tempoLesson: string;
}

export interface SituationDrill {
  id: string;
  title: string;
  category:
    | 'Endgame Conversion'
    | 'Defensive Resilience'
    | 'Pawn Structure Plans'
    | 'King Attack & Tactics'
    | 'Custom';
  difficulty: 1 | 2 | 3;
  fen: string;
  playerColor: Color;
  goal: 'win' | 'draw' | 'survive';
  surviveMoves?: number;
  /** Winning chances (0-100) still needed at the end of a survive goal. Default 25. */
  surviveWinPct?: number;
  structureTag: string;
  description: string;
  planPoints: string[];
}

export interface OpeningMoveNode {
  uci: string;
  san: string;
  comment?: string;
  isDeviation?: boolean; // Common club inaccuracy to punish
  punishTargetMoves?: number; // Play out N moves vs Stockfish after deviation
  children?: OpeningMoveNode[];
}

export interface OpeningLine {
  id: string;
  repertoireId: string;
  name: string;
  eco: string;
  playerColor: Color;
  isDeviationTrap?: boolean;
  movesUci: string[]; // Full line in UCI
  movesSan: string[];
  keyIdea: string;
  deviationPly?: number; // Ply where opponent deviates for Punish-the-Deviation mode
}

export interface OpeningRepertoire {
  id: string;
  name: string;
  color: Color;
  ecoRange: string;
  description: string;
  lines: OpeningLine[];
  /**
   * Present when this repertoire was created by "Save to my openings". `ucis` is the position the
   * opening starts from (used to launch full games from it).
   */
  saved?: { ucis: string[]; savedAt: number };
}

export interface NemesisCard {
  id: string;
  fen: string;
  playerColor: Color;
  bestMoveUci: string;
  bestMoveSan: string;
  yourBadMoveSan: string;
  yourBadMoveUci?: string;
  bestPv?: string[];
  replyPv?: string[];
  winProbDrop: number;
  /** Plain-language explanation of what went wrong (from game review). */
  why?: string;
  tags?: MistakeTag[];
  sourceModule: NemesisSource;
  sourceTitle: string;
  createdAt: number;
  /** When this mistake was first practised in My Mistakes (optional for older cards). */
  firstTrainedAt?: number;
  /** When this mistake was last practised in My Mistakes (optional for older cards). */
  lastTrainedAt?: number;
  dueAt: number;
  intervalDays: number;
  easeFactor: number;
  reps: number;
  lapses: number;
}

export interface DrillProgress {
  drillId: string;
  module: 'basics' | 'situations' | 'pawn-races' | 'openings' | 'tactics' | 'middlegame';
  completedTiers: MasteryTier[];
  attempts: number;
  solves: number;
  bestAccuracy?: number;
  /** When this drill was first attempted (optional for older records). */
  firstPlayedAt?: number;
  lastPlayedAt: number;
  // Spaced repetition fields for opening lines
  dueAt?: number;
  intervalDays?: number;
  easeFactor?: number;
  reps?: number;
}

export interface ActivityDay {
  dateKey: string; // YYYY-MM-DD local date
  drillsCompleted: number;
  visionBestCoord?: number;
  visionBestSquare?: number;
  visionBestSniper?: number;
  tacticsBestSurvival?: number;
}

export type ActiveTab =
  | 'dashboard'
  | 'train'
  | 'basics'
  | 'middlegame'
  | 'situations'
  | 'tactics'
  | 'pawn-races'
  | 'openings'
  | 'vision'
  | 'review'
  | 'stats'
  | 'nemesis'
  | 'settings'
  | 'playground'
  | 'arcade';

export type MiddlegamePillar =
  | 'Transition'
  | 'Worst Piece'
  | 'Pawn Breaks'
  | 'Outposts & Trades'
  | 'King Safety & Prophylaxis'
  | 'Converting Advantages';

export interface MiddlegamePlanChoice {
  label: string;
  isCorrect: boolean;
  feedback: string;
}

export interface MiddlegameLesson {
  id: string;
  pillar: MiddlegamePillar;
  title: string;
  difficulty: 1 | 2 | 3;
  fen: string;
  playerColor: Color;
  /** Short scenario prompt setting the scene. */
  prompt: string;
  /** Multiple-choice strategic plan question (Stage 1: Spot the Plan). */
  planQuestion: string;
  planChoices: MiddlegamePlanChoice[];
  /** Primary concrete move(s) in UCI carrying out the plan (Stage 2: Play the Plan). */
  solutionUci: string[];
  /** Optional arrows illustrating the strategic idea once the plan is revealed. */
  planArrows?: { from: string; to: string; color?: string }[];
  /** Optional squares to highlight (outposts, weak pawns, targets). */
  keySquares?: string[];
  hint: string;
  takeaway: string;
  checklistFocus: string;
}

export type BoardTheme = 'green' | 'walnut' | 'slate' | 'midnight';

/** Light record of one Chess.com game, kept for all-time statistics. */
export interface ArchiveGame {
  id: string;
  user: string; // lowercase username
  month: string; // YYYY/MM
  endTime: number; // ms
  timeClass: string;
  rated: boolean;
  color: Color;
  result: 'win' | 'loss' | 'draw';
  how: string;
  myElo?: number;
  oppElo?: number;
  opponent: string;
  opening?: string;
}

export interface ArchiveMonth {
  key: string; // user/YYYY/MM
  user: string;
  fetchedAt: number;
}

/** One attempt at a puzzle from the Lichess puzzle bank (drives your puzzle rating and theme radar). */
export interface PuzzleAttempt {
  id?: number;
  puzzleId: string;
  /** The puzzle's own difficulty rating. */
  puzzleRating: number;
  /** Theme ids (e.g. "fork", "pin") the puzzle belongs to. */
  themes: string[];
  solved: boolean;
  ms: number;
  mode: 'train' | 'rush';
  /** Unassisted result for an explicitly chosen same-theme follow-up. */
  freshSolved?: boolean;
  /** Your puzzle rating after this attempt (rush attempts leave it unchanged). */
  ratingAfter: number;
  at: number;
}

/** Cached answer from the Lichess opening explorer (what real players choose in a position). */
export interface ExplorerCacheEntry {
  key: string; // `${source}|${ratings}|${positionKey}`
  fetchedAt: number;
  data: string; // JSON
}

/** Which opening a reply-trainer position belongs to (so "due today" can reopen it). */
export interface ReplyDeckRef {
  name: string;
  ucis: string[];
  color: Color;
}

/** Spaced-repetition record for one "they played X, what do you play?" position. */
export interface ReplyCardRow {
  id: string; // `${color}|${fen without move counters}`
  box: number;
  due: number;
  seen: number;
  right: number;
  lastWrong: boolean;
  last: number;
  deck?: ReplyDeckRef;
}

/** Which move you chose as your repertoire move where the book offers several sound ones. */
export interface ReplyChoiceRow {
  id: string;
  uci: string;
}


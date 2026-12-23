import type { ActiveTab, Color } from '../types/chess';

export type BeginnerModule =
  | 'Pieces & Value'
  | 'Special Rules'
  | 'Check & Checkmate'
  | 'Opening Principles'
  | 'Tactics & Safety'
  | 'Checkmates & Notation';

export const BEGINNER_MODULES: BeginnerModule[] = [
  'Pieces & Value',
  'Special Rules',
  'Check & Checkmate',
  'Opening Principles',
  'Tactics & Safety',
  'Checkmates & Notation',
];

export interface BeginnerStep {
  /** Short instruction shown directly above the board. */
  prompt: string;
  fen: string;
  playerColor: Color;
  /** Exact UCI moves accepted (e.g. ['e2e4', 'd2d4']). Omit when using validator: 'checkmate'. */
  acceptedUci?: string[];
  /** Optional structural validator (e.g. any legal checkmate). */
  validator?: 'checkmate';
  /** Teaching arrows shown before the move is played (or on hint). */
  hintArrow?: { from: string; to: string; color?: string };
  /** Target squares highlighted in emerald/amber to help beginners orient. */
  highlightSquares?: { square: string; color: string }[];
  hint: string;
  successNote: string;
  /** Optional move-specific gentle corrections (UCI -> explanation). */
  wrongNotes?: Record<string, string>;
}

export interface BeginnerLesson {
  id: string;
  module: BeginnerModule;
  order: number;
  title: string;
  summary: string;
  /** Concise beginner-friendly explanation paragraphs (2-3 bullets). */
  concepts: string[];
  keyRule: string;
  steps: BeginnerStep[];
  /** Optional link to keep practicing this exact skill in another KnightForge module. */
  nextPractice?: {
    label: string;
    tab: ActiveTab;
  };
}

export const BEGINNER_LESSONS: BeginnerLesson[] = [
  // ─────────────────── Module 1: Pieces & Value ───────────────────
  {
    id: 'basics-rook-bishop',
    module: 'Pieces & Value',
    order: 1,
    title: 'Rook & Bishop — Lines and Diagonals',
    summary: 'Rooks dominate straight files & ranks; Bishops slice across diagonals.',
    concepts: [
      'A Rook (5 points) moves any number of open squares straight up, down, left, or right.',
      'A Bishop (3 points) moves any number of open squares diagonally and stays on one square color for the entire game.',
      'Neither piece can jump over other pieces — open lines make them strong.',
    ],
    keyRule: 'Put Rooks on open files and Bishops on long, unobstructed diagonals.',
    steps: [
      {
        prompt: 'Use your Rook on a1 to capture the undefended Black pawn on a7.',
        fen: '7k/p7/8/8/8/8/8/R3K3 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['a1a7'],
        hintArrow: { from: 'a1', to: 'a7', color: '#81b64c' },
        highlightSquares: [{ square: 'a7', color: '#f59e0b' }],
        hint: 'Drag the Rook straight up the a-file from a1 to a7.',
        successNote: 'Nice! Rooks sweep entire files and ranks in a single move.',
      },
      {
        prompt: 'Now use your dark-squared Bishop on c1 to capture the undefended Black Rook on g5.',
        fen: '7k/8/8/6r1/8/8/8/2B1K3 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['c1g5'],
        hintArrow: { from: 'c1', to: 'g5', color: '#81b64c' },
        highlightSquares: [{ square: 'g5', color: '#f59e0b' }],
        hint: 'Follow the dark diagonal from c1 up-right to g5.',
        successNote: 'Great sniper vision! Bishops often strike from clear across the board.',
      },
    ],
  },
  {
    id: 'basics-queen',
    module: 'Pieces & Value',
    order: 2,
    title: 'The Queen — Strongest Piece on the Board',
    summary: 'Combines the Rook and Bishop into one 9-point powerhouse.',
    concepts: [
      'The Queen (9 points) moves any number of unobstructed squares straight OR diagonally.',
      'Because she is worth more than any other piece except the King, never leave her where a cheaper piece can capture her.',
    ],
    keyRule: 'Use the Queen to attack undefended targets, but keep her safe from minor pieces.',
    steps: [
      {
        prompt: 'Capture the undefended Black Knight on h5 with your Queen.',
        fen: 'k7/8/8/7n/8/8/8/3QK3 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['d1h5'],
        hintArrow: { from: 'd1', to: 'h5', color: '#81b64c' },
        highlightSquares: [{ square: 'h5', color: '#f59e0b' }],
        hint: 'Your Queen on d1 sees h5 along the light diagonal.',
        successNote: 'Clean capture! A free Knight is +3 points in your pocket.',
      },
      {
        prompt: 'Slide your Queen straight up the e-file to capture the undefended Rook on e7.',
        fen: '6k1/4rppp/8/8/8/8/4QPPP/6K1 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['e2e7'],
        hintArrow: { from: 'e2', to: 'e7', color: '#81b64c' },
        highlightSquares: [{ square: 'e7', color: '#f59e0b' }],
        hint: 'The e-file is wide open — move Qe2 straight up to e7.',
        successNote: 'Boom! Capturing a free Rook swings the game decisively in your favor.',
      },
    ],
  },
  {
    id: 'basics-knight',
    module: 'Pieces & Value',
    order: 3,
    title: 'The Knight — The L-Shape Jumper',
    summary: 'The only piece that jumps over others, moving 2 squares one way and 1 square across.',
    concepts: [
      'A Knight (3 points) moves in an L-shape: two squares in one direction, then one square sideways.',
      'Knights ALWAYS land on the opposite square color from where they started (light → dark, dark → light).',
      'Because Knights can jump over pawns, they can enter the game right on move 1.',
    ],
    keyRule: '“A Knight on the rim is dim” — Knights control up to 8 squares in the center, but only 2 in a corner.',
    steps: [
      {
        prompt: 'Jump your kingside Knight on g1 over your own pawns to the active square f3.',
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        playerColor: 'w',
        acceptedUci: ['g1f3'],
        hintArrow: { from: 'g1', to: 'f3', color: '#81b64c' },
        highlightSquares: [{ square: 'f3', color: '#81b64c' }],
        hint: 'Move the Knight on g1 two squares up and one square left to f3.',
        successNote: 'Exactly right! Nf3 is one of the strongest opening moves in chess.',
      },
      {
        prompt: 'Use your Knight on c3 to capture the undefended Black Queen on e4!',
        fen: '6k1/5ppp/8/8/4q3/2N5/2PPP1PP/6K1 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['c3e4'],
        hintArrow: { from: 'c3', to: 'e4', color: '#81b64c' },
        highlightSquares: [{ square: 'e4', color: '#f59e0b' }],
        hint: 'From c3, move two squares right and one square up to e4.',
        successNote: 'Winning a 9-point Queen with a 3-point Knight is every player’s dream!',
      },
    ],
  },
  {
    id: 'basics-pawn',
    module: 'Pieces & Value',
    order: 4,
    title: 'The Pawn — March, Capture & Promote',
    summary: 'Pawns march forward, capture diagonally, and become Queens on the last rank.',
    concepts: [
      'A Pawn (1 point) moves straight forward 1 square (or 2 squares on its very first move). Pawns can NEVER move backward.',
      'Pawns capture 1 square diagonally forward — so an enemy piece directly in front blocks a pawn.',
      'When a pawn reaches the far edge (rank 8 for White, rank 1 for Black), it promotes into a Queen, Rook, Bishop, or Knight!',
    ],
    keyRule: 'Passed pawns must be pushed — a single pawn reaching the back rank becomes a brand-new Queen.',
    steps: [
      {
        prompt: 'Your e4 pawn is blocked in front by e5. Capture Black’s pawn on d5 diagonally!',
        fen: '6k1/5ppp/8/3pp3/4P3/8/5PPP/6K1 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['e4d5'],
        hintArrow: { from: 'e4', to: 'd5', color: '#81b64c' },
        highlightSquares: [{ square: 'd5', color: '#f59e0b' }],
        hint: 'Drag your e4 pawn diagonally up-left onto d5.',
        successNote: 'Perfect! Pawns only capture one square diagonally forward.',
      },
      {
        prompt: 'Push your e7 pawn to e8 and promote it to a Queen!',
        fen: 'k7/4P3/8/4K3/8/8/8/8 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['e7e8q'],
        hintArrow: { from: 'e7', to: 'e8', color: '#81b64c' },
        highlightSquares: [{ square: 'e8', color: '#81b64c' }],
        hint: 'Move e7 to e8 and pick Queen in the promotion popup.',
        successNote: 'You just promoted a 1-point pawn into a 9-point Queen!',
      },
    ],
    nextPractice: { label: 'Try Pawn Races', tab: 'pawn-races' },
  },
  {
    id: 'basics-values',
    module: 'Pieces & Value',
    order: 5,
    title: 'Piece Values & Winning Trades',
    summary: 'Count points before every capture: Pawn 1 · Knight 3 · Bishop 3 · Rook 5 · Queen 9.',
    concepts: [
      'Before taking a defended piece, compare its value to the piece you are using to capture it.',
      'Trading a 3-point Knight or Bishop for a 5-point Rook wins “the exchange” (+2 points).',
      'Trading a 9-point Queen for a defended 5-point Rook loses 4 points — always capture with your cheapest attacker first!',
    ],
    keyRule: 'Capture defended pieces with your least valuable attacker first.',
    steps: [
      {
        prompt: 'Black’s Rook on d5 is defended by the e6 pawn. Make the winning capture!',
        fen: '6k1/5ppp/4p3/3r4/8/2N5/5PPP/3Q2K1 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['c3d5'],
        hintArrow: { from: 'c3', to: 'd5', color: '#81b64c' },
        highlightSquares: [{ square: 'd5', color: '#f59e0b' }],
        hint: 'Compare Nxd5 (3 pts for 5 pts) vs Qxd5 (9 pts for 5 pts). Capture with the Knight!',
        successNote: 'Smart math! Even after ...exd5, you traded a 3-point Knight for a 5-point Rook (+2).',
        wrongNotes: {
          d1d5: 'Careful! The e6 pawn defends d5. Trading your 9-point Queen for a 5-point Rook loses 4 points — capture with your Knight instead!',
        },
      },
    ],
  },

  // ─────────────────── Module 2: Special Rules ───────────────────
  {
    id: 'basics-castling',
    module: 'Special Rules',
    order: 6,
    title: 'Castling — King Safety in One Move',
    summary: 'Move your King two squares toward a Rook to tuck your King away and activate the Rook.',
    concepts: [
      'Castling is the ONLY move where two pieces move at once: the King steps 2 squares toward a Rook, and the Rook hops over to the other side.',
      'Requirements: neither the King nor that Rook has moved yet, the squares between them are empty, and the King is not in check (nor crossing or landing on an attacked square).',
    ],
    keyRule: 'Castle within the first 8–10 moves to protect your King and bring your Rook into the center.',
    steps: [
      {
        prompt: 'The squares between your King (e1) and Rook (h1) are clear. Castle kingside now!',
        fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 1',
        playerColor: 'w',
        acceptedUci: ['e1g1'],
        hintArrow: { from: 'e1', to: 'g1', color: '#81b64c' },
        highlightSquares: [{ square: 'g1', color: '#81b64c' }],
        hint: 'Drag your King two squares to the right (e1 → g1), or drop the King directly on the h1 Rook.',
        successNote: 'King tucked safely behind three pawns, and your Rook is ready for the e-file!',
      },
    ],
  },
  {
    id: 'basics-en-passant',
    module: 'Special Rules',
    order: 7,
    title: 'En Passant — Capturing in Passing',
    summary: 'If an enemy pawn jumps two squares past your 5th-rank pawn, you can capture it immediately.',
    concepts: [
      'When an opponent advances a pawn 2 squares from its starting square and lands directly beside your pawn, you may capture it diagonally as if it had only moved 1 square.',
      'You MUST play en passant on the very next turn — if you make another move, the right expires.',
    ],
    keyRule: 'En passant is “use it or lose it” — only available on the very next turn.',
    steps: [
      {
        prompt: 'Black just pushed d7-d5 right past your e5 pawn. Capture it en passant on d6!',
        fen: 'rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 1',
        playerColor: 'w',
        acceptedUci: ['e5d6'],
        hintArrow: { from: 'e5', to: 'd6', color: '#81b64c' },
        highlightSquares: [{ square: 'd6', color: '#81b64c' }],
        hint: 'Drag your e5 pawn diagonally onto the empty d6 square — the d5 pawn disappears!',
        successNote: 'En passant mastered! Many beginners are shocked the first time they see this move.',
      },
    ],
  },
  {
    id: 'basics-stalemate-avoid',
    module: 'Special Rules',
    order: 8,
    title: 'Checkmate vs. Stalemate',
    summary: 'If your opponent has NO legal moves and is NOT in check, the game ends in a draw!',
    concepts: [
      'Checkmate = the enemy King is IN CHECK and cannot escape. You win!',
      'Stalemate = the enemy King is NOT in check, yet the opponent has zero legal moves. The game is immediately a DRAW!',
      'When you are far ahead with a Queen, make every move a check or leave the enemy King at least one legal square until the final mate.',
    ],
    keyRule: 'When winning big, check that your move does not trap the enemy King without giving check.',
    steps: [
      {
        prompt: 'Careful! Moving Qf7 would be a stalemate draw. Deliver CHECKMATE in 1 move instead!',
        fen: '7k/8/6K1/5Q2/8/8/8/8 w - - 0 1',
        playerColor: 'w',
        validator: 'checkmate',
        hintArrow: { from: 'f5', to: 'f8', color: '#81b64c' },
        hint: 'Give check on the back rank (Qf8# or Qc8#) or supported by your King (Qg7#). Avoid Qf7!',
        successNote: 'Checkmate! You kept the win instead of accidentally throwing away half a point to stalemate.',
        wrongNotes: {
          f5f7: 'That’s Stalemate (a draw)! Black’s King has no safe squares, but it is NOT in check. Try Qf8# or Qg7# instead.',
        },
      },
    ],
  },

  // ─────────────────── Module 3: Check & Checkmate ───────────────────
  {
    id: 'basics-escape-check',
    module: 'Check & Checkmate',
    order: 9,
    title: 'Escaping Check — Capture, Block, or Move',
    summary: 'Whenever your King is in check, check your 3 exits in order: Capture, Block, or Move (CBM).',
    concepts: [
      '1. CAPTURE the checking piece — often the best option because you win material while ending the threat.',
      '2. BLOCK the check with a piece (only works against sliding pieces: Queen, Rook, Bishop — you cannot block a Knight!).',
      '3. MOVE your King to a safe square not attacked by any enemy piece.',
    ],
    keyRule: 'In check? Think C-B-M: Capture first, Block second, Move the King third.',
    steps: [
      {
        prompt: 'Your King is in check from Black’s Rook on e4. Don’t just run — eliminate the attacker!',
        fen: '6k1/5ppp/8/8/4r3/8/2B2PPP/4K3 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['c2e4'],
        hintArrow: { from: 'c2', to: 'e4', color: '#81b64c' },
        highlightSquares: [{ square: 'e4', color: '#ef4444' }],
        hint: 'Your Bishop on c2 sees e4 diagonally — capture the Rook!',
        successNote: 'Awesome! Capturing the checking piece solves the check AND wins a whole Rook.',
      },
      {
        prompt: 'Black’s Rook checks your King on the back rank and your King has no flight squares. Block the check!',
        fen: '6k1/5ppp/8/8/8/8/3R1PPP/r5K1 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['d2d1'],
        hintArrow: { from: 'd2', to: 'd1', color: '#81b64c' },
        highlightSquares: [{ square: 'd1', color: '#81b64c' }],
        hint: 'Drop your Rook from d2 down to d1 to block the 1st rank.',
        successNote: 'Saved! Blocking on d1 stops checkmate immediately.',
      },
    ],
  },
  {
    id: 'basics-mate-in-1',
    module: 'Check & Checkmate',
    order: 10,
    title: 'Spotting Checkmate in One',
    summary: 'Before anything else on your turn, always scan if you can checkmate right now.',
    concepts: [
      'A Queen right next to the enemy King delivers checkmate as long as another piece (like a Bishop or Knight) protects the Queen.',
      'The f7 (and f2) squares are the weakest at the start of the game because only the King defends them.',
    ],
    keyRule: 'A protected Queen touching the enemy King leaves zero escape squares.',
    steps: [
      {
        prompt: 'Your Queen (h5) and Bishop (c4) both aim at f7. Deliver checkmate in 1!',
        fen: 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1',
        playerColor: 'w',
        validator: 'checkmate',
        hintArrow: { from: 'h5', to: 'f7', color: '#81b64c' },
        highlightSquares: [{ square: 'f7', color: '#ef4444' }],
        hint: 'Capture the f7 pawn with your Queen — your Bishop on c4 protects her!',
        successNote: 'Checkmate! That’s the famous 4-move Scholar’s Mate (we’ll learn how to stop it in Lesson 14).',
      },
      {
        prompt: 'Your Knight on f5 guards g7. Bring your Queen in for checkmate!',
        fen: '6k1/5ppp/8/5N2/3Q4/8/5PPP/6K1 w - - 0 1',
        playerColor: 'w',
        validator: 'checkmate',
        hintArrow: { from: 'd4', to: 'g7', color: '#81b64c' },
        highlightSquares: [{ square: 'g7', color: '#ef4444' }],
        hint: 'Play Qxg7# — the Black King cannot take your Queen because the Knight on f5 defends g7.',
        successNote: 'Clinical finish! Queen + Knight is one of the deadliest attacking duos in chess.',
      },
    ],
    nextPractice: { label: 'Drill Mate Motifs', tab: 'tactics' },
  },
  {
    id: 'basics-back-rank',
    module: 'Check & Checkmate',
    order: 11,
    title: 'Back-Rank Mate & Creating Luft',
    summary: 'A castled King trapped behind three unmoved pawns is vulnerable to back-rank checkmate.',
    concepts: [
      'When three pawns stay on f7-g7-h7 (or f2-g2-h2), they act like prison bars if a Rook or Queen lands on the back rank.',
      'To prevent getting back-rank mated later in the game, push one corner pawn (usually h3 or h6) to give your King “luft” (German for air).',
    ],
    keyRule: 'Watch the back rank! Once pieces start trading off, make a small escape square (h3/h6) for your King.',
    steps: [
      {
        prompt: 'Black’s King is trapped behind its own pawns. Deliver back-rank checkmate!',
        fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
        playerColor: 'w',
        validator: 'checkmate',
        hintArrow: { from: 'd1', to: 'd8', color: '#81b64c' },
        highlightSquares: [{ square: 'd8', color: '#ef4444' }],
        hint: 'Slide your Rook all the way up to d8.',
        successNote: 'Rd8#! Black’s own pawns trapped their King.',
      },
      {
        prompt: 'Now flip the tables: Black threatens Ra1# next move! Push a pawn to give your King breathing room (luft).',
        fen: 'r5k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['h2h3', 'g2g3', 'f2f3', 'h2h4', 'g2g4'],
        hintArrow: { from: 'h2', to: 'h3', color: '#81b64c' },
        highlightSquares: [{ square: 'h3', color: '#81b64c' }],
        hint: 'Push h2-h3 so your King can step safely to h2 if Black plays Ra1+.',
        successNote: 'Safe! Creating luft (especially h3) stops back-rank disasters cold.',
      },
    ],
  },

  // ─────────────────── Module 4: Opening Principles ───────────────────
  {
    id: 'basics-center-dev',
    module: 'Opening Principles',
    order: 12,
    title: 'Control the Center & Develop Pieces',
    summary: 'Win the opening without memorizing 20 moves by following two golden rules.',
    concepts: [
      'Rule 1 — Claim the Center: the four central squares (e4, d4, e5, d5) are the highway of the board. Start with 1.e4 or 1.d4 to stake space and open lines for your Bishops.',
      'Rule 2 — Develop Minor Pieces Fast: bring out Knights and Bishops toward the center so your whole army joins the fight.',
    ],
    keyRule: 'Open with a center pawn (e4 or d4), then develop Knights and Bishops toward the center.',
    steps: [
      {
        prompt: 'Move 1: Claim the center with a central pawn (e4 or d4).',
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        playerColor: 'w',
        acceptedUci: ['e2e4', 'd2d4'],
        hintArrow: { from: 'e2', to: 'e4', color: '#81b64c' },
        highlightSquares: [
          { square: 'e4', color: '#81b64c' },
          { square: 'd4', color: '#81b64c' },
        ],
        hint: 'Push your e-pawn two squares to e4 (or your d-pawn to d4).',
        successNote: 'Great start! You control central squares and immediately open diagonals for your Bishop and Queen.',
      },
      {
        prompt: 'Black answered 1...e5. Develop your kingside Knight toward the center while attacking e5!',
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
        playerColor: 'w',
        acceptedUci: ['g1f3'],
        hintArrow: { from: 'g1', to: 'f3', color: '#81b64c' },
        highlightSquares: [{ square: 'f3', color: '#81b64c' }],
        hint: 'Play Nf3 — it develops a piece, clears the way to castle, and attacks Black’s e5 pawn.',
        successNote: 'Textbook! Developing with a threat forces your opponent to react.',
      },
    ],
  },
  {
    id: 'basics-castle-early',
    module: 'Opening Principles',
    order: 13,
    title: 'Castle Early & Connect Your Rooks',
    summary: 'Don’t launch premature attacks with one or two pieces — get your King safe first.',
    concepts: [
      'A common beginner habit is pushing edge pawns (a3, h3) or moving the same piece twice while the King is still stuck in the center.',
      'Once your kingside Knight and Bishop are out, castle early so your King is safe and your Rooks can join the center.',
    ],
    keyRule: 'Center → Knights & Bishops → Castle → Connect your Rooks.',
    steps: [
      {
        prompt: 'Both your kingside Knight and Bishop are developed. Complete your opening safety by castling!',
        fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5',
        playerColor: 'w',
        acceptedUci: ['e1g1'],
        hintArrow: { from: 'e1', to: 'g1', color: '#81b64c' },
        highlightSquares: [{ square: 'g1', color: '#81b64c' }],
        hint: 'Move your King from e1 to g1 to castle kingside.',
        successNote: 'Well played! Now your King is safe and you’re ready to develop Nc3 and Bg5/Be3.',
      },
    ],
    nextPractice: { label: 'Explore Opening Courses', tab: 'openings' },
  },
  {
    id: 'basics-scholars-defense',
    module: 'Opening Principles',
    order: 14,
    title: 'Stopping Scholar’s Mate (Early Queen Attacks)',
    summary: 'Punish early Queen sorties calmly — defend first, then kick the Queen while developing!',
    concepts: [
      'Many beginners play 2.Qh5 hoping for a quick checkmate on f7. Don’t panic!',
      'First check what the Queen actually attacks: on move 2, Qh5 attacks your e5 pawn (NOT f7 yet!). Playing 2...g6?? hangs the e5 pawn and your h8 Rook!',
      'Defend e5 with 2...Nc6 first, and THEN play 3...g6 if they bring out Bc4.',
    ],
    keyRule: 'Against early Queen attacks: defend the attacked pawn with a developing move, then chase the Queen away.',
    steps: [
      {
        prompt: 'White just played 2.Qh5 attacking your e5 pawn! Defend e5 while developing a Knight.',
        fen: 'rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1K1NR b KQkq - 1 2',
        playerColor: 'b',
        acceptedUci: ['b8c6'],
        hintArrow: { from: 'b8', to: 'c6', color: '#81b64c' },
        highlightSquares: [{ square: 'c6', color: '#81b64c' }],
        hint: 'Develop your queenside Knight to c6 to guard e5 cleanly. Do NOT play g6 yet!',
        successNote: 'Calm and strong! Nc6 guards e5 and develops a piece at the same time.',
        wrongNotes: {
          g7g6: 'Careful! 2...g6?? leaves e5 undefended — White would play 3.Qxe5+ and fork your King and h8 Rook! Defend e5 with Nc6 first.',
        },
      },
      {
        prompt: 'White plays 3.Bc4, now threatening Qxf7#. Block the mate and kick White’s Queen away!',
        fen: 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3',
        playerColor: 'b',
        acceptedUci: ['g7g6'],
        hintArrow: { from: 'g7', to: 'g6', color: '#81b64c' },
        highlightSquares: [{ square: 'g6', color: '#81b64c' }],
        hint: 'Now that e5 is protected by Nc6, push g7-g6 to attack the Queen and block the f7 mate!',
        successNote: 'Refuted! After 4.Qf3 you simply play 4...Nf6, developing with a fantastic position.',
      },
    ],
  },

  // ─────────────────── Module 5: Tactics & Safety ───────────────────
  {
    id: 'basics-cct-safety',
    module: 'Tactics & Safety',
    order: 15,
    title: 'The Blunder Check — Checks, Captures, Threats',
    summary: 'Eliminate 80% of beginner blunders by checking both sides’ loose pieces before moving.',
    concepts: [
      'Before every move, ask two quick questions: (1) What did my opponent’s last move attack? (2) Are any of their pieces completely undefended?',
      'Always scan forcing moves in order: Checks → Captures → Threats (CCT).',
    ],
    keyRule: 'Before moving, check: “Is any piece of mine attacked, and is any enemy piece free?”',
    steps: [
      {
        prompt: 'Scan the board: Black left a Bishop completely undefended! Win the free piece.',
        fen: 'rnbqk2r/pppp1ppp/5n2/4b3/4P3/3P1N2/PPP2PPP/RNBQKB1R w KQkq - 0 6',
        playerColor: 'w',
        acceptedUci: ['f3e5'],
        hintArrow: { from: 'f3', to: 'e5', color: '#81b64c' },
        highlightSquares: [{ square: 'e5', color: '#f59e0b' }],
        hint: 'Look at Black’s Bishop on e5 — nothing defends it! Capture it with your f3 Knight.',
        successNote: 'Sharp eyes! Spotting hanging pieces wins hundreds of rating points all by itself.',
      },
      {
        prompt: 'Black’s Rook on e8 is attacking your undefended Knight on e4. Move your Knight to a safe square!',
        fen: '4r1k1/5ppp/8/8/4N3/8/5PPP/6K1 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['e4c3', 'e4d2', 'e4g3', 'e4g5', 'e4d6', 'e4c5'],
        hintArrow: { from: 'e4', to: 'd6', color: '#81b64c' },
        highlightSquares: [{ square: 'e4', color: '#ef4444' }],
        hint: 'Move your Knight off the e-file (Nd6 even counter-attacks the Rook!). Avoid Nf6+ because gxf6 captures it.',
        successNote: 'Saved! Checking for opponent threats before you move prevents painful blunders.',
        wrongNotes: {
          e4f6: 'Watch out — Black’s g7 pawn guards f6! Choose a square that is NOT attacked by pawns.',
        },
      },
    ],
    nextPractice: { label: 'Play Hanging Piece Sniper', tab: 'vision' },
  },
  {
    id: 'basics-first-tactics',
    module: 'Tactics & Safety',
    order: 16,
    title: 'Your First 3 Tactics — Fork, Pin & Skewer',
    summary: 'The three foundational tactical patterns that decide almost every beginner & club game.',
    concepts: [
      'FORK: One piece attacks two enemy targets at the same time — Knights are the ultimate forking machines.',
      'PIN: A sliding piece (Rook, Bishop, Queen) attacks an enemy piece that cannot move because a more valuable piece (or the King) sits behind it.',
      'SKEWER: The reverse of a pin — you attack the King or Queen first, forcing it to move and exposing the piece behind it.',
    ],
    keyRule: 'Look for aligned enemy pieces (pins & skewers) and Knight jumps that hit two targets at once (forks).',
    steps: [
      {
        prompt: 'FORK: Jump your Knight to attack BOTH Black’s King and Rook at the same time!',
        fen: 'r3k3/ppp2ppp/8/3N4/8/8/PPP2PPP/4K3 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['d5c7'],
        hintArrow: { from: 'd5', to: 'c7', color: '#81b64c' },
        highlightSquares: [{ square: 'c7', color: '#81b64c' }],
        hint: 'Play Nxc7+ — it gives check to the King on e8 AND attacks the Rook on a8!',
        successNote: 'Classic royal fork! The King must move out of check, and you win the Rook on a8.',
      },
      {
        prompt: 'PIN: Pin Black’s Queen to the Black King so the Queen cannot escape!',
        fen: '4k3/ppp2ppp/8/4q3/8/8/PPP2PPP/R5K1 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['a1e1'],
        hintArrow: { from: 'a1', to: 'e1', color: '#81b64c' },
        highlightSquares: [{ square: 'e1', color: '#81b64c' }],
        hint: 'Slide your Rook to e1 — Black’s Queen on e5 is pinned directly to the King on e8!',
        successNote: 'Absolute pin! Black’s Queen is frozen to the e-file and lost.',
      },
      {
        prompt: 'SKEWER: Check Black’s King along the diagonal so it must step aside and drop the Rook on g8!',
        fen: '6r1/8/4k3/8/8/8/2B2PPP/6K1 w - - 0 1',
        playerColor: 'w',
        acceptedUci: ['c2b3'],
        hintArrow: { from: 'c2', to: 'b3', color: '#81b64c' },
        highlightSquares: [{ square: 'b3', color: '#81b64c' }],
        hint: 'Play Bb3+ — the diagonal lines up b3 → e6 (King) → g8 (Rook)!',
        successNote: 'Clean skewer! Once the King steps off the diagonal, you scoop up the g8 Rook.',
      },
    ],
    nextPractice: { label: 'Train Rated Tactics Puzzles', tab: 'tactics' },
  },

  // ─────────────────── Module 6: Checkmates & Notation ───────────────────
  {
    id: 'basics-ladder-queen-mate',
    module: 'Checkmates & Notation',
    order: 17,
    title: 'Two-Rook Ladder & Queen Helper Mate',
    summary: 'Know how to finish a winning endgame cleanly without chasing the King in circles.',
    concepts: [
      'Ladder Mate (2 Rooks): One Rook cuts off a rank like a fence while the other steps one rank further to push the enemy King to the edge.',
      'Queen + King Mate (“Kiss of Death”): Bring your own King close (2 squares away) so your Queen can step right in front of the enemy King for checkmate.',
    ],
    keyRule: 'In basic checkmates, never chase the King randomly — shrink its box rank by rank!',
    steps: [
      {
        prompt: 'Your Rook on a7 cuts off the 7th rank. Bring the b6 Rook up to finish the Ladder Mate!',
        fen: '4k3/R7/1R6/8/8/8/8/4K3 w - - 0 1',
        playerColor: 'w',
        validator: 'checkmate',
        hintArrow: { from: 'b6', to: 'b8', color: '#81b64c' },
        highlightSquares: [{ square: 'b8', color: '#ef4444' }],
        hint: 'Play Rb8# — Black’s King cannot step down to the 7th rank because your a7 Rook guards it.',
        successNote: 'Ladder mate! You can practice the full sequence from start to finish in Situations.',
      },
      {
        prompt: 'Your King on e6 guards d7, e7, and f7. Deliver the Queen “Kiss of Death” mate on e7!',
        fen: '4k3/8/4K3/8/7Q/8/8/8 w - - 0 1',
        playerColor: 'w',
        validator: 'checkmate',
        hintArrow: { from: 'h4', to: 'e7', color: '#81b64c' },
        highlightSquares: [{ square: 'e7', color: '#ef4444' }],
        hint: 'Move your Queen right in front of Black’s King on e7 (Qe7#) — your King protects her!',
        successNote: 'Checkmate! Bringing your King to help makes Queen checkmates effortless.',
      },
    ],
    nextPractice: { label: 'Spar Endgame Checkmates', tab: 'situations' },
  },
  {
    id: 'basics-notation',
    module: 'Checkmates & Notation',
    order: 18,
    title: 'Reading Chess Notation Made Easy',
    summary: 'Decode algebraic notation (Nf3, Bxf7+, O-O) so you can read any chess book or review.',
    concepts: [
      'Piece letters: K = King, Q = Queen, R = Rook, B = Bishop, N = Knight. Pawns have NO letter — just the square (like e4).',
      'Symbols: x = capture (Bxf7), + = check, # = checkmate, O-O = kingside castle, O-O-O = queenside castle, =Q = promote to Queen.',
    ],
    keyRule: 'Piece letter + (x if capture) + destination square + (+ or # if check/mate).',
    steps: [
      {
        prompt: 'Play the move written as: Nf3',
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        playerColor: 'w',
        acceptedUci: ['g1f3'],
        hintArrow: { from: 'g1', to: 'f3', color: '#81b64c' },
        hint: 'N = Knight, f3 = destination square. Move your g1 Knight to f3.',
        successNote: 'N stands for Knight (because K is already taken by the King!).',
      },
      {
        prompt: 'Play the move written as: Bxf7+',
        fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
        playerColor: 'w',
        acceptedUci: ['c4f7'],
        hintArrow: { from: 'c4', to: 'f7', color: '#81b64c' },
        hint: 'B = Bishop, x = captures on, f7 = target square, + = check!',
        successNote: 'Spot on! You just read a capture-with-check notation natively.',
      },
      {
        prompt: 'Play the move written as: O-O',
        fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
        playerColor: 'w',
        acceptedUci: ['e1g1'],
        hintArrow: { from: 'e1', to: 'g1', color: '#81b64c' },
        hint: 'O-O means castle kingside (two zeros = 2 squares between King and Rook).',
        successNote: 'Congratulations! You now know all the core rules, principles, and notation of chess!',
      },
    ],
    nextPractice: { label: 'Start Rated Puzzles', tab: 'tactics' },
  },
];

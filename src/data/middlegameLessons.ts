import type { MiddlegameLesson, MiddlegamePillar } from '../types/chess';

export const MIDDLEGAME_PILLARS: MiddlegamePillar[] = [
  'Transition',
  'Worst Piece',
  'Pawn Breaks',
  'Outposts & Trades',
  'King Safety & Prophylaxis',
  'Converting Advantages',
];

export const PILLAR_DESC: Record<MiddlegamePillar, string> = {
  Transition: 'Moves 10–15: connect rooks, claim open files, and avoid aimless flank moves once development ends.',
  'Worst Piece': 'Find the piece doing the least work and reroute it to an active square or open file.',
  'Pawn Breaks': 'Time central and flank pawn breaks (c4/c5/d5/e5/f4) to crack open lines and gain space.',
  'Outposts & Trades': 'Occupy permanent holes and know which pieces to trade — and which to keep.',
  'King Safety & Prophylaxis': 'Ask "What does my opponent want?" first so you shut down threats before attacking.',
  'Converting Advantages': 'When ahead, stop taking wild risks — simplify cleanly and kill all counterplay.',
};

export const MIDDLEGAME_LESSONS: MiddlegameLesson[] = [
  // ===================== 1. TRANSITION =====================
  {
    id: 'mg-trans-open-e-file',
    pillar: 'Transition',
    title: 'Claim the Open File First',
    difficulty: 1,
    fen: 'r1bq1rk1/ppp2ppp/2nb1n2/3p4/3P4/2NB1N2/PPP2PPP/R1BQ1RK1 w - - 0 8',
    playerColor: 'w',
    prompt:
      'The opening is over: both kings are castled and the e-file is completely open. White needs a clear transition move.',
    planQuestion: 'What should White prioritize first now that the opening is complete?',
    planChoices: [
      {
        label: 'Seize the open e-file with a rook (Re1) and fight for control of e5',
        isCorrect: true,
        feedback:
          'Exactly right! Rooks belong on open files. Re1 immediately activates a passive back-rank piece and prepares to contest e5.',
      },
      {
        label: 'Push h3 and g4 immediately to attack Black’s castled king',
        isCorrect: false,
        feedback:
          'Too early! Throwing flank pawns forward when your rooks aren’t connected yet weakens your own king while Black plays cleanly in the center.',
      },
      {
        label: 'Trade the light-squared bishop on g5 right away to double pawns',
        isCorrect: false,
        feedback:
          'Developing Bg5 is playable, but trading off an active bishop without necessity helps Black — seizing the open e-file or developing with tempo comes first.',
      },
    ],
    solutionUci: ['f1e1', 'c1g5', 'c1f4'],
    planArrows: [{ from: 'f1', to: 'e1', color: '#81b64c' }],
    keySquares: ['e1', 'e5'],
    hint: 'Look at the completely open e-file. Which heavy piece is still sitting on the back rank?',
    takeaway: 'When the opening ends, scan for open or half-open files and bring your rooks there immediately.',
    checklistFocus: 'Worst-placed piece & open files',
  },
  {
    id: 'mg-trans-connect-rooks',
    pillar: 'Transition',
    title: 'Finish Development & Connect Rooks',
    difficulty: 1,
    fen: 'r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 9',
    playerColor: 'w',
    prompt:
      'Both sides are castled, and White’s c1-bishop and a1-rook are still asleep. Black has played ...c5 challenging the center.',
    planQuestion: 'Before starting any attack, what is White’s best transition plan?',
    planChoices: [
      {
        label: 'Resolve central tension cleanly (dxc5) or step Qe2 to prepare e4 and connect rooks',
        isCorrect: true,
        feedback:
          'Spot on! Clearing the central tension or supporting e4 with Qe2 opens lines for the c1-bishop and connects your rooks.',
      },
      {
        label: 'Push g4 to launch a premature kingside storm',
        isCorrect: false,
        feedback:
          'Never launch a wing attack while your queenside pieces are undeveloped and the center is fluid — Black will counterstrike in the center.',
      },
      {
        label: 'Play a3 and b3 slowly to protect every pawn',
        isCorrect: false,
        feedback:
          'Passive pawn moves waste tempo and let Black seize the initiative with ...e5 or ...cxd4.',
      },
    ],
    solutionUci: ['d4c5', 'd1e2', 'b2b3'],
    planArrows: [
      { from: 'd4', to: 'c5', color: '#81b64c' },
      { from: 'd1', to: 'e2', color: '#38bdf8' },
    ],
    keySquares: ['c5', 'e4'],
    hint: 'Look at the tension on c5/d4 or how to prepare the freeing e4 push while connecting rooks.',
    takeaway: 'In closed structures, free your locked-in bishop (often via dxc5 or preparing e4) before attacking.',
    checklistFocus: 'Pawn breaks & piece coordination',
  },
  {
    id: 'mg-trans-castle-before-attack',
    pillar: 'Transition',
    title: 'Secure Your King Before Opening the Center',
    difficulty: 1,
    fen: 'r1bqk2r/pp2bppp/2n1pn2/3p4/3P4/2NB1N2/PPP2PPP/R1BQR1K1 b kq - 0 9',
    playerColor: 'b',
    prompt:
      'White has already castled and placed a rook on the e-file aimed right at Black’s uncastled king on e8!',
    planQuestion: 'What is Black’s #1 priority right now?',
    planChoices: [
      {
        label: 'Castle kingside (O-O) immediately to step off the e-file and connect rooks',
        isCorrect: true,
        feedback:
          'Yes! Never leave your king on an open/half-open file opposite an enemy rook. Castling keeps your king safe and activates the h8-rook.',
      },
      {
        label: 'Grab space with ...Nb4 to chase White’s bishop',
        isCorrect: false,
        feedback:
          'Moving an already-developed knight while your king is stuck on e8 opposite Re1 invites tactical disaster if the center opens.',
      },
      {
        label: 'Push ...h6 to stop Bg5',
        isCorrect: false,
        feedback:
          'A slow flank pawn move wastes time while White’s rook is already pointing down the e-file at your king.',
      },
    ],
    solutionUci: ['e8g8'],
    planArrows: [{ from: 'e8', to: 'g8', color: '#81b64c' }],
    keySquares: ['e8', 'e1', 'g8'],
    hint: 'Look at White’s rook on e1 staring straight at your king. Get your king to safety!',
    takeaway: 'Never start flank operations while your king is still uncastled in the center.',
    checklistFocus: 'King safety first',
  },

  // ===================== 2. WORST PIECE =====================
  {
    id: 'mg-worst-ruy-knight-maneuver',
    pillar: 'Worst Piece',
    title: 'Reroute the Passive Knight (Nb1-d2-f1-g3)',
    difficulty: 2,
    fen: 'r1bqr1k1/2p1bppp/p1np1n2/1p2p3/4P3/1BP2N1P/PP1P1PP1/RNBQR1K1 w - - 0 11',
    playerColor: 'w',
    prompt:
      'Classic Ruy Lopez / Italian middlegame: White’s center is solid, king is safe, and the b1-knight is the one piece still doing nothing.',
    planQuestion: 'How do masters improve White’s position here?',
    planChoices: [
      {
        label: 'Prepare the central d4 push or reroute the b1-knight (d4 / Nbd2-f1-g3) into the game',
        isCorrect: true,
        feedback:
          'Correct! Both d4 (opening lines for the c1-bishop) and Nbd2 (starting the classic d2-f1-g3 maneuver) activate White’s sleeping queenside.',
      },
      {
        label: 'Push a4 immediately even though the queenside pieces are undeveloped',
        isCorrect: false,
        feedback:
          'Opening the queenside before developing the b1-knight and c1-bishop leaves White’s pieces uncoordinated.',
      },
      {
        label: 'Retreat Bc2 right away to save the bishop',
        isCorrect: false,
        feedback:
          'The bishop isn’t even attacked yet — retreating wastes a valuable tempo while the b1-knight sits idle.',
      },
    ],
    solutionUci: ['d2d4', 'b1a3', 'd2d3'],
    planArrows: [
      { from: 'd2', to: 'd4', color: '#81b64c' },
      { from: 'c1', to: 'g5', color: '#38bdf8' },
    ],
    keySquares: ['b1', 'c1', 'd4'],
    hint: 'Strike the center with d4 to unleash your sleeping c1-bishop and gain space!',
    takeaway: 'Ask "which piece is doing the least?" — either reroute it or push a central pawn to open its diagonal.',
    checklistFocus: 'Improve your worst-placed piece',
  },
  {
    id: 'mg-worst-rook-to-c-file',
    pillar: 'Worst Piece',
    title: 'Activate Your Passive Rook on the Open File',
    difficulty: 1,
    fen: '2rq1rk1/pp2bppp/2n1pn2/3p4/3P4/2NBPN2/PP2QPPP/R4RK1 w - - 0 12',
    playerColor: 'w',
    prompt:
      'Black has already claimed the open c-file with ...Rc8. White’s a1-rook is sitting passively in the corner.',
    planQuestion: 'What is the cleanest way to improve White’s worst piece?',
    planChoices: [
      {
        label: 'Contest the open c-file immediately with Rac1 (or Rfc1)',
        isCorrect: true,
        feedback:
          'Yes! Never hand over the only open file uncontested. Challenging the c-file immediately brings your passive rook into full activity.',
      },
      {
        label: 'Push h3 to make luft for the king',
        isCorrect: false,
        feedback:
          'Too slow! You have no back-rank threat right now, while Black is about to double rooks or invade via the c-file.',
      },
      {
        label: 'Play b3 to guard the c4 square',
        isCorrect: false,
        feedback:
          'Pushing b3 weakens the c3-knight’s pawn support and leaves the a1-rook stuck in the corner.',
      },
    ],
    solutionUci: ['a1c1', 'f1c1'],
    planArrows: [{ from: 'a1', to: 'c1', color: '#81b64c' }],
    keySquares: ['c8', 'c1'],
    hint: 'Black’s rook owns the c-file. Bring one of your rooks to contest it!',
    takeaway: 'Never concede an open file for free — challenge it with your least active rook.',
    checklistFocus: 'Open files & rook activity',
  },
  {
    id: 'mg-worst-liberate-bad-bishop',
    pillar: 'Worst Piece',
    title: 'Bring the Rim Knight Back to the Center',
    difficulty: 2,
    fen: 'r2q1rk1/pp2bppp/2p1bn2/3p4/3P4/2NBPN2/PPQ2PPP/R3R1K1 b - - 0 12',
    playerColor: 'b',
    prompt:
      'A symmetrical Carlsbad-style middlegame. Black’s a8-rook and c6-b7 queenside are solid, while White’s pieces are already active.',
    planQuestion: 'How should Black activate their worst-placed piece and build counterplay?',
    planChoices: [
      {
        label: 'Activate the rook to the open e-file (...Re8) or prepare ...Rc8 / ...Bd6 to coordinate pieces',
        isCorrect: true,
        feedback:
          'Great judgment! Bringing the rook to the e-file or c-file immediately coordinates Black’s heavy pieces and prevents White from taking over.',
      },
      {
        label: 'Play ...Nh5 to chase White’s pieces on the kingside',
        isCorrect: false,
        feedback:
          'A knight on the rim is dim — ...Nh5 leaves d5/e4 weaker and drops a pawn after Bxh7+!',
      },
      {
        label: 'Push ...g5 right away to start a kingside attack',
        isCorrect: false,
        feedback:
          'Pushing ...g5 in front of your own castled king creates huge permanent weaknesses when White is ready to strike in the center.',
      },
    ],
    solutionUci: ['f8e8', 'a8c8', 'h7h6'],
    planArrows: [{ from: 'f8', to: 'e8', color: '#81b64c' }],
    keySquares: ['e8', 'e1'],
    hint: 'White already has a rook on the e-file. Bring your rook into the fight!',
    takeaway: 'A middlegame improves dramatically when both rooks are active on central or half-open files.',
    checklistFocus: 'Worst-placed piece & coordination',
  },

  // ===================== 3. PAWN BREAKS =====================
  {
    id: 'mg-break-c5-against-d4',
    pillar: 'Pawn Breaks',
    title: 'Strike the Pawn Chain With ...c5!',
    difficulty: 1,
    fen: 'r1bq1rk1/pp1nbppp/2p1pn2/3pP3/3P4/2NB1N2/PP3PPP/R1BQ1RK1 b - - 0 9',
    playerColor: 'b',
    prompt:
      'Classic French / Queen’s Pawn chain: White’s pawns point toward the kingside (d4–e5) giving White kingside attacking chances.',
    planQuestion: 'How must Black counter a pawn chain pointing at their kingside?',
    planChoices: [
      {
        label: 'Strike the base of White’s pawn chain immediately with ...c5!',
        isCorrect: true,
        feedback:
          'Textbook middlegame strategy! When the opponent has a space advantage on one wing, strike the base of their pawn chain (d4) with ...c5 to open lines and create counterplay.',
      },
      {
        label: 'Wait passively with ...Re8 and ...Nf8 to defend the kingside',
        isCorrect: false,
        feedback:
          'Pure passivity lets White build an unstoppable kingside attack unchallenged. Always generate counterplay against the pawn chain!',
      },
      {
        label: 'Push ...f5 to lock the kingside',
        isCorrect: false,
        feedback:
          'Allowing exf6 leaves Black’s e6-pawn backward and weak, opening lines straight toward Black’s king.',
      },
    ],
    solutionUci: ['c6c5'],
    planArrows: [{ from: 'c6', to: 'c5', color: '#81b64c' }],
    keySquares: ['c5', 'd4', 'e5'],
    hint: 'Attack the base of White’s d4–e5 pawn chain right now!',
    takeaway: 'Rule of pawn chains: attack the BASE of your opponent’s chain with a timely pawn break.',
    checklistFocus: 'Pawn breaks against pawn chains',
  },
  {
    id: 'mg-break-minority-b4',
    pillar: 'Pawn Breaks',
    title: 'Launch the Queenside Minority Attack (b4)',
    difficulty: 2,
    fen: 'r1bq1rk1/pp1nbppp/2p1pn2/3p2B1/3P4/2NBPN2/PP3PPP/1R1Q1RK1 w - - 0 11',
    playerColor: 'w',
    prompt:
      'Carlsbad structure (QGD Exchange): White’s rook is already behind the b-pawn on b1, ready to target Black’s queenside.',
    planQuestion: 'What is White’s signature long-term middlegame plan here?',
    planChoices: [
      {
        label: 'Advance b4–b5 (the minority attack) to shatter Black’s c6-pawn and create a permanent weakness',
        isCorrect: true,
        feedback:
          'Spot on! Advancing your 2 queenside pawns (a, b) against Black’s 3 (a, b, c) forces bxc6 and leaves Black with a weak backward c6 pawn on the half-open c-file.',
      },
      {
        label: 'Play e4 immediately even though it isolates your d-pawn',
        isCorrect: false,
        feedback:
          'Pushing e4 right now drops a pawn or creates unnecessary central chaos when b4 is completely risk-free and thematic.',
      },
      {
        label: 'Trade Bxf6 immediately to double Black’s pawns',
        isCorrect: false,
        feedback:
          'Black recaptures with the bishop (...Bxf6), keeping their structure completely intact while gaining the bishop pair.',
      },
    ],
    solutionUci: ['b2b4'],
    planArrows: [
      { from: 'b2', to: 'b4', color: '#81b64c' },
      { from: 'b4', to: 'b5', color: '#38bdf8' },
    ],
    keySquares: ['b4', 'b5', 'c6'],
    hint: 'Push the pawn in front of your b1-rook to start the queenside minority attack!',
    takeaway: 'In Carlsbad structures, use the b4–b5 minority attack to create a permanent target on c6.',
    checklistFocus: 'Pawn structure plans & breaks',
  },
  {
    id: 'mg-break-d5-iqp-push',
    pillar: 'Pawn Breaks',
    title: 'Unleash the Central d4–d5 Break!',
    difficulty: 2,
    fen: 'r1bq1rk1/pp2bppp/2n1pn2/8/3P4/2NB1N2/PP2QPPP/R1BR2K1 w - - 0 12',
    playerColor: 'w',
    prompt:
      'White has an Isolated Queen Pawn (d4), backed up by Rd1, Qe2, Nc3, and both active bishops. Black’s pieces are slightly tangled.',
    planQuestion: 'When playing WITH an Isolated Queen Pawn, what is a key dynamic idea?',
    planChoices: [
      {
        label: 'Keep pieces active and look for the d4–d5 break (or Bg5 / a3) to open lines before an endgame',
        isCorrect: true,
        feedback:
          'Yes! The IQP is a dynamic weapon in the middlegame: striking with d5 (or developing Bg5 to increase pressure) blasts open the center for your active pieces.',
      },
      {
        label: 'Trade off as many minor pieces as possible to reach a quiet endgame',
        isCorrect: false,
        feedback:
          'The opposite! Trading minor pieces makes your isolated d4-pawn an easy target in the endgame. Keep pieces on and play dynamically!',
      },
      {
        label: 'Retreat Bb1 and defend d4 passively',
        isCorrect: false,
        feedback:
          'Passive defense wastes all the dynamic energy of the IQP and lets Black blockade d5 forever.',
      },
    ],
    solutionUci: ['c1g5', 'a2a3', 'c3e4'],
    planArrows: [
      { from: 'c1', to: 'g5', color: '#81b64c' },
      { from: 'd4', to: 'd5', color: '#38bdf8' },
    ],
    keySquares: ['d4', 'd5', 'g5'],
    hint: 'Activate your last undeveloped minor piece (c1-bishop) to fight for the d5 square and pressure f6!',
    takeaway: 'With an IQP, avoid trading pieces — develop everything aggressively and aim for e5 or the d5 break.',
    checklistFocus: 'Dynamic piece activity & pawn breaks',
  },

  // ===================== 4. OUTPOSTS & TRADES =====================
  {
    id: 'mg-outpost-d5-hole',
    pillar: 'Outposts & Trades',
    title: 'Occupy the Permanent d5 Outpost',
    difficulty: 1,
    fen: 'r2q1rk1/1p2bppp/p2pbn2/4p3/4P3/2N1BP2/PPPQ2PP/2KR1B1R w - - 0 13',
    playerColor: 'w',
    prompt:
      'Black pushed both ...e5 and ...d6, leaving behind a permanent hole on d5 that no Black pawn can ever guard again.',
    planQuestion: 'What is the most instructive way to exploit Black’s d5 hole?',
    planChoices: [
      {
        label: 'Fight for control of d5 and plant your knight there (Nd5!) or expand with g4',
        isCorrect: true,
        feedback:
          'Exactly! Planting the knight on d5 dominates the entire board. If Black trades ...Nxd5, White recaptures exd5 and opens the e-file while keeping a monster bind.',
      },
      {
        label: 'Play f4 right away to trade off your e4 pawn',
        isCorrect: false,
        feedback:
          'Giving up e4 surrenders your clamp on d5 and opens lines for Black’s dark-squared bishop.',
      },
      {
        label: 'Move Kb1 and play passively on the queenside',
        isCorrect: false,
        feedback:
          'Kb1 is useful later, but you already have a golden chance to seize the d5 outpost or attack immediately.',
      },
    ],
    solutionUci: ['c3d5', 'g2g4', 'c1b1'],
    planArrows: [{ from: 'c3', to: 'd5', color: '#81b64c' }],
    keySquares: ['d5', 'd6'],
    hint: 'Look at the d5 square — no Black pawn can ever kick a White knight away from there!',
    takeaway: 'When your opponent creates a pawn hole (like d5 after ...e5 and ...d6), fight relentlessly to plant a knight on it.',
    checklistFocus: 'Outposts & weak squares',
  },
  {
    id: 'mg-trade-eliminate-defender',
    pillar: 'Outposts & Trades',
    title: 'Trade the Opponent’s Best Defender (Dragon Bishop)',
    difficulty: 2,
    fen: 'r2q1rk1/pp1bppbp/2np1np1/8/3NP3/2N1BP2/PPPQ2PP/2KR1B1R w - - 0 10',
    playerColor: 'w',
    prompt:
      'Opposite-side castling in the Sicilian Dragon! Black’s g7-bishop is the crown jewel defending Black’s king AND slicing toward White’s king.',
    planQuestion: 'Which trade helps White’s attack the most here?',
    planChoices: [
      {
        label: 'Prepare to trade off Black’s g7-bishop (Bh6 after h4/g4 or Kb1) to shred Black’s dark squares',
        isCorrect: true,
        feedback:
          'Yes! Trading your e3-bishop for Black’s monster g7-bishop strips the king’s dark-square shield, while h4/g4/Kb1 keeps White’s attack rolling at full speed.',
      },
      {
        label: 'Trade knights on c6 (...bxc6) right away',
        isCorrect: false,
        feedback:
          'Nxc6 bxc6 actually HELPS Black! It opens the b-file directly toward White’s king on c1 and strengthens Black’s center.',
      },
      {
        label: 'Offer a queen trade on the center',
        isCorrect: false,
        feedback:
          'With opposite-side castling and an attacking setup, keep queens on and attack Black’s king!',
      },
    ],
    solutionUci: ['c1b1', 'g2g4', 'h2h4'],
    planArrows: [
      { from: 'g2', to: 'g4', color: '#81b64c' },
      { from: 'e3', to: 'h6', color: '#38bdf8' },
    ],
    keySquares: ['g7', 'h6', 'h5'],
    hint: 'Do NOT take on c6 (it opens the b-file for Black!). Either tuck the king (Kb1) or launch the kingside pawns (g4 / h4)!',
    takeaway: 'Never make a trade that opens a file for your opponent’s rooks toward your own king.',
    checklistFocus: 'Good trades vs bad trades',
  },
  {
    id: 'mg-trade-keep-good-knight',
    pillar: 'Outposts & Trades',
    title: 'Good Knight vs. Bad Bishop',
    difficulty: 2,
    fen: '2r3k1/pp2bppp/2p1p3/3pP3/3P4/2P2N2/PP3PPP/2R3K1 w - - 0 18',
    playerColor: 'w',
    prompt:
      'Most of Black’s pawns (c6, d5, e6) sit on LIGHT squares, turning Black’s dark-squared bishop into a decent piece — wait: look closely at the pawn chain (c6, d5, e6 are on LIGHT squares, while White’s c3, d4, e5 are on DARK squares)!',
    planQuestion: 'How should White evaluate piece trades and play this structure?',
    planChoices: [
      {
        label: 'Contest the open c-file (or activate king/pawns) without creating dark-square holes for Black’s bishop',
        isCorrect: true,
        feedback:
          'Smart positional thinking! With your pawns fixed on dark squares, keep control of the c-file and avoid letting Black’s rook or bishop invade.',
      },
      {
        label: 'Push c4 immediately even though it drops the d4 pawn',
        isCorrect: false,
        feedback:
          'Always check tactics before pushing! Pushing c4 blindly loosens d4 and lets Black’s pieces become active.',
      },
      {
        label: 'Move the rook off the open c-file to e1',
        isCorrect: false,
        feedback:
          'Abandoning the only open file hands Black complete control with ...Rc2!',
      },
    ],
    solutionUci: ['g1f1', 'f3e1', 'b2b3'],
    planArrows: [{ from: 'g1', to: 'f1', color: '#81b64c' }],
    keySquares: ['c1', 'c8', 'f1'],
    hint: 'With queens off the board, your king is a fighting piece! Bring Kf1 toward the center or prepare Nd3.',
    takeaway: 'Once queens leave the board, centralize your king immediately and keep contesting open files.',
    checklistFocus: 'King activity & open files',
  },

  // ===================== 5. KING SAFETY & PROPHYLAXIS =====================
  {
    id: 'mg-proph-stop-back-rank',
    pillar: 'King Safety & Prophylaxis',
    title: 'Ask "What Does My Opponent Want?" First',
    difficulty: 1,
    fen: '3r2k1/pp3ppp/2n1p3/8/8/2P2N2/PP3PPP/2R3K1 w - - 0 20',
    playerColor: 'w',
    prompt:
      'Black’s rook just took the open d-file. Before grabbing pawns or moving your rook away, check what Black threatens!',
    planQuestion: 'What is Black’s immediate threat that you must account for?',
    planChoices: [
      {
        label: 'Black threatens ...Rd2 and back-rank pressure — bring Kf1 (centralizing & guarding d1/e2) right away',
        isCorrect: true,
        feedback:
          'Great prophylaxis! Kf1 simultaneously prevents any back-rank mate, guards the e2/d2 entry squares, and activates your king toward the center.',
      },
      {
        label: 'Play Rc2 passively to guard the 2nd rank',
        isCorrect: false,
        feedback:
          'Putting a rook passively on c2 turns your best piece into a pawn-guarder. Your king can defend d2/e2 while your rook stays active!',
      },
      {
        label: 'Push c4 immediately to grab space',
        isCorrect: false,
        feedback:
          'Ignoring Black’s control of the d-file lets ...Rd2 or ...Nb4 invade with strong activity.',
      },
    ],
    solutionUci: ['g1f1', 'h2h3', 'g2g3'],
    planArrows: [{ from: 'g1', to: 'f1', color: '#81b64c' }],
    keySquares: ['d8', 'd1', 'f1'],
    hint: 'Protect your back rank AND activate your king toward the center in one move!',
    takeaway: 'Prophylaxis first: before making your own plan, check your opponent’s entry squares and back-rank threats.',
    checklistFocus: 'Prophylaxis & king safety',
  },
  {
    id: 'mg-proph-stop-greek-gift',
    pillar: 'King Safety & Prophylaxis',
    title: 'Spot the Opponent’s Kingside Sacrifice Before It Lands',
    difficulty: 2,
    fen: 'r1bq1rk1/pppn1ppp/2n1p3/3pP3/3P4/2PB1N2/PP3PPP/R1BQ1RK1 b - - 0 9',
    playerColor: 'b',
    prompt:
      'Danger alert! Look at White’s e5-pawn, d3-bishop aimed at h7, f3-knight ready to jump to g5, and d1-queen eyeing h5. Black’s f6-knight is NOT defending h7!',
    planQuestion: 'What deadly threat must Black stop RIGHT NOW?',
    planChoices: [
      {
        label: 'White threatens Bxh7+! (Greek Gift) — play ...f6 or ...f5 or ...h6 immediately to neutralize it',
        isCorrect: true,
        feedback:
          'Life-saving prophylaxis! Whenever your knight leaves f6 and White has e5 + Bd3 + Nf3 + Qd1, ALWAYS check Bxh7+! Challenging e5 with ...f6 (or ...f5) shuts down the attack and opens the f-file.',
      },
      {
        label: 'Play ...b6 to develop the c8-bishop to b7',
        isCorrect: false,
        feedback:
          'Catastrophe! After ...b6?? White unleashes 10.Bxh7+! Kxh7 11.Ng5+ Kg8 12.Qh5 with a crushing kingside attack.',
      },
      {
        label: 'Play ...a6 to prepare ...b5 on the queenside',
        isCorrect: false,
        feedback:
          'Too slow! Leaving h7 undefended walks straight into 10.Bxh7+! Kxh7 11.Ng5+!.',
      },
    ],
    solutionUci: ['f7f6', 'f7f5', 'h7h6'],
    planArrows: [
      { from: 'f7', to: 'f6', color: '#81b64c' },
      { from: 'd3', to: 'h7', color: '#ef4444' },
    ],
    keySquares: ['h7', 'e5', 'f6'],
    hint: 'Challenge White’s e5 wedge right now with a pawn push (...f6 or ...f5) before Bxh7+ lands!',
    takeaway: 'Every middlegame move starts with: "What is my opponent threatening if I do nothing?"',
    checklistFocus: 'Opponent’s threats & king safety',
  },
  {
    id: 'mg-proph-dont-weaken-shield',
    pillar: 'King Safety & Prophylaxis',
    title: 'Defend Without Wrecking Your Pawn Shield',
    difficulty: 2,
    fen: 'r1bq1rk1/ppp2ppp/2np1n2/2b1p1B1/2B1P3/2NP1N2/PPP2PPP/R2Q1RK1 b - - 0 7',
    playerColor: 'b',
    prompt:
      'White just pinned Black’s f6-knight with Bg5. Many club players panic and immediately play ...h6 and ...g5.',
    planQuestion: 'How should Black handle the pin safely without ruining their king shelter?',
    planChoices: [
      {
        label: 'Keep the kingside pawns intact (play ...h6 only without ...g5, or ...Be6 / ...Na5 / ...c6) and stay solid',
        isCorrect: true,
        feedback:
          'Disciplined chess! Playing ...h6 (stopping Nd5 ideas only if safe) or developing ...Be6 / ...Na5 fights for the center without shredding the g7-pawn shield.',
      },
      {
        label: 'Push ...h6 followed by ...g5 immediately to break the pin',
        isCorrect: false,
        feedback:
          'Pushing ...g5 in front of your castled king leaves permanent f5/h5 holes and invites Nxg5 sacrifices or a deadly kingside attack!',
      },
      {
        label: 'Play ...Kh8 right away to unpin',
        isCorrect: false,
        feedback:
          'Your knight isn’t pinned to the king — it’s pinned to the queen! ...Kh8 wastes a full tempo.',
      },
    ],
    solutionUci: ['h7h6', 'c8e6', 'c6a5'],
    planArrows: [{ from: 'h7', to: 'h6', color: '#81b64c' }],
    keySquares: ['g5', 'f6', 'e6'],
    hint: 'Either nudge the bishop calmly (...h6, WITHOUT pushing ...g5!) or develop your c8-bishop to challenge White’s c4-bishop!',
    takeaway: 'Never panic and push g- or f-pawns in front of your castled king just to break a pin.',
    checklistFocus: 'King pawn shield discipline',
  },

  // ===================== 6. CONVERTING ADVANTAGES =====================
  {
    id: 'mg-convert-trade-queens',
    pillar: 'Converting Advantages',
    title: 'Up a Piece? Trade Queens & Kill Counterplay!',
    difficulty: 1,
    fen: 'r4rk1/ppp2ppp/2n2q2/4p3/8/2N1BQ2/PPP2PPP/R4RK1 w - - 0 15',
    playerColor: 'w',
    prompt:
      'You won a clean piece in the middlegame (White is up a full bishop!). Black’s only hope is queen tactics or a messy attack.',
    planQuestion: 'What is the smartest way to convert a full-piece advantage without blundering it back?',
    planChoices: [
      {
        label: 'Trade queens (Qxf6!) immediately to extinguish all counterplay and cruise into an easy endgame',
        isCorrect: true,
        feedback:
          'Clinical technique! When you’re ahead in material, trading queens removes 90% of your opponent’s swindle chances.',
      },
      {
        label: 'Keep queens on with Qg3 to try to checkmate Black’s king',
        isCorrect: false,
        feedback:
          'You don’t need a flashy checkmate when you’re already a piece up! Keeping queens on gives Black counterplay.',
      },
      {
        label: 'Push h4 to start a kingside attack',
        isCorrect: false,
        feedback:
          'Weakening your own king when you’re already winning is the #1 way players throw away won games!',
      },
    ],
    solutionUci: ['f3f6'],
    planArrows: [{ from: 'f3', to: 'f6', color: '#81b64c' }],
    keySquares: ['f6', 'f3'],
    hint: 'Look at Black’s queen sitting on f6. Simplify right into a completely won endgame!',
    takeaway: 'When ahead in material: trade pieces (especially queens!), NOT pawns, and refuse to allow counterplay.',
    checklistFocus: 'Advantage conversion & simplification',
  },
  {
    id: 'mg-convert-challenge-active-rook',
    pillar: 'Converting Advantages',
    title: 'Neutralize Opponent’s Only Active Piece',
    difficulty: 2,
    fen: '2r3k1/1p3pp1/p2p1n1p/3Pp3/4P3/1P3P2/P4RPP/2R3K1 w - - 0 24',
    playerColor: 'w',
    prompt:
      'You are up the exchange (two rooks vs. rook + knight). Black’s ONLY active piece is the rook on the open c-file.',
    planQuestion: 'How do you convert this cleanly with zero risk?',
    planChoices: [
      {
        label: 'Trade off Black’s only rook (Rxc8+ or Rfc2) so your remaining rook dominates the board',
        isCorrect: true,
        feedback:
          'Exactly right! Trading one pair of rooks strips Black of their only source of counterplay, leaving your remaining rook free to invade.',
      },
      {
        label: 'Push f4 immediately to open the whole board',
        isCorrect: false,
        feedback:
          'Opening lines while Black’s rook is active on the c-file creates unnecessary tactical mess and knight outposts.',
      },
      {
        label: 'Retreat Rd1 passively',
        isCorrect: false,
        feedback:
          'Handing over the c-file lets Black’s rook invade on c2 or c3!',
      },
    ],
    solutionUci: ['c1c8', 'f2c2'],
    planArrows: [{ from: 'c1', to: 'c8', color: '#81b64c' }],
    keySquares: ['c8', 'c1', 'c2'],
    hint: 'Trade rooks on the c-file (Rxc8+ or Rfc2) to kill Black’s counterplay!',
    takeaway: 'Up an exchange? Identify your opponent’s most active piece and trade it off.',
    checklistFocus: 'Simplification & neutralizing counterplay',
  },
  {
    id: 'mg-convert-centralize-dont-rush',
    pillar: 'Converting Advantages',
    title: 'Don’t Rush — Consolidate Before Pushing',
    difficulty: 2,
    fen: 'r1bq1rk1/ppp1bppp/2n2n2/8/3PP3/2NB1N2/PP3PPP/R1BQ1RK1 w - - 0 11',
    playerColor: 'w',
    prompt:
      'White has a massive, healthy pawn center (d4 + e4) and an extra central pawn! Now is the classic moment where players overpush and lose control.',
    planQuestion: 'How should White keep complete control of this big advantage?',
    planChoices: [
      {
        label: 'Consolidate and bring your last pieces in (Re1 / Be3 / Bg5 / h3) so your center stays rock-solid',
        isCorrect: true,
        feedback:
          'Mature middlegame play! Supporting your center with Re1/Be3/Bg5 keeps Black completely cramped without giving away central squares.',
      },
      {
        label: 'Immediately push e5 and d5 right now before finishing development',
        isCorrect: false,
        feedback:
          'Overpushing pawns before your rooks and c1-bishop are in the game leaves holes behind your pawns and lets Black’s knights jump into active squares.',
      },
      {
        label: 'Trade knights on the flank or push g4',
        isCorrect: false,
        feedback:
          'Pushing g4 weakens your castled king for no reason when you already dominate the center.',
      },
    ],
    solutionUci: ['f1e1', 'c1g5', 'c1e3', 'h2h3'],
    planArrows: [
      { from: 'f1', to: 'e1', color: '#81b64c' },
      { from: 'c1', to: 'g5', color: '#38bdf8' },
    ],
    keySquares: ['d4', 'e4', 'e1'],
    hint: 'Bring your f1-rook or c1-bishop into the game to back up your dream pawn center!',
    takeaway: 'When you hold a strong center, finish mobilizing your pieces before pushing pawns forward.',
    checklistFocus: 'Consolidation & piece mobilization',
  },
];

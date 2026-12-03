import type { PawnRacePuzzle } from '../types/chess';

export const PAWN_RACE_PUZZLES: PawnRacePuzzle[] = [
  {
    id: 'pr-reti-1921',
    title: 'The Réti Geometry Miracle (1921)',
    category: 'Rule of the Square',
    difficulty: 2,
    fen: '7K/8/k1P5/7p/8/8/8/8 w - - 0 1',
    playerColor: 'w',
    goal: 'draw',
    expectedOutcome: 'draw',
    keyPromotionSquare: 'h1',
    solutionUci: ['h8g7', 'h5h4', 'g7f6', 'a6b6', 'f6e5'],
    hintText:
      'A straight line is not shorter than a diagonal in chess! Walk diagonally so you threaten BOTH to catch the h-pawn and support c6.',
    explanation:
      '1.Kg7! looks impossible—White is far outside the h-pawn square—yet walking diagonally threatens Ke6-d7 to escort the c-pawn. If Black takes on c6, White slips into the h-pawn square via f6-e5-f4!',
    tempoLesson:
      'Diagonal king marches move on two axes per tempo—gaining an entire phantom move over straight lines.',
  },
  {
    id: 'pr-double-jump-square',
    title: 'The 2nd-Rank Double-Jump Sprint',
    category: 'Rule of the Square',
    difficulty: 1,
    fen: '8/8/8/8/6k1/8/P7/6K1 w - - 0 1',
    playerColor: 'w',
    goal: 'win',
    expectedOutcome: 'white-wins',
    keyPromotionSquare: 'a8',
    solutionUci: ['a2a4'],
    hintText:
      'Remember: a pawn on the 2nd rank can jump TWO squares! Draw the square from a4 after pushing—Black’s king on g4 is outside the square!',
    explanation:
      '1.a4! leaps two squares at once, shrinking the square to a4-e4-e8-a8. After 1...Kf5 2.a5 Ke6 3.a6 Kd7 4.a7 Kc7 5.a8=Q!, Black arrives 1 tempo too late! (1.a3? Kf5! catches the pawn.)',
    tempoLesson:
      'A 2nd-rank pawn effectively stands on the 3rd rank for the Rule of the Square—1.a3?? throws away a full winning tempo.',
  },
  {
    id: 'pr-breakthrough-kingside',
    title: 'Classic 3-vs-3 Pawn Breakthrough',
    category: 'Pawn Breakthrough',
    difficulty: 1,
    fen: '8/5ppp/8/5PPP/8/1k6/8/1K6 w - - 0 1',
    playerColor: 'w',
    goal: 'win',
    expectedOutcome: 'white-wins',
    keyPromotionSquare: 'h8',
    solutionUci: ['g5g6', 'h7g6', 'f5f6'],
    hintText:
      'Black’s king is far outside the kingside square. Sacrifice the middle pawn first to tear open a runway for an outer pawn!',
    explanation:
      '1.g6!! forces a capture. After 1...hxg6 2.f6! gxf6 3.h6 (or 1...fxg6 2.h6! gxh6 3.f6), White creates an unstoppable passed pawn while Black’s king is miles away.',
    tempoLesson:
      'Sacrificing 2 pawns to promote 1 pawn 3 tempos faster wins instantly when the enemy king is outside the square.',
  },
  {
    id: 'pr-breakthrough-queenside',
    title: 'Mirrored Queenside Breakthrough',
    category: 'Pawn Breakthrough',
    difficulty: 1,
    fen: '8/ppp5/8/PPP5/8/6k1/8/6K1 w - - 0 1',
    playerColor: 'w',
    goal: 'win',
    expectedOutcome: 'white-wins',
    keyPromotionSquare: 'a8',
    solutionUci: ['b5b6', 'c7b6', 'a5a6'],
    hintText:
      'Same geometry on the queenside: launch the center pawn of the 3-pawn phalanx first.',
    explanation:
      '1.b6!! splits the defending pawns. If 1...cxb6 2.a6! bxa6 3.c6 promotes; if 1...axb6 2.c6! bxc6 3.a6 promotes cleanly.',
    tempoLesson:
      'Always push the central pawn of a 3-vs-3 on the 5th rank first—pushing a flank pawn first allows Black to blockade.',
  },
  {
    id: 'pr-key-squares-advance',
    title: 'King First, Pawn Second (Key Squares)',
    category: 'Opposition & Key Squares',
    difficulty: 1,
    fen: '4k3/8/8/8/2P5/2K5/8/8 w - - 0 1',
    playerColor: 'w',
    goal: 'win',
    expectedOutcome: 'white-wins',
    keyPromotionSquare: 'c8',
    solutionUci: ['c3d4'],
    hintText:
      'Never push c5 yet! Look at the Key Squares two ranks ahead of the c4 pawn (b6, c6, d6) and lead with your king.',
    explanation:
      '1.Kd4! (or 1.Kb4!) marches the king ahead of the pawn to seize the key squares b6/c6/d6. Pushing 1.c5?? allows 1...Kc7-c6 seizing the opposition and drawing!',
    tempoLesson:
      'Pushing the pawn prematurely gives away key squares; advancing the king preserves a crucial reserve pawn tempo.',
  },
  {
    id: 'pr-direct-opposition-save',
    title: 'Hold the Draw With Opposition',
    category: 'Opposition & Key Squares',
    difficulty: 1,
    fen: '4k3/8/8/4P3/4K3/8/8/8 b - - 0 1',
    playerColor: 'b',
    goal: 'draw',
    expectedOutcome: 'draw',
    keyPromotionSquare: 'e8',
    solutionUci: ['e8e7'],
    hintText:
      'Keep your king directly in front of the pawn (e7/e8) so you can always step opposite White’s king.',
    explanation:
      '1...Ke7! (or 1...Kd8/Kf8 retreating straight back on the e-file later) holds the opposition. Never allow White’s king to reach the 6th rank key squares d6/e6/f6!',
    tempoLesson:
      'When defending King+Pawn vs King, keep opposition whenever the attacking king steps onto the 5th rank.',
  },
  {
    id: 'pr-distant-opposition',
    title: 'Blockade & Distant Opposition',
    category: 'Opposition & Key Squares',
    difficulty: 2,
    fen: '6k1/8/8/8/8/4p3/8/4K3 w - - 0 1',
    playerColor: 'w',
    goal: 'draw',
    expectedOutcome: 'draw',
    keyPromotionSquare: 'e1',
    solutionUci: ['e1e2'],
    hintText:
      'Blockade the pawn immediately—don’t let Black’s king reach the key squares on the 2nd rank.',
    explanation:
      '1.Ke2! steps straight in front of the pawn. When Black’s king approaches, drop back to e1 and claim direct opposition whenever Black steps to d3 or f3.',
    tempoLesson:
      'Occupying the square directly in front of the enemy pawn denies them free access to the key squares.',
  },
  {
    id: 'pr-shouldering-bodycheck',
    title: 'Shouldering the Enemy King',
    category: 'Shouldering & Detours',
    difficulty: 2,
    fen: '8/8/5k2/2P5/3K4/8/8/8 w - - 0 1',
    playerColor: 'w',
    goal: 'win',
    expectedOutcome: 'white-wins',
    keyPromotionSquare: 'c8',
    solutionUci: ['d4d5'],
    hintText:
      'March your king diagonally toward c4/d4 to shoulder Black’s king off the key squares instead of blindly pushing b5!',
    explanation:
      '1.Kd3! (followed by Kc4-c5 or Kd4-c5) races ahead to claim the key squares and physically shoulder Black’s king away from the b-pawn.',
    tempoLesson:
      'Shouldering uses your king’s 3x3 zone to force the defending king onto a slower, wider path.',
  },
  {
    id: 'pr-outside-passer-decoy',
    title: 'The Outside Passed Pawn Decoy',
    category: 'Shouldering & Detours',
    difficulty: 2,
    fen: '8/5pp1/4k2p/8/P7/4K2P/5PP1/8 w - - 0 1',
    playerColor: 'w',
    goal: 'win',
    expectedOutcome: 'white-wins',
    keyPromotionSquare: 'a8',
    solutionUci: ['e3d4'],
    hintText:
      'Centralize your king first or push a5 to force Black’s king to abandon the kingside!',
    explanation:
      '1.Kd4! (or 1.a5!) activates White’s king while the threat of the distant a-pawn ties Black’s king down. Once Black chases the a-pawn, White’s king feasts on f7/g7/h6.',
    tempoLesson:
      'An outside passed pawn doesn’t need to queen—it wins by forcing the enemy king into a multi-tempo exile.',
  },
  {
    id: 'pr-race-with-check',
    title: 'Stop the Pawn Before Racing!',
    category: 'Queen Race & Check',
    difficulty: 2,
    fen: '8/1P5k/8/8/8/8/6p1/5K2 w - - 0 1',
    playerColor: 'w',
    goal: 'win',
    expectedOutcome: 'white-wins',
    keyPromotionSquare: 'b8',
    solutionUci: ['f1g2'],
    hintText:
      'Before racing blindly with b8=Q, check whether your king can capture or step in front of the enemy pawn first!',
    explanation:
      '1.Kxg2! (or 1.Kg1!) stops the g-pawn cold so White queens on b8 cleanly. Rushing 1.b8=Q?? allows 1...g1=Q+! throwing away the effortless win.',
    tempoLesson:
      'Never auto-push in a pawn race without checking whether your king is already inside the opponent’s square.',
  },
  {
    id: 'pr-queen-race-tempo',
    title: 'The Long-Diagonal Skewer Race',
    category: 'Queen Race & Check',
    difficulty: 3,
    fen: '7k/P7/8/8/8/8/7p/1K6 w - - 0 1',
    playerColor: 'w',
    goal: 'win',
    expectedOutcome: 'white-wins',
    keyPromotionSquare: 'a8',
    solutionUci: ['a7a8q'],
    hintText:
      'Scan the promotion square’s diagonals: does a8=Q come WITH CHECK on the a8-h1 diagonal?',
    explanation:
      '1.a8=Q+! promotes with check along the a8-h1 diagonal! After 1...Kg7 (or Kh7), 2.Qh1! (or 2.Qg2+) immediately halts and wins the h2 pawn.',
    tempoLesson:
      'Always scan the promotion square’s diagonals and ranks—queening with check is worth an extra full tempo.',
  },
  {
    id: 'pr-triangulation-classic',
    title: 'Classic King Triangulation',
    category: 'Zugzwang & Triangulation',
    difficulty: 3,
    fen: '2k5/8/p1P5/P2K4/8/8/8/8 w - - 0 1',
    playerColor: 'w',
    goal: 'win',
    expectedOutcome: 'white-wins',
    keyPromotionSquare: 'c8',
    solutionUci: ['d5c4', 'c8d8', 'c4d4'],
    hintText:
      'If it were Black’s turn right now, Black would be in zugzwang! Lose one tempo with your king using a triangle (d5–c4–d4–d5).',
    explanation:
      '1.Kc4! (or 1.Kd4!) starts the triangulation maneuver. Direct 1.Kd6?? lets Black play 1...Kd8! holding the draw, whereas triangulating hands the turn back to Black and wins!',
    tempoLesson:
      'Triangulation (taking 3 king moves to reach a square 2 moves away) flips move parity and forces zugzwang.',
  },
];

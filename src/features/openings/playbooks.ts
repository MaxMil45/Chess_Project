/**
 * Curated opening playbooks with full Move-1 variations and human-written Coach commentary.
 * Used by LearnView whenever a player selects one of these openings so they get the real traps,
 * refutations, and move-by-move ideas — not just shallow ECO stubs.
 */
import type { Color } from '../../types/chess';

export interface PlaybookMoveNote {
  /** 1-based ply index within this variation (1 = White's move 1, 2 = Black's move 1, etc.). */
  ply: number;
  headline?: string;
  coach: string;
  /** Optional extra arrows to draw on the board for this ply (e.g. fork targets or threats). */
  arrows?: { from: string; to: string; color: string }[];
}

export interface PlaybookVariation {
  id: string;
  title: string;
  subtitle: string;
  tag: 'Main Line' | 'Trap' | 'Declined' | 'Sideline' | 'Refutation';
  /** Full move sequence from Move 1 in UCI. */
  ucis: string[];
  notes: PlaybookMoveNote[];
}

export interface OpeningPlaybook {
  /** Canonical family name matching openingTree.json / courses.ts. */
  name: string;
  color: Color;
  eco: string;
  /** Starting UCI moves that identify this opening (e.g. ['d2d4', 'e7e5'] for Englund Gambit). */
  baseUcis: string[];
  summary: string;
  plan: string;
  watchOut: string;
  variations: PlaybookVariation[];
}

export const OPENING_PLAYBOOKS: OpeningPlaybook[] = [
  {
    name: 'Englund Gambit',
    color: 'b',
    eco: 'A40',
    baseUcis: ['d2d4', 'e7e5'],
    summary:
      'A razor-sharp surprise gambit against 1.d4. Sacrifice the e-pawn to pull White out of calm London/Queen’s Gambit setups and unleash deadly Qe7 + Qb4+ forks.',
    plan:
      'Play 1...e5 2.dxe5 Nc6 3.Nf3 Qe7 to pile up on e5. The moment White defends e5 with Bf4, slam down ...Qb4+! forking King, bishop, and b2.',
    watchOut:
      'If White plays accurately (like 5.Bd2 Qxb2 6.Nc3 Bb4 7.Rb1 Qa3 8.Nd5!), stay sharp — don’t get your queen trapped or blunder c7.',
    variations: [
      {
        id: 'englund-classic-mate-trap',
        title: 'Classic Mate Trap (4.Bf4 Qb4+ 5.Bd2 Qxb2 6.Bc3)',
        subtitle: 'White walks right into the famous ...Bb4 pin and Qc1# back-rank checkmate!',
        tag: 'Trap',
        ucis: [
          'd2d4', 'e7e5',
          'd4e5', 'b8c6',
          'g1f3', 'd8e7',
          'c1f4', 'e7b4',
          'f4d2', 'b4b2',
          'd2c3', 'f8b4',
          'd1d2', 'b4c3',
          'd2c3', 'b2c1',
        ],
        notes: [
          { ply: 1, headline: 'White plays 1.d4', coach: 'White grabs the centre and usually expects a quiet ...d5 or ...Nf6 game.' },
          {
            ply: 2,
            headline: 'Englund Gambit!',
            coach: 'Offer the e-pawn right away! You immediately take White out of their comfort zone and open lines for your queen and bishop.',
            arrows: [{ from: 'e5', to: 'd4', color: '#81b64c' }],
          },
          { ply: 3, headline: 'White accepts', coach: 'Almost everyone takes the free pawn. Now the hunt for e5 begins.' },
          {
            ply: 4,
            headline: 'Attack e5 with tempo',
            coach: 'Develop the knight and immediately threaten to win the e5 pawn back.',
            arrows: [{ from: 'c6', to: 'e5', color: '#81b64c' }],
          },
          { ply: 5, headline: 'White defends e5', coach: 'The most natural reply — White develops and holds onto the extra pawn.' },
          {
            ply: 6,
            headline: 'Main Line: pile up on e5',
            coach: 'Qe7 attacks e5 a second time! Normally moving the queen early is risky, but here it sets up the signature ...Qb4+ fork if White plays Bf4.',
            arrows: [
              { from: 'e7', to: 'e5', color: '#81b64c' },
              { from: 'e7', to: 'b4', color: '#f59e0b' },
            ],
          },
          {
            ply: 7,
            headline: 'White falls for the trap!',
            coach: 'Bf4 looks completely natural (London players play it on autopilot!) — but it leaves b2 undefended and steps right into ...Qb4+!',
          },
          {
            ply: 8,
            headline: 'Triple Fork: Qb4+!',
            coach: 'Boom! Qb4+ simultaneously checks the King, attacks the undefended f4 bishop, and hits the b2 pawn!',
            arrows: [
              { from: 'b4', to: 'e1', color: '#f59e0b' },
              { from: 'b4', to: 'f4', color: '#f59e0b' },
              { from: 'b4', to: 'b2', color: '#81b64c' },
            ],
          },
          { ply: 9, headline: 'White blocks & saves the bishop', coach: 'Bd2 is the most common reply — saving the bishop while blocking check, but leaving b2 hanging.' },
          {
            ply: 10,
            headline: 'Snatch b2 & hit the rook',
            coach: 'Take the b2 pawn! Now White’s a1 rook is under fire — White has to react immediately.',
            arrows: [{ from: 'b2', to: 'a1', color: '#f59e0b' }],
          },
          {
            ply: 11,
            headline: 'White tries to trap the queen',
            coach: 'Bc3 looks clever — defending the rook and attacking your queen. That’s the exact moment the second trap springs!',
          },
          {
            ply: 12,
            headline: 'Pin the bishop with Bb4!',
            coach: 'Bb4! pins the c3 bishop to White’s king and threatens ...Bxc3 winning a rook or mating on c1.',
            arrows: [{ from: 'b4', to: 'e1', color: '#f59e0b' }],
          },
          { ply: 13, headline: 'White blunders with Qd2', coach: 'White thinks Qd2 defends c3 — forgetting that the queen was the only piece guarding the c1 square!' },
          {
            ply: 14,
            headline: 'Remove the defender!',
            coach: 'Take on c3! If White recaptures with the queen, they abandon the back rank.',
          },
          { ply: 15, headline: 'White recaptures', coach: 'Qxc3 walks straight into checkmate in one!' },
          {
            ply: 16,
            headline: 'Checkmate! Qc1#',
            coach: 'Qc1# — back-rank checkmate! Thousands of club games end on this exact move.',
            arrows: [{ from: 'c1', to: 'e1', color: '#81b64c' }],
          },
        ],
      },
      {
        id: 'englund-vs-nc3-free-bishop',
        title: 'Free Bishop Trap (4.Bf4 Qb4+ 5.Nc3 Qxf4)',
        subtitle: 'White blocks check with Nc3 and forgets the bishop on f4 is completely undefended.',
        tag: 'Trap',
        ucis: [
          'd2d4', 'e7e5',
          'd4e5', 'b8c6',
          'g1f3', 'd8e7',
          'c1f4', 'e7b4',
          'b1c3', 'b4f4',
        ],
        notes: [
          { ply: 6, headline: 'Pile up on e5', coach: 'Qe7 attacks e5 again and prepares ...Qb4+ the second White develops the dark-squared bishop.' },
          { ply: 8, headline: 'Triple Fork!', coach: 'Qb4+ checks the king and attacks both f4 and b2.' },
          {
            ply: 9,
            headline: 'White blocks with Nc3',
            coach: 'A super common panic move — White blocks the check with the knight and leaves the f4 bishop hanging!',
            arrows: [{ from: 'b4', to: 'f4', color: '#f59e0b' }],
          },
          {
            ply: 10,
            headline: 'Win a full bishop!',
            coach: 'Take the free bishop on f4! You are up a clean piece by move 5.',
          },
        ],
      },
      {
        id: 'englund-vs-qd2-pin-queen',
        title: 'Queen Pin Trap (4.Bf4 Qb4+ 5.Qd2 Qxb2 6.Qc3 Bb4)',
        subtitle: 'White defends with Qd2 and Qc3, walking into a lethal ...Bb4 pin that wins the queen.',
        tag: 'Trap',
        ucis: [
          'd2d4', 'e7e5',
          'd4e5', 'b8c6',
          'g1f3', 'd8e7',
          'c1f4', 'e7b4',
          'd1d2', 'b4b2',
          'd2c3', 'f8b4',
        ],
        notes: [
          { ply: 9, headline: 'White blocks with Qd2', coach: 'Qd2 saves the f4 bishop by keeping it guarded, but once again b2 is left wide open.' },
          {
            ply: 10,
            headline: 'Grab b2 & threaten the rook',
            coach: 'Take on b2! White’s a1 rook is attacked — if White plays Qc3 to save it, the pin is waiting.',
            arrows: [{ from: 'b2', to: 'a1', color: '#f59e0b' }],
          },
          { ply: 11, headline: 'White saves the rook with Qc3', coach: 'Qc3 defends a1 and offers a queen trade — walking straight onto the a5–e1 diagonal!' },
          {
            ply: 12,
            headline: 'Bb4! Wins the White Queen',
            coach: 'Bb4! pins White’s queen directly to the king on e1. White loses the queen on the spot!',
            arrows: [{ from: 'b4', to: 'e1', color: '#f59e0b' }],
          },
        ],
      },
      {
        id: 'englund-vs-6nc3-accurate',
        title: 'When White Knows 6.Nc3 (5.Bd2 Qxb2 6.Nc3 Bb4)',
        subtitle: 'White plays the critical 6.Nc3 instead of 6.Bc3 — pin the knight and keep the pressure on.',
        tag: 'Main Line',
        ucis: [
          'd2d4', 'e7e5',
          'd4e5', 'b8c6',
          'g1f3', 'd8e7',
          'c1f4', 'e7b4',
          'f4d2', 'b4b2',
          'b1c3', 'f8b4',
          'a1b1', 'b2a3',
        ],
        notes: [
          { ply: 11, headline: 'White plays the best test: Nc3', coach: 'Nc3 protects a1 with the rook while threatening Rb1 and Nd5. Don’t panic — stick to the plan!' },
          {
            ply: 12,
            headline: 'Pin c3 with Bb4',
            coach: 'Bb4 immediately puts pressure on the c3 knight and prevents White from easily dominating the centre.',
            arrows: [{ from: 'b4', to: 'c3', color: '#81b64c' }],
          },
          { ply: 13, headline: 'White kicks the queen', coach: 'Rb1 attacks your queen and forces her to pick a safe square.' },
          {
            ply: 14,
            headline: 'Retreat to a3 (keep eye on c3 & a2)',
            coach: 'Qa3 keeps the queen active, maintains pressure on c3 and a2, and stays out of danger. Next you’ll play ...Bxc3 and ...Nge7.',
            arrows: [{ from: 'a3', to: 'c3', color: '#81b64c' }],
          },
        ],
      },
      {
        id: 'englund-transposed-3bf4',
        title: 'Early 3.Bf4 Move Order (3.Bf4 Qe7 4.Nf3 Qb4+)',
        subtitle: 'White plays Bf4 before Nf3 — your Qe7 + Qb4+ recipe still works identically!',
        tag: 'Sideline',
        ucis: [
          'd2d4', 'e7e5',
          'd4e5', 'b8c6',
          'c1f4', 'd8e7',
          'g1f3', 'e7b4',
          'f4d2', 'b4b2',
        ],
        notes: [
          { ply: 5, headline: 'White plays Bf4 on move 3', coach: 'Many London players put the bishop on f4 immediately to defend e5.' },
          {
            ply: 6,
            headline: 'Same plan: Qe7!',
            coach: 'Don’t rush ...Qb4+ yet (White has Bd2! without Nf3). Play Qe7 first to attack e5 and bait 4.Nf3.',
            arrows: [{ from: 'e7', to: 'e5', color: '#81b64c' }],
          },
          { ply: 7, headline: 'White defends with Nf3', coach: 'Now we’ve transposed straight back into the main Englund trap!' },
          {
            ply: 8,
            headline: 'Spring the Qb4+ fork!',
            coach: 'Qb4+ forks King, f4 bishop, and b2 pawn — identical to the main line.',
            arrows: [
              { from: 'b4', to: 'e1', color: '#f59e0b' },
              { from: 'b4', to: 'f4', color: '#f59e0b' },
              { from: 'b4', to: 'b2', color: '#81b64c' },
            ],
          },
          { ply: 10, headline: 'Take b2!', coach: 'Qxb2 attacks the a1 rook and keeps all the classic traps alive.' },
        ],
      },
      {
        id: 'englund-stockholm-4qd5',
        title: 'Stockholm Variation (4.Qd5 f6 5.exf6 Nxf6)',
        subtitle: 'White brings the queen out to guard e5 — use ...f6 and ...Nxf6 to attack her with tempo!',
        tag: 'Main Line',
        ucis: [
          'd2d4', 'e7e5',
          'd4e5', 'b8c6',
          'g1f3', 'd8e7',
          'd1d5', 'f7f6',
          'e5f6', 'g8f6',
        ],
        notes: [
          { ply: 7, headline: 'White defends e5 with Qd5', coach: 'This is the Stockholm Variation. White avoids Bf4 traps, but exposes their queen in the centre.' },
          {
            ply: 8,
            headline: 'Challenge e5 with ...f6!',
            coach: 'Play f6! You offer a second pawn to open the f-file and invite White to help you develop with tempo.',
            arrows: [{ from: 'f6', to: 'e5', color: '#81b64c' }],
          },
          { ply: 9, headline: 'White takes on f6', coach: 'Capturing on f6 lets your g8 knight jump out while hitting White’s queen!' },
          {
            ply: 10,
            headline: 'Develop with tempo: Nxf6!',
            coach: 'Nxf6 develops your knight, chases White’s queen, and gives you a huge lead in development. Follow up with ...d5 and ...Bd7.',
            arrows: [{ from: 'f6', to: 'd5', color: '#81b64c' }],
          },
        ],
      },
      {
        id: 'englund-vs-4nc3-win-back',
        title: 'White Plays Quietly (4.Nc3 Nxe5 5.Nxe5 Qxe5)',
        subtitle: 'White ignores the threat on e5 — happily win your pawn back with an active game.',
        tag: 'Sideline',
        ucis: [
          'd2d4', 'e7e5',
          'd4e5', 'b8c6',
          'g1f3', 'd8e7',
          'b1c3', 'c6e5',
          'f3e5', 'e7e5',
        ],
        notes: [
          { ply: 7, headline: 'White develops Nc3', coach: 'White decides not to cling to e5 and just develops normally.' },
          {
            ply: 8,
            headline: 'Win the e5 pawn back!',
            coach: 'Since you attacked e5 twice (Nc6 + Qe7) and White only defended it once (Nf3), Nxe5 cleanly recovers your pawn!',
          },
          { ply: 10, headline: 'Recapture with the queen', coach: 'Material is completely equal and your pieces flow out smoothly with ...Bb4, ...Nf6, and ...O-O.' },
        ],
      },
      {
        id: 'englund-declined-2d5',
        title: 'Englund Declined (2.d5 Bc5 3.e4 d6)',
        subtitle: 'White refuses the gambit and pushes d5 — clamp the dark squares and build a quick kingside attack.',
        tag: 'Declined',
        ucis: [
          'd2d4', 'e7e5',
          'd4d5', 'f8c5',
          'e2e4', 'd7d6',
          'g1f3', 'g8f6',
        ],
        notes: [
          { ply: 3, headline: 'White declines with 2.d5', coach: 'White refuses the pawn to stay safe, but gives up the c5 diagonal for your dark-squared bishop.' },
          {
            ply: 4,
            headline: 'Aim at f2 with Bc5!',
            coach: 'Develop Bc5 right away! Your bishop slices directly at White’s f2 square before White can shut the diagonal.',
            arrows: [{ from: 'c5', to: 'f2', color: '#81b64c' }],
          },
          { ply: 6, headline: 'Lock e5 & open the c8 bishop', coach: 'd6 supports e5 solidly and clears the diagonal for your light-squared bishop.' },
          {
            ply: 8,
            headline: 'Develop & pressure e4',
            coach: 'Nf6 develops naturally, eyes e4, and prepares rapid castling plus a future ...f5 break!',
            arrows: [{ from: 'f6', to: 'e4', color: '#81b64c' }],
          },
        ],
      },
      {
        id: 'englund-declined-2nf3',
        title: 'Reversed Alekhine (2.Nf3 e4 3.Nfd2 d5)',
        subtitle: 'White plays 2.Nf3 instead of taking — shove ...e4 immediately to kick the knight and seize the centre!',
        tag: 'Declined',
        ucis: [
          'd2d4', 'e7e5',
          'g1f3', 'e5e4',
          'f3d2', 'd7d5',
          'c2c4', 'c7c6',
        ],
        notes: [
          { ply: 3, headline: 'White plays 2.Nf3', coach: 'White attacks e5 with the knight instead of taking with the pawn.' },
          {
            ply: 4,
            headline: 'Kick the knight with ...e4!',
            coach: 'Push e4! You gain central space and force White’s knight to move twice in the first three moves.',
            arrows: [{ from: 'e4', to: 'f3', color: '#81b64c' }],
          },
          { ply: 6, headline: 'Claim the whole centre with ...d5', coach: 'd5 locks in your e4 spearhead and frees your c8 bishop.' },
          { ply: 8, headline: 'Fortify d5 with ...c6', coach: 'c6 builds a rock-solid pawn chain (c6–d5–e4) and gives you an easy, active middlegame.' },
        ],
      },
    ],
  },
  {
    name: 'Italian Game',
    color: 'w',
    eco: 'C50',
    baseUcis: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4'],
    summary:
      'Classical 1.e4 development targeting f7, combining rock-solid central control with sharp tactical punches.',
    plan:
      'Develop Nf3 and Bc4 aiming at f7, castle quickly, then build a broad centre with c3 + d3/d4.',
    watchOut:
      'Never fall for 3...Nd4?! 4.Nxe5?? Qg5! — always capture 4.Nxd4! cleanly.',
    variations: [
      {
        id: 'italian-giuoco-piano',
        title: 'Giuoco Piano (3...Bc5 4.c3 Nf6 5.d3)',
        subtitle: 'Solid central control with c3 + d3, castling fast and preparing d4.',
        tag: 'Main Line',
        ucis: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'c2c3', 'g8f6', 'd2d3', 'd7d6', 'e1g1', 'e8g8'],
        notes: [
          { ply: 5, headline: 'Aim at f7', coach: 'Bc4 develops actively and immediately eyes Black’s weakest square, f7.', arrows: [{ from: 'c4', to: 'f7', color: '#81b64c' }] },
          { ply: 7, headline: 'Prepare the centre', coach: 'c3 creates a retreat square for your bishop and prepares a central d4 push.' },
          { ply: 9, headline: 'Defend e4 solidly', coach: 'd3 protects e4 and opens the diagonal for your c1 bishop.' },
          { ply: 11, headline: 'King safety first', coach: 'Castle short to tuck your king away and bring the rook toward the centre.' },
        ],
      },
      {
        id: 'italian-knight-attack',
        title: 'Knight Attack / Fried Liver Setup (3...Nf6 4.Ng5 d5)',
        subtitle: 'Double-attack f7 immediately and win a clean pawn after 4...d5 5.exd5 Na5 6.Bb5+.',
        tag: 'Main Line',
        ucis: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6', 'f3g5', 'd7d5', 'e4d5', 'c6a5', 'c4b5', 'c7c6', 'd5c6', 'b7c6', 'b5e2'],
        notes: [
          { ply: 7, headline: 'Attack f7 twice!', coach: 'Ng5 teams up with Bc4 to threaten Nxf7 forking Black’s queen and rook!', arrows: [{ from: 'g5', to: 'f7', color: '#f59e0b' }, { from: 'c4', to: 'f7', color: '#f59e0b' }] },
          { ply: 9, headline: 'Take on d5', coach: 'Capture exd5! If Black blunders 5...Nxd5??, 6.Nxf7! launches the famous Fried Liver Attack.' },
          { ply: 11, headline: 'Disrupt with Bb5+!', coach: 'Give check on b5! Black must weaken their queenside pawns with ...c6.' },
          { ply: 15, headline: 'Retreat safely & keep the extra pawn', coach: 'Be2 keeps your bishop safe while you enjoy a clean extra pawn and damaged Black structure.' },
        ],
      },
      {
        id: 'italian-blackburne-refutation',
        title: 'Punish Blackburne Shilling Trap (3...Nd4?! 4.Nxd4!)',
        subtitle: 'Refute the sneaky ...Nd4 trap cleanly instead of falling for 4.Nxe5?? Qg5.',
        tag: 'Refutation',
        ucis: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'c6d4', 'f3d4', 'e5d4', 'c2c3', 'd4c3', 'b1c3'],
        notes: [
          { ply: 6, headline: 'Trap alert: 3...Nd4?!', coach: 'Black is baiting 4.Nxe5?? Qg5! which forks g2 and e5. Don’t fall for it!' },
          { ply: 7, headline: 'Refute it: Nxd4!', coach: 'Trade the knight on d4 right away! Black’s trick is completely neutralized and they waste time.' },
          { ply: 9, headline: 'Undermine d4', coach: 'c3 challenges the awkward d4 pawn and opens the centre while you lead in development.' },
        ],
      },
    ],
  },
  {
    name: 'Caro-Kann Defense',
    color: 'b',
    eco: 'B10',
    baseUcis: ['e2e4', 'c7c6'],
    summary:
      'Rock-solid Black defense against 1.e4: support ...d5 with ...c6, free your light-squared bishop, and punish overextended White centres.',
    plan:
      'Play 1...c6 and 2...d5. Against 3.e5 bring your bishop OUTSIDE the chain with 3...Bf5, then hammer d4 with ...c5.',
    watchOut:
      'Don’t lock your c8 bishop behind ...e6 before developing it, and punish 2.Bc4?! immediately with 2...d5!',
    variations: [
      {
        id: 'carokann-advance-bf5',
        title: 'Advance Variation (3.e5 Bf5)',
        subtitle: 'Get your light-squared bishop outside the pawn chain before playing ...e6 and ...c5.',
        tag: 'Main Line',
        ucis: ['e2e4', 'c7c6', 'd2d4', 'd7d5', 'e4e5', 'c8f5', 'g1f3', 'e7e6', 'f1e2', 'c6c5'],
        notes: [
          { ply: 2, headline: 'Prepare ...d5', coach: 'c6 prepares to strike White’s centre with ...d5 without blocking your c8 bishop.' },
          { ply: 6, headline: 'Bishop outside the chain!', coach: 'Bf5 is the soul of the Caro-Kann — unlike the French Defense, your light-squared bishop is free and active!', arrows: [{ from: 'f5', to: 'c2', color: '#81b64c' }] },
          { ply: 10, headline: 'Strike the base with ...c5!', coach: 'c5 immediately attacks White’s d4 pawn base and creates strong queenside counterplay.', arrows: [{ from: 'c5', to: 'd4', color: '#81b64c' }] },
        ],
      },
      {
        id: 'carokann-exchange',
        title: 'Exchange Variation (3.exd5 cxd5)',
        subtitle: 'Symmetrical structure with zero weaknesses and smooth piece development.',
        tag: 'Main Line',
        ucis: ['e2e4', 'c7c6', 'd2d4', 'd7d5', 'e4d5', 'c6d5', 'f1d3', 'b8c6', 'c2c3', 'g8f6', 'c1f4', 'c8g4'],
        notes: [
          { ply: 6, headline: 'Open the c-file', coach: 'cxd5 opens the c-file for your rook and leaves you with zero structural weaknesses.' },
          { ply: 8, headline: 'Pressure d4', coach: 'Nc6 develops toward the centre and puts immediate pressure on d4.' },
          { ply: 12, headline: 'Active pin with Bg4', coach: 'Bg4 develops actively before ...e6 so every piece plays a role.' },
        ],
      },
      {
        id: 'carokann-hillbilly-refutation',
        title: 'Punish Hillbilly Attack (2.Bc4?! d5!)',
        subtitle: 'Gain a free tempo on White’s bishop and take over the centre.',
        tag: 'Refutation',
        ucis: ['e2e4', 'c7c6', 'f1c4', 'd7d5', 'e4d5', 'c6d5', 'c4b3', 'b8c6', 'g1f3', 'g8f6'],
        notes: [
          { ply: 4, headline: 'Strike with ...d5!', coach: '2...d5! immediately hits the c4 bishop and punishes White’s inaccurate move order.', arrows: [{ from: 'd5', to: 'c4', color: '#81b64c' }] },
          { ply: 6, headline: 'Seize the centre with tempo', coach: 'cxd5 hits the bishop again — you’ve grabbed a big central pawn duo for free!' },
        ],
      },
    ],
  },
  {
    name: 'London System',
    color: 'w',
    eco: 'D02',
    baseUcis: ['d2d4', 'd7d5', 'c1f4'],
    summary:
      'Dependable 1.d4 + 2.Bf4 pyramid system with clear plans: anchor e5, castle safely, and punish premature queen raids.',
    plan:
      'Build the d4–e3–c3 triangle, drop Bf4 back to g3 against ...Bd6, plant a knight on e5, and attack the kingside.',
    watchOut:
      'When Black plays ...c5 and ...Qb6 attacking b2, don’t panic — 4.Nc3! often sets up deadly Nb5 counterplay.',
    variations: [
      {
        id: 'london-classical-pyramid',
        title: 'Classical Pyramid (vs ...Bd6 → Bg3!)',
        subtitle: 'Retreat Bg3! so ...Bxg3 hxg3 opens the h-file for your rook.',
        tag: 'Main Line',
        ucis: ['d2d4', 'd7d5', 'c1f4', 'g8f6', 'e2e3', 'e7e6', 'g1f3', 'f8d6', 'f4g3', 'e8g8', 'f1d3', 'c7c5', 'c2c3'],
        notes: [
          { ply: 3, headline: 'London Bishop', coach: 'Bring your dark-squared bishop outside the pawn chain BEFORE playing e3!' },
          { ply: 9, headline: 'Tuck back to g3!', coach: 'Bg3! Never take on d6 yourself — if Black trades on g3, hxg3 blasts open the h-file for your h1 rook!', arrows: [{ from: 'h1', to: 'h7', color: '#81b64c' }] },
          { ply: 13, headline: 'Complete the pyramid', coach: 'c3 locks down the d4 stronghold. Next: Nbd2, O-O, and plant Ne5!' },
        ],
      },
      {
        id: 'london-qb6-b2-trap',
        title: 'Punish Early ...Qb6 & ...Qxb2? Trap',
        subtitle: 'Offer b2 boldly with Nc3! — after ...Qxb2? Nb5! threatens Nc7+ and traps the queen.',
        tag: 'Trap',
        ucis: ['d2d4', 'd7d5', 'c1f4', 'c7c5', 'e2e3', 'd8b6', 'b1c3', 'b6b2', 'c3b5', 'b8a6', 'a2a3'],
        notes: [
          { ply: 7, headline: 'Bait the b2 pawn: Nc3!', coach: 'Instead of passively defending b2, develop Nc3! If Black gets greedy with ...Qxb2?, Nb5! is crushing.' },
          { ply: 9, headline: 'Unleash Nb5!', coach: 'Nb5! threatens Nc7+ forking King and Rook, AND threatens Rb1 trapping Black’s queen!', arrows: [{ from: 'b5', to: 'c7', color: '#f59e0b' }] },
          { ply: 11, headline: 'Cut off the queen with a3!', coach: 'a3 stops ...Qb4+ — Black’s queen is in massive trouble and White dominates!' },
        ],
      },
    ],
  },
  {
    name: 'Vienna Game',
    color: 'w',
    eco: 'C25',
    baseUcis: ['e2e4', 'e7e5', 'b1c3'],
    summary:
      'Aggressive, high-winrate 1.e4 club weapon that prepares an explosive f2–f4 kingside attack.',
    plan:
      'Protect e4 with Nc3, then hit with f4 (Vienna Gambit) against ...Nf6, or Bc4 + d3 + f4 against ...Nc6.',
    watchOut:
      'Against 2...Nf6 3.f4 d5!, always take 4.fxe5 Nxe4 and know 5.Nf3 / 5.Qf3.',
    variations: [
      {
        id: 'vienna-gambit-accepted',
        title: 'Vienna Gambit Accepted (2...Nf6 3.f4 exf4?! 4.e5!)',
        subtitle: 'Punish greedy captures on f4 by kicking Black’s knight all the way back to g8!',
        tag: 'Trap',
        ucis: ['e2e4', 'e7e5', 'b1c3', 'g8f6', 'f2f4', 'e5f4', 'e4e5', 'f6g8', 'g1f3', 'd7d6', 'd2d4'],
        notes: [
          { ply: 5, headline: 'Vienna Gambit: 3.f4!', coach: 'Strike Black’s centre immediately! If Black takes on f4, they lose control of e5.' },
          { ply: 7, headline: 'Kick the knight with 4.e5!', coach: '4.e5! chases the knight all the way back to g8 — giving you massive space and a huge lead in development!', arrows: [{ from: 'e5', to: 'f6', color: '#f59e0b' }] },
          { ply: 11, headline: 'Own the centre & recapture f4', coach: 'd4 claims a monster centre and unlocks your c1 bishop to win the f4 pawn back whenever you like.' },
        ],
      },
      {
        id: 'vienna-copycat',
        title: 'Copycat Setup (2...Nc6 3.Bc4 Nf6 4.d3 Bc5 5.f4)',
        subtitle: 'Solid development followed by a fierce f-file attack after castling.',
        tag: 'Main Line',
        ucis: ['e2e4', 'e7e5', 'b1c3', 'b8c6', 'f1c4', 'g8f6', 'd2d3', 'f8c5', 'f2f4', 'd7d6', 'g1f3'],
        notes: [
          { ply: 5, headline: 'Target f7', coach: 'Bc4 develops toward Black’s king and keeps f4 ready.' },
          { ply: 9, headline: 'Open the f-file with f4!', coach: 'Strike with f4! After Nf3 and O-O, your rook rockets down the open f-file at Black’s king.' },
        ],
      },
    ],
  },
];

/** Finds a curated playbook matching an opening name or UCI prefix + color. */
export function findPlaybook(
  name: string | null | undefined,
  baseUcis: string[],
  color: Color
): OpeningPlaybook | null {
  const family = name?.split(':')[0].trim().toLowerCase() ?? '';
  for (const pb of OPENING_PLAYBOOKS) {
    if (pb.color !== color) continue;
    if (family && family === pb.name.toLowerCase()) return pb;
    if (
      baseUcis.length >= pb.baseUcis.length &&
      pb.baseUcis.every((u, i) => baseUcis[i] === u)
    ) {
      return pb;
    }
  }
  return null;
}

/** Finds a curated playbook by opening name regardless of color (for quick-pick / search). */
export function findPlaybookByName(name: string): OpeningPlaybook | null {
  const family = name.split(':')[0].trim().toLowerCase();
  return OPENING_PLAYBOOKS.find((pb) => pb.name.toLowerCase() === family) ?? null;
}

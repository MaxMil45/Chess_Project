/**
 * Hand-written "what is this opening actually about" cards: plan, where the pieces go, pawn moves,
 * castling, common mistakes, plus small multiple-choice questions. Memorising moves is not enough;
 * these are what you need once the book runs out.
 */
import type { Color } from '../../types/chess';
import { getOpeningInfo } from '../../data/openingEncyclopedia';

export interface PlanQuestion {
  q: string;
  /** First option is the correct one; the quiz shuffles them. */
  options: [string, ...string[]];
  why: string;
}

export interface OpeningIdeas {
  title: string;
  plan: string[];
  pieces: { piece: string; where: string; why: string }[];
  pawns: string[];
  castling: string;
  mistakes: string[];
  questions: PlanQuestion[];
  /** True when this card was generated from general guidance rather than hand-written. */
  generic?: boolean;
}

const IDEAS: { match: RegExp; ideas: OpeningIdeas }[] = [
  {
    match: /scandinavian/i,
    ideas: {
      title: 'Scandinavian Defense (Black)',
      plan: [
        'Take back on d5 and get your pieces out quickly. Do not keep moving the queen around.',
        'Aim for a solid setup: ...c6, ...Nf6, a bishop out to f5 or g4, then ...e6 and castle short.',
        'Once you are developed, free your game with ...c5 or ...e5.',
      ],
      pieces: [
        { piece: 'Queen', where: 'a5, d6 or d8 after Nc3', why: 'It has to move once Nc3 attacks it. Pick a safe square and leave it there.' },
        { piece: 'Light-squared bishop (c8)', where: 'f5 or g4, before ...e6', why: 'Play it outside your pawn chain first, or ...e6 will lock it in.' },
        { piece: 'Knights', where: 'f6 first, the other to d7 or c6', why: 'Knight f6 challenges e4/d5 and helps you castle.' },
        { piece: 'Dark-squared bishop (f8)', where: 'e7 (then castle short)', why: 'A simple, safe square that gets your king ready.' },
      ],
      pawns: [
        '...c6 is your safest pawn move: it covers d5 and b5 and gives the queen the c7 square.',
        '...e6 only after the light bishop is out.',
        'Later breaks: ...c5 or ...e5 to open the game once you are developed.',
      ],
      castling: 'Usually short (O-O). Keep an eye on c7 while your king is on the kingside.',
      mistakes: [
        'Moving the queen several times (...Qa5, ...Qd8, ...Qd6) while White develops with tempo.',
        'Playing ...e6 before the c8 bishop is out. It gets stuck behind the pawn.',
        'Forgetting c7. Against Nb5 ideas, have ...c6 or keep it defended.',
        'Grabbing pawns with the queen and falling far behind in development.',
      ],
      questions: [
        {
          q: 'After 1.e4 d5 2.exd5 Qxd5 3.Nc3, the knight attacks your queen. What do you do?',
          options: ['Move it to a safe square such as a5, d6 or d8', 'Leave it, it is protected', 'Take the knight with the queen'],
          why: 'The queen cannot stay on d5. Retreat to a5, d6 or d8 and carry on developing.',
        },
        {
          q: 'Where should the c8 bishop go in the Scandinavian?',
          options: ['Outside the pawn chain (f5 or g4) before ...e6', 'Keep it on c8 until move 10', 'To d7 first, always'],
          why: 'After ...e6 the bishop is blocked in. Bring it out first.',
        },
        {
          q: 'Which pawn move supports d5 and b5 and gives your queen a retreat square?',
          options: ['...c6', '...a6', '...h6'],
          why: '...c6 is the solid backbone of the setup.',
        },
      ],
    },
  },
  {
    match: /caro/i,
    ideas: {
      title: 'Caro-Kann Defense (Black)',
      plan: [
        'Support d5 with the c-pawn (...c6) so the c8 bishop stays free.',
        'Get that bishop out (f5 or g4) before you play ...e6.',
        'Develop with ...e6, ...Nf6 or ...Nd7, castle, and break with ...c5 when ready.',
      ],
      pieces: [
        { piece: 'Light-squared bishop (c8)', where: 'f5 or g4, before ...e6', why: 'It is your "good" bishop. Do not lock it behind the pawns.' },
        { piece: 'Knights', where: 'f6 (or d7), and the other to d7 or e7', why: 'Knight f6 pressures e4 and the centre.' },
        { piece: 'Queen', where: 'c7 or d7 once your pieces are out', why: 'Keep it flexible, away from early harassment.' },
      ],
      pawns: [
        '...c6 then ...d5 is the base of the opening.',
        '...e6 only once the bishop is out.',
        '...c5 is the main freeing break against a d4 pawn.',
      ],
      castling: 'Usually short. Against some lines you may castle long, so watch where White attacks.',
      mistakes: [
        'Playing ...e6 too early and trapping the c8 bishop.',
        'Taking a pawn on e4 and falling behind in development.',
        'Forgetting the ...c5 break and staying passive for the whole game.',
      ],
      questions: [
        {
          q: 'Why does Black play ...c6 before ...d5?',
          options: ['It supports d5 with a pawn and keeps the c8 bishop free', 'It attacks the d4 pawn immediately', 'It prepares ...Qa5 for sure'],
          why: 'Supporting d5 with a pawn is the key difference from the French and Scandinavian.',
        },
        {
          q: 'When should you play ...e6 in the Caro-Kann?',
          options: ['After your light-squared bishop is developed', 'As early as possible', 'Never'],
          why: 'Otherwise the bishop is stuck behind the e6 pawn.',
        },
      ],
    },
  },
  {
    match: /french/i,
    ideas: {
      title: 'French Defense (Black)',
      plan: [
        'Build a solid pawn chain with ...e6 and ...d5, then attack the base of White\'s centre with ...c5.',
        'Solve the problem of your c8 bishop: trade it, or bring it out via d7 and b5 or b6 and a6.',
        'Develop with ...Nf6 or ...Nc6, castle, and keep the pressure on d4.',
      ],
      pieces: [
        { piece: 'Light-squared bishop (c8)', where: 'd7 then b5 or a6 ideas', why: 'It is your "bad" bishop; give it a job or trade it.' },
        { piece: 'Knights', where: 'f6 and c6', why: 'They pressure d4 and e5.' },
        { piece: 'Queen', where: 'b6 or c7', why: 'Adds pressure on d4 (and b2 in some lines).' },
      ],
      pawns: ['...c5 is the main break against the d4 pawn.', '...f6 is sometimes used to hit a pawn on e5.'],
      castling: 'Usually short, but check where White is attacking first.',
      mistakes: [
        'Ignoring the c8 bishop and ending up with a passive position.',
        'Not challenging d4. Without ...c5 you just get squeezed.',
        'Moving pieces randomly instead of attacking the pawn chain.',
      ],
      questions: [
        {
          q: 'Which pawn move is the main way to fight White\'s centre in the French?',
          options: ['...c5', '...a6', '...h6'],
          why: '...c5 attacks the base of the pawn chain on d4.',
        },
        {
          q: 'Which of your pieces is usually the problem child in the French?',
          options: ['The light-squared bishop on c8', 'The h8 rook', 'The b8 knight'],
          why: 'It sits behind the e6 pawn, so plan how to get it into play.',
        },
      ],
    },
  },
  {
    match: /italian|giuoco/i,
    ideas: {
      title: 'Italian Game (White)',
      plan: [
        'Develop quickly: Nf3, Bc4, castle short.',
        'Prepare the centre with c3 and d4 (or play slower with d3).',
        'Aim your bishop at f7 and look for a kingside attack once Black is committed.',
      ],
      pieces: [
        { piece: 'Light-squared bishop', where: 'c4, aimed at f7', why: 'It eyes Black\'s weakest square early in the game.' },
        { piece: 'Knights', where: 'f3 and then c3 or bd2', why: 'f3 guards e5 and the centre.' },
        { piece: 'Rooks', where: 'e1 and d1 after castling', why: 'Support the centre pawn break.' },
      ],
      pawns: ['c3 and d4 build a big centre.', 'd3 is the slower, safer set-up.'],
      castling: 'Short (O-O) early so the king is safe before you open the centre.',
      mistakes: [
        'Attacking f7 too early with Ng5 before you are developed.',
        'Moving the same piece repeatedly instead of finishing development.',
        'Forgetting that ...d5 is Black\'s main freeing move.',
      ],
      questions: [
        {
          q: 'What square does the c4 bishop aim at in the Italian Game?',
          options: ['f7', 'h7', 'b7'],
          why: 'f7 is protected only by the king at the start, so it is the target.',
        },
        {
          q: 'Which two moves usually prepare the d4 break?',
          options: ['c3 and then d4', 'a3 and then d4', 'h3 and then d4'],
          why: 'c3 supports d4 so the pawn can stay in the centre.',
        },
      ],
    },
  },
  {
    match: /london/i,
    ideas: {
      title: 'London System (White)',
      plan: [
        'Play d4, Nf3 and put the bishop on f4 early.',
        'Then e3, c3, Nbd2 and Bd3 form a solid structure.',
        'Castle short and aim to play Ne5 or a later e4 break.',
      ],
      pieces: [
        { piece: 'Dark-squared bishop (c1)', where: 'f4, before you play e3', why: 'Otherwise e3 locks the bishop inside the pawns.' },
        { piece: 'Knights', where: 'f3 and bd2', why: 'Supports e5 and the e4 break.' },
        { piece: 'Light-squared bishop', where: 'd3', why: 'Aims at the kingside.' },
      ],
      pawns: ['d4, e3, c3 form the solid pyramid.', 'Later e4 or c4 can open the game.'],
      castling: 'Short, usually after Bd3 and Nbd2.',
      mistakes: [
        'Playing e3 before Bf4. The bishop is trapped.',
        'Forgetting that ...c5 and ...Qb6 pressure d4 and b2.',
        'Being too passive and letting Black take the centre.',
      ],
      questions: [
        {
          q: 'Why does White play Bf4 before e3 in the London?',
          options: ['After e3 the bishop would be blocked in', 'Bf4 attacks the king immediately', 'It is a forced rule'],
          why: 'The idea is to develop the bishop outside the pawn chain first.',
        },
        {
          q: 'Which Black pawn break is the main way to fight the London pyramid?',
          options: ['...c5', '...a5', '...h5'],
          why: '...c5 attacks the d4 pawn.',
        },
      ],
    },
  },
];

/** Hand-written idea card if we have one, otherwise a general one built from the opening's own guidance. */
export function ideasFor(name: string, color: Color, plan: string, watchOut: string): OpeningIdeas {
  const hit = IDEAS.find((i) => i.match.test(name));
  if (hit) return hit.ideas;
  const info = getOpeningInfo(name, { defaultColor: color });
  return {
    title: `${name} (${color === 'w' ? 'White' : 'Black'})`,
    plan: [plan, ...info.keyGoals.slice(0, 3).map((g) => `${g.label}: ${g.detail}`)],
    pieces: [],
    pawns: [],
    castling: 'Castle early so your king is safe before the centre opens.',
    mistakes: [watchOut],
    questions: [],
    generic: true,
  };
}

export function hasCuratedIdeas(name: string): boolean {
  return IDEAS.some((i) => i.match.test(name));
}

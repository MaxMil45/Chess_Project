import { expect, it } from 'vitest';
import { CONTENT_COUNTS, PAWN_RACE_CATALOG, SITUATION_CATALOG } from '../src/data/catalog';
import { SITUATION_DRILLS } from '../src/data/situations';
import { PAWN_RACE_PUZZLES } from '../src/data/pawnRaces';
import { TACTIC_PUZZLES } from '../src/data/tactics';
import { MIDDLEGAME_LESSONS } from '../src/data/middlegameLessons';
import { BEGINNER_LESSONS } from '../src/data/beginnerLessons';

it('the Home screen catalog matches the real content', () => {
  const brief = (list: { id: string; title: string }[]) => list.map(({ id, title }) => ({ id, title }));
  expect(SITUATION_CATALOG).toEqual(brief(SITUATION_DRILLS));
  expect(PAWN_RACE_CATALOG).toEqual(brief(PAWN_RACE_PUZZLES));
  expect(CONTENT_COUNTS).toEqual({
    tactics: TACTIC_PUZZLES.length,
    middlegame: MIDDLEGAME_LESSONS.length,
    basics: BEGINNER_LESSONS.length,
  });
});

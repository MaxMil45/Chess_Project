/** Decides what the Today page suggests, and why. Kept free of React so the order can be tested. */

export type StepKey =
  | 'latest-loss'
  | 'mistakes'
  | 'openings-due'
  | 'plan'
  | 'basics'
  | 'tactics'
  | 'race'
  | 'situation'
  | 'middlegame'
  | 'learn'
  | 'vision';

export interface TodayStep {
  key: StepKey;
  title: string;
  /** Why this is worth doing now. */
  why: string;
  minutes: number;
}

export interface TodayInput {
  loss?: { opponent: string; opening?: string | null } | null;
  mistakesDue: number;
  openingsDue: number;
  openingDeck?: string;
  plan?: { title: string; evidence: string } | null;
  basicsDone: number;
  basicsTotal: number;
  nextRace: string;
  nextSituation: string;
  /** Rotates the general suggestions so the page is not the same every day. */
  dayNumber: number;
}

/** Counts days in the player's own time zone, so suggestions change at their midnight. */
export const localDayNumber = (d = new Date()): number =>
  Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function buildTodaySteps(i: TodayInput): TodayStep[] {
  const steps: TodayStep[] = [];
  if (i.loss) {
    steps.push({
      key: 'latest-loss',
      title: `Review your loss to ${i.loss.opponent}`,
      why: `${i.loss.opening ? `${i.loss.opening}. ` : ''}See where it turned, then fix the moves you missed.`,
      minutes: 5,
    });
  }
  if (i.mistakesDue > 0) {
    steps.push({
      key: 'mistakes',
      title: `Fix ${n(i.mistakesDue, 'old mistake')}`,
      why: 'You went wrong in these positions before. They are due today, just before you would forget them.',
      minutes: Math.min(15, Math.max(1, Math.round(i.mistakesDue * 0.75))),
    });
  }
  if (i.openingsDue > 0) {
    steps.push({
      key: 'openings-due',
      title: `Refresh ${n(i.openingsDue, 'opening move')}`,
      why: `${i.openingDeck ?? 'Your openings'}: due today so the moves stay in your memory.`,
      minutes: Math.min(10, Math.max(1, Math.round(i.openingsDue / 3))),
    });
  }
  if (i.plan) steps.push({ key: 'plan', title: `Work on: ${i.plan.title}`, why: i.plan.evidence, minutes: 10 });
  if (i.basicsDone > 0 && i.basicsDone < i.basicsTotal) {
    steps.push({
      key: 'basics',
      title: `Continue the beginner guide (${i.basicsDone} of ${i.basicsTotal})`,
      why: 'Pick up at the next lesson.',
      minutes: 5,
    });
  }
  steps.push({
    key: 'tactics',
    title: 'Solve five puzzles',
    why: 'They match your level, and any you miss come back later.',
    minutes: 5,
  });
  const general: TodayStep[] = [
    { key: 'race', title: `Count a pawn race: ${i.nextRace}`, why: 'Predict the result first, then prove it.', minutes: 3 },
    { key: 'situation', title: `Play it out: ${i.nextSituation}`, why: 'A typical position against Stockfish at your level.', minutes: 8 },
    { key: 'middlegame', title: 'Learn a middlegame plan', why: 'Short lessons on what to do when there is no tactic.', minutes: 6 },
    { key: 'learn', title: 'Learn an opening', why: 'See the main replies and the idea behind each one.', minutes: 10 },
    { key: 'vision', title: 'Warm up your board vision', why: 'Quick games for spotting squares and loose pieces.', minutes: 2 },
  ];
  const shift = ((i.dayNumber % general.length) + general.length) % general.length;
  return [...steps, ...general.slice(shift), ...general.slice(0, shift)];
}

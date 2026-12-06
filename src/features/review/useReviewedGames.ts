import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../../db/database';
import type { ReviewedGame } from '../../types/chess';

/** Analysed games from the library, newest first. Updates live as games are saved or removed. */
export function useReviewedGames(): ReviewedGame[] {
  const [games, setGames] = useState<ReviewedGame[]>([]);
  useEffect(() => {
    const sub = liveQuery(() => db.reviewedGames.orderBy('playedAt').reverse().toArray()).subscribe({
      next: setGames,
      error: () => setGames([]),
    });
    return () => sub.unsubscribe();
  }, []);
  return games;
}

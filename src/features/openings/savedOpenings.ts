/**
 * "My openings": openings the user saved to practise. Each one is stored as a custom repertoire, so
 * it shows up in Drills automatically and travels with the Settings backup.
 */
import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import type { Color, OpeningRepertoire } from '../../types/chess';
import type { OpeningTree } from '../../data/openingTree';
import { db } from '../../db/database';
import { collectDrillLines } from './courses';

export type SavedOpening = OpeningRepertoire & { saved: NonNullable<OpeningRepertoire['saved']> };

export const savedId = (color: Color, ucis: string[]) => `my:${color}:${ucis.join('')}`;

const isSaved = (r: OpeningRepertoire): r is SavedOpening => !!r.saved;

export async function saveOpening(
  tree: OpeningTree,
  opts: { name: string; ucis: string[]; color: Color; eco?: string }
): Promise<SavedOpening | null> {
  const node = tree.walk(opts.ucis);
  if (node === null) return null;
  const id = savedId(opts.color, opts.ucis);
  const lines = collectDrillLines(tree, node, opts.ucis, opts.color, id);
  const rep: SavedOpening = {
    id,
    name: opts.name,
    color: opts.color,
    ecoRange: opts.eco ?? tree.nameAt(node)?.e ?? '',
    description: 'Saved from Openings.',
    lines,
    saved: { ucis: opts.ucis, savedAt: Date.now() },
  };
  await db.customRepertoires.put(rep);
  return rep;
}

export async function removeSaved(id: string): Promise<void> {
  await db.customRepertoires.delete(id);
}

/** Live list of saved openings (newest first); updates when any view saves or removes one. */
export function useSavedOpenings(): SavedOpening[] {
  const [list, setList] = useState<SavedOpening[]>([]);
  useEffect(() => {
    const sub = liveQuery(() => db.customRepertoires.toArray()).subscribe({
      next: (rows) => setList(rows.filter(isSaved).sort((a, b) => b.saved.savedAt - a.saved.savedAt)),
      error: (err) => console.error(err),
    });
    return () => sub.unsubscribe();
  }, []);
  return list;
}

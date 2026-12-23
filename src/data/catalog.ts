/**
 * What the Home screen shows about the training content, without downloading the content itself.
 * tests/catalog.test.ts fails when this drifts from the real data.
 */
export interface CatalogEntry {
  id: string;
  title: string;
}

export const SITUATION_CATALOG: CatalogEntry[] = [
  { id: 'sit-lucena-bridge', title: 'The Lucena Position (Build the Bridge)' },
  { id: 'sit-philidor-defense', title: 'Philidor Defense (Hold the 6th Rank)' },
  { id: 'sit-rook-4v3-convert', title: 'Convert Rook + 4v3 Pawns' },
  { id: 'sit-queen-vs-7th-pawn', title: 'Queen vs. 7th-Rank Center Pawn' },
  { id: 'sit-rook-mate-box', title: 'King & Rook Checkmate (Shrink the Box)' },
  { id: 'sit-good-knight-bad-bishop', title: 'Good Knight vs. Bad Bishop' },
  { id: 'sit-two-bishops-open', title: 'Dominate With the Bishop Pair' },
  { id: 'sit-outside-passer-conversion', title: 'King & Pawn Conversion: Distant Passed Pawn' },
  { id: 'sit-ocb-fortress', title: 'Opposite-Colored Bishops Fortress' },
  { id: 'sit-defend-exchange-down', title: 'Survive & Counterplay Down the Exchange' },
  { id: 'sit-back-rank-survival', title: 'Defuse a Back-Rank Siege' },
  { id: 'sit-iqp-attack', title: 'Attack With the Isolated Queen Pawn' },
  { id: 'sit-iqp-blockade', title: 'Blockade & Neutralize the IQP' },
  { id: 'sit-carlsbad-minority', title: 'Carlsbad Structure: Minority Attack' },
  { id: 'sit-d5-monster-outpost', title: 'Eternal Outpost Domination (d5 Hole)' },
  { id: 'sit-seventh-rank-pigs', title: 'Pigs on the 7th Rank!' },
  { id: 'sit-sicilian-storm', title: 'Opposite-Side Castling Pawn Storm' },
  { id: 'sit-greek-gift', title: 'Convert the Greek Gift Sacrifice (Bxh7+)' },
  { id: 'sit-kid-kingside-avalanche', title: 'King’s Indian Kingside Avalanche (...f5-f4)' },
  { id: 'sit-convert-exchange-messy', title: 'Practical Conversion: Up an Exchange in Chaos' },
  { id: 'sit-queen-king-mate', title: 'King & Queen Checkmate (Knight-Jump Method)' },
  { id: 'sit-two-rooks-ladder', title: 'Two-Rook Ladder Checkmate' },
  { id: 'sit-two-bishops-mate', title: 'Two-Bishop Checkmate (Drive to the Corner)' },
  { id: 'sit-wrong-bishop-draw', title: 'Wrong-Colored Rook Pawn Fortress' },
  { id: 'sit-queen-vs-rook-pawn-draw', title: 'Queen vs. 7th-Rank Rook Pawn (Stalemate Draw!)' },
];

export const PAWN_RACE_CATALOG: CatalogEntry[] = [
  { id: 'pr-reti-1921', title: 'The Réti Geometry Miracle (1921)' },
  { id: 'pr-double-jump-square', title: 'The 2nd-Rank Double-Jump Sprint' },
  { id: 'pr-breakthrough-kingside', title: 'Classic 3-vs-3 Pawn Breakthrough' },
  { id: 'pr-breakthrough-queenside', title: 'Mirrored Queenside Breakthrough' },
  { id: 'pr-key-squares-advance', title: 'King First, Pawn Second (Key Squares)' },
  { id: 'pr-direct-opposition-save', title: 'Hold the Draw With Opposition' },
  { id: 'pr-distant-opposition', title: 'Blockade & Distant Opposition' },
  { id: 'pr-shouldering-bodycheck', title: 'Shouldering the Enemy King' },
  { id: 'pr-outside-passer-decoy', title: 'The Outside Passed Pawn Decoy' },
  { id: 'pr-race-with-check', title: 'Stop the Pawn Before Racing!' },
  { id: 'pr-queen-race-tempo', title: 'The Long-Diagonal Skewer Race' },
  { id: 'pr-triangulation-classic', title: 'Classic King Triangulation' },
];

export const CONTENT_COUNTS = {
  tactics: 32,
  middlegame: 18,
  basics: 18,
};

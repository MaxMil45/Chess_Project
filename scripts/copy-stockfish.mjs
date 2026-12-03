import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const srcDir = join(root, 'node_modules', 'stockfish', 'bin');
const outDir = join(root, 'public', 'stockfish');

mkdirSync(outDir, { recursive: true });

const files = [
  'stockfish-19-lite-single.js',
  'stockfish-19-lite-single.wasm',
];

for (const file of files) {
  const from = join(srcDir, file);
  const to = join(outDir, file);
  if (!existsSync(from)) {
    throw new Error(`Missing Stockfish binary: ${from}`);
  }
  copyFileSync(from, to);
  console.log(`Copied ${file} -> public/stockfish/${file}`);
}

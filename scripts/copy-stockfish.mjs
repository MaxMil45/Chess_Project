import { copyFileSync, mkdirSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const pkgDir = join(root, 'node_modules', 'stockfish');
const srcDir = join(pkgDir, 'bin');
const { version } = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const stockfishRoot = join(root, 'public', 'stockfish');
const outDir = join(stockfishRoot, version);

mkdirSync(stockfishRoot, { recursive: true });
// Drop old flat files and older versions: the URL is versioned so caches can be immutable.
for (const entry of readdirSync(stockfishRoot)) {
  if (entry !== version) rmSync(join(stockfishRoot, entry), { recursive: true, force: true });
}
mkdirSync(outDir, { recursive: true });

const files = [
  [join(srcDir, 'stockfish-19-lite-single.js'), 'stockfish-19-lite-single.js'],
  [join(srcDir, 'stockfish-19-lite-single.wasm'), 'stockfish-19-lite-single.wasm'],
  // Served as immutable: rename (engine-boot-2.js, ...) when its content changes.
  [join(__dirname, 'engine-boot.js'), 'engine-boot-1.js'],
  [join(pkgDir, 'Copying.txt'), 'Copying.txt'],
];

for (const [from, name] of files) {
  if (!existsSync(from)) {
    throw new Error(`Missing Stockfish file: ${from}`);
  }
  copyFileSync(from, join(outDir, name));
  console.log(`Copied ${name} -> public/stockfish/${version}/${name}`);
}

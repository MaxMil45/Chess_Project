import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Also used by the Tauri desktop shell (src-tauri): dev server on a fixed port,
// production build targeting the Chromium-based WebView2 runtime.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  // Versioned engine URL: lets /stockfish/* be cached as immutable.
  const stockfishVersion: string = JSON.parse(
    readFileSync(new URL('./node_modules/stockfish/package.json', import.meta.url), 'utf8')
  ).version;

  return {
    // Set VITE_BASE_PATH only when hosting below a URL prefix; Vercel's root is '/'.
    base: env.VITE_BASE_PATH || '/',
    define: { __STOCKFISH_VERSION__: JSON.stringify(stockfishVersion) },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'offline-training',
        apply: 'build',
        // Give the worker this build's hashed data and view dependencies without preloading them on Home.
        transformIndexHtml(_, { bundle }) {
          if (!bundle) return;
          const files = new Set<string>();
          function include(file: string) {
            if (files.has(file)) return;
            files.add(file);
            const item = bundle?.[file];
            if (item?.type === 'chunk') item.imports.forEach(include);
          }
          // Same screens as TAB_VIEWS, plus the photo scanner, which works offline. Leave the engine and other lazy tools on demand.
          const tabs = /^(SessionPlay|TrainingHub|TacticsHub|OpeningsHub|GameReviewView|StatsView|PlaygroundView|ArcadeView|SettingsView|PhotoScanModal)$/;
          for (const [file, item] of Object.entries(bundle)) {
            if (/^assets\/(openingTree|puzzleBank)-.*\.json$/.test(file) ||
                (item.type === 'chunk' && tabs.test(item.name))) include(file);
          }
          return [{ tag: 'meta', attrs: { name: 'offline-training', content: [...files].join(' ') } }];
        },
      },
    ],
    clearScreen: false,
    server: {
      port: 5173,
      strictPort: true,
      watch: { ignored: ['**/src-tauri/**'] },
    },
    build: {
      target: 'es2022',
      cssCodeSplit: true,
      reportCompressedSize: false,
      rolldownOptions: {
        output: {
          // Long-lived library chunks that change rarely, so browsers keep them cached across deploys.
          // Anything not listed (e.g. Supabase) stays in the lazy chunk that imports it.
          codeSplitting: {
            groups: [
              { name: 'chess', test: /node_modules[\/](chess\.js|@lichess-org[\/]chessground)[\/]/, priority: 2 },
              {
                name: 'vendor',
                test: /node_modules[\/](react|react-dom|scheduler|zustand|dexie|lucide-react)[\/]/,
                priority: 1,
              },
            ],
          },
        },
      },
    },
  };
});

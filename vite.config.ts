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
    plugins: [react(), tailwindcss()],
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

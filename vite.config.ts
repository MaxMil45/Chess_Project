import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Also used by the Tauri desktop shell (src-tauri): dev server on a fixed port,
// production build targeting the Chromium-based WebView2 runtime.
export default defineConfig({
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
    rollupOptions: {
      output: {
        manualChunks: {
          chess: ['chess.js', 'chessground'],
          vendor: ['react', 'react-dom', 'zustand', 'dexie', 'lucide-react'],
        },
      },
    },
  },
});

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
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

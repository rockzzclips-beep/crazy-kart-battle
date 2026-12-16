import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const shared = fileURLToPath(new URL('../shared', import.meta.url));

export default defineConfig({
  base: './',
  resolve: {
    // "@shared/protocol" = the messages file used by both the game and the server
    alias: { '@shared': shared },
  },
  server: {
    fs: { allow: ['..'] },     // lets the dev server read the ../shared folder
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
});

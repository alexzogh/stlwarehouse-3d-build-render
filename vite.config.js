import { defineConfig } from 'vite';

// Tauri expects a fixed dev port and relative base for the custom protocol.
export default defineConfig({
  base: './',
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    target: 'esnext',
    assetsInlineLimit: 0,
  },
});
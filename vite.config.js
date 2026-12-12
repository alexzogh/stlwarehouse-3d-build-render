import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Tauri expects a fixed dev port and relative base for the custom protocol.
export default defineConfig({
  base: './',
  // Resolve all consumers (including addons) to one modular Three.js instance.
  resolve: { alias: [{ find: /^three$/, replacement: fileURLToPath(new URL('./node_modules/three/src/Three.js', import.meta.url)) }] },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    target: 'esnext',
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three-renderer', test: /three[\\/]src[\\/]renderers[\\/]/, priority: 5 },
            { name: 'three-core', test: /three[\\/]src[\\/]/, priority: 4 },
            { name: 'three-addons', test: /three[\\/]examples[\\/]/, priority: 3 },
            { name: 'geometry-libs', test: /node_modules/, priority: 2 },
          ],
        },
      },
    },
  },
});
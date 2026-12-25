import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import { fileURLToPath } from 'node:url';
import manifest from './manifest.config.ts';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  plugins: [react(), crx({ manifest })],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Web Store review reads the shipped bundle; keep it debuggable.
    sourcemap: true,
    target: 'chrome120',
  },
  server: {
    port: 5174,
    strictPort: true,
    // crxjs needs a stable HMR port for extension pages.
    hmr: { port: 5175 },
  },
});

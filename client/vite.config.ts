import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

// Dev: the browser talks to Vite (5173), Vite proxies API and WebSocket to the
// game server (8080). The server's PUBLIC_URL must then be http://localhost:5173.
export default defineConfig({
  plugins: [svelte()],
  server: {
    proxy: {
      '/api': 'http://localhost:8080',
      '/ws': { target: 'ws://localhost:8080', ws: true },
    },
  },
  build: {
    target: 'chrome120',
    chunkSizeWarningLimit: 800,
  },
});

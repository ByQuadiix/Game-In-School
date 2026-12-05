import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

// Dev: Vite on 5174 proxies the admin API (8081). ADMIN_PUBLIC_URL=http://localhost:5174.
export default defineConfig({
  plugins: [svelte()],
  server: { proxy: { '/api': 'http://localhost:8081' } },
  build: { target: 'chrome120' },
});

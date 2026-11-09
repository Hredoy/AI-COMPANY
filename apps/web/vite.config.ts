/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:15080',
      // office-state service (WebSocket + HTTP snapshot); loopback only
      '/ws/office': { target: 'ws://127.0.0.1:15103', ws: true, rewrite: () => '/' },
      '/office-state': { target: 'http://127.0.0.1:15103', rewrite: (p) => p.replace(/^\/office-state/, '') },
    },
  },
  test: { environment: 'jsdom', globals: true, setupFiles: ['./src/test/setup.ts'] },
});

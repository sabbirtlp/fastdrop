import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': {
        target: 'http://localhost:47821',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://localhost:47821',
        ws: true,
      },
    },
  },
});


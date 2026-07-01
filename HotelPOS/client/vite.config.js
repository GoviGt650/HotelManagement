import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: '127.0.0.1',
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:3001',
      '/socket.io': { target: 'http://localhost:3001', ws: true },
      // More specific paths first (avoid /stockroom catching /stockroom-api)
      '/stockroom-api': {
        target: 'http://localhost:3002',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/stockroom-api/, '/api'),
      },
      '/stockroom': {
        target: 'http://127.0.0.1:5175',
        changeOrigin: true,
        ws: true,
      },
    },
  },
});

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const base = process.env.VITE_BASE_PATH || '/';
const gatewayOrigin = process.env.VITE_GATEWAY_ORIGIN;
const devPort = Number(process.env.VITE_DEV_PORT) || 5174;

export default defineConfig({
  base,
  plugins: [react()],
  server: {
    port: devPort,
    host: '127.0.0.1',
    strictPort: true,
    origin: gatewayOrigin,
    hmr: gatewayOrigin
      ? { clientPort: 5173, path: `${base.replace(/\/$/, '')}/` }
      : undefined,
    proxy: gatewayOrigin
      ? undefined
      : {
          '/api': {
            target: 'http://localhost:3002',
            changeOrigin: true,
          },
          '/socket.io': {
            target: 'http://localhost:3002',
            changeOrigin: true,
            ws: true,
          },
        },
  },
});

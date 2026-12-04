import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';
import type { ProxyOptions } from 'vite';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Reads frontend/.env, .env.local, .env.[mode] (see .env.example).
  const env = loadEnv(mode, '.', 'VITE_');
  const apiTarget = env.VITE_API_PROXY_TARGET || 'http://localhost:8080';
  const secure = mode === 'https';
  // Generated locally; private keys never belong in public/ or VITE_* variables.
  const https = secure ? {
    key: readFileSync(new URL('./.certs/server-key.pem', import.meta.url)),
    cert: readFileSync(new URL('./.certs/server.pem', import.meta.url)),
  } : undefined;
  const proxy: Record<string, ProxyOptions> = {
    '/api': {
      target: apiTarget,
      // Preserve Host for the API's same-origin CSRF check. TLS terminates here,
      // so explicitly forward its scheme, including for direct LAN HTTPS access.
      configure(proxyServer) {
        proxyServer.on('proxyReq', (request) => {
          request.setHeader('X-Forwarded-Proto', secure ? 'https' : 'http');
        });
      },
    },
  };

  return {
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      https,
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.certs/**'] },
      // Forward /api/* to the Go server so the browser only talks to one origin.
      // Keep the Host header (no changeOrigin): the API blocks a POST whose
      // Origin differs from the Host it was sent to.
      proxy,
    },
    preview: { port: 4173, strictPort: true, https, proxy },
    test: {
      include: ['src/**/*.test.{ts,tsx}'],
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
    },
  };
});

import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import type { ProxyOptions } from 'vite';

// The dev server only serves the UI and forwards the API to the running Verigraph server
// (`npm start` or `npm run dev:server`). Nothing under server/ is imported here, so editing
// the server never restarts Vite.
function serverUrl(): string | undefined {
  const dataDir = process.env.VERIGRAPH_DATA_DIR?.trim() || path.join(os.homedir(), '.verigraph');
  try {
    return (JSON.parse(readFileSync(path.join(dataDir, 'server.json'), 'utf8')) as { url?: string }).url;
  } catch {
    return undefined;
  }
}

// The proxy reaches the server from loopback, so it names a client on another machine, which the
// server then does not take for this one. Vite's xfwd would mark local clients too.
function proxyTo(target: string): ProxyOptions {
  return {
    target,
    configure: (proxy) =>
      proxy.on('proxyReq', (proxyReq, req) => {
        const address = req.socket.remoteAddress?.replace(/^::ffff:/, '') ?? '';
        if (address !== '::1' && !address.startsWith('127.')) proxyReq.setHeader('X-Forwarded-For', address);
      }),
  };
}

export default defineConfig(({ command }) => {
  const devServer = command === 'serve' && !process.env.VITEST;
  const target = devServer ? serverUrl() : undefined;
  if (devServer && !target) {
    console.warn('[verigraph] no server.json found: start the server (`npm start` or `npm run dev:server`), then restart Vite.');
  }
  return {
    plugins: [react()],
    server: target ? { proxy: { '/api': proxyTo(target), '/mcp': proxyTo(target) } } : {},
    build: {
      // The lazily loaded elkjs chunk is ~1.4 MB on its own; the app chunk stays small.
      chunkSizeWarningLimit: 1600,
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
    },
  };
});

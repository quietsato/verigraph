import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { verigraphSsePlugin } from './server/sseVitePlugin.ts';

export default defineConfig({
  // Vitest starts a Vite dev server too. Without this guard it would mount the
  // real runtime, which loads ~/.verigraph/state.json and saves it on exit.
  plugins: [react(), ...(process.env.VITEST ? [] : [verigraphSsePlugin()])],
  build: {
    // The lazily loaded elkjs chunk is ~1.4 MB on its own; the app chunk stays small.
    chunkSizeWarningLimit: 1600,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
  },
});

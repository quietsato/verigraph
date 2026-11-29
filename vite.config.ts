import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { verigraphSsePlugin } from './server/sseVitePlugin';

export default defineConfig({
  plugins: [react(), verigraphSsePlugin()],
  build: {
    // The lazily loaded elkjs chunk is ~1.4 MB on its own; the app chunk stays small.
    chunkSizeWarningLimit: 1600,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
  },
});

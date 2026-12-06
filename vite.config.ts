import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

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

// The same `git describe` the server reports, so the page can tell it was built from other code.
function gitVersion(): string | undefined {
  try {
    return execFileSync('git', ['describe', '--always', '--dirty'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

export default defineConfig(({ command }) => {
  const devServer = command === 'serve' && !process.env.VITEST;
  const target = devServer ? serverUrl() : undefined;
  if (devServer && !target) {
    console.warn('[verigraph] no server.json found: start the server (`npm start` or `npm run dev:server`), then restart Vite.');
  }
  return {
    plugins: [react()],
    // Only a build has a fixed version; the dev server reloads its modules as the code changes.
    define: command === 'build' ? { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(gitVersion() ?? '') } : {},
    server: target ? { proxy: { '/api': target, '/mcp': target } } : {},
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

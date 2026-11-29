import type { Plugin, PreviewServer, ViteDevServer } from 'vite';
import { createScenarioServer, type ScenarioServerOptions } from './scenarioServer';

/**
 * Mounts the localhost SSE stream and scenario playback API on both
 * `vite` (dev) and `vite preview`. Each server gets its own runtime, which
 * is disposed when that server closes.
 *
 * Only `vite.config.ts` imports this module, so nothing under `server/`
 * ends up in the browser bundle.
 */

export type VerigraphSsePluginOptions = Omit<ScenarioServerOptions, 'controller' | 'log'>;

function mount(server: ViteDevServer | PreviewServer, options: VerigraphSsePluginOptions, label: string): void {
  const runtime = createScenarioServer({
    ...options,
    log: (message) => server.config.logger.error(`[verigraph-sse] ${message}`),
  });
  // Registered directly (not via a returned hook) so it runs before Vite's
  // own middlewares, e.g. the SPA fallback.
  server.middlewares.use(runtime.middleware);
  server.httpServer?.once('close', () => runtime.dispose());
  server.config.logger.info(`[verigraph-sse] ${label}: SSE stream at /api/events, playback API at /api/scenario/*, graph API at /api/graph/*, MCP at /mcp`, {
    timestamp: true,
  });
}

export function verigraphSsePlugin(options: VerigraphSsePluginOptions = {}): Plugin {
  return {
    name: 'verigraph-sse',
    configureServer(server) {
      mount(server, options, 'dev');
    },
    configurePreviewServer(server) {
      mount(server, options, 'preview');
    },
  };
}

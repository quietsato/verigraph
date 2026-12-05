import path from 'node:path';
import type { Plugin, PreviewServer, ViteDevServer } from 'vite';
import { FileAssetStore } from './assetStore.ts';
import { FileWorkspacePersistence, resolveDataDir } from './persistence.ts';
import { createScenarioServer, type ScenarioServerOptions } from './scenarioServer.ts';

/**
 * Mounts the localhost workspace runtime (SSE streams, scenario playback,
 * graph and workspace REST APIs, MCP) on both `vite` (dev) and
 * `vite preview`. Each server gets its own runtime, which is disposed when
 * that server closes.
 *
 * State persists to `$VERIGRAPH_DATA_DIR/state.json`, or
 * `~/.verigraph/state.json` by default. Uploaded images go to the `assets/`
 * directory next to it.
 *
 * Only `vite.config.ts` imports this module, so nothing under `server/`
 * ends up in the browser bundle.
 */

export type VerigraphSsePluginOptions = Omit<ScenarioServerOptions, 'registry' | 'log'>;

function mount(server: ViteDevServer | PreviewServer, options: VerigraphSsePluginOptions, label: string): void {
  const logError = (message: string) => server.config.logger.error(`[verigraph-sse] ${message}`);
  const persistence = options.persistence ?? new FileWorkspacePersistence({ log: logError });
  const assets = options.assets ?? new FileAssetStore({ dir: path.join(resolveDataDir(), 'assets') });
  const runtime = createScenarioServer({ ...options, persistence, assets, log: logError });

  // A debounced save may still be pending when the process exits (e.g. Ctrl-C).
  const saveOnExit = () => {
    try {
      persistence.saveSync(runtime.registry.toPersistedState());
    } catch (error) {
      logError(`could not save workspace on exit: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  process.once('exit', saveOnExit);

  // Registered directly (not via a returned hook) so it runs before Vite's
  // own middlewares, e.g. the SPA fallback.
  server.middlewares.use(runtime.middleware);
  server.httpServer?.once('close', () => {
    process.off('exit', saveOnExit);
    void runtime.dispose();
  });
  const where = persistence instanceof FileWorkspacePersistence ? persistence.filePath : 'memory';
  server.config.logger.info(
    `[verigraph-sse] ${label}: workspace state in ${where}; SSE at /api/events and /api/projects/:pid/investigations/:iid/events, ` +
      `workspace stream at /api/workspaces/events, graph API at /api/graph/*, images at /api/assets (${assets instanceof FileAssetStore ? assets.dir : 'memory'}), MCP at /mcp`,
    { timestamp: true },
  );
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

import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Plugin, PreviewServer, ViteDevServer } from 'vite';
import { findRecordedServer, serverFilePath } from '../scripts/serverLocator.mjs';
import { FileAssetStore } from './assetStore';
import { FileWorkspacePersistence, resolveDataDir } from './persistence';
import { createScenarioServer, type ScenarioServerOptions } from './scenarioServer';
import { removeServerFile, serverUrl, writeServerFile } from './serverFile';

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
 * Once listening, the server records its URL in `server.json` next to the
 * state (see `serverFile.ts`). A second server on the same data directory
 * refuses to start instead of overwriting the first one's state.
 *
 * Only `vite.config.ts` imports this module, so nothing under `server/`
 * ends up in the browser bundle.
 */

export type VerigraphSsePluginOptions = Omit<ScenarioServerOptions, 'registry' | 'log'>;

async function mount(server: ViteDevServer | PreviewServer, options: VerigraphSsePluginOptions, label: string): Promise<void> {
  const logError = (message: string) => server.config.logger.error(`[verigraph-sse] ${message}`);
  const running = await findRecordedServer();
  if (running) {
    throw new Error(
      `[verigraph-sse] another Verigraph server (pid ${running.pid}) is already running at ${running.url} ` +
        `with the data directory ${resolveDataDir()}. Use that one, stop it, or set VERIGRAPH_DATA_DIR to another directory.`,
    );
  }
  const instanceId = randomUUID();
  const serverFile = serverFilePath();
  const recordUrl = () => {
    const address = server.httpServer?.address();
    if (!address || typeof address === 'string') return;
    const url = serverUrl(address as AddressInfo);
    writeServerFile(serverFile, { url, pid: process.pid, instanceId, startedAt: new Date().toISOString() });
    server.config.logger.info(`[verigraph-sse] ${label}: listening at ${url} (recorded in ${serverFile})`, { timestamp: true });
  };
  if (server.httpServer?.listening) recordUrl();
  else server.httpServer?.once('listening', recordUrl);
  const forgetUrl = () => removeServerFile(serverFile, instanceId);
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
  process.once('exit', forgetUrl);

  // Lets clients tell this server from a leftover server.json or another process on the same port.
  server.middlewares.use('/api/instance', (_req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ instanceId }));
  });
  // Registered directly (not via a returned hook) so it runs before Vite's
  // own middlewares, e.g. the SPA fallback.
  server.middlewares.use(runtime.middleware);
  server.httpServer?.once('close', () => {
    process.off('exit', saveOnExit);
    process.off('exit', forgetUrl);
    forgetUrl();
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
      return mount(server, options, 'dev');
    },
    configurePreviewServer(server) {
      return mount(server, options, 'preview');
    },
  };
}

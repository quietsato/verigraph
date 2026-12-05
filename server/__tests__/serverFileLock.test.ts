import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readServerFile, serverFilePath } from '../../scripts/serverLocator.mjs';
import { verigraphSsePlugin } from '../sseVitePlugin';

// The plugin reads VERIGRAPH_DATA_DIR from the process environment, so point it
// at a temporary directory for every case and restore it afterwards. Nothing
// here may touch ~/.verigraph (see #9).
let dataDir: string;
let previous: string | undefined;
const servers: ViteDevServer[] = [];

beforeEach(() => {
  previous = process.env.VERIGRAPH_DATA_DIR;
  dataDir = mkdtempSync(path.join(tmpdir(), 'verigraph-lock-'));
  process.env.VERIGRAPH_DATA_DIR = dataDir;
});

afterEach(async () => {
  while (servers.length > 0) await servers.pop()!.close();
  if (previous === undefined) delete process.env.VERIGRAPH_DATA_DIR;
  else process.env.VERIGRAPH_DATA_DIR = previous;
  rmSync(dataDir, { recursive: true, force: true });
});

async function startVerigraph(): Promise<ViteDevServer> {
  const server = await createServer({
    configFile: false,
    logLevel: 'silent',
    plugins: [verigraphSsePlugin()],
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
  });
  servers.push(server);
  await server.listen();
  return server;
}

describe('server.json lifecycle', () => {
  it('records the listening URL, answers /api/instance, and refuses a second server on the same data directory', async () => {
    await startVerigraph();
    const recorded = readServerFile(serverFilePath());
    expect(recorded).toMatchObject({ pid: process.pid, url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/) });

    const res = await fetch(`${recorded!.url}/api/instance`);
    expect(await res.json()).toEqual({ instanceId: recorded!.instanceId });

    await expect(startVerigraph()).rejects.toThrow(/another Verigraph server/);
    // The refused server must not have replaced the first one's record.
    expect(readServerFile(serverFilePath())).toEqual(recorded);
  });

  it('removes its own server.json when it closes', async () => {
    const server = await startVerigraph();
    expect(readServerFile(serverFilePath())).not.toBeNull();
    servers.splice(servers.indexOf(server), 1);
    await server.close();
    expect(readServerFile(serverFilePath())).toBeNull();
  });
});

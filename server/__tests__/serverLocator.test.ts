import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_URLS, findRecordedServer, locateServer, readServerFile, serverFilePath } from '../../scripts/serverLocator.mjs';
import { removeServerFile, serverUrl, writeServerFile } from '../serverFile';

// Every case uses its own data directory, so nothing here reads or writes ~/.verigraph.
const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function tempDataDir(): NodeJS.ProcessEnv {
  const dir = mkdtempSync(path.join(tmpdir(), 'verigraph-locator-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return { VERIGRAPH_DATA_DIR: dir };
}

/** A stand-in Verigraph that only answers `/api/instance`. */
async function fakeServer(instanceId: string): Promise<string> {
  const server: Server = createServer((req, res) => {
    if (req.url === '/api/instance') res.end(JSON.stringify({ instanceId }));
    else res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A pid that is certainly not running. */
const DEAD_PID = 2 ** 31 - 1;

describe('locateServer', () => {
  it('prefers --url and VERIGRAPH_URL over everything else', async () => {
    const env = { ...tempDataDir(), VERIGRAPH_URL: 'http://example.test:1234/' };
    expect(await locateServer({ env })).toEqual(['http://example.test:1234']);
    expect(await locateServer({ env, explicitUrl: 'http://flag.test:1' })).toEqual(['http://flag.test:1']);
  });

  it('falls back to the default port without server.json', async () => {
    expect(await locateServer({ env: tempDataDir() })).toEqual(DEFAULT_URLS);
  });

  it('follows server.json when its pid is alive and the instance matches', async () => {
    const env = tempDataDir();
    const url = await fakeServer('inst-1');
    writeServerFile(serverFilePath(env), { url, pid: process.pid, instanceId: 'inst-1' });
    expect(await locateServer({ env })).toEqual([url]);
    expect(await findRecordedServer(env)).toMatchObject({ url, instanceId: 'inst-1' });
  });

  it('ignores a leftover file whose process is gone', async () => {
    const env = tempDataDir();
    const url = await fakeServer('inst-1');
    writeServerFile(serverFilePath(env), { url, pid: DEAD_PID, instanceId: 'inst-1' });
    expect(await locateServer({ env })).toEqual(DEFAULT_URLS);
  });

  it('ignores a file when another server answers on that port', async () => {
    const env = tempDataDir();
    const url = await fakeServer('someone-else');
    writeServerFile(serverFilePath(env), { url, pid: process.pid, instanceId: 'inst-1' });
    expect(await locateServer({ env })).toEqual(DEFAULT_URLS);
  });

  it('ignores a malformed file', async () => {
    const env = tempDataDir();
    writeFileSync(serverFilePath(env), '{ not json');
    expect(readServerFile(serverFilePath(env))).toBeNull();
    expect(await locateServer({ env })).toEqual(DEFAULT_URLS);
  });
});

describe('server.json', () => {
  it('is written for the owner only and removed only by its own instance', () => {
    const file = serverFilePath(tempDataDir());
    writeServerFile(file, { url: 'http://[::1]:5173', pid: process.pid, instanceId: 'mine' });
    expect(statSync(file).mode & 0o777).toBe(0o600);

    removeServerFile(file, 'someone-else');
    expect(readServerFile(file)).toMatchObject({ instanceId: 'mine' });
    removeServerFile(file, 'mine');
    expect(readServerFile(file)).toBeNull();
  });

  it('records the address the server actually listens on', () => {
    expect(serverUrl({ address: '::1', family: 'IPv6', port: 5174 })).toBe('http://[::1]:5174');
    expect(serverUrl({ address: '127.0.0.1', family: 'IPv4', port: 5173 })).toBe('http://127.0.0.1:5173');
    expect(serverUrl({ address: '::', family: 'IPv6', port: 8080 })).toBe('http://localhost:8080');
  });
});

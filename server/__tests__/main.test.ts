import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const MAIN = fileURLToPath(new URL('../main.ts', import.meta.url));

let dataDir = '';
const children: ChildProcess[] = [];

afterEach(() => {
  for (const child of children.splice(0)) child.kill('SIGKILL');
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

/** Starts server/main.ts in `dataDir`; resolves with its exit code once it exits. */
function start(env: Record<string, string> = {}, nodeArgs: string[] = []) {
  const child = spawn(process.execPath, [...nodeArgs, MAIN], {
    env: { ...process.env, VERIGRAPH_DATA_DIR: dataDir, VERIGRAPH_PORT: '', ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  children.push(child);
  let stderr = '';
  child.stderr.on('data', (chunk) => (stderr += chunk));
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  const listening = new Promise<string>((resolve, reject) => {
    child.stderr.on('data', () => {
      const match = /listening on (\S+)/.exec(stderr);
      if (match) resolve(match[1]!);
    });
    void exited.then(() => reject(new Error(`exited: ${stderr}`)));
  });
  listening.catch(() => {}); // A server expected to exit never listens.
  return { child, exited, listening, stderr: () => stderr };
}

const serverFile = () => JSON.parse(readFileSync(path.join(dataDir, 'server.json'), 'utf8')) as { url: string; pid: number };

function get(url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get(url, { headers }, (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      })
      .on('error', reject);
  });
}

describe('server/main.ts', () => {
  it('runs one server per data dir and tells clients where it is', async () => {
    dataDir = mkdtempSync(path.join(os.tmpdir(), 'verigraph-main-'));
    const first = start();
    const url = await first.listening;
    expect(serverFile()).toEqual({ url, pid: first.child.pid });
    expect((await get(`${url}/api/projects`)).status).toBe(200);

    const second = start();
    expect(await second.exited).toBe(1);
    expect(second.stderr()).toContain(url);
    expect(serverFile().pid).toBe(first.child.pid);
  });

  it('keeps the lock after a garbage collection', async () => {
    dataDir = mkdtempSync(path.join(os.tmpdir(), 'verigraph-main-'));
    // Collect garbage right after startup, as a busy server eventually would.
    const gcSoon = 'data:text/javascript,setTimeout(() => { globalThis.gc(); globalThis.gc(); }, 200)';
    const first = start({}, ['--expose-gc', '--import', gcSoon]);
    const url = await first.listening;
    await new Promise((resolve) => setTimeout(resolve, 500));

    const second = start();
    expect(await second.exited).toBe(1);
    expect(second.stderr()).toContain(url);
  });

  it('rejects a Host that is not this machine (DNS rebinding)', async () => {
    dataDir = mkdtempSync(path.join(os.tmpdir(), 'verigraph-main-'));
    const url = await start().listening;
    expect((await get(`${url}/api/projects`, { Host: 'evil.example' })).status).toBe(403);
    expect((await get(`${url}/api/projects`, { Host: 'localhost' })).status).toBe(200);
  });

  it('starts again on the same port right after a crash, and saves on SIGTERM', async () => {
    dataDir = mkdtempSync(path.join(os.tmpdir(), 'verigraph-main-'));
    const crashed = start();
    const url = await crashed.listening;
    crashed.child.kill('SIGKILL');
    await crashed.exited;

    const next = start();
    expect(await next.listening).toBe(url);
    const created = await new Promise<number>((resolve, reject) => {
      const req = http.request(`${url}/api/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end(JSON.stringify({ name: 'Saved on exit', id: 'saved-on-exit' }));
    });
    expect(created).toBe(201);
    next.child.kill('SIGTERM');
    expect(await next.exited).toBe(0);
    expect(readFileSync(path.join(dataDir, 'state.json'), 'utf8')).toContain('saved-on-exit');
  });
});

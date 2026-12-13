import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const MAIN = fileURLToPath(new URL('../main.ts', import.meta.url));
const SCRIPTS = fileURLToPath(new URL('../../scripts/', import.meta.url));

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
  it('retains decisions and the evidence available before a restart', async () => {
    dataDir = mkdtempSync(path.join(os.tmpdir(), 'verigraph-decisions-'));
    const first = start({ VERIGRAPH_PRESET_EXTRACT_HOURS: '0' });
    const url = await first.listening;
    const base = '/api/projects/demo/investigations/decision-test';
    async function write(route: string, body: object) {
      const response = await fetch(url + route, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url, 'X-Verigraph-Actor': 'recorder' },
        body: JSON.stringify(body),
      });
      expect(response.ok, await response.text()).toBe(true);
    }
    await write('/api/projects/demo/investigations', { id: 'decision-test', title: 'Test' });
    await write(base + '/graph/conclusions', { title: 'Limited evidence' });
    await write(base + '/graph/decisions', {
      title: 'Wait', summary: 'Gather evidence', decider: 'human', priority: 'accuracy',
      tradeoff: 'delay', links: [{ fromNodeId: 'C1' }],
    });
    const comparison = {
      phase: 'review', question: 'When to publish?', criteria: ['Confidence'],
      options: [
        { id: 'wait', title: 'Wait', summary: 'Delay publication by a week', previewUrl: 'https://example.org/wait', status: 'recommended', reason: 'Small sample',
          assessments: [{ criterion: 'Confidence', text: 'Collect one more sample', basis: ['C1'] }] },
        { id: 'now', title: 'Now', status: 'considering', reason: 'Urgent', assessments: [] },
      ],
    };
    await write(base + '/graph/decisions', { title: comparison.question,
      summary: 'Small sample', priority: 'accuracy', links: [{ fromNodeId: 'C1' }], comparison });
    await write(base + '/graph/decisions', {
      title: 'Wait for data', summary: 'Avoid misleading readers', decider: 'human', priority: 'accuracy',
      tradeoff: 'delay', links: [{ fromNodeId: 'C1' }], replaces: 'D2',
      comparison: { ...comparison, phase: 'decided', options: comparison.options.map((o, i) => ({
        ...o, status: i ? 'rejected' : 'selected',
      })) },
    });
    first.child.kill('SIGTERM');
    await first.exited;
    const second = start({ VERIGRAPH_PRESET_EXTRACT_HOURS: '0' });
    const restarted = await second.listening;
    const graph = JSON.parse((await get(restarted + base + '/graph')).body).graph;
    expect(graph.nodes.D1).toMatchObject({ decider: 'human', createdBy: { label: 'recorder' },
      basis: [{ id: 'C1', title: 'Limited evidence' }] });
    expect(graph.nodes.D2.comparison).toEqual(comparison);
    expect(graph.nodes.D2).not.toHaveProperty('decider');
    expect(graph.nodes.D3).toMatchObject({ replaces: 'D2', decider: 'human', comparison: {
      phase: 'decided', options: [{ id: 'wait', status: 'selected' }, { id: 'now', status: 'rejected' }],
    } });
    const { events } = JSON.parse((await get(restarted + base + '/history')).body);
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({
      type: 'node_added', payload: expect.objectContaining({ node: expect.objectContaining({ id: 'D1' }) }),
    })]));
    second.child.kill('SIGTERM');
    await second.exited;
  });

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

  it('lets the CLI and the MCP bridge find the server through server.json, and follow it to a new port', async () => {
    dataDir = mkdtempSync(path.join(os.tmpdir(), 'verigraph-main-'));
    const env = { ...process.env, VERIGRAPH_DATA_DIR: dataDir, VERIGRAPH_URL: '' };
    const cli = (args: string[]) =>
      new Promise<{ code: number | null; stderr: string }>((resolve) => {
        const child = spawn(process.execPath, [`${SCRIPTS}verigraph-cli.mjs`, ...args], { env, stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (chunk) => (stderr += chunk));
        child.on('close', (code) => resolve({ code, stderr }));
      });

    const notRunning = await cli(['projects']);
    expect(notRunning.code).toBe(2);
    expect(notRunning.stderr).toContain('Verigraph is not running');

    const first = start();
    await first.listening;
    expect((await cli(['projects'])).code).toBe(0);

    const bridge = spawn(process.execPath, [`${SCRIPTS}verigraph-mcp.mjs`], { env, stdio: ['pipe', 'pipe', 'ignore'] });
    children.push(bridge);
    const replies: { id: number; result?: unknown }[] = [];
    let buffer = '';
    bridge.stdout.on('data', (chunk) => {
      buffer += chunk;
      for (let i; (i = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(i + 1)) replies.push(JSON.parse(buffer.slice(0, i)));
    });
    const ask = async (message: { id?: number; method: string; params?: object }) => {
      bridge.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
      if (message.id === undefined) return;
      await expect.poll(() => replies.find((r) => r.id === message.id), { timeout: 5000 }).toBeTruthy();
      return replies.find((r) => r.id === message.id)!;
    };
    const init = { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } };
    expect((await ask({ id: 1, method: 'initialize', params: init }))!.result).toBeTruthy();
    await ask({ method: 'notifications/initialized' });

    first.child.kill('SIGTERM');
    await first.exited;
    const port = await new Promise<number>((resolve) => {
      const probe = net.createServer().listen(0, '127.0.0.1', () => {
        const { port: free } = probe.address() as net.AddressInfo;
        probe.close(() => resolve(free));
      });
    });
    const moved = await start({ VERIGRAPH_PORT: String(port) }).listening;
    expect(moved).toBe(`http://127.0.0.1:${port}`);
    expect((await ask({ id: 2, method: 'tools/list' }))!.result).toMatchObject({ tools: expect.any(Array) });
  });
});

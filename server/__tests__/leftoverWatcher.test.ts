import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { LeftoverTree, WorkspaceSnapshot } from '../../src/domain/workspace.ts';
import type { Summary } from '../../scripts/processUsage.mjs';
import { LEFTOVERS_SEEN_API_PATH, LEFTOVERS_STOP_API_PATH, WORKSPACE_API_PATHS } from '../../src/sse/protocol.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { listen } from './sseTestClient.ts';
import { expect, it, vi } from 'vitest';
import { commandOf, createLeftoverWatcher, describeTrees, leftoversOf, stopLeftoversIn } from '../leftoverWatcher.ts';
import { computeKpis } from '../kpis.ts';
import type { Line } from '../answerDrafter.ts';
import { MemoryEventLog } from '../eventLog.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';

const row = (pid: number, ppid: number, args: string) => ({ pid, ppid, rssKb: 1024, cpu: 0, args });

it('lists trees whose parent exited and leaves out the one this server runs in', () => {
  const rows = [
    row(10, 1, 'node server/main.ts'),
    row(11, 10, 'node verigraph-server'),
    row(20, 1, 'node /app/node_modules/.bin/vite --port 5173 --token=abc'),
    row(21, 20, 'esbuild --service'),
  ];
  const trees = leftoversOf(rows, 11);
  expect(trees.map((t) => t.pid)).toEqual([20]);
  expect(trees[0]).toEqual({ pid: 20, args: 'node /app/node_modules/.bin/vite', count: 2, rssKb: 2048 });
});

it('drops options and the word after each, and keeps paths', () => {
  expect(commandOf('node --watch server/main.ts --token abc/def --key=x')).toBe('node');
  expect(commandOf('node server/main.ts --token abc/def')).toBe('node server/main.ts');
  expect(commandOf('npm exec pnpm@9 dev')).toBe('npm exec dev');
  expect(commandOf('node tool.js a1B2c3D4e5 https://u:p@example.local/x')).toBe('node');
});

it('reads once a minute only between start and stop, and drops a read that finishes after stop', async () => {
  vi.useFakeTimers();
  const read = vi.fn(async () => ' 20 1 1024 0.0 node /app/node_modules/.bin/vite\n');
  const onTrees = vi.fn();
  const watcher = createLeftoverWatcher({ onTrees, read, describe: async () => new Map(), selfPid: 99, intervalMs: 60_000 });
  watcher.start();
  watcher.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(1);
  expect(onTrees).toHaveBeenLastCalledWith([expect.objectContaining({ pid: 20 })], expect.objectContaining({ agents: expect.any(Array), kinds: expect.any(Array) }));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(read).toHaveBeenCalledTimes(2);
  watcher.stop();
  watcher.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(2);
  watcher.stop();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(read).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
});

it('names the working directory and marks it deleted when it is in the Trash or gone', async () => {
  const trees = [20, 30, 40].map((pid) => ({ pid, args: 'vite', count: 1, rssKb: 1024 }));
  const info = new Map([
    [20, { startedAt: 1000, cwd: '/home/a/.Trash/wt-old' }],
    [30, { startedAt: 2000, cwd: '/home/a/wt-gone' }],
    [40, { startedAt: 3000, cwd: '/home/a/wt-live' }],
  ]);
  const described = await describeTrees(trees, async () => info, (p) => p === '/home/a/wt-live');
  expect(described.map(({ pid, dir, deleted, startedAt }) => ({ pid, dir, deleted, startedAt }))).toEqual([
    { pid: 20, dir: 'wt-old', deleted: true, startedAt: 1000 },
    { pid: 30, dir: 'wt-gone', deleted: true, startedAt: 2000 },
    { pid: 40, dir: 'wt-live', deleted: false, startedAt: 3000 },
  ]);
});

it('stops a whole tree, children first, only while its root still has the start time the user saw', async () => {
  const ps = ' 20 1 1024 0.0 node /app/node_modules/.bin/vite\n 21 20 1024 0.0 esbuild --service\n 30 1 1024 0.0 node server/main.ts\n';
  const signal = vi.fn();
  const watcher = createLeftoverWatcher({
    onTrees: () => {},
    read: async () => ps,
    describe: async () => new Map([[20, { startedAt: 1000 }], [30, { startedAt: 5000 }]]),
    signal,
    selfPid: 99,
  });
  // PID 30 now belongs to a process started later than the one the list showed.
  expect(await watcher.kill([{ pid: 20, startedAt: 1000 }, { pid: 30, startedAt: 2000 }, { pid: 40, startedAt: 1000 }])).toBe(1);
  expect(signal.mock.calls.map(([pid]) => pid)).toEqual([21, 20]);
});

it('does not stop a tree that holds an agent or this server', async () => {
  const ps = ' 10 1 1024 0.0 tmux\n 11 10 1024 0.0 zsh\n 12 11 1024 0.0 node /app/node_modules/.bin/vite\n 13 10 1024 0.0 claude\n 14 13 1024 0.0 node verigraph-mcp.mjs\n 20 1 1024 0.0 node server/main.ts\n';
  const signal = vi.fn();
  const watcher = createLeftoverWatcher({ onTrees: () => {}, read: async () => ps, describe: async () => new Map([[10, { startedAt: 1000 }], [20, { startedAt: 1000 }]]), signal, selfPid: 99 });
  expect(await watcher.kill([{ pid: 10, startedAt: 1000 }])).toBe(0);
  expect(signal).not.toHaveBeenCalled();
});

it('times leftovers from showing up to going away and counts list opens, in the picked project only', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const lines: Line[] = [
    { type: 'leftover', projectId: 'vg', at: '2026-12-07T10:00:00Z', event: 'appear', key: '20 vite' },
    { type: 'leftover', projectId: 'vg', at: '2026-12-07T10:01:00Z', event: 'seen' },
    { type: 'leftover', projectId: 'vg', at: '2026-12-07T10:10:00Z', event: 'appear', key: '20 vite' },
    { type: 'leftover', projectId: 'vg', at: '2026-12-07T10:30:00Z', event: 'gone', key: '20 vite' },
    { type: 'leftover', projectId: 'vg', at: '2026-12-07T11:00:00Z', event: 'appear', key: '30 vitest' },
    { type: 'leftover', projectId: 'other', at: '2026-12-07T11:00:00Z', event: 'seen' },
  ];
  expect(computeKpis(registry, lines, 'vg', new Date('2026-12-08T00:00:00Z'), 7).leftovers).toEqual({ appeared: 2, gone: 1, goneMinutes: 30, seen: 1 });
});

it('records leftovers showing up, going away and the list being opened only when the settings pick a project', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vg-leftovers-'));
  const draftsFile = path.join(dir, 'drafts.jsonl');
  let report: (trees: LeftoverTree[], usage: Pick<Summary, 'agents' | 'kinds'>) => void = () => {};
  const usage = { agents: [{ pid: 30, label: 'x', session: 'unknown-session', count: 2, rssKb: 2048, cpu: 1.25 }], kinds: [{ kind: 'claude', count: 2, rssKb: 2048, cpu: 1.25 }] };
  const kill = vi.fn(async (targets: readonly unknown[]) => targets.length);
  const watchLeftovers = (onTrees: typeof report) => ((report = onTrees), { start: () => {}, stop: () => {}, kill });
  const tree = { pid: 20, args: 'vite', count: 1, rssKb: 1024 };
  for (const resourceKpiProject of ['', 'vg']) {
    rmSync(draftsFile, { force: true });
    const server = createScenarioServer({ intervalMs: 20, draftsFile, watchLeftovers, behaviorEnv: { resourceKpiProject } });
    const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
    try {
      report([tree], usage);
      const snapshot = async (headers: Record<string, string>) => (await (await fetch(`${http.baseUrl}${WORKSPACE_API_PATHS.projects}`, { headers })).json()) as WorkspaceSnapshot;
      const local = await snapshot({});
      expect(local.leftovers).toEqual([tree]);
      expect(local.processes).toEqual({ investigations: [], unlinked: { count: 2, rssKb: 2048, cpu: 1.3 }, kinds: [{ kind: 'claude', count: 2, rssKb: 2048, cpu: 1.3 }] });
      const remote = await snapshot({ 'X-Forwarded-For': '192.0.2.10' });
      expect(remote.leftovers).toBeUndefined();
      expect(remote.processes).toBeUndefined();
      const mcp = await fetch(`${http.baseUrl}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'verigraph_list_projects', arguments: {} } }),
      });
      const listedOverMcp = ((await mcp.json()) as { result: { structuredContent: WorkspaceSnapshot } }).result.structuredContent;
      expect(listedOverMcp.projects).toBeDefined();
      expect(listedOverMcp).not.toHaveProperty('processes');
      expect(listedOverMcp).not.toHaveProperty('leftovers');
      expect((await fetch(`${http.baseUrl}${LEFTOVERS_SEEN_API_PATH}`, { method: 'POST' })).status).toBe(200);
      const stop = (headers: Record<string, string>) =>
        fetch(`${http.baseUrl}${LEFTOVERS_STOP_API_PATH}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ trees: [{ pid: 20, startedAt: 1000 }] }) });
      expect((await stop({ 'X-Forwarded-For': '192.0.2.10' })).status).toBe(403);
      expect(await (await stop({})).json()).toEqual({ stopped: 1 });
      report([], usage);
      const lines = existsSync(draftsFile) ? readFileSync(draftsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Line) : [];
      expect(lines.map((l) => (l.type === 'leftover' ? `${l.projectId}:${l.event}` : l.type))).toEqual(resourceKpiProject ? ['vg:appear', 'processes', 'vg:seen', 'vg:gone'] : []);
    } finally {
      await http.close();
      server.dispose();
    }
  }
  rmSync(dir, { recursive: true });
});

it('stops only the leftover trees whose working directory lies in the removed worktree', async () => {
  const ps = ' 10 1 1024 0.0 node /work/repo-wt/node_modules/.bin/vite\n 11 10 1024 0.0 esbuild\n 20 1 1024 0.0 node /work/repo-wt-2/node_modules/.bin/vite\n 30 1 1024 0.0 node server/main.ts\n 31 30 1024 0.0 claude\n';
  const cwd = new Map([[10, { cwd: '/work/repo-wt/web' }], [20, { cwd: '/work/repo-wt-2' }], [30, { cwd: '/work/repo-wt' }]]);
  const signal = vi.fn();
  expect(await stopLeftoversIn('/work/repo-wt/', { read: async () => ps, describe: async () => cwd, signal, selfPid: 99 })).toBe(1);
  expect(signal.mock.calls.map(([pid]) => pid)).toEqual([11, 10]);
});

it('totals agents per investigation by the prompt, then the conversation, and keeps the rest apart', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const actor = { sessionId: 's1', resume: { client: 'claude-code' as const, sessionId: 'conv-a', cwd: '/work' } };
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI', actor });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'named', title: 'Named' });
  const agent = (rssKb: number, more: { session?: string; investigation?: string }) => ({ pid: rssKb, label: '', count: 1, rssKb, cpu: 0.5, ...more });
  const usage = registry.setProcesses(
    [agent(100, { session: 'conv-a' }), agent(300, { investigation: 'vg/named', session: 'conv-a' }), agent(50, { session: 'conv-a' }), agent(70, { session: 'other' }), agent(5, { investigation: 'vg/gone' })],
    [],
  );
  expect(usage.investigations).toEqual([
    { projectId: 'vg', investigationId: 'named', count: 1, rssKb: 300, cpu: 0.5 },
    { projectId: 'vg', investigationId: 'inv', count: 2, rssKb: 150, cpu: 1 },
  ]);
  expect(usage.unlinked).toEqual({ count: 2, rssKb: 75, cpu: 1 });
  expect(registry.listProjects().processes).toBe(usage);
  registry.clearProcesses();
  expect(registry.listProjects()).not.toHaveProperty('processes');
});

it('sums the quarter-hourly reads of agent memory tied to an investigation, in the picked project only', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const lines: Line[] = [
    { type: 'processes', projectId: 'vg', at: '2026-12-07T10:00:00Z', linkedKb: 90, totalKb: 100 },
    { type: 'processes', projectId: 'vg', at: '2026-12-07T10:15:00Z', linkedKb: 50, totalKb: 100 },
    { type: 'processes', projectId: 'other', at: '2026-12-07T10:15:00Z', linkedKb: 0, totalKb: 100 },
  ];
  expect(computeKpis(registry, lines, 'vg', new Date('2026-12-08T00:00:00Z'), 7).processes).toEqual({ linkedKb: 140, totalKb: 200, reads: 2 });
});

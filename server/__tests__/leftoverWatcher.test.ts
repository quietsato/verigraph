import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { LeftoverTree, WorkspaceSnapshot } from '../../src/domain/workspace.ts';
import { LEFTOVERS_SEEN_API_PATH, WORKSPACE_API_PATHS } from '../../src/sse/protocol.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { listen } from './sseTestClient.ts';
import { expect, it, vi } from 'vitest';
import { commandOf, createLeftoverWatcher, leftoversOf } from '../leftoverWatcher.ts';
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
  const watcher = createLeftoverWatcher({ onTrees, read, selfPid: 99, intervalMs: 60_000 });
  watcher.start();
  watcher.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(1);
  expect(onTrees).toHaveBeenLastCalledWith([expect.objectContaining({ pid: 20 })]);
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
  let report: (trees: LeftoverTree[]) => void = () => {};
  const watchLeftovers = (onTrees: typeof report) => ((report = onTrees), { start: () => {}, stop: () => {} });
  const tree = { pid: 20, args: 'vite', count: 1, rssKb: 1024 };
  for (const resourceKpiProject of ['', 'vg']) {
    rmSync(draftsFile, { force: true });
    const server = createScenarioServer({ intervalMs: 20, draftsFile, watchLeftovers, behaviorEnv: { resourceKpiProject } });
    const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
    try {
      report([tree]);
      const listed = async (headers: Record<string, string>) => ((await (await fetch(`${http.baseUrl}${WORKSPACE_API_PATHS.projects}`, { headers })).json()) as WorkspaceSnapshot).leftovers;
      expect(await listed({})).toEqual([tree]);
      expect(await listed({ 'X-Forwarded-For': '192.0.2.10' })).toBeUndefined();
      expect((await fetch(`${http.baseUrl}${LEFTOVERS_SEEN_API_PATH}`, { method: 'POST' })).status).toBe(200);
      report([]);
      const lines = existsSync(draftsFile) ? readFileSync(draftsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Line) : [];
      expect(lines.map((l) => (l.type === 'leftover' ? `${l.projectId}:${l.event}` : l.type))).toEqual(resourceKpiProject ? ['vg:appear', 'vg:seen', 'vg:gone'] : []);
    } finally {
      await http.close();
      server.dispose();
    }
  }
  rmSync(dir, { recursive: true });
});

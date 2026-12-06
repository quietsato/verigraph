import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HerdrAgent } from '../../src/domain/workspace.ts';
import { createHerdrWatcher, listHerdrTargets, parseAgentList } from '../herdrAgents.ts';

// Trimmed from a real `herdr agent list` (herdr 0.9.5).
const LIST = JSON.stringify({
  id: 'cli:agent:list',
  result: {
    type: 'agent_list',
    agents: [
      {
        agent: 'claude',
        agent_session: { agent: 'claude', kind: 'id', source: 'herdr:claude', value: '80b2d172-d1aa-4d27-bfe7-595ba431d579' },
        agent_status: 'working',
        name: 'herdr-integration',
        pane_id: 'w1M:p1',
        workspace_id: 'w1M',
        terminal_title_stripped: 'herdr 連携',
      },
      { agent: 'claude', agent_session: { value: '28ad2880' }, agent_status: 'something-new', pane_id: 'w1D:p1' },
      { agent: 'codex', agent_status: 'idle', pane_id: 'w1E:p1' },
    ],
  },
});

afterEach(() => {
  vi.useRealTimers();
});

describe('parseAgentList', () => {
  it('keys agents by their conversation id and skips those without one', () => {
    expect([...parseAgentList(LIST, 'session:default')]).toEqual([
      ['80b2d172-d1aa-4d27-bfe7-595ba431d579', { target: 'session:default', paneId: 'w1M:p1', workspaceId: 'w1M', status: 'working', name: 'herdr-integration', title: 'herdr 連携' }],
      ['28ad2880', { target: 'session:default', paneId: 'w1D:p1', status: 'unknown' }],
    ]);
    expect(parseAgentList('{"result":{}}', 'session:default').size).toBe(0);
  });
});

describe('listHerdrTargets', () => {
  it('lists local sessions and saved SSH machines, and nothing without herdr', async () => {
    // Shapes of herdr 0.9.5's `session list --json` and `machine list --json`.
    const run = vi.fn(async (args: string[]) =>
      args[0] === 'session'
        ? JSON.stringify({ sessions: [{ default: true, name: 'default', running: true }, { name: 'work', running: false }] })
        : JSON.stringify([{ id: 'm-1', label: 'build box', target: 'dev@build.example.local', session: 'default', enabled: true, selected: false }]),
    );
    expect(await listHerdrTargets(run)).toEqual([
      { id: 'session:default', kind: 'session', label: 'default', available: true },
      { id: 'session:work', kind: 'session', label: 'work', available: false },
      { id: 'machine:m-1', kind: 'machine', label: 'build box', available: true },
    ]);
    const missing = Object.assign(new Error('spawn herdr ENOENT'), { code: 'ENOENT' });
    expect(await listHerdrTargets(async () => Promise.reject(missing))).toEqual([]);
  });
});

describe('createHerdrWatcher', () => {
  it('reads only the watched herdr servers, and keeps the agents of those that answer', async () => {
    vi.useFakeTimers();
    let watched = ['session:default', 'machine:m-1'];
    const seen: ReadonlyMap<string, HerdrAgent>[] = [];
    const run = vi.fn(async (args: string[]) => {
      if (args[0] === '--machine') throw new Error('machine unreachable');
      return LIST;
    });
    const watcher = createHerdrWatcher({ onAgents: (agents) => seen.push(agents), watched: () => watched, run, intervalMs: 1000 });
    watcher.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run.mock.calls.map(([args]) => args)).toEqual([
      ['--session', 'default', 'agent', 'list'],
      ['--machine', 'm-1', 'agent', 'list'],
    ]);
    expect([...seen.at(-1)!.values()].map((agent) => agent.target)).toEqual(['session:default', 'session:default']);

    // Nothing watched: herdr is not run at all.
    watched = [];
    run.mockClear();
    await vi.advanceTimersByTimeAsync(2500);
    watcher.stop();
    expect(run).not.toHaveBeenCalled();
    expect(seen.at(-1)?.size).toBe(0);
  });

  it('polls while started and stops for good when herdr is not installed', async () => {
    vi.useFakeTimers();
    const seen: ReadonlyMap<string, HerdrAgent>[] = [];
    const run = vi.fn(async () => LIST);
    const watcher = createHerdrWatcher({ onAgents: (agents) => seen.push(agents), watched: () => ['session:default'], run, intervalMs: 1000 });

    watcher.start();
    watcher.start();
    await vi.advanceTimersByTimeAsync(2500);
    expect(run).toHaveBeenCalledTimes(3);
    expect(seen.at(-1)?.size).toBe(2);

    // Restarting while a poll is in flight leaves a single loop: two immediate polls, then one per interval.
    watcher.stop();
    run.mockClear();
    watcher.start();
    watcher.stop();
    watcher.start();
    await vi.advanceTimersByTimeAsync(2500);
    expect(run).toHaveBeenCalledTimes(4);
    watcher.stop();

    run.mockRejectedValue(Object.assign(new Error('spawn herdr ENOENT'), { code: 'ENOENT' }));
    watcher.start();
    await vi.advanceTimersByTimeAsync(0);
    watcher.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(5);
  });

  it('reports no agents and logs each new failure once while the herdr server is down', async () => {
    vi.useFakeTimers();
    const seen: number[] = [];
    const log = vi.fn();
    const run = vi.fn(async () => {
      throw new Error('connection refused');
    });
    const watcher = createHerdrWatcher({ onAgents: (agents) => seen.push(agents.size), watched: () => ['session:default'], run, log, intervalMs: 1000 });
    watcher.start();
    await vi.advanceTimersByTimeAsync(2500);
    watcher.stop();
    expect(seen).toEqual([0, 0, 0]);
    expect(log).toHaveBeenCalledTimes(1);
  });
});

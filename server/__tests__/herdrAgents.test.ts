import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HerdrAgent } from '../../src/domain/workspace.ts';
import { createHerdrWatcher, parseAgentList } from '../herdrAgents.ts';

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
    expect([...parseAgentList(LIST)]).toEqual([
      ['80b2d172-d1aa-4d27-bfe7-595ba431d579', { paneId: 'w1M:p1', status: 'working', name: 'herdr-integration', title: 'herdr 連携' }],
      ['28ad2880', { paneId: 'w1D:p1', status: 'unknown' }],
    ]);
    expect(parseAgentList('{"result":{}}').size).toBe(0);
  });
});

describe('createHerdrWatcher', () => {
  it('polls while started and stops for good when herdr is not installed', async () => {
    vi.useFakeTimers();
    const seen: ReadonlyMap<string, HerdrAgent>[] = [];
    const run = vi.fn(async () => LIST);
    const watcher = createHerdrWatcher({ onAgents: (agents) => seen.push(agents), run, intervalMs: 1000 });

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
    const watcher = createHerdrWatcher({ onAgents: (agents) => seen.push(agents.size), run, log, intervalMs: 1000 });
    watcher.start();
    await vi.advanceTimersByTimeAsync(2500);
    watcher.stop();
    expect(seen).toEqual([0, 0, 0]);
    expect(log).toHaveBeenCalledTimes(1);
  });
});

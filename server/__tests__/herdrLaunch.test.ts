import { describe, expect, it, vi } from 'vitest';
import { agentName, createLaunchAgent, launchText, REMOTE_CONTROL_OFF, startClaude } from '../herdrLaunch.ts';

const pane = (paneId: string) => JSON.stringify({ result: { root_pane: { pane_id: paneId } } });

describe('createLaunchAgent', () => {
  it('starts claude in a new worktree with the project exported, a fixed conversation id and the fixed prompt', async () => {
    const run = vi.fn(async (args: string[]) => (args.includes('worktree') ? pane('w2:p1') : ''));
    const launched = await createLaunchAgent({ run })({
      projectId: 'demo',
      investigationId: 'inc-4127',
      target: 'session:default',
      cwd: '/work/repo',
      worktree: true,
      takenNames: ['inc-4127'],
    });
    expect(launched).toMatchObject({ name: 'inc-4127-2', paneId: 'w2:p1', blocked: false });
    expect(run.mock.calls.map(([args]) => args)).toEqual([
      // herdr names the branch and the checkout, and branches from the repository's HEAD.
      ['--session', 'default', 'worktree', 'create', '--cwd', '/work/repo', '--label', 'inc-4127-2', '--no-focus'],
      ['--session', 'default', 'pane', 'run', 'w2:p1', `export VERIGRAPH_PROJECT=demo VERIGRAPH_INVESTIGATION=inc-4127; ${REMOTE_CONTROL_OFF}`],
      ['--session', 'default', 'agent', 'start', 'inc-4127-2', '--kind', 'claude', '--pane', 'w2:p1', '--timeout', '5000', '--', '--session-id', launched.conversationId, launchText('demo', 'inc-4127')],
    ]);
  });

  it('opens a tab in the directory itself without a worktree, and reports an agent stuck in a startup dialog', async () => {
    const run = vi.fn(async (args: string[]) => {
      if (args.includes('tab')) return pane('w3:p1');
      throw new Error('{"error":{"code":"agent_not_ready"}}');
    });
    const launched = await createLaunchAgent({ run })({
      projectId: 'demo',
      investigationId: '4127',
      target: 'machine:m1',
      cwd: '/work/repo',
      worktree: false,
      takenNames: [],
    });
    expect(launched).toMatchObject({ name: 'vg-4127', blocked: true });
    expect(run.mock.calls[0]![0]).toEqual(['--machine', 'm1', 'tab', 'create', '--cwd', '/work/repo', '--label', 'vg-4127', '--env', 'VERIGRAPH_PROJECT=demo', '--env', 'VERIGRAPH_INVESTIGATION=4127', '--no-focus']);
  });

  it('takes herdr timing out on the ready wait as started, since claude is busy with the prompt', async () => {
    const run = vi.fn(async (args: string[]) => {
      if (args.includes('tab')) return pane('w3:p1');
      throw new Error('{"error":{"code":"timeout","message":"timed out waiting for agent startup"},"id":"cli:agent:start"}');
    });
    const launch = createLaunchAgent({ run });
    const input = { projectId: 'demo', investigationId: 'inc-4127', target: 'session:default', cwd: '/work/repo', worktree: false, takenNames: [] };
    await expect(launch(input)).resolves.toMatchObject({ paneId: 'w3:p1', blocked: false });
    run.mockImplementation(async (args: string[]) => {
      if (args.includes('tab')) return pane('w3:p1');
      throw new Error('{"error":{"code":"agent_kind_mismatch"}}');
    });
    await expect(launch(input)).rejects.toThrow('agent_kind_mismatch');
  });

  it('passes the chosen model to claude', async () => {
    const run = vi.fn(async (args: string[]) => (args.includes('tab') ? pane('w3:p1') : ''));
    const launched = await createLaunchAgent({ run })({
      projectId: 'demo',
      investigationId: 'inc-4127',
      target: 'session:default',
      cwd: '/work/repo',
      worktree: false,
      takenNames: [],
      model: 'sonnet',
    });
    expect(run.mock.calls.at(-1)![0]).toEqual([
      '--session', 'default', 'agent', 'start', 'inc-4127', '--kind', 'claude', '--pane', 'w3:p1', '--timeout', '5000',
      '--', '--model', 'sonnet', '--session-id', launched.conversationId, launchText('demo', 'inc-4127'),
    ]);
  });

  it('starts agy without permission prompts, with the prompt and no conversation id, for Antigravity', async () => {
    const run = vi.fn(async (args: string[]) => (args.includes('tab') ? pane('w3:p1') : ''));
    const launched = await createLaunchAgent({ run })({
      projectId: 'demo',
      investigationId: 'inc-4127',
      target: 'session:default',
      cwd: '/work/repo',
      worktree: false,
      takenNames: [],
      model: 'antigravity',
    });
    expect(launched).toEqual({ name: 'inc-4127', paneId: 'w3:p1', blocked: false });
    expect(run.mock.calls.at(-1)![0]).toEqual([
      '--session', 'default', 'agent', 'start', 'inc-4127', '--kind', 'agy', '--pane', 'w3:p1', '--timeout', '5000',
      '--', '--dangerously-skip-permissions', '-i', launchText('demo', 'inc-4127'),
    ]);
  });

  it('resumes a session in its own directory without a worktree, keeping its id', async () => {
    const run = vi.fn(async (args: string[]) => (args.includes('tab') ? pane('w4:p1') : ''));
    const launched = await createLaunchAgent({ run })({
      projectId: 'demo',
      investigationId: 'inc-4127',
      target: 'session:default',
      cwd: '/work/repo-wt',
      worktree: true,
      takenNames: [],
      resume: 'abc-123',
    });
    expect(launched.conversationId).toBe('abc-123');
    expect(run.mock.calls.map(([args]) => args[2])).toEqual(['tab', 'agent']);
    expect(run.mock.calls[0]![0]).toContain('/work/repo-wt');
    expect(run.mock.calls.at(-1)![0].slice(-3)).toEqual(['--resume', 'abc-123', launchText('demo', 'inc-4127')]);
  });

  it('refuses a relative directory before running anything', async () => {
    const run = vi.fn(async () => pane('w1:p1'));
    const launch = createLaunchAgent({ run });
    const base = { projectId: 'demo', investigationId: 'inc-4127', target: 'session:default', worktree: true, takenNames: [] };
    await expect(launch({ ...base, cwd: 'repo' })).rejects.toThrow();
    await expect(launch({ ...base, cwd: '/work/repo\nrm -rf /' })).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
  });
});

describe('startClaude', () => {
  it('waits for a pane still busy with the commands typed into it, and gives up after a while', async () => {
    vi.useFakeTimers();
    try {
      const busy = new Error('{"error":{"code":"agent_pane_busy","message":"agent target pane w4:p1 is not an available shell"}}');
      const run = vi.fn().mockRejectedValueOnce(busy).mockRejectedValueOnce(busy).mockResolvedValue('{}');
      const started = startClaude(run, [], 'vg', 'w4:p1', ['-i', 'hi'], 'agy');
      await vi.runAllTimersAsync();
      await expect(started).resolves.toBe(false);
      expect(run).toHaveBeenCalledTimes(3);
      const stuck = startClaude(vi.fn().mockRejectedValue(busy), [], 'vg', 'w4:p1', [], 'agy');
      const failed = expect(stuck).rejects.toThrow('agent_pane_busy');
      await vi.runAllTimersAsync();
      await failed;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('agentName', () => {
  it('fits herdr names and avoids taken ones', () => {
    expect(agentName('a'.repeat(64), [])).toHaveLength(28);
    expect(agentName('_x', [])).toBe('vg-_x');
    expect(agentName('x', ['x', 'x-2'])).toBe('x-3');
  });
});

import { describe, expect, it, vi } from 'vitest';
import { agentName, createLaunchAgent, launchText } from '../herdrLaunch.ts';

const pane = (paneId: string) => JSON.stringify({ result: { root_pane: { pane_id: paneId } } });

describe('createLaunchAgent', () => {
  it('starts claude in a new worktree with the project exported, a fixed conversation id and the fixed prompt', async () => {
    const run = vi.fn(async (args: string[]) => (args.includes('worktree') ? pane('w2:p1') : ''));
    const git = vi.fn(async () => '');
    const launched = await createLaunchAgent({ run, git })({
      projectId: 'demo',
      investigationId: 'inc-4127',
      target: 'session:default',
      cwd: '/work/repo',
      branch: 'feat/inc-4127',
      takenNames: ['inc-4127'],
    });
    expect(git).toHaveBeenCalledWith(['-C', '/work/repo', 'fetch', 'origin']);
    expect(launched).toMatchObject({ name: 'inc-4127-2', paneId: 'w2:p1', blocked: false });
    expect(run.mock.calls.map(([args]) => args)).toEqual([
      ['--session', 'default', 'worktree', 'create', '--cwd', '/work/repo', '--branch', 'feat/inc-4127', '--base', 'origin/main', '--label', 'inc-4127-2', '--no-focus'],
      ['--session', 'default', 'pane', 'run', 'w2:p1', 'export VERIGRAPH_PROJECT=demo'],
      ['--session', 'default', 'agent', 'start', 'inc-4127-2', '--kind', 'claude', '--pane', 'w2:p1', '--', '--session-id', launched.conversationId, launchText('demo', 'inc-4127')],
    ]);
  });

  it('opens a tab in the directory itself without a branch, and reports an agent stuck in a startup dialog', async () => {
    const run = vi.fn(async (args: string[]) => {
      if (args.includes('tab')) return pane('w3:p1');
      throw new Error('{"error":{"code":"agent_not_ready"}}');
    });
    const git = vi.fn(async () => '');
    const launched = await createLaunchAgent({ run, git })({
      projectId: 'demo',
      investigationId: '4127',
      target: 'machine:m1',
      cwd: '/work/repo',
      takenNames: [],
    });
    expect(git).not.toHaveBeenCalled();
    expect(launched).toMatchObject({ name: 'vg-4127', blocked: true });
    expect(run.mock.calls[0]![0]).toEqual(['--machine', 'm1', 'tab', 'create', '--cwd', '/work/repo', '--label', 'vg-4127', '--env', 'VERIGRAPH_PROJECT=demo', '--no-focus']);
  });

  it('refuses a relative directory or a branch that reads as an option, before running anything', async () => {
    const run = vi.fn(async () => pane('w1:p1'));
    const launch = createLaunchAgent({ run, git: async () => '' });
    const base = { projectId: 'demo', investigationId: 'inc-4127', target: 'session:default', takenNames: [] };
    await expect(launch({ ...base, cwd: 'repo' })).rejects.toThrow();
    await expect(launch({ ...base, cwd: '/work/repo', branch: '--force' })).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
  });
});

describe('agentName', () => {
  it('fits herdr names and avoids taken ones', () => {
    expect(agentName('a'.repeat(64), [])).toHaveLength(28);
    expect(agentName('_x', [])).toBe('vg-_x');
    expect(agentName('x', ['x', 'x-2'])).toBe('x-3');
  });
});

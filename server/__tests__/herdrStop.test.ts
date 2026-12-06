import { afterEach, describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR } from '../../src/domain/workspace.ts';
import { createHerdrPoker } from '../herdrPoke.ts';
import { createHerdrStopper, resumeText } from '../herdrStop.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';

const cleanups: (() => unknown)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

const AT = '2026-01-01T00:00:00.000Z';

/** `shop/cart` with agent `a` in charge, whose turn it is, idle in `w5:p1`. */
function setup() {
  const registry = new WorkspaceRegistry({ log: () => {} });
  cleanups.push(() => registry.dispose());
  const { runtime } = registry.openInvestigation({ projectId: 'shop', investigationId: 'cart', title: 'Cart' });
  registry.setHerdrSettings({ watch: ['session:default'], send: ['session:default'] });
  registry.setHerdrAgents(new Map([['a', { target: 'session:default', paneId: 'w5:p1', status: 'idle' }]]));
  registry.updateInvestigation('shop', 'cart', { assignee: 'a' });
  runtime.agent.withActor(HUMAN_ACTOR).addMemo('Check the CDN too');
  return { registry };
}

/** herdr answering `pane get` and `workspace get` for a pane in workspace `w5`. */
const herdr = (worktree: Record<string, unknown>) =>
  vi.fn(async (args: string[]) => {
    if (args.includes('pane') && args.includes('get')) return JSON.stringify({ result: { pane: { workspace_id: 'w5' } } });
    if (args.includes('workspace')) return JSON.stringify({ result: { workspace: { worktree } } });
    if (args.includes('worktree')) return JSON.stringify({ result: { already_open: false, workspace: { workspace_id: 'w9' }, root_pane: { pane_id: 'w9:p1' } } });
    return '';
  });

const WORKTREE = { is_linked_worktree: true, checkout_path: '/work/repo-wt', repo_root: '/work/repo' };

describe('createHerdrStopper', () => {
  it('presses Esc in the agent with the turn and keeps every poke from waking it until resumed', async () => {
    const { registry } = setup();
    const run = herdr(WORKTREE);
    const prompt = vi.fn(async () => {});
    const poker = createHerdrPoker({ registry, run: prompt, autoAfterMs: 0, nextStepAfterMs: 0 });
    const stopper = createHerdrStopper({ registry, run, now: () => AT });

    expect(await stopper.stop('shop', 'cart')).toEqual({ sent: ['w5:p1'], skipped: [] });
    expect(run).toHaveBeenCalledWith(['--session', 'default', 'agent', 'send-keys', 'w5:p1', 'esc']);
    expect(registry.getInvestigationSummary('shop', 'cart').stopped).toEqual({ at: AT });
    expect(registry.toPersistedState().investigations.find((i) => i.meta.id === 'cart')!.meta.stopped).toEqual({ at: AT });

    expect(await poker.poke('shop', 'cart')).toEqual({ sent: [], skipped: [] });
    await poker.auto();
    expect(prompt).not.toHaveBeenCalled();

    expect(await stopper.resume('shop', 'cart')).toEqual({ restarted: false });
    expect(registry.getInvestigationSummary('shop', 'cart')).not.toHaveProperty('stopped');
    expect((await poker.poke('shop', 'cart')).sent).toEqual(['w5:p1']);
  });

  it('never closes a pane outside a worktree or in the server’s own workspace', async () => {
    const { registry } = setup();
    const mainCheckout = herdr({ is_linked_worktree: false, checkout_path: '/work/repo', repo_root: '/work/repo' });
    const result = await createHerdrStopper({ registry, run: mainCheckout }).terminate('shop', 'cart');
    expect(result.skipped).toEqual([{ paneId: 'w5:p1', reason: 'Not ended: it does not run in a git worktree' }]);

    const own = herdr(WORKTREE);
    expect((await createHerdrStopper({ registry, run: own, ownWorkspace: 'w5' }).terminate('shop', 'cart')).skipped[0]!.reason).toMatch(/Verigraph server/);
    for (const run of [mainCheckout, own]) expect(run.mock.calls.some(([args]) => args.includes('close'))).toBe(false);
    expect(registry.getInvestigationSummary('shop', 'cart').stopped).not.toHaveProperty('terminated');
  });

  it('closes the assignee’s pane in a worktree, and resumes the conversation there', async () => {
    const { registry } = setup();
    const run = herdr(WORKTREE);
    const stopper = createHerdrStopper({ registry, run, now: () => AT });

    await stopper.terminate('shop', 'cart');
    expect(run).toHaveBeenCalledWith(['--session', 'default', 'pane', 'close', 'w5:p1']);
    const terminated = { conversationId: 'a', target: 'session:default', cwd: '/work/repo-wt', repoRoot: '/work/repo' };
    expect(registry.getInvestigationSummary('shop', 'cart').stopped).toEqual({ at: AT, terminated });

    registry.setHerdrAgents(new Map());
    run.mockClear();
    expect(await stopper.resume('shop', 'cart')).toEqual({ restarted: true });
    expect(run.mock.calls.map(([args]) => args)).toEqual([
      ['--session', 'default', 'worktree', 'open', '--cwd', '/work/repo', '--path', '/work/repo-wt', '--label', 'cart', '--no-focus'],
      ['--session', 'default', 'pane', 'run', 'w9:p1', 'export VERIGRAPH_PROJECT=shop VERIGRAPH_INVESTIGATION=cart'],
      ['--session', 'default', 'agent', 'start', 'cart', '--kind', 'claude', '--pane', 'w9:p1', '--timeout', '5000', '--', '--resume', 'a', resumeText('shop', 'cart')],
    ]);
    expect(registry.getInvestigationSummary('shop', 'cart')).not.toHaveProperty('stopped');
  });

  it('starts the agent in a new tab when the worktree is still open', async () => {
    const { registry } = setup();
    registry.setStopped('shop', 'cart', { at: AT, terminated: { conversationId: 'a', target: 'session:default', cwd: '/work/repo-wt', repoRoot: '/work/repo' } });
    const run = vi.fn(async (args: string[]) => {
      if (args.includes('worktree')) return JSON.stringify({ result: { already_open: true, workspace: { workspace_id: 'w9' }, root_pane: { pane_id: 'w9:p1' } } });
      if (args.includes('tab')) return JSON.stringify({ result: { root_pane: { pane_id: 'w9:p2' } } });
      return '';
    });
    await createHerdrStopper({ registry, run }).resume('shop', 'cart');
    expect(run.mock.calls[1]![0]).toEqual(['--session', 'default', 'tab', 'create', '--workspace', 'w9', '--cwd', '/work/repo-wt', '--label', 'cart', '--no-focus']);
    expect(run.mock.calls.at(-1)![0]).toContain('w9:p2');
  });
  it('lists every investigation an agent works on for a stop of everything, flags one outside a worktree, and stops only those asked', async () => {
    const { registry } = setup();
    registry.openInvestigation({ projectId: 'shop', investigationId: 'pay', title: 'Pay' });
    registry.openInvestigation({ projectId: 'shop', investigationId: 'idle', title: 'Idle' });
    registry.setHerdrAgents(
      new Map([
        ['a', { target: 'session:default', paneId: 'w5:p1', status: 'idle', send: true }],
        ['parent', { target: 'session:default', paneId: 'w1:p1', status: 'working', name: 'parent', send: true }],
      ]),
    );
    registry.updateInvestigation('shop', 'pay', { assignee: 'parent' });
    // The parent runs in w1, the repository's main checkout; the child in the worktree w5.
    const run = vi.fn(async (args: string[]) => {
      if (args.includes('pane') && args.includes('get')) return JSON.stringify({ result: { pane: { workspace_id: args.at(-1)!.split(':')[0] } } });
      if (args.includes('workspace')) return JSON.stringify({ result: { workspace: { worktree: args.at(-1) === 'w1' ? { is_linked_worktree: false } : WORKTREE } } });
      return '';
    });
    const stopper = createHerdrStopper({ registry, run, now: () => AT });

    expect(await stopper.preview()).toEqual([
      { projectId: 'shop', investigationId: 'cart', agents: ['w5:p1'] },
      { projectId: 'shop', investigationId: 'pay', agents: ['parent'], outsideWorktree: true },
    ]);

    expect(await stopper.stopAll({ investigations: [{ projectId: 'shop', investigationId: 'cart' }] })).toEqual({ sent: ['w5:p1'], skipped: [] });
    expect(registry.getInvestigationSummary('shop', 'pay')).not.toHaveProperty('stopped');
    expect(run.mock.calls.some(([args]) => args.includes('send-keys') && args.includes('w1:p1'))).toBe(false);
    expect((await stopper.preview()).map((c) => c.investigationId)).toEqual(['pay']);
  });
});

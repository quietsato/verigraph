import { describe, expect, it, vi } from 'vitest';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';
import { createScenarioServer, type ScenarioServerOptions } from '../scenarioServer.ts';
import { listen } from './sseTestClient.ts';

async function setup(options: ScenarioServerOptions) {
  const registry = new WorkspaceRegistry();
  const runtime = createScenarioServer({ registry, ...options });
  const http = await listen((req, res) => runtime.middleware(req, res, () => res.writeHead(404).end()));
  const post = () => fetch(`${http.baseUrl}/api/projects/demo/investigations/inc-4127/focus`, { method: 'POST', headers: { Origin: http.baseUrl } });
  const assign = (assignee: string) => fetch(`${http.baseUrl}/api/projects/demo/investigations/inc-4127`, {
    method: 'PATCH', headers: { Origin: http.baseUrl, 'Content-Type': 'application/json' }, body: JSON.stringify({ assignee }),
  });
  return { registry, post, assign, close: async () => (await runtime.dispose(), await http.close()) };
}

const code = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

describe('agent focus route', () => {
  it("focuses only the assignee's pane and brings the app forward", async () => {
    const run = vi.fn(async () => '');
    const raise = vi.fn(async () => {});
    const { registry, post, close } = await setup({ herdrFocus: { run, raise } });

    expect(await code(await post())).toBe('NO_ASSIGNEE');
    expect(run).not.toHaveBeenCalled();

    registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    registry.setHerdrAgents(new Map([['cc-1', { paneId: 'w1:p2', status: 'idle', target: 'session:default' }]]));
    registry.updateInvestigation('demo', 'inc-4127', { assignee: 'cc-1' });
    const ok = await post();
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ paneId: 'w1:p2', raised: true });
    expect(run).toHaveBeenCalledWith(['--session', 'default', 'agent', 'focus', 'w1:p2']);
    expect(raise).toHaveBeenCalledTimes(1);

    registry.setHerdrAgents(new Map());
    expect(await code(await post())).toBe('AGENT_NOT_RUNNING');
    expect(run).toHaveBeenCalledTimes(1);
    await close();
  });

  it('still moves the focus when the app cannot be raised, and reports a herdr failure', async () => {
    const failing = await setup({ herdrFocus: { run: async () => '', raise: async () => Promise.reject(new Error('no app')) } });
    failing.registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    failing.registry.setHerdrAgents(new Map([['cc-1', { paneId: 'w1:p2', status: 'idle', target: 'session:default' }]]));
    failing.registry.updateInvestigation('demo', 'inc-4127', { assignee: 'cc-1' });
    expect(await (await failing.post()).json()).toEqual({ paneId: 'w1:p2', raised: false });
    await failing.close();

    const broken = await setup({ herdrFocus: { run: async () => Promise.reject(new Error('pane gone')) } });
    broken.registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    broken.registry.setHerdrAgents(new Map([['cc-1', { paneId: 'w1:p2', status: 'idle', target: 'session:default' }]]));
    broken.registry.updateInvestigation('demo', 'inc-4127', { assignee: 'cc-1' });
    expect(await code(await broken.post())).toBe('HERDR_FOCUS_FAILED');
    await broken.close();

    const off = await setup({});
    expect((await off.post()).status).toBe(404);
    await off.close();
  });
});

it('uses only the assigned conversation for a local desktop fallback', async () => {
  const focus = vi.fn(async () => {});
  const desktop = vi.fn(async (id: string) => id === 'desktop-1' ? { paneId: 'p1', focus } : undefined);
  const { registry, post, assign, close } = await setup({ herdrFocus: { desktop } });
  try {
    expect(await code(await post())).toBe('NO_ASSIGNEE');
    expect(desktop).not.toHaveBeenCalled();
    expect((await assign('unknown')).status).toBe(400);
    expect((await assign('desktop-1')).status).toBe(200);
    expect(focus).not.toHaveBeenCalled();
    expect(registry.herdrAgents().size).toBe(0);
    expect(await (await post()).json()).toEqual({ paneId: 'p1', raised: false });
    expect(desktop).toHaveBeenLastCalledWith('desktop-1');
    expect(focus).toHaveBeenCalledTimes(1);
    desktop.mockResolvedValueOnce(undefined);
    expect(await code(await post())).toBe('AGENT_NOT_RUNNING');
  } finally {
    await close();
  }
});

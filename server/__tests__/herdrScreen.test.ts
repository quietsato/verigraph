import { describe, expect, it, vi } from 'vitest';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';
import { createScenarioServer, type ScenarioServerOptions } from '../scenarioServer.ts';
import type { TrustedNetworks } from '../trustedNetworks.ts';
import { listen } from './sseTestClient.ts';

async function setup(options: ScenarioServerOptions) {
  const registry = new WorkspaceRegistry();
  const runtime = createScenarioServer({ registry, ...options });
  const http = await listen((req, res) => runtime.middleware(req, res, () => res.writeHead(404).end()));
  const url = `${http.baseUrl}/api/projects/demo/investigations/inc-4127/agent-screen`;
  const get = (headers: Record<string, string> = {}) => fetch(url, { headers });
  const assign = () => {
    registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    registry.setHerdrAgents(new Map([['cc-1', { paneId: 'w1:p2', status: 'working', target: 'session:default' }]]));
    registry.updateInvestigation('demo', 'inc-4127', { assignee: 'cc-1' });
  };
  return { registry, get, assign, close: async () => (await runtime.dispose(), await http.close()) };
}

const code = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;
const remote = { 'X-Forwarded-For': '192.0.2.10' };
/** A server on the LAN whose network the user trusted; its gate lets other machines through. */
const trustedNetworks = { trusted: () => true, stop: () => {} } as unknown as TrustedNetworks;

describe('agent screen route', () => {
  it("reads only the assignee's pane", async () => {
    const run = vi.fn(async (_target: string, paneId: string) => `screen of ${paneId}\n`);
    const { registry, get, assign, close } = await setup({ readAgentScreen: run });

    expect((await get({ Origin: 'http://evil.example' })).status).toBe(403);
    expect(await code(await get())).toBe('NO_ASSIGNEE');

    assign();
    const ok = await get();
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ paneId: 'w1:p2', text: 'screen of w1:p2\n' });
    expect(run).toHaveBeenCalledWith('session:default', 'w1:p2');

    registry.setHerdrAgents(new Map());
    expect(await code(await get())).toBe('AGENT_NOT_RUNNING');
    expect(run).toHaveBeenCalledTimes(1);
    await close();
  });

  it('shows another machine the screen only through a server on a trusted network', async () => {
    const run = vi.fn(async () => 'screen\n');
    const loopback = await setup({ readAgentScreen: run });
    loopback.assign();
    expect(await code(await loopback.get(remote))).toBe('LOCAL_ONLY');
    expect(run).not.toHaveBeenCalled();
    await loopback.close();

    const lan = await setup({ readAgentScreen: run, trustedNetworks });
    lan.assign();
    expect(await (await lan.get(remote)).json()).toMatchObject({ text: 'screen\n' });
    await lan.close();
  });

  it('answers 502 when herdr fails', async () => {
    const run = vi.fn(async () => {
      throw new Error('agent target w1:p2 not found');
    });
    const { get, assign, close } = await setup({ readAgentScreen: run });
    assign();
    const failed = await get();
    expect(failed.status).toBe(502);
    expect(await code(failed)).toBe('HERDR_READ_FAILED');
    await close();
  });
});

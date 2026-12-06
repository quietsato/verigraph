import { describe, expect, it, vi } from 'vitest';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';
import { AGENT_VIEW_PASSWORD_HEADER, agentViewPasswordHeaders } from '../../src/sse/protocol.ts';
import { FAILURE_WINDOW_MS, MAX_FAILURES_PER_WINDOW, createAgentScreen } from '../herdrScreen.ts';
import { createScenarioServer, type ScenarioServerOptions } from '../scenarioServer.ts';
import { listen } from './sseTestClient.ts';

describe('agent screen password', () => {
  it('accepts only the password and refuses every try after too many wrong ones in a minute', () => {
    let now = 0;
    const screen = createAgentScreen({ password: 'correct horse', run: async () => '', now: () => now });
    expect(screen.check(undefined)).toEqual({ ok: false });
    expect(screen.check('correct horse')).toEqual({ ok: true });
    expect(screen.check('correct horse ')).toEqual({ ok: false });
    for (let i = 1; i < MAX_FAILURES_PER_WINDOW; i++) screen.check(`guess ${i}`);
    expect(screen.check('correct horse')).toEqual({ ok: false, retryAfterSec: 60 });
    // Asking without a password does not count as a guess, before or during the lockout.
    expect(screen.check(undefined)).toEqual({ ok: false, retryAfterSec: 60 });
    now = FAILURE_WINDOW_MS;
    expect(screen.check('correct horse')).toEqual({ ok: true });
  });
});

async function setup(options: ScenarioServerOptions) {
  const registry = new WorkspaceRegistry();
  const runtime = createScenarioServer({ registry, ...options });
  const http = await listen((req, res) => runtime.middleware(req, res, () => res.writeHead(404).end()));
  const url = `${http.baseUrl}/api/projects/demo/investigations/inc-4127/agent-screen`;
  const get = (password?: string, origin?: string, headers: Record<string, string> = {}) =>
    fetch(url, { headers: { ...(password !== undefined ? { [AGENT_VIEW_PASSWORD_HEADER]: password } : {}), ...(origin ? { Origin: origin } : {}), ...headers } });
  return { registry, get, close: async () => (await runtime.dispose(), await http.close()) };
}

const code = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

describe('agent screen route', () => {
  it('stays closed without a password configured', async () => {
    const { get, close } = await setup({});
    const res = await get('anything');
    expect(res.status).toBe(404);
    expect(await code(res)).toBe('AGENT_SCREEN_DISABLED');
    await close();
  });

  it("reads only the assignee's pane, after the password", async () => {
    const run = vi.fn(async (_target: string, paneId: string) => `screen of ${paneId}\n`);
    const { registry, get, close } = await setup({ agentScreen: { password: 'pw', run } });

    expect(await code(await get())).toBe('PASSWORD_REQUIRED');
    expect((await get('wrong')).status).toBe(401);
    expect((await get('pw', 'http://evil.example')).status).toBe(403);
    expect(await code(await get('pw'))).toBe('NO_ASSIGNEE');

    registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    registry.setHerdrAgents(new Map([['cc-1', { paneId: 'w1:p2', status: 'working', target: 'session:default' }]]));
    registry.updateInvestigation('demo', 'inc-4127', { assignee: 'cc-1' });
    const ok = await get('pw');
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ paneId: 'w1:p2', text: 'screen of w1:p2\n' });
    expect(run).toHaveBeenCalledWith('session:default', 'w1:p2');

    registry.setHerdrAgents(new Map());
    expect(await code(await get('pw'))).toBe('AGENT_NOT_RUNNING');
    expect(run).toHaveBeenCalledTimes(1);
    await close();
  });

  it('takes a password of any characters, so a typo in full-width letters is a wrong password, not a request the browser refuses', async () => {
    const { get, close } = await setup({ agentScreen: { password: 'ぱすわーど pw' } });
    const send = (password: string) => get(undefined, undefined, agentViewPasswordHeaders(password));
    expect(() => new Headers({ [AGENT_VIEW_PASSWORD_HEADER]: 'ｐｗ' })).toThrow(TypeError);
    expect(await code(await send('ｐｗ'))).toBe('PASSWORD_REQUIRED');
    expect(await code(await send('ぱすわーど pw'))).toBe('NO_ASSIGNEE');
    await close();
  });

  it('answers 429 with Retry-After once guesses run out, and 502 when herdr fails', async () => {
    const run = vi.fn(async () => {
      throw new Error('agent target w1:p2 not found');
    });
    const { registry, get, close } = await setup({ agentScreen: { password: 'pw', run } });
    registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    registry.setHerdrAgents(new Map([['cc-1', { paneId: 'w1:p2', status: 'idle', target: 'session:default' }]]));
    registry.updateInvestigation('demo', 'inc-4127', { assignee: 'cc-1' });
    const failed = await get('pw');
    expect(failed.status).toBe(502);
    expect(await code(failed)).toBe('HERDR_READ_FAILED');

    for (let i = 0; i < MAX_FAILURES_PER_WINDOW; i++) await get(`guess ${i}`);
    const locked = await get('pw');
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('Retry-After'))).toBeGreaterThan(0);
    await close();
  });
});

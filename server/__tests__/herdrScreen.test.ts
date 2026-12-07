import { describe, expect, it, vi } from 'vitest';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';
import { FAILURE_WINDOW_MS, LOGIN_TTL_MS, MAX_FAILURES_PER_WINDOW, createAgentScreen } from '../herdrScreen.ts';
import { createScenarioServer, type ScenarioServerOptions } from '../scenarioServer.ts';
import { agentLogin, listen } from './sseTestClient.ts';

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

  it('issues a login that holds for 30 days, under this password only', () => {
    let now = 1_000;
    const screen = createAgentScreen({ password: 'pw', run: async () => '', now: () => now });
    const token = screen.issue();
    expect(screen.verify(token)).toBe(true);
    expect(screen.verify(undefined)).toBe(false);
    expect(screen.verify(token.replace(/^\d+/, String(now + LOGIN_TTL_MS * 2)))).toBe(false);
    expect(createAgentScreen({ password: 'other', run: async () => '', now: () => now }).verify(token)).toBe(false);
    now += LOGIN_TTL_MS;
    expect(screen.verify(token)).toBe(false);
  });
});

async function setup(options: ScenarioServerOptions) {
  const registry = new WorkspaceRegistry();
  const runtime = createScenarioServer({ registry, ...options });
  const http = await listen((req, res) => runtime.middleware(req, res, () => res.writeHead(404).end()));
  const url = `${http.baseUrl}/api/projects/demo/investigations/inc-4127/agent-screen`;
  const get = (cookie?: string, origin?: string) => fetch(url, { headers: { ...(cookie ? { Cookie: cookie } : {}), ...(origin ? { Origin: origin } : {}) } });
  const login = (password: string) => agentLogin(http.baseUrl, password);
  return { registry, get, login, baseUrl: http.baseUrl, close: async () => (await runtime.dispose(), await http.close()) };
}

const code = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

describe('agent login route', () => {
  it('sets an HttpOnly cookie for 30 days on the right password only, and clears it on logout', async () => {
    const { login, baseUrl, close } = await setup({ agentScreen: { password: 'ぱすわーど pw' } });
    const wrong = await login('ｐｗ');
    expect(wrong.res.status).toBe(401);
    expect(wrong.cookie).toBeUndefined();

    const right = await login('ぱすわーど pw');
    expect(right.res.status).toBe(200);
    expect(right.res.headers.get('set-cookie')).toMatch(/^verigraph_agent_login=\d+\.[\w-]+; Path=\/api; Max-Age=2592000; HttpOnly; SameSite=Strict$/);
    const info = (cookie?: string) => fetch(`${baseUrl}/api/server`, { headers: cookie ? { Cookie: cookie } : {} }).then((r) => r.json());
    expect(await info(right.cookie)).toMatchObject({ agentLogin: { loggedIn: true } });
    expect(await info()).toMatchObject({ agentLogin: { loggedIn: false } });

    const out = await fetch(`${baseUrl}/api/agent-login`, { method: 'DELETE', headers: { Cookie: right.cookie! } });
    expect(out.headers.get('set-cookie')).toMatch(/^verigraph_agent_login=; Path=\/api; Max-Age=0;/);
    await close();
  });

  it('refuses another site and answers 404 without a password configured', async () => {
    const { baseUrl, close } = await setup({ agentScreen: { password: 'pw' } });
    expect((await agentLogin(baseUrl, 'pw', { Origin: 'http://evil.example' })).res.status).toBe(403);
    await close();
    const bare = await setup({});
    expect(await code((await bare.login('pw')).res)).toBe('AGENT_SCREEN_DISABLED');
    expect(await (await fetch(`${bare.baseUrl}/api/server`)).json()).not.toHaveProperty('agentLogin');
    await bare.close();
  });

  it('answers 429 with Retry-After once guesses run out', async () => {
    const { login, close } = await setup({ agentScreen: { password: 'pw' } });
    for (let i = 0; i < MAX_FAILURES_PER_WINDOW; i++) await login(`guess ${i}`);
    const locked = await login('pw');
    expect(locked.res.status).toBe(429);
    expect(Number(locked.res.headers.get('Retry-After'))).toBeGreaterThan(0);
    await close();
  });
});

describe('agent screen route', () => {
  it('stays closed without a password configured', async () => {
    const { get, close } = await setup({});
    const res = await get();
    expect(res.status).toBe(404);
    expect(await code(res)).toBe('AGENT_SCREEN_DISABLED');
    await close();
  });

  it("reads only the assignee's pane, after logging in", async () => {
    const run = vi.fn(async (_target: string, paneId: string) => `screen of ${paneId}\n`);
    const { registry, get, login, close } = await setup({ agentScreen: { password: 'pw', run } });
    const { cookie } = await login('pw');

    expect(await code(await get())).toBe('PASSWORD_REQUIRED');
    expect((await get('verigraph_agent_login=1.forged')).status).toBe(401);
    expect((await get(cookie, 'http://evil.example')).status).toBe(403);
    expect(await code(await get(cookie))).toBe('NO_ASSIGNEE');

    registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    registry.setHerdrAgents(new Map([['cc-1', { paneId: 'w1:p2', status: 'working', target: 'session:default' }]]));
    registry.updateInvestigation('demo', 'inc-4127', { assignee: 'cc-1' });
    const ok = await get(cookie);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ paneId: 'w1:p2', text: 'screen of w1:p2\n' });
    expect(run).toHaveBeenCalledWith('session:default', 'w1:p2', 'recent-unwrapped');

    registry.setHerdrAgents(new Map());
    expect(await code(await get(cookie))).toBe('AGENT_NOT_RUNNING');
    expect(run).toHaveBeenCalledTimes(1);
    await close();
  });

  it('reads only the visible screen while herdr refuses history because the agent works', async () => {
    const run = vi.fn(async (_target: string, _paneId: string, source: string) => {
      if (source === 'visible') return 'visible screen\n';
      throw new Error('{"error":{"code":"agent_not_idle","message":"cannot read 200 lines while w1:p2 is working"},"id":"cli:agent:read"}');
    });
    const { registry, get, login, close } = await setup({ agentScreen: { password: 'pw', run } });
    registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    registry.setHerdrAgents(new Map([['cc-1', { paneId: 'w1:p2', status: 'working', target: 'session:default' }]]));
    registry.updateInvestigation('demo', 'inc-4127', { assignee: 'cc-1' });
    const ok = await get((await login('pw')).cookie);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ paneId: 'w1:p2', text: 'visible screen\n', visibleOnly: true });
    expect(run.mock.calls.map((c) => c[2])).toEqual(['recent-unwrapped', 'visible']);
    await close();
  });

  it('answers 502 when herdr fails', async () => {
    const run = vi.fn(async () => {
      throw new Error('agent target w1:p2 not found');
    });
    const { registry, get, login, close } = await setup({ agentScreen: { password: 'pw', run } });
    registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    registry.setHerdrAgents(new Map([['cc-1', { paneId: 'w1:p2', status: 'idle', target: 'session:default' }]]));
    registry.updateInvestigation('demo', 'inc-4127', { assignee: 'cc-1' });
    const failed = await get((await login('pw')).cookie);
    expect(failed.status).toBe(502);
    expect(await code(failed)).toBe('HERDR_READ_FAILED');
    await close();
  });
});

describe('server update route', () => {
  const update = vi.fn(async () => ({ status: 'up_to_date' as const }));
  // A proxy header makes the request count as another machine's.
  const remote = { 'X-Forwarded-For': '192.0.2.10' };
  const post = (baseUrl: string, headers: Record<string, string> = {}) => fetch(`${baseUrl}/api/server/update`, { method: 'POST', headers });

  it('lets this machine update without a login, and offers it in the server info', async () => {
    const { baseUrl, close } = await setup({ update });
    expect(await (await fetch(`${baseUrl}/api/server`)).json()).toMatchObject({ canUpdate: true });
    const res = await post(baseUrl);
    expect(await res.json()).toEqual({ status: 'up_to_date' });
    expect(update).toHaveBeenCalledTimes(1);
    await close();
  });

  it('lets another machine update only when logged in', async () => {
    update.mockClear();
    const { baseUrl, login, close } = await setup({ update, agentScreen: { password: 'pw' } });
    expect(await (await fetch(`${baseUrl}/api/server`, { headers: remote })).json()).not.toHaveProperty('canUpdate');
    expect(await code(await post(baseUrl, remote))).toBe('PASSWORD_REQUIRED');
    const { cookie } = await login('pw');
    expect(await (await fetch(`${baseUrl}/api/server`, { headers: { ...remote, Cookie: cookie! } })).json()).toMatchObject({ canUpdate: true });
    expect((await post(baseUrl, { ...remote, Cookie: cookie! })).status).toBe(200);
    expect(update).toHaveBeenCalledTimes(1);
    await close();
  });

  it('answers 404 outside `npm start`, and refuses another machine with no password configured', async () => {
    const bare = await setup({});
    expect(await code(await post(bare.baseUrl))).toBe('UPDATE_DISABLED');
    expect(await (await fetch(`${bare.baseUrl}/api/server`)).json()).not.toHaveProperty('canUpdate');
    await bare.close();
    const open = await setup({ update });
    expect(await code(await post(open.baseUrl, remote))).toBe('AGENT_SCREEN_DISABLED');
    await open.close();
  });
});

describe('settings from another machine', () => {
  const remote = { 'X-Forwarded-For': '192.0.2.10', 'Content-Type': 'application/json' };
  const put = (baseUrl: string, path: string, body: unknown, headers: Record<string, string>) =>
    fetch(`${baseUrl}/api/${path}`, { method: 'PUT', headers, body: JSON.stringify(body) });

  it('lets a logged-in machine change alerts and the model judge, and refuses one that is not', async () => {
    const { baseUrl, login, close } = await setup({ agentScreen: { password: 'pw' }, suggestModel: vi.fn() });
    expect((await put(baseUrl, 'alerts', { speech: true }, remote)).status).toBe(403);
    const { cookie } = await login('pw');
    const authed = { ...remote, Cookie: cookie! };
    expect(await (await put(baseUrl, 'alerts', { speech: true }, authed)).json()).toMatchObject({ speech: true, canEdit: true });
    expect((await put(baseUrl, 'model-judge', { judge: 'haiku' }, authed)).status).toBe(200);
    await close();
  });
});

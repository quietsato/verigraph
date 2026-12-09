import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GraphNode } from '../../src/domain/types.ts';
import { HUMAN_ACTOR, type HerdrAgent, type HerdrTarget, type WorkspaceSnapshot } from '../../src/domain/workspace.ts';
import { QUICK_TASKS_API_PATH, ALERTS_API_PATH, BEHAVIOR_API_PATH, HERDR_API_PATH, MODEL_JUDGE_API_PATH, WORKSPACE_API_PATHS, WORKSPACE_SSE_EVENT } from '../../src/sse/protocol.ts';
import { createPresetExtractor } from '../presetExtractor.ts';
import type { AgentsListener } from '../herdrAgents.ts';
import { createScenarioServer, type ScenarioServerOptions } from '../scenarioServer.ts';
import { agentLogin, connectSse, listen, waitUntil } from './sseTestClient.ts';

const HOOK = fileURLToPath(new URL('../../scripts/verigraph-claude-hook.mjs', import.meta.url));

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function setup(options: ScenarioServerOptions = {}) {
  const runtime = createScenarioServer({ intervalMs: 100, ...options });
  const http = await listen((req, res) => runtime.middleware(req, res, () => res.writeHead(404).end()));
  cleanups.push(() => runtime.dispose(), http.close);

  let rpcId = 0;
  const addSymptom = async (meta?: Record<string, unknown>): Promise<GraphNode> => {
    const res = await fetch(`${http.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: ++rpcId,
        method: 'tools/call',
        params: { name: 'verigraph_add_symptom', arguments: { title: `s${rpcId}`, projectId: 'demo', investigationId: 'inc-4127' }, ...(meta ? { _meta: meta } : {}) },
      }),
    });
    const { result } = (await res.json()) as { result: { isError?: boolean; structuredContent: { node: GraphNode } } };
    expect(result.isError).toBeFalsy();
    // The reply names the node; who wrote it is on the node itself.
    return runtime.registry.getInvestigation('demo', 'inc-4127')!.store.getNode(result.structuredContent.node.id)!;
  };
  const register = (body: unknown) =>
    fetch(`${http.baseUrl}/api/claude-code/tool-uses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { ...http, runtime, addSymptom, register };
}

function runHook(stdin: string, verigraphUrl: string) {
  return new Promise<{ code: number | null; stdout: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [HOOK], { env: { ...process.env, VERIGRAPH_URL: verigraphUrl }, stdio: ['pipe', 'pipe', 'ignore'] });
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (c: string) => (stdout += c));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout }));
    child.stdin.end(stdin);
  });
}

describe('client resume info on MCP writes', () => {
  it('records the Antigravity conversation from tools/call _meta', async () => {
    const { addSymptom } = await setup();
    const node = await addSymptom({ 'antigravity.google/conversation_id': '6e01dd1d-8da0-461b-82af-9abe0f1edf5c' });
    expect(node.createdBy?.resume).toEqual({ client: 'antigravity', sessionId: '6e01dd1d-8da0-461b-82af-9abe0f1edf5c' });
  });

  it('matches a Claude Code tool use registered by the hook script, once', async () => {
    const { baseUrl, addSymptom } = await setup();
    const hookInput = { session_id: 'b02908b9-38ea-49db-bbcd-f267b50a29d0', cwd: '/work/repo', tool_use_id: 'toolu_01abc', tool_name: 'mcp__verigraph__verigraph_add_symptom' };
    const hook = await runHook(JSON.stringify(hookInput), baseUrl);
    expect(hook).toEqual({ code: 0, stdout: '' });

    const node = await addSymptom({ 'claudecode/toolUseId': 'toolu_01abc' });
    expect(node.createdBy?.resume).toEqual({ client: 'claude-code', sessionId: 'b02908b9-38ea-49db-bbcd-f267b50a29d0', cwd: '/work/repo' });
    const again = await addSymptom({ 'claudecode/toolUseId': 'toolu_01abc' });
    expect(again.createdBy?.resume).toBeUndefined();
  });

  it('writes without resume info when the keys are missing, unknown or malformed', async () => {
    const { addSymptom, register } = await setup();
    expect((await addSymptom()).createdBy?.resume).toBeUndefined();
    expect((await addSymptom({ 'claudecode/toolUseId': 'toolu_never_registered' })).createdBy?.resume).toBeUndefined();
    expect((await addSymptom({ 'antigravity.google/conversation_id': 'x; rm -rf ~' })).createdBy?.resume).toBeUndefined();

    expect((await register({ toolUseId: 'toolu_bad', sessionId: '$(whoami)', cwd: '/work' })).status).toBe(400);
    expect((await register({ toolUseId: 'toolu_bad', sessionId: 'abc' })).status).toBe(400);
    expect((await addSymptom({ 'claudecode/toolUseId': 'toolu_bad' })).createdBy?.resume).toBeUndefined();
  });

  it('hook script stays silent and succeeds when Verigraph is down', async () => {
    const hook = await runHook(JSON.stringify({ session_id: 'a', cwd: '/w', tool_use_id: 't' }), 'http://127.0.0.1:9');
    expect(hook).toEqual({ code: 0, stdout: '' });
  });
});

describe('herdr agents behind active sessions', () => {
  it('watches herdr only while a browser follows the workspace and lists the agent of a Claude Code session', async () => {
    let report: AgentsListener = () => {};
    const watcher = { start: vi.fn(), stop: vi.fn() };
    const { baseUrl, runtime, addSymptom, register } = await setup({
      watchHerdr: (onAgents) => {
        report = onAgents;
        return watcher;
      },
    });
    expect(watcher.start).not.toHaveBeenCalled();

    const conn = await connectSse(baseUrl, WORKSPACE_API_PATHS.events);
    expect(watcher.start).toHaveBeenCalledTimes(1);
    await register({ toolUseId: 'toolu_herdr', sessionId: 'cc-herdr', cwd: '/work/repo' });
    await addSymptom({ 'claudecode/toolUseId': 'toolu_herdr' });

    runtime.registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    const agent: HerdrAgent = { target: 'session:default', paneId: 'w1:p1', status: 'idle', name: 'cart', title: 'Cart errors' };
    report(new Map([['cc-herdr', agent]]));
    const demo = () =>
      conn
        .frames()
        .filter((f) => f.event === WORKSPACE_SSE_EVENT && f.data !== undefined)
        .map((f) => JSON.parse(f.data!) as WorkspaceSnapshot)
        .at(-1)
        ?.projects.flatMap((p) => p.investigations)
        .find((i) => i.activeSessions.length > 0);
    await waitUntil(() => demo()?.agents !== undefined);
    expect(demo()?.agents).toEqual([agent]);

    conn.close();
    await waitUntil(() => watcher.stop.mock.calls.length > 0);
  });

  it('tells the agent through herdr when the UI asks, and only from a local page', async () => {
    let report: AgentsListener = () => {};
    const watcher = { start: vi.fn(), stop: vi.fn() };
    const run = vi.fn(async () => {});
    const { baseUrl, runtime, addSymptom, register } = await setup({
      watchHerdr: (onAgents) => {
        report = onAgents;
        return watcher;
      },
      herdrPoke: { run, autoAfterMs: 60_000 },
    });
    // Sending on its own needs herdr's agents without a browser open.
    expect(watcher.start).toHaveBeenCalledTimes(1);

    await register({ toolUseId: 'toolu_poke', sessionId: 'cc-poke', cwd: '/work/repo' });
    const node = await addSymptom({ 'claudecode/toolUseId': 'toolu_poke' });
    runtime.registry.getInvestigation('demo', 'inc-4127')!.agent.withActor(HUMAN_ACTOR).requestAgent(node.id, 'How far along are you?');
    runtime.registry.setHerdrSettings({ watch: ['session:default'], send: ['session:default'] });
    report(new Map([['cc-poke', { target: 'session:default', paneId: 'w1:p1', status: 'idle' }]]));

    const url = `${baseUrl}/api/projects/demo/investigations/inc-4127/poke`;
    const poke = await fetch(url, { method: 'POST' });
    expect(poke.status).toBe(200);
    expect(await poke.json()).toEqual({ sent: ['w1:p1'], skipped: [] });
    expect(run).toHaveBeenCalledTimes(1);

    // GET only checks that this page may send.
    expect(await (await fetch(url)).json()).toEqual({ ok: true });
    expect((await fetch(url, { method: 'PUT' })).status).toBe(405);
    expect((await fetch(url, { method: 'POST', headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    // A proxy on this machine connects from loopback on behalf of other machines.
    expect((await fetch(url, { method: 'POST', headers: { 'X-Forwarded-For': '192.0.2.10' } })).status).toBe(403);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('closes the workspace of a resolved or archived investigation when the UI asks, and only from a local page', async () => {
    const removeWorktree = vi.fn(async () => {});
    const { baseUrl, runtime } = await setup({ herdrPoke: { run: async () => {}, removeWorktree } });
    const { registry } = runtime;
    registry.setHerdrSettings({ watch: ['session:default'], send: ['session:default'] });
    registry.setHerdrAgents(new Map([['cc-done', { target: 'session:default', paneId: 'w9:p1', workspaceId: 'w9', status: 'idle' }]]));
    registry.updateInvestigation('demo', 'inc-4127', { assignee: 'cc-done' });
    const url = `${baseUrl}/api/projects/demo/investigations/inc-4127/clean-up`;

    // Only a resolved or archived investigation; an open one keeps its agent.
    expect((await fetch(url, { method: 'POST' })).status).toBe(409);
    registry.updateInvestigation('demo', 'inc-4127', { status: 'resolved' });
    expect((await fetch(url, { method: 'POST', headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await fetch(url)).status).toBe(405);
    expect(removeWorktree).not.toHaveBeenCalled();
    expect(await (await fetch(url, { method: 'POST' })).json()).toEqual({ outcome: 'closed' });
    expect(removeWorktree).toHaveBeenCalledWith('session:default', 'w9');
    registry.updateInvestigation('demo', 'inc-4127', { status: 'archived' });
    expect(await (await fetch(url, { method: 'POST' })).json()).toEqual({ outcome: 'closed' });
  });

  it('lists the herdr servers with the settings, and saves which to watch and send to', async () => {
    const local: HerdrTarget = { id: 'session:default', kind: 'session', label: 'default', available: true };
    const { baseUrl, runtime } = await setup({ herdrTargets: async () => [local], herdrPoke: {} });
    const url = `${baseUrl}${HERDR_API_PATH}`;
    const put = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

    expect(await (await fetch(url)).json()).toEqual({ watch: [], send: [], targets: [local], canEdit: true });

    // A machine that is gone stays listed while it is watched, so it can be turned off.
    const saved = await put({ watch: ['session:default'], send: ['machine:m1'] });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({
      watch: ['session:default', 'machine:m1'],
      send: ['machine:m1'],
      targets: [local, { id: 'machine:m1', kind: 'machine', label: 'm1', available: false }],
      canEdit: true,
    });
    expect(runtime.registry.getHerdrSettings().send).toEqual(['machine:m1']);

    expect((await put({ watch: ['default'], send: [] })).status).toBe(400);
    const tooLarge = await put({ watch: ['x'.repeat(20_000)], send: [] });
    expect({ status: tooLarge.status, body: await tooLarge.json() }).toMatchObject({ status: 413, body: { error: { code: 'PAYLOAD_TOO_LARGE' } } });
    expect((await put({ watch: [], send: [] }, { Origin: 'https://evil.example' })).status).toBe(403);
    // A proxy on this machine connects from loopback on behalf of other machines.
    expect((await put({ watch: [], send: [] }, { 'X-Forwarded-For': '192.0.2.10' })).status).toBe(403);
    expect((await put({ watch: [], send: [] }, { Via: '1.1 proxy.example.local' })).status).toBe(403);
    expect(await (await fetch(url, { headers: { Forwarded: 'for=192.0.2.10' } })).json()).toMatchObject({ canEdit: false });
    expect((await fetch(url, { method: 'POST' })).status).toBe(405);
  });

  it('starts a herdr agent in charge from a local page, on a server sending is on for, and remembers the repository', async () => {
    const local: HerdrTarget = { id: 'session:default', kind: 'session', label: 'default', available: true };
    const launchAgent = vi.fn(async () => ({ conversationId: 'cc-new', name: 'inc-4127', paneId: 'w2:p1', blocked: false }));
    const { baseUrl, runtime, register, addSymptom } = await setup({ herdrTargets: async () => [local], herdrPoke: {}, launchAgent });
    const url = `${baseUrl}/api/projects/demo/investigations/inc-4127/launch-agent`;
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

    // Without sending on, nothing is offered and nothing starts.
    expect(await (await fetch(url)).json()).toEqual({ targets: [] });
    expect((await post({ target: 'session:default', cwd: '/work/repo', worktree: true })).status).toBe(403);

    runtime.registry.setHerdrSettings({ watch: ['session:default'], send: ['session:default'] });
    // The directory is guessed from where the project's agents last worked.
    await register({ toolUseId: 'toolu_cwd', sessionId: 'cc-old', cwd: '/' });
    await addSymptom({ 'claudecode/toolUseId': 'toolu_cwd' });
    expect(await (await fetch(url)).json()).toMatchObject({ targets: [local], cwd: '/' });

    expect((await post({ target: 'session:default', cwd: 'repo', worktree: true })).status).toBe(400);
    expect((await post({ target: 'session:default', cwd: '/work/repo', worktree: true }, { 'X-Forwarded-For': '192.0.2.10' })).status).toBe(403);
    expect(launchAgent).not.toHaveBeenCalled();

    const ok = await post({ target: 'session:default', cwd: '/work/repo', worktree: true });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ name: 'inc-4127', paneId: 'w2:p1', blocked: false });
    expect(launchAgent).toHaveBeenCalledWith({
      projectId: 'demo',
      investigationId: 'inc-4127',
      target: 'session:default',
      cwd: '/work/repo',
      worktree: true,
      takenNames: [],
    });
    expect(runtime.registry.getInvestigation('demo', 'inc-4127')!.meta.assignee).toEqual({ conversationId: 'cc-new', linkedBy: 'human' });
    // A remembered directory or an agent's directory that has since been removed, like a worktree cleaned up after its merge, is not offered.
    expect((await (await fetch(url)).json()).cwd).toBe('/');
    await register({ toolUseId: 'toolu_gone', sessionId: 'cc-gone', cwd: '/nonexistent/verigraph-worktree' });
    await addSymptom({ 'claudecode/toolUseId': 'toolu_gone' });
    expect((await (await fetch(url)).json()).cwd).toBeUndefined();

    expect((await post({ target: 'session:default', cwd: tmpdir(), worktree: true })).status).toBe(200);
    expect((await (await fetch(url)).json()).cwd).toBe(tmpdir());
    // The project's defaults are the same, for settings chosen before the investigation exists.
    const defaults = `${baseUrl}/api/projects/demo/launch-agent`;
    expect(await (await fetch(defaults)).json()).toEqual({ targets: [local], cwd: tmpdir() });
    expect((await fetch(defaults, { headers: { 'X-Forwarded-For': '192.0.2.10' } })).status).toBe(403);
    expect((await fetch(`${baseUrl}/api/projects/nope/launch-agent`)).status).toBe(404);
  });

  it('offers the last Claude Code writer to resume, and resumes only that one, in its own directory, while herdr does not run it', async () => {
    const local: HerdrTarget = { id: 'session:default', kind: 'session', label: 'default', available: true };
    const launchAgent = vi.fn(async () => ({ conversationId: 'cc-old', name: 'inc-4127', paneId: 'w2:p1', blocked: false }));
    const { baseUrl, runtime, register, addSymptom } = await setup({ herdrTargets: async () => [local], herdrPoke: {}, launchAgent });
    runtime.registry.setHerdrSettings({ watch: ['session:default'], send: ['session:default'] });
    const url = `${baseUrl}/api/projects/demo/investigations/inc-4127/launch-agent`;
    const post = (body: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const resumeOf = async () => (await (await fetch(url)).json()).resume;

    await register({ toolUseId: 'toolu_gone', sessionId: 'cc-gone', cwd: '/nonexistent/verigraph-worktree' });
    await addSymptom({ 'claudecode/toolUseId': 'toolu_gone' });
    expect(await resumeOf()).toMatchObject({ sessionId: 'cc-gone', missing: true, running: false });

    await register({ toolUseId: 'toolu_old', sessionId: 'cc-old', cwd: '/' });
    await addSymptom({ 'claudecode/toolUseId': 'toolu_old' });
    expect(await resumeOf()).toMatchObject({ sessionId: 'cc-old', cwd: '/', missing: false, running: false });

    const body = { target: 'session:default', cwd: '/work/repo', worktree: true };
    expect((await post({ ...body, resume: 'cc-gone' })).status).toBe(409);
    runtime.registry.setHerdrAgents(new Map([['cc-old', { target: 'session:default', paneId: 'w1:p1', status: 'idle' as const }]]));
    expect(await resumeOf()).toMatchObject({ running: true });
    expect((await post({ ...body, resume: 'cc-old' })).status).toBe(409);
    expect(launchAgent).not.toHaveBeenCalled();

    runtime.registry.setHerdrAgents(new Map());
    expect((await post({ ...body, resume: 'cc-old' })).status).toBe(200);
    expect(launchAgent).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/', worktree: false, resume: 'cc-old' }));
    expect(runtime.registry.getInvestigation('demo', 'inc-4127')!.meta.assignee).toEqual({ conversationId: 'cc-old', linkedBy: 'human' });
    // The resumed directory is not taken as the repository for the next new agent.
    expect(runtime.registry.getLaunchDir('demo')).toBeUndefined();
  });

  it('passes the chosen model, and suggests one from the objectives, falling back to Sonnet when the judge fails', async () => {
    const local: HerdrTarget = { id: 'session:default', kind: 'session', label: 'default', available: true };
    const launchAgent = vi.fn(async () => ({ conversationId: 'cc-new', name: 'inc-4127', paneId: 'w2:p1', blocked: false }));
    const suggestModel = vi.fn(async () => ({ model: 'opus' as const, reason: 'Redesign across parts' }));
    const { baseUrl, runtime } = await setup({ herdrTargets: async () => [local], herdrPoke: {}, launchAgent, suggestModel });
    runtime.registry.setHerdrSettings({ watch: ['session:default'], send: ['session:default'] });
    const url = `${baseUrl}/api/projects/demo/investigations/inc-4127/launch-agent`;
    const post = (body: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

    expect((await post({ target: 'session:default', cwd: '/work/repo', worktree: true, model: 'haiku' })).status).toBe(400);
    expect((await post({ target: 'session:default', cwd: '/work/repo', worktree: true, model: 'opus' })).status).toBe(200);
    expect(launchAgent).toHaveBeenCalledWith(expect.objectContaining({ model: 'opus' }));

    const at = '2026-12-06T00:00:00Z';
    runtime.registry.getInvestigation('demo', 'inc-4127')!.store.addNode({
      id: 'O1', kind: 'objective', title: 'Rework sync', detail: 'Writes collide', doneWhen: 'No conflicts', createdAt: at, updatedAt: at,
    });
    expect(await (await fetch(`${url}/model?locale=en`)).json()).toEqual({ model: 'opus', reason: 'Redesign across parts' });
    expect(suggestModel).toHaveBeenCalledWith('Rework sync\nWrites collide\nNo conflicts', 'en', undefined);
    expect((await fetch(`${url}/model`, { headers: { 'X-Forwarded-For': '192.0.2.10' } })).status).toBe(403);

    suggestModel.mockRejectedValueOnce(new Error('claude is not installed'));
    expect(await (await fetch(`${url}/model`)).json()).toEqual({ model: 'sonnet', fallback: true });
  });

  it('switches the judge to Jev from the settings for the next judgment, only with a key and only from this machine', async () => {
    const local: HerdrTarget = { id: 'session:default', kind: 'session', label: 'default', available: true };
    const launchAgent = vi.fn(async () => ({ conversationId: 'cc-new', name: 'inc-4127', paneId: 'w2:p1', blocked: false }));
    const suggestModel = vi.fn(async () => ({ model: 'sonnet' as const, reason: 'Haiku' }));
    const jevSuggestModel = vi.fn(async () => ({ model: 'opus' as const, reason: 'Jev' }));
    const { baseUrl, runtime } = await setup({ herdrTargets: async () => [local], herdrPoke: {}, launchAgent, suggestModel, jevSuggestModel });
    const url = `${baseUrl}${MODEL_JUDGE_API_PATH}`;
    const judge = () => fetch(`${baseUrl}/api/projects/demo/investigations/inc-4127/launch-agent/model`).then((res) => res.json());
    const put = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

    expect(await (await fetch(url)).json()).toEqual({ judge: 'haiku', jevAvailable: true, canEdit: true });
    expect(await judge()).toEqual({ model: 'sonnet', reason: 'Haiku' });

    expect(await (await put({ judge: 'jev' })).json()).toEqual({ judge: 'jev', jevAvailable: true, canEdit: true });
    expect(await judge()).toEqual({ model: 'opus', reason: 'Jev' });
    expect(runtime.registry.getModelJudge()).toBe('jev');

    expect((await put({ judge: 'gpt' })).status).toBe(400);
    expect((await put({ judge: 'haiku' }, { 'X-Forwarded-For': '192.0.2.10' })).status).toBe(403);
    expect(await (await fetch(url, { headers: { Forwarded: 'for=192.0.2.10' } })).json()).toMatchObject({ canEdit: false });
  });

  it('turns agent alerts on and off from this machine only', async () => {
    const { baseUrl, runtime } = await setup({});
    const url = `${baseUrl}${ALERTS_API_PATH}`;
    const put = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

    expect(await (await fetch(url)).json()).toEqual({ notifications: true, speech: true, canEdit: true });
    expect(await (await put({ speech: false })).json()).toEqual({ notifications: true, speech: false, canEdit: true });
    expect(runtime.registry.toPersistedState()).toMatchObject({ alerts: { notifications: true, speech: false } });
    expect((await put({ speech: 'off' })).status).toBe(400);
    expect((await put({ speech: true }, { 'X-Forwarded-For': '192.0.2.10' })).status).toBe(403);
  });

  it('changes the behavior settings without a restart, keeps the ones an environment variable fixes, and checks what it stores', async () => {
    let extractHours = () => -1;
    const { baseUrl, runtime } = await setup({
      behaviorEnv: { autoPokeMinutes: 5 },
      extractPresets: (registry, behavior) => {
        extractHours = () => behavior().presetExtractHours;
        return createPresetExtractor({ registry, run: async () => '', intervalHours: extractHours });
      },
    });
    const url = `${baseUrl}${BEHAVIOR_API_PATH}`;
    const put = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

    expect(await (await fetch(url)).json()).toEqual({
      autoPokeMinutes: 5,
      nextStepAskMinutes: 15,
      presetExtractHours: 24,
      invariantsMode: 'warn',
      locked: { autoPokeMinutes: 'VERIGRAPH_HERDR_AUTO_POKE_MINUTES' },
      canEdit: true,
      canLowerChecks: false,
      loginAvailable: false,
    });
    expect(await (await put({ presetExtractHours: 0, invariantsMode: 'enforce' })).json()).toMatchObject({ presetExtractHours: 0, invariantsMode: 'enforce' });
    expect(extractHours()).toBe(0);
    expect(runtime.registry.toPersistedState()).toMatchObject({ behavior: { presetExtractHours: 0, invariantsMode: 'enforce' } });

    const added = (await (await fetch(`${baseUrl}/api/graph/hypotheses`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Cache eviction race' }) })).json()) as { node: { id: string } };
    const validate = await fetch(`${baseUrl}/api/graph/hypotheses/${added.node.id}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'validated' }) });
    expect(validate.status).toBe(422);

    const fixed = await put({ autoPokeMinutes: 0 });
    expect(fixed.status).toBe(409);
    expect(await fixed.text()).toContain('VERIGRAPH_HERDR_AUTO_POKE_MINUTES');
    expect((await put({ nextStepAskMinutes: 1.5 })).status).toBe(400);
    expect((await put({ invariantsMode: 'strict' })).status).toBe(400);
    expect((await put({ nextStepAskMinutes: 30 }, { 'X-Forwarded-For': '192.0.2.10' })).status).toBe(403);
  });

  it('lowers the graph checks only from a browser logged in with the agent view password, even on this machine', async () => {
    const { baseUrl, runtime } = await setup({ agentScreen: { password: 'pw', run: async () => '' } });
    const url = `${baseUrl}${BEHAVIOR_API_PATH}`;
    const put = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const { cookie } = await agentLogin(baseUrl, 'pw');

    expect((await put({ invariantsMode: 'enforce' })).status).toBe(200);
    const refused = await put({ invariantsMode: 'warn', nextStepAskMinutes: 30 });
    expect({ status: refused.status, body: await refused.json() }).toMatchObject({ status: 403, body: { error: { code: 'LOGIN_REQUIRED' } } });
    expect(runtime.registry.getBehavior()).toEqual({ invariantsMode: 'enforce' });
    expect((await put({ invariantsMode: 'off' }, { Cookie: 'verigraph_agent_login=1.forged' })).status).toBe(403);

    const lowered = await put({ invariantsMode: 'off' }, { Cookie: cookie! });
    expect(await lowered.json()).toMatchObject({ invariantsMode: 'off', canLowerChecks: true, loginAvailable: true });
  });

  it('tells this machine to set a password before it lowers the graph checks when the server has none', async () => {
    const { baseUrl } = await setup({});
    const put = (body: unknown) => fetch(`${baseUrl}${BEHAVIOR_API_PATH}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect((await put({ invariantsMode: 'enforce' })).status).toBe(200);
    const refused = await put({ invariantsMode: 'warn' });
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain('VERIGRAPH_AGENT_VIEW_PASSWORD');
  });

  it('saves the quick tasks as one list from this machine only, and refuses a task it could not start', async () => {
    const { baseUrl, runtime } = await setup({});
    const url = `${baseUrl}${QUICK_TASKS_API_PATH}`;
    const put = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const task = {
      id: 'q1', name: 'PR review', input: 'pr', repo: 'example/shop', prompt: 'Review {{pr.url}}', title: 'Review #{{pr.number}}',
      projectId: 'demo', target: 'session:default', cwd: '/repos/shop', worktree: true, enabled: true, launches: 0,
    };

    expect(await (await fetch(url)).json()).toEqual({ tasks: [], canEdit: true });
    expect(await (await put({ tasks: [task] })).json()).toEqual({ tasks: [task], canEdit: true });
    expect(runtime.registry.toPersistedState()).toMatchObject({ quickTasks: [task] });
    expect((await put({ tasks: [{ ...task, repo: 'not a repository' }] })).status).toBe(400);
    expect((await put({ tasks: [{ ...task, repo: '' }] })).status).toBe(400);
    expect((await put({ tasks: [task, task] })).status).toBe(400);
    expect((await put({ tasks: [] }, { 'X-Forwarded-For': '192.0.2.10' })).status).toBe(403);
    expect(runtime.registry.listQuickTasks()).toEqual([task]);
  });

  it('keeps judging with Haiku when Jev is saved but the server has no key, and refuses to choose Jev', async () => {
    const launchAgent = vi.fn(async () => ({ conversationId: 'cc-new', name: 'inc-4127', paneId: 'w2:p1', blocked: false }));
    const suggestModel = vi.fn(async () => ({ model: 'sonnet' as const, reason: 'Haiku' }));
    const { baseUrl, runtime } = await setup({ herdrPoke: {}, launchAgent, suggestModel });
    runtime.registry.setModelJudge('jev');
    const url = `${baseUrl}${MODEL_JUDGE_API_PATH}`;

    expect(await (await fetch(url)).json()).toEqual({ judge: 'jev', jevAvailable: false, canEdit: true });
    expect(await (await fetch(`${baseUrl}/api/projects/demo/investigations/inc-4127/launch-agent/model`)).json()).toEqual({ model: 'sonnet', reason: 'Haiku' });
    const refused = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ judge: 'jev' }) });
    expect({ status: refused.status, body: await refused.json() }).toMatchObject({ status: 409, body: { error: { code: 'JEV_UNAVAILABLE' } } });
  });

  it('starts an agent from another machine only after logging in with the agent view password', async () => {
    const local: HerdrTarget = { id: 'session:default', kind: 'session', label: 'default', available: true };
    const launchAgent = vi.fn(async () => ({ conversationId: 'cc-new', name: 'inc-4127', paneId: 'w2:p1', blocked: false }));
    const { baseUrl, runtime } = await setup({ herdrTargets: async () => [local], herdrPoke: {}, launchAgent, agentScreen: { password: 'pw', run: async () => '' } });
    runtime.registry.setHerdrSettings({ watch: ['session:default'], send: ['session:default'] });
    const url = `${baseUrl}/api/projects/demo/investigations/inc-4127/launch-agent`;
    const { cookie } = await agentLogin(baseUrl, 'pw', { 'X-Forwarded-For': '192.0.2.10' });
    const remote = (method: string, password?: string) =>
      fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.0.2.10', ...(password === 'pw' ? { Cookie: cookie! } : password ? { Cookie: 'verigraph_agent_login=1.forged' } : {}) },
        ...(method === 'POST' ? { body: JSON.stringify({ target: 'session:default', cwd: '/work/repo', worktree: true }) } : {}),
      });

    expect((await remote('GET')).status).toBe(401);
    expect((await remote('POST', 'wrong')).status).toBe(401);
    expect(launchAgent).not.toHaveBeenCalled();

    expect(await (await remote('GET', 'pw')).json()).toEqual({ targets: [local] });
    expect((await remote('POST', 'pw')).status).toBe(200);
    expect(launchAgent).toHaveBeenCalledTimes(1);
  });

  it('tells the agent from another machine only after logging in with the agent view password', async () => {
    const run = vi.fn(async () => {});
    const { baseUrl } = await setup({ herdrPoke: { run }, agentScreen: { password: 'pw', run: async () => '' } });
    const url = `${baseUrl}/api/projects/demo/investigations/inc-4127/poke`;
    const { cookie } = await agentLogin(baseUrl, 'pw', { 'X-Forwarded-For': '192.0.2.10' });
    const remote = (method: string, password?: string) =>
      fetch(url, { method, headers: { 'X-Forwarded-For': '192.0.2.10', ...(password === 'pw' ? { Cookie: cookie! } : password ? { Cookie: 'verigraph_agent_login=1.forged' } : {}) } });

    expect((await remote('POST')).status).toBe(401);
    expect((await remote('POST', 'wrong')).status).toBe(401);
    expect((await remote('GET', 'wrong')).status).toBe(401);
    expect(run).not.toHaveBeenCalled();

    expect(await (await remote('GET', 'pw')).json()).toEqual({ ok: true });
    expect(run).not.toHaveBeenCalled();
    const poke = await remote('POST', 'pw');
    expect(poke.status).toBe(200);
    expect(await poke.json()).toEqual({ sent: [], skipped: [] });
  });

  it('tells another machine to set the agent view password when the server has none', async () => {
    const { baseUrl } = await setup({ herdrPoke: { run: async () => {} } });
    const res = await fetch(`${baseUrl}/api/projects/demo/investigations/inc-4127/poke`, { headers: { 'X-Forwarded-For': '192.0.2.10' } });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('AGENT_SCREEN_DISABLED');
  });

  it('stops and resumes an investigation from a local page, or from another machine only after logging in', async () => {
    const run = vi.fn(async () => '');
    const { baseUrl, runtime } = await setup({ herdrStop: { run }, agentScreen: { password: 'pw', run: async () => '' } });
    const url = (action: string) => `${baseUrl}/api/projects/demo/investigations/inc-4127/${action}`;
    const remote = { 'X-Forwarded-For': '192.0.2.10' };
    const { cookie } = await agentLogin(baseUrl, 'pw', remote);

    expect((await fetch(url('stop'), { method: 'POST', headers: remote })).status).toBe(401);
    expect((await fetch(url('stop'))).status).toBe(405);
    expect(runtime.registry.getInvestigation('demo', 'inc-4127')!.meta.stopped).toBeUndefined();

    expect(await (await fetch(url('stop'), { method: 'POST' })).json()).toEqual({ sent: [], skipped: [] });
    expect(runtime.registry.getInvestigation('demo', 'inc-4127')!.meta.stopped).toBeDefined();
    const resumed = await fetch(url('resume'), { method: 'POST', headers: { ...remote, Cookie: cookie! } });
    expect(await resumed.json()).toEqual({ restarted: false, sent: [], skipped: [] });
    expect(runtime.registry.getInvestigation('demo', 'inc-4127')!.meta.stopped).toBeUndefined();
    expect((await fetch(url('stop'), { method: 'POST' })).status).toBe(200);
  });

  it('stops every investigation the user kept from the list, and only from this machine or after logging in', async () => {
    const run = vi.fn(async () => '');
    const { baseUrl, runtime } = await setup({ herdrStop: { run }, agentScreen: { password: 'pw', run: async () => '' } });
    const url = `${baseUrl}/api/stop-all`;
    const remote = { 'X-Forwarded-For': '192.0.2.10' };
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const target = { investigations: [{ projectId: 'demo', investigationId: 'inc-4127' }] };

    expect(await (await fetch(url)).json()).toEqual({ candidates: [] });
    expect((await fetch(url, { headers: remote })).status).toBe(401);
    expect((await post(target, remote)).status).toBe(401);
    expect((await post({ investigations: 'all' })).status).toBe(400);
    expect((await post({ investigations: [{ projectId: 'demo', investigationId: 'nope' }] })).status).toBe(404);
    expect(runtime.registry.getInvestigation('demo', 'inc-4127')!.meta.stopped).toBeUndefined();

    expect(await (await post(target)).json()).toEqual({ sent: [], skipped: [] });
    expect(runtime.registry.getInvestigation('demo', 'inc-4127')!.meta.stopped).toBeDefined();
  });

  it('has no poke route unless the server enables it', async () => {
    const { baseUrl } = await setup();
    expect((await fetch(`${baseUrl}/api/projects/demo/investigations/inc-4127/poke`, { method: 'POST' })).status).toBe(404);
    expect((await fetch(`${baseUrl}/api/projects/demo/investigations/inc-4127/stop`, { method: 'POST' })).status).toBe(404);
    expect((await fetch(`${baseUrl}/api/stop-all`)).status).toBe(404);
  });
});

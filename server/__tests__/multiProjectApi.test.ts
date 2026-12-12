import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GraphEvent } from '../../src/domain/events.ts';
import type { GraphNode, HypothesisGraph } from '../../src/domain/types.ts';
import type { WorkspaceSnapshot } from '../../src/domain/workspace.ts';
import { applyWorkspacePatch } from '../../src/domain/workspacePatch.ts';
import { WORKSPACE_API_PATHS, WORKSPACE_PATCH_SSE_EVENT, WORKSPACE_SSE_EVENT, workspacePaths } from '../../src/sse/protocol.ts';
import { fileDraftStore } from '../answerDrafter.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { connectSse, listen, waitUntil, type SseConnection } from './sseTestClient.ts';

const SCRIPTS = fileURLToPath(new URL('../../scripts/', import.meta.url));

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

type Json = Record<string, any>;

async function setup(draftsFile?: string) {
  const server = createScenarioServer({ intervalMs: 100, ...(draftsFile ? { draftsFile } : {}) });
  const http = await listen((req, res) =>
    server.middleware(req, res, () => {
      res.writeHead(404).end();
    }),
  );
  cleanups.push(() => server.dispose(), http.close);

  const request = async <T = Json>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${http.baseUrl}${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as T };
  };

  let rpcId = 0;
  /** One MCP client: remembers the `Mcp-Session-Id` handed out by `initialize`. */
  const mcpClient = (extraHeaders: Record<string, string> = {}) => {
    let sessionId: string | null = null;
    const rpc = async (method: string, params?: unknown, headers: Record<string, string> = {}) => {
      const res = await fetch(`${http.baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
          ...extraHeaders,
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, ...(params === undefined ? {} : { params }) }),
      });
      expect(res.status).toBe(200);
      const issued = res.headers.get('mcp-session-id');
      if (issued) sessionId = issued;
      return (await res.json()) as { result?: any; error?: { code: number; message: string } };
    };
    return {
      get sessionId() {
        return sessionId;
      },
      initialize: (clientName: string) =>
        rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: clientName, version: '1' } }),
      call: async (name: string, args: Json = {}, headers: Record<string, string> = {}) =>
        (await rpc('tools/call', { name, arguments: args }, headers)).result,
    };
  };

  return { server, baseUrl: http.baseUrl, request, mcpClient };
}

/** Parsed `workspaces` frames received so far. */
const snapshots = (conn: SseConnection): WorkspaceSnapshot[] =>
  conn
    .frames()
    .filter((f) => f.event === WORKSPACE_SSE_EVENT && f.data !== undefined)
    .map((f) => JSON.parse(f.data!) as WorkspaceSnapshot);

const errorOf = (result: { isError?: boolean; content: Array<{ text: string }> }) => {
  expect(result.isError).toBe(true);
  return JSON.parse(result.content[0]!.text).error as Json;
};

// Each script run starts a Node process. While the whole suite runs in parallel, that start can be slow enough to pass the default 5-second timeout.
const SCRIPT_TIMEOUT_MS = 20_000;

function runScript(script: string, args: string[], env: Record<string, string>, stdin?: string) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [`${SCRIPTS}${script}`, ...args], {
      env: { ...process.env, VERIGRAPH_PROJECT: '', VERIGRAPH_INVESTIGATION: '', VERIGRAPH_SESSION: '', VERIGRAPH_ACTOR: '', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (c: string) => (stdout += c));
    child.stderr.setEncoding('utf8').on('data', (c: string) => (stderr += c));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(stdin ?? '');
  });
}

describe('project & investigation REST API', () => {
  it('creates projects and investigations with isolated graphs and SSE streams', async () => {
    const { server, baseUrl, request } = await setup();

    const initial = await request<WorkspaceSnapshot>('GET', WORKSPACE_API_PATHS.projects);
    expect(initial.status).toBe(200);
    expect(initial.body.defaultTarget).toEqual({ projectId: 'demo', investigationId: 'inc-4127' });

    const created = await request('POST', '/api/projects', { name: 'Payments', id: 'payments', description: 'Card flows' });
    expect(created.status).toBe(201);
    expect(created.body.project).toMatchObject({ id: 'payments', name: 'Payments', description: 'Card flows' });
    expect((await request('POST', '/api/projects', { name: 'Again', id: 'payments' })).status).toBe(409);
    expect((await request('POST', '/api/projects', { name: 'Bad', id: 'Not Valid!' })).status).toBe(400);
    expect((await request('POST', '/api/projects', { id: 'nameless' })).body.error.code).toBe('INVALID_REQUEST');
    const slugged = await request('POST', '/api/projects', { name: 'Search Infra' });
    expect(slugged.body.project.id).toBe('search-infra');

    const a = await request('POST', workspacePaths.investigations('payments'), { title: 'Refund failures', id: 'inc-1' });
    expect(a.status).toBe(201);
    expect(a.body.investigation).toMatchObject({ id: 'inc-1', projectId: 'payments', status: 'active', nodeCount: 0, graphVersion: 0 });
    const b = await request('POST', workspacePaths.investigations('payments'), { title: 'Card declines' });
    expect(b.body.investigation.id).toBe('card-declines');
    const missing = await request('POST', workspacePaths.investigations('nope'), { title: 'x' });
    expect(missing).toMatchObject({ status: 404, body: { error: { code: 'NOT_FOUND' } } });
    const onTheFly = await request('POST', workspacePaths.investigations('ops'), { title: 'Disk', createProjectIfMissing: true, projectName: 'Ops' });
    expect(onTheFly.status).toBe(201);

    const connA = await connectSse(baseUrl, workspacePaths.events('payments', 'inc-1'));
    const connB = await connectSse(baseUrl, workspacePaths.events('payments', 'card-declines'));
    const connDefault = await connectSse(baseUrl, '/api/events');
    cleanups.push(() => connA.close(), () => connB.close(), () => connDefault.close());
    await Promise.all([connA.waitForEvents(1), connB.waitForEvents(1), connDefault.waitForEvents(1)]);

    const graphA = (sub = '') => workspacePaths.graph('payments', 'inc-1', sub);
    const graphB = (sub = '') => workspacePaths.graph('payments', 'card-declines', sub);
    expect((await request('POST', graphA('/symptoms'), { title: 'Refund 500s' })).body.node.id).toBe('S1');
    expect((await request('POST', graphA('/hypotheses'), { title: 'PSP timeout', links: [{ fromNodeId: 'S1', relation: 'suggests' }] })).status).toBe(201);
    expect((await request('POST', graphB('/symptoms'), { title: 'Declines up' })).body.node.id).toBe('S1');

    const gotA = await request<{ graph: HypothesisGraph }>('GET', graphA());
    const gotB = await request<{ graph: HypothesisGraph }>('GET', graphB());
    expect(Object.keys(gotA.body.graph.nodes).sort()).toEqual(['H1', 'S1']);
    expect(Object.keys(gotB.body.graph.nodes)).toEqual(['S1']);
    expect(gotB.body.graph.nodes.S1!.title).toBe('Declines up');
    expect(server.registry.getDefaultInvestigation().store.getGraph().nodes).toEqual({});

    // Each stream only carries its own investigation's events.
    const eventsA = await connA.waitForEvents(4);
    const eventsB = await connB.waitForEvents(2);
    expect(eventsA.slice(1).map((e) => e.type)).toEqual(['node_added', 'node_added', 'edge_added']);
    expect(eventsB.filter((e) => e.type === 'node_added').map((e) => (e as Extract<GraphEvent, { type: 'node_added' }>).payload.node.title)).toEqual(['Declines up']);
    await new Promise((r) => setTimeout(r, 30));
    expect(connDefault.events()).toHaveLength(1);

    const listed = await request('GET', workspacePaths.investigations('payments'));
    expect(listed.body.project.id).toBe('payments');
    expect(listed.body.investigations.map((i: Json) => [i.id, i.nodeCount])).toEqual([
      ['inc-1', 2],
      ['card-declines', 1],
    ]);

    const patched = await request('PATCH', workspacePaths.investigation('payments', 'inc-1'), { status: 'resolved', title: 'Refund failures (PSP)' });
    expect(patched.status).toBe(200);
    expect(patched.body.investigation).toMatchObject({ status: 'resolved', title: 'Refund failures (PSP)', nodeCount: 2 });
    expect((await request('PATCH', workspacePaths.investigation('payments', 'inc-1'), { status: 'done' })).status).toBe(400);
    expect((await request('PATCH', workspacePaths.investigation('payments', 'zzz'), { title: 'x' })).status).toBe(404);

    // Scoped scenario endpoints, rewinding included, only work on demo-backed investigations.
    const noScenario = await request('GET', workspacePaths.scenario('payments', 'inc-1', 'status'));
    expect(noScenario).toMatchObject({ status: 404, body: { error: { code: 'NO_SCENARIO' } } });
    const noRewind = await request('POST', workspacePaths.scenario('payments', 'inc-1', 'reset'));
    expect(noRewind).toMatchObject({ status: 404, body: { error: { code: 'NO_SCENARIO' } } });
    expect(server.registry.getInvestigation('payments', 'inc-1')!.store.getGraph().nodes).not.toEqual({});
    const demo = await request('POST', workspacePaths.investigations('payments'), { title: 'Demo copy', id: 'demo-copy', seedDemo: true });
    expect(demo.body.investigation.isDemo).toBe(true);
    const stepped = await request('POST', workspacePaths.scenario('payments', 'demo-copy', 'step'));
    expect(stepped.body.status.progress.completed).toBe(1);
    expect(server.getStatus().progress.completed).toBe(0);
    const started = await request('POST', workspacePaths.scenario('payments', 'demo-copy', 'start'));
    expect(started.body.playing).toBe(true);
    expect(server.getStatus().playing).toBe(false);
    expect((await request('GET', workspacePaths.scenario('payments', 'demo-copy', 'start'))).status).toBe(405);

    // Investigations and projects are archived, never deleted.
    expect((await request('DELETE', workspacePaths.investigation('payments', 'demo-copy'))).status).toBe(405);
    expect((await request('GET', workspacePaths.graph('payments', 'demo-copy'))).status).toBe(200);
    const archived = await request('PATCH', workspacePaths.project('payments'), { archived: true });
    expect(archived.body.project.archived).toBe(true);
    expect((await request('DELETE', workspacePaths.project('payments'))).status).toBe(405);
    expect(server.registry.getProject('payments')).toBeDefined();
  });

  it('lets an agent skip asking for a PR only when the gate is on and every check is reported', async () => {
    const { request } = await setup();
    await request('POST', WORKSPACE_API_PATHS.projects, { id: 'shop', name: 'Shop' });
    await request('POST', workspacePaths.investigations('shop'), { id: 'cart', title: 'Cart' });
    const graph = workspacePaths.graph('shop', 'cart');
    const agent = { 'X-Verigraph-Session': 'child' };
    await request('POST', `${graph}/symptoms`, { id: 'S1', title: 'Slow cart' }, agent);
    await request('POST', `${graph}/hypotheses`, { id: 'H1', title: 'N+1', links: [{ fromNodeId: 'S1', relation: 'suggests' }] }, agent);
    await request('POST', `${graph}/evidence`, { id: 'E1', title: 'Checks ran', evaluations: [{ targetId: 'H1', relation: 'supports' }] }, agent);
    const always = ['typecheck', 'tests', 'rebased'].map((check) => ({ check, result: 'pass', evidence: 'E1' }));
    const skipped = ['demo', 'review'].map((check) => ({ check, result: 'na', reason: 'Server only', files: ['server/cart.ts'] }));
    const report = (claims: unknown[]) => request('POST', `${graph}/nodes/H1/pr-gate`, { commit: 'abc1234', claims }, agent);

    // Off by default: nothing is decided or recorded, so the standing rule to ask holds.
    const off = await report([...always, ...skipped]);
    expect(off.body).toMatchObject({ decision: 'ask', missing: ['The PR gate is off for this project; ask the user first'] });
    expect(off.body.checks.map((c: { id: string }) => c.id)).toEqual(['typecheck', 'tests', 'rebased', 'demo', 'review']);
    expect(off.body.node.prGate).toBeUndefined();

    // Like other settings, the gate changes on this machine only: a request passed on by a proxy is refused.
    const gate = { enabled: true, checks: off.body.checks };
    expect((await request('GET', workspacePaths.project('shop'), undefined, { 'X-Forwarded-For': '192.0.2.10' })).body.canEdit).toBe(false);
    expect((await request('PATCH', workspacePaths.project('shop'), { prGate: gate }, { 'X-Forwarded-For': '192.0.2.10' })).status).toBe(403);
    const on = await request('PATCH', workspacePaths.project('shop'), { prGate: gate }, agent);
    expect(on.body.project.prGate.enabled).toBe(true);
    expect((await request('PATCH', workspacePaths.project('shop'), { prGate: { enabled: true, checks: [] } })).status).toBe(400);

    // Structure diffs are off until turned on, from this machine only, and can be turned off again.
    expect(on.body.project.structureDiff).toBeUndefined();
    expect((await request('PATCH', workspacePaths.project('shop'), { structureDiff: true }, { 'X-Forwarded-For': '192.0.2.10' })).status).toBe(403);
    expect((await request('PATCH', workspacePaths.project('shop'), { structureDiff: true }, agent)).body.project.structureDiff).toBe(true);
    expect((await request('PATCH', workspacePaths.project('shop'), { structureDiff: false }, agent)).body.project.structureDiff).toBeUndefined();

    const stopped = await report(always);
    expect(stopped.body).toMatchObject({ decision: 'ask', missing: ['demo: not reported', 'review: not reported'] });
    expect(stopped.body.node.prGate).toMatchObject({ commit: 'abc1234', decision: 'stop', by: { sessionId: 'child' } });

    const passed = await report([...always, ...skipped]);
    expect(passed.body).toMatchObject({ decision: 'create', missing: [] });
    expect(passed.body.node.prGate).toMatchObject({ commit: 'abc1234', decision: 'pass' });
    expect(passed.body.node.prGate.missing).toBeUndefined();
    expect((await request('POST', `${graph}/nodes/H1/pr-gate`, { commit: 'not-a-hash', claims: always }, agent)).status).toBe(400);

    // What the checks let through is the user's to flag, and it goes straight back to the agent.
    const flag = (headers: Record<string, string>, id = 'H1') => request('POST', `${graph}/nodes/${id}/flag-gate-miss`, { text: 'The button is off screen at 390px' }, headers);
    expect((await flag(agent)).status).toBe(400);
    expect((await flag({ 'X-Verigraph-Human': '1' }, 'S1')).status).toBe(400);
    const flagged = await flag({ 'X-Verigraph-Human': '1' });
    expect(flagged.status).toBe(200);
    expect(flagged.body.node.prGate.misses).toEqual([{ text: 'The button is off screen at 390px', at: expect.any(String) }]);
    expect(flagged.body.node.awaitingAgent.ask).toContain('The button is off screen at 390px');
    expect(flagged.body.node.awaitingAgent.ask).toContain('verigraph_suggest_preset');
  });

  it('protects workspace routes against cross-origin requests and bad methods', async () => {
    const { request } = await setup();
    const evil = await request('POST', '/api/projects', { name: 'x' }, { Origin: 'https://evil.example' });
    expect(evil).toMatchObject({ status: 403, body: { error: { code: 'FORBIDDEN_ORIGIN' } } });
    expect((await request('GET', '/api/workspaces/events', undefined, { Origin: 'https://evil.example' })).status).toBe(403);
    const scopedEvil = await request('POST', workspacePaths.graph('demo', 'inc-4127', '/symptoms'), { title: 'x' }, { Origin: 'https://evil.example' });
    expect(scopedEvil.status).toBe(403);
    expect((await request('GET', '/api/projects', undefined, { Origin: 'http://localhost:5173' })).status).toBe(200);
    expect((await request('PUT', '/api/projects')).status).toBe(405);
    expect((await request('GET', '/api/projects/demo/unknown')).status).toBe(404);
  });

  it('keeps the default endpoints working and attributes writes from session headers', async () => {
    const { server, request } = await setup();
    const headers = { 'X-Verigraph-Session': 'sess-rest', 'X-Verigraph-Actor': encodeURIComponent('調査ボット') };
    const s1 = await request<{ node: GraphNode }>('POST', '/api/graph/symptoms', { title: 'p99 spike' }, headers);
    expect(s1.status).toBe(201);
    expect(s1.body.node.createdBy).toEqual({ sessionId: 'sess-rest', label: '調査ボット' });
    const plain = await request<{ node: GraphNode }>('POST', '/api/graph/symptoms', { title: 'unattributed' });
    expect(plain.body.node.createdBy).toBeUndefined();

    const runtime = server.registry.getDefaultInvestigation();
    expect(server.registry.getActiveSessions(runtime).map((s) => s.sessionId)).toEqual(['sess-rest']);

    // There is no route that wipes a graph.
    expect((await request('POST', '/api/graph/reset', {}, headers)).status).toBe(404);
    expect(runtime.store.getNode('S1')).toBeDefined();

    const stale = await request('PATCH', '/api/graph/nodes/S1', { title: 'renamed', expectedVersion: 0 }, headers);
    expect(stale).toMatchObject({ status: 409, body: { error: { code: 'VERSION_CONFLICT', expectedVersion: 0 } } });
    const version = runtime.store.version;
    expect(stale.body.error.currentVersion).toBe(version);
    expect((await request('PATCH', '/api/graph/nodes/S1', { title: 'renamed', expectedVersion: version }, headers)).status).toBe(200);

    // Default scenario API still drives the demo.
    expect((await request('POST', '/api/scenario/reset')).body.progress.completed).toBe(0);
    expect((await request('GET', '/api/scenario/status')).body.playing).toBe(false);
  });
});

describe('/api/workspaces/events', () => {
  it('sends a snapshot on connect and broadcasts workspace changes', async () => {
    const { baseUrl, request } = await setup();
    const conn = await connectSse(baseUrl, WORKSPACE_API_PATHS.events);
    cleanups.push(() => conn.close());
    expect(conn.status).toBe(200);
    expect(conn.headers['content-type']).toContain('text/event-stream');
    await waitUntil(() => snapshots(conn).length === 1);
    expect(snapshots(conn)[0]!.projects.map((p) => p.id)).toEqual(['demo']);

    await request('POST', '/api/projects', { name: 'Payments', id: 'payments' });
    await waitUntil(() => snapshots(conn).some((s) => s.projects.some((p) => p.id === 'payments')));

    await request('POST', workspacePaths.investigations('payments'), { title: 'Refunds', id: 'inc-1' });
    await waitUntil(() =>
      snapshots(conn).some((s) => s.projects.find((p) => p.id === 'payments')?.investigations.some((i) => i.id === 'inc-1')),
    );

    await request('POST', workspacePaths.graph('payments', 'inc-1', '/symptoms'), { title: 'x' }, { 'X-Verigraph-Session': 'agent-1' });
    await waitUntil(() => {
      const inv = snapshots(conn).at(-1)!.projects.find((p) => p.id === 'payments')?.investigations[0];
      return inv?.nodeCount === 1 && inv.activeSessions.some((s) => s.sessionId === 'agent-1');
    });

    await request('PATCH', workspacePaths.project('payments'), { archived: true });
    await waitUntil(() => snapshots(conn).at(-1)!.projects.find((p) => p.id === 'payments')?.archived === true);
  });

  it('sends changes as patches to a stream that asks for them, ending at the same snapshot', async () => {
    const { baseUrl, request } = await setup();
    const whole = await connectSse(baseUrl, WORKSPACE_API_PATHS.events);
    const patched = await connectSse(baseUrl, `${WORKSPACE_API_PATHS.events}?patch=1`);
    cleanups.push(() => whole.close(), () => patched.close());
    await waitUntil(() => snapshots(patched).length === 1);

    await request('POST', '/api/projects', { name: 'Payments', id: 'payments' });
    await request('POST', workspacePaths.investigations('payments'), { title: 'Refunds', id: 'inc-1' });
    await request('POST', workspacePaths.graph('payments', 'inc-1', '/symptoms'), { title: 'x' }, { 'X-Verigraph-Session': 'agent-1' });
    await request('PATCH', workspacePaths.project('payments'), { archived: true });
    await waitUntil(() => snapshots(whole).at(-1)!.projects.find((p) => p.id === 'payments')?.archived === true);
    await waitUntil(() => patched.frames().some((f) => f.event === WORKSPACE_PATCH_SSE_EVENT && f.data?.includes('"archived":true')));

    const frames = patched.frames().filter((f) => f.data !== undefined);
    expect(frames.filter((f) => f.event === WORKSPACE_SSE_EVENT)).toHaveLength(1);
    const rebuilt = frames.slice(1).reduce((snap, f) => applyWorkspacePatch(snap, JSON.parse(f.data!)), snapshots(patched)[0]!);
    expect(rebuilt).toEqual(snapshots(whole).at(-1));
  });

  it('records what a graph stream sent under its project when it closes', async () => {
    const draftsFile = path.join(mkdtempSync(path.join(tmpdir(), 'vg-stream-')), 'drafts.jsonl');
    const { baseUrl, request } = await setup(draftsFile);
    await request('POST', '/api/projects', { name: 'Payments', id: 'payments' });
    await request('POST', workspacePaths.investigations('payments'), { title: 'Refunds', id: 'inc-1' });
    const conn = await connectSse(baseUrl, workspacePaths.events('payments', 'inc-1'));
    await conn.waitForEvents(1);
    conn.close();
    const streams = () => fileDraftStore(draftsFile).read().filter((l) => l.type === 'stream');
    await waitUntil(() => streams().length === 1);
    expect(streams()[0]).toMatchObject({ projectId: 'payments', stream: 'graph', bytes: expect.any(Number) });
    expect((streams()[0] as { bytes: number }).bytes).toBeGreaterThan(0);
  });

  it('renames a project through PATCH /api/projects/:pid and broadcasts the new name', async () => {
    const { request, baseUrl } = await setup();
    await request('POST', '/api/projects', { name: 'Payments', id: 'payments' });
    const conn = await connectSse(baseUrl, WORKSPACE_API_PATHS.events);
    cleanups.push(() => conn.close());
    await waitUntil(() => snapshots(conn).some((s) => s.projects.some((p) => p.id === 'payments')));

    const renamed = await request('PATCH', workspacePaths.project('payments'), { name: '  Billing  ', description: 'Card flows' });
    expect(renamed).toMatchObject({ status: 200, body: { project: { id: 'payments', name: 'Billing', description: 'Card flows' } } });
    await waitUntil(() => snapshots(conn).at(-1)!.projects.find((p) => p.id === 'payments')?.name === 'Billing');
    expect((await request('GET', workspacePaths.project('payments'))).body.project.name).toBe('Billing');

    expect((await request('PATCH', workspacePaths.project('payments'), {})).status).toBe(400);
    expect((await request('PATCH', workspacePaths.project('payments'), { name: '   ' })).status).toBe(400);
    expect((await request('PATCH', workspacePaths.project('missing'), { name: 'x' })).status).toBe(404);
    const evil = await request('PATCH', workspacePaths.project('payments'), { name: 'x' }, { Origin: 'https://evil.example' });
    expect(evil.status).toBe(403);
    expect((await request('GET', workspacePaths.project('payments'))).body.project.name).toBe('Billing');
  });

  it('renames an investigation and a node through PATCH and reflects both on the streams', async () => {
    const { request, baseUrl } = await setup();
    await request('POST', workspacePaths.investigations('demo'), { title: 'Refunds', id: 'inc-9' });
    await request('POST', workspacePaths.graph('demo', 'inc-9', '/symptoms'), { title: 'old title' });
    const conn = await connectSse(baseUrl, WORKSPACE_API_PATHS.events);
    cleanups.push(() => conn.close());
    await waitUntil(() => snapshots(conn).length === 1);

    const inv = await request('PATCH', workspacePaths.investigation('demo', 'inc-9'), { title: 'Refund failures' });
    expect(inv).toMatchObject({ status: 200, body: { investigation: { title: 'Refund failures' } } });
    await waitUntil(() =>
      snapshots(conn).at(-1)!.projects[0]!.investigations.some((i) => i.id === 'inc-9' && i.title === 'Refund failures'),
    );

    const graphConn = await connectSse(baseUrl, workspacePaths.events('demo', 'inc-9'));
    cleanups.push(() => graphConn.close());
    const node = await request<{ node: GraphNode }>('PATCH', workspacePaths.graphNode('demo', 'inc-9', 'S1'), { title: 'new title' });
    expect(node.status).toBe(200);
    expect(node.body.node.title).toBe('new title');
    await waitUntil(() => graphConn.frames().some((f) => f.event === 'node_updated' && f.data?.includes('new title') === true));
  });

  it('ends workspace streams on dispose', async () => {
    const { server, baseUrl } = await setup();
    const conn = await connectSse(baseUrl, WORKSPACE_API_PATHS.events);
    cleanups.push(() => conn.close());
    await waitUntil(() => snapshots(conn).length === 1);
    await server.dispose();
    const after = await fetch(`${baseUrl}${WORKSPACE_API_PATHS.events}`);
    expect(after.status).toBe(503);
  });
});

describe('multi-session collaboration over MCP', () => {
  it('lets two sessions share one investigation with attribution, reset protection and version guards', async () => {
    const { server, baseUrl, mcpClient } = await setup();
    const a = mcpClient();
    const b = mcpClient();

    const initA = await a.initialize('agent-a');
    expect(initA.result.serverInfo.name).toBe('verigraph');
    await b.initialize('agent-b');
    expect(a.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.sessionId).not.toBe(b.sessionId);

    const listed = (await a.call('verigraph_list_projects')).structuredContent as WorkspaceSnapshot;
    expect(listed.projects.map((p) => p.id)).toEqual(['demo']);

    const inc9 = { projectId: 'checkout', investigationId: 'inc-9' };
    const openedA = (await a.call('verigraph_open_investigation', { projectId: 'checkout', investigationId: 'inc-9', title: 'Checkout 5xx' })).structuredContent;
    expect(openedA).toMatchObject({ projectId: 'checkout', investigationId: 'inc-9', created: true, graphVersion: 0 });
    expect(openedA.activeSessions.map((s: Json) => s.sessionId)).toEqual([a.sessionId]);

    const conn = await connectSse(baseUrl, workspacePaths.events('checkout', 'inc-9'));
    cleanups.push(() => conn.close());
    await conn.waitForEvents(1);

    const s1 = (await a.call('verigraph_add_symptom', { ...inc9, title: '5xx on /pay', severity: 'high' })).structuredContent.node;
    const h1 = (await a.call('verigraph_add_hypothesis', { ...inc9, title: 'PSP timeout', links: [{ fromNodeId: s1.id, relation: 'suggests' }] })).structuredContent.node;
    expect([s1.id, h1.id]).toEqual(['S1', 'H1']);
    const written = async (id: string) => (await a.call('verigraph_get_nodes', { ...inc9, ids: [id] })).structuredContent.nodes[0];
    expect((await written('S1')).createdBy).toEqual({ sessionId: a.sessionId, label: 'agent-a' });

    const openedB = (await b.call('verigraph_open_investigation', { projectId: 'checkout', investigationId: 'inc-9' })).structuredContent;
    expect(openedB).toMatchObject({ created: false, investigation: { nodeCount: 2 } });
    expect(openedB.activeSessions.map((s: Json) => s.sessionId).sort()).toEqual([a.sessionId, b.sessionId].sort());

    const e1 = (await b.call('verigraph_add_evidence', { ...inc9, title: 'PSP p99 = 30s', evaluations: [{ targetId: 'H1', relation: 'supports' }] })).structuredContent.node;
    expect(e1).toMatchObject({ id: 'E1' });
    expect(await written('E1')).toMatchObject({ createdBy: { sessionId: b.sessionId, label: 'agent-b' } });

    // The title is in the outline too, since it is often the only place the goal is written.
    expect((await b.call('verigraph_get_graph', inc9)).structuredContent).toMatchObject({ title: 'Checkout 5xx', view: 'outline' });
    const graph = (await b.call('verigraph_get_graph', { ...inc9, view: 'full' })).structuredContent.graph as HypothesisGraph;
    expect(graph.nodes.S1!.createdBy?.sessionId).toBe(a.sessionId);
    expect(graph.nodes.E1!.createdBy?.sessionId).toBe(b.sessionId);
    expect(graph.edges['E1-supports-H1']?.createdBy?.sessionId).toBe(b.sessionId);

    const events = await conn.waitForEvents(1 + 4);
    const actors = events.filter((e) => e.type === 'node_added').map((e) => e.actor?.label);
    expect(actors).toEqual(['agent-a', 'agent-a', 'agent-b']);

    // The default investigation is untouched.
    expect(server.registry.getDefaultInvestigation().store.getGraph().nodes).toEqual({});

    // Stale expectedVersion is rejected; the current one is accepted.
    const conflict = errorOf(await a.call('verigraph_update_hypothesis_status', { ...inc9, id: 'H1', status: 'validated', expectedVersion: 1 }));
    expect(conflict).toMatchObject({ code: 'VERSION_CONFLICT', expectedVersion: 1, currentVersion: graph.version });
    const linkConflict = errorOf(await a.call('verigraph_link_nodes', { ...inc9, source: 'S1', target: 'H1', relation: 'suggests', label: 'x', expectedVersion: 0 }));
    expect(linkConflict.code).toBe('VERSION_CONFLICT');
    const validated = await a.call('verigraph_update_hypothesis_status', { ...inc9, id: 'H1', status: 'validated', summary: 'PSP **timeouts**', expectedVersion: graph.version });
    expect(validated.structuredContent.node).toMatchObject({ status: 'validated' });
    expect(await written('H1')).toMatchObject({ updatedBy: { sessionId: a.sessionId } });

    // Every call names its investigation; headers fill in whichever the call leaves out.
    const elsewhere = await b.call('verigraph_add_symptom', { title: 'demo write', projectId: 'demo', investigationId: 'inc-4127' });
    expect(elsewhere.isError).toBeUndefined();
    expect(server.registry.getDefaultInvestigation().store.getNode('S1')?.title).toBe('demo write');
    const viaHeader = await b.call('verigraph_get_graph', { view: 'full' }, { 'X-Verigraph-Project': 'demo', 'X-Verigraph-Investigation': 'inc-4127' });
    expect(Object.keys(viaHeader.structuredContent.graph.nodes)).toEqual(['S1']);
    const nodesOverride = await b.call('verigraph_get_nodes', { ids: ['S1'], projectId: 'demo', investigationId: 'inc-4127' });
    expect(nodesOverride.isError).toBeUndefined();
    expect(nodesOverride.structuredContent.nodes).toMatchObject([{ id: 'S1', title: 'demo write' }]);
    // Opening an investigation selects nothing on the server: a call without a target is refused.
    const untargeted = errorOf(await b.call('verigraph_get_nodes', { ids: ['S1'] }));
    expect(untargeted.code).toBe('INVALID_REQUEST');
    const notFound = errorOf(await b.call('verigraph_get_graph', { projectId: 'checkout', investigationId: 'nope' }));
    expect(notFound.code).toBe('NOT_FOUND');
    const projectOnly = errorOf(await b.call('verigraph_get_graph', { projectId: 'checkout', view: 'full' }));
    expect(projectOnly.code).toBe('INVALID_REQUEST');
    const headerFilled = await b.call('verigraph_get_graph', { projectId: 'checkout', view: 'full' }, { 'X-Verigraph-Investigation': 'inc-9' });
    expect(headerFilled.structuredContent.graph.nodes).toHaveProperty('E1');

    const invs = (await a.call('verigraph_list_investigations', { projectId: 'checkout' })).structuredContent;
    expect(invs.investigations.map((i: Json) => i.id)).toEqual(['inc-9']);
    const all = (await a.call('verigraph_list_investigations')).structuredContent;
    expect(all.projects.map((p: Json) => p.id)).toEqual(['demo', 'checkout']);
    const bad = errorOf(await a.call('verigraph_open_investigation', { projectId: 'Bad Id!', title: 'x' }));
    expect(bad.code).toBe('INVALID_INPUT');
    const noTitle = errorOf(await a.call('verigraph_open_investigation', { projectId: 'checkout' }));
    expect(noTitle.code).toBe('INVALID_INPUT');
    const missing = errorOf(await a.call('verigraph_open_investigation', { projectId: 'checkout', investigationId: 'ghost', createIfMissing: false }));
    expect(missing.code).toBe('NOT_FOUND');
  });

  it('advertises 29 tools with target and version arguments and no transport tools', async () => {
    const { baseUrl } = await setup();
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const { tools } = ((await res.json()) as {
      result: { tools: Array<{ name: string; inputSchema: Json; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }> };
    }).result;
    expect(tools).toHaveLength(29);
    expect(tools.find((t) => t.name === 'verigraph_get_nodes')?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
    });
    for (const tool of tools) expect(tool.name).not.toMatch(/sse|stream|broadcast|scenario|playback|client|connection/i);
    const byName = new Map(tools.map((t) => [t.name, t.inputSchema]));
    for (const name of [...byName.keys()].filter((n) => !/list_|open_|upload_image|save_journey/.test(n))) {
      expect(byName.get(name)!.properties).toHaveProperty('projectId');
      expect(byName.get(name)!.properties).toHaveProperty('investigationId');
      expect(byName.get(name)!.properties).not.toHaveProperty('confidence');
      expect(byName.get(name)!.properties).not.toHaveProperty('query');
      expect(byName.get(name)!.properties).not.toHaveProperty('snippet');
    }
    for (const name of [
      'verigraph_add_conclusion',
      'verigraph_add_decision',
      'verigraph_add_next_action',
      'verigraph_update_node',
      'verigraph_update_hypothesis_status',
      'verigraph_link_nodes',
      'verigraph_unlink_nodes',
      'verigraph_clear_stale',
      'verigraph_request_human',
      'verigraph_resolve_human',
    ]) {
      expect(byName.get(name)!.properties.expectedVersion).toMatchObject({ type: 'integer' });
    }
    // No tool wipes a graph.
    expect(byName.has('verigraph_reset_graph')).toBe(false);
    expect(byName.get('verigraph_open_investigation')!.required).toEqual(['projectId']);
    expect(byName.get('verigraph_add_evidence')!.properties.evaluations.items.required).toEqual(['targetId', 'relation']);
    expect(byName.get('verigraph_add_evidence')!.properties.evaluations.items.properties).not.toHaveProperty('hypothesisId');
    expect(byName.get('verigraph_add_symptom')!.properties.references.items.properties).not.toHaveProperty('faviconUrl');
  });

  it('issues its own session id, answers 404 to an unknown one, and serves calls without a session', async () => {
    const { baseUrl, mcpClient } = await setup();
    const client = mcpClient();
    await client.initialize('custom');
    expect(client.sessionId).toMatch(/^[0-9a-f-]{36}$/);

    // A session the server does not know (e.g. it restarted): 404 tells the client to initialize again.
    const stale = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'Mcp-Session-Id': 'unknown-after-restart' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'verigraph_get_graph', arguments: {} } }),
    });
    expect(stale.status).toBe(404);

    // One-off calls without a session still work.
    const oneOff = mcpClient();
    expect((await oneOff.call('verigraph_get_graph', { projectId: 'demo', investigationId: 'inc-4127' })).isError).toBeUndefined();
  });
});

describe('scripts with multiple projects', () => {
  it('verigraph-mcp.mjs keeps the Mcp-Session-Id and attributes writes to its actor', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { server, baseUrl } = await setup();
    const lines = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stdio-client', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verigraph_open_investigation', arguments: { projectId: 'bridge', investigationId: 'inc-5', title: 'Bridge test' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'verigraph_add_symptom', arguments: { title: 'from stdio', projectId: 'bridge', investigationId: 'inc-5' } } },
    ];
    const out = await runScript('verigraph-mcp.mjs', [], { VERIGRAPH_URL: baseUrl, VERIGRAPH_ACTOR: 'claude-db' }, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    expect(out.code).toBe(0);
    const replies = out.stdout.trim().split('\n').map((l) => JSON.parse(l));
    expect(replies.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(replies[1].result.structuredContent).toMatchObject({ projectId: 'bridge', investigationId: 'inc-5', created: true });
    expect(replies[2].result.structuredContent.node).toMatchObject({ id: 'S1', title: 'from stdio' });

    const node = server.registry.getInvestigation('bridge', 'inc-5')!.store.getNode('S1')!;
    expect(node.createdBy?.label).toBe('claude-db');
    expect(node.createdBy?.sessionId).toMatch(/^mcp-[0-9a-f]{8}$/);
    expect(server.registry.getDefaultInvestigation().store.getGraph().nodes).toEqual({});
  });

  it('verigraph-mcp.mjs starts a new session when the server restarts and keeps writing to the named investigation', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    // One listener whose runtime can be swapped, like a restart on the same port.
    let runtime = createScenarioServer({ intervalMs: 100 });
    const http = await listen((req, res) => runtime.middleware(req, res, () => res.writeHead(404).end()));
    cleanups.push(() => runtime.dispose(), http.close);

    const child = spawn(process.execPath, [`${SCRIPTS}verigraph-mcp.mjs`], {
      env: { ...process.env, VERIGRAPH_URL: http.baseUrl },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    cleanups.push(() => child.kill());
    const replies: Array<{ id: number; result?: any; error?: unknown }> = [];
    let buffer = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      buffer += chunk;
      for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
        replies.push(JSON.parse(buffer.slice(0, i)));
        buffer = buffer.slice(i + 1);
      }
    });
    const send = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);

    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stdio-client', version: '1' } } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verigraph_get_graph', arguments: { projectId: 'demo', investigationId: 'inc-4127' } } });
    await waitUntil(() => replies.length === 2);

    const previous = runtime;
    runtime = createScenarioServer({ intervalMs: 100 });
    cleanups.push(() => runtime.dispose());
    await previous.dispose();

    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'verigraph_add_symptom', arguments: { title: 'after restart', projectId: 'demo', investigationId: 'inc-4127' } } });
    await waitUntil(() => replies.length === 3);
    expect(replies.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(replies[2]!.error).toBeUndefined();
    expect(replies[2]!.result.structuredContent.node).toMatchObject({ title: 'after restart' });
    const id = replies[2]!.result.structuredContent.node.id as string;
    expect(runtime.registry.getInvestigation('demo', 'inc-4127')!.store.getNode(id)?.createdBy).toMatchObject({ label: 'stdio-client' });
  });

  it('verigraph-mcp.mjs targets VERIGRAPH_PROJECT / VERIGRAPH_INVESTIGATION from the environment', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { server, baseUrl, request } = await setup();
    await request('POST', workspacePaths.investigations('envproj'), { title: 'Env', id: 'inc-env', createProjectIfMissing: true });
    const lines = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verigraph_add_symptom', arguments: { title: 'env routed' } } },
    ];
    const out = await runScript(
      'verigraph-mcp.mjs',
      [],
      { VERIGRAPH_URL: baseUrl, VERIGRAPH_PROJECT: 'envproj', VERIGRAPH_INVESTIGATION: 'inc-env', VERIGRAPH_SESSION: 'fixed-session' },
      lines.map((l) => JSON.stringify(l)).join('\n') + '\n',
    );
    expect(out.code).toBe(0);
    const node = server.registry.getInvestigation('envproj', 'inc-env')!.store.getNode('S1')!;
    expect(node).toMatchObject({ title: 'env routed', createdBy: { sessionId: 'fixed-session', label: 'x' } });
  });

  it('verigraph-cli.mjs creates a project and investigation and writes scoped to it', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { server, baseUrl } = await setup();
    const cli = async (...args: string[]) => {
      const out = await runScript('verigraph-cli.mjs', args, { VERIGRAPH_URL: baseUrl });
      expect(out.stderr).toBe('');
      expect(out.code).toBe(0);
      return JSON.parse(out.stdout);
    };

    expect((await cli('create-project', '--name', 'Payments', '--id', 'payments')).project.id).toBe('payments');
    const inv = await cli('create-investigation', '--project', 'payments', '--title', 'Refund failures', '--id', 'inc-7');
    expect(inv.investigation).toMatchObject({ id: 'inc-7', projectId: 'payments' });
    const projects = await cli('projects');
    expect(projects.projects.map((p: Json) => p.id)).toEqual(['demo', 'payments']);
    expect((await cli('investigations', '--project', 'payments')).investigations.map((i: Json) => i.id)).toEqual(['inc-7']);

    const scoped = ['--project', 'payments', '--investigation', 'inc-7', '--session', 'cli-1', '--actor', 'cli-bot'];
    const s = await cli(...scoped, 'add-symptom', '--title', 'Refund 500s', '--severity', 'high');
    expect(s.node).toMatchObject({ id: 'S1', createdBy: { sessionId: 'cli-1', label: 'cli-bot' } });
    await cli('add-hypothesis', '--title', 'PSP timeout', '--from', 'S1', ...scoped);

    const runtime = server.registry.getInvestigation('payments', 'inc-7')!;
    expect(Object.keys(runtime.store.getGraph().nodes).sort()).toEqual(['H1', 'S1']);
    expect(server.registry.getDefaultInvestigation().store.getGraph().nodes).toEqual({});

    // Environment variables select the same target.
    const env = { VERIGRAPH_URL: baseUrl, VERIGRAPH_PROJECT: 'payments', VERIGRAPH_INVESTIGATION: 'inc-7', VERIGRAPH_SESSION: 'cli-2' };
    const got = await runScript('verigraph-cli.mjs', ['get'], env);
    expect(JSON.parse(got.stdout).graph.nodes.S1.title).toBe('Refund 500s');

    const stale = await runScript('verigraph-cli.mjs', ['set-status', '--id', 'H1', '--status', 'validated', '--expected-version', '0'], env);
    expect(stale.code).toBe(1);
    expect(stale.stderr).toContain('VERSION_CONFLICT');
    const fresh = await runScript('verigraph-cli.mjs', ['set-status', '--id', 'H1', '--status', 'validated', '--expected-version', String(runtime.store.version)], env);
    expect(fresh.code).toBe(0);
    const unlinkStale = await runScript('verigraph-cli.mjs', ['unlink', '--id', 'S1-suggests-H1', '--expected-version', '0'], env);
    expect(unlinkStale.stderr).toContain('VERSION_CONFLICT');

    // The CLI has no command that wipes a graph.
    const reset = await runScript('verigraph-cli.mjs', ['reset', '--force'], env);
    expect(reset.code).toBe(64);
    expect(runtime.store.getNode('S1')).toBeDefined();

    const half = await runScript('verigraph-cli.mjs', ['get', '--project', 'payments'], { VERIGRAPH_URL: baseUrl });
    expect(half.code).toBe(64);
  });

  it('verigraph-cli.mjs wait-turn exits once a human answers or asks, and only for turns after --since', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { server, baseUrl } = await setup();
    const env = { VERIGRAPH_URL: baseUrl };
    const agent = ['--project', 'payments', '--investigation', 'inc-7', '--session', 'child'];
    const human = (path: string, body: unknown) =>
      fetch(`${baseUrl}/api/projects/payments/investigations/inc-7/graph${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Verigraph-Human': '1' },
        body: JSON.stringify(body),
      });
    await runScript('verigraph-cli.mjs', ['create-project', '--name', 'Payments', '--id', 'payments'], env);
    await runScript('verigraph-cli.mjs', ['create-investigation', '--project', 'payments', '--title', 'Refunds', '--id', 'inc-7'], env);
    await runScript('verigraph-cli.mjs', [...agent, 'add-hypothesis', '--title', 'PSP timeout'], env);
    await runScript('verigraph-cli.mjs', [...agent, 'request-human', '--id', 'H1', '--ask', 'Retry?'], env);

    const waiting = runScript('verigraph-cli.mjs', ['wait-turn', '--watch', 'payments/inc-7', '--timeout', '10s'], env);
    expect((await human('/nodes/H1/respond-human', { outcome: 'respond', text: 'yes' })).status).toBe(200);
    const answered = await waiting;
    expect(answered.stderr).toBe('');
    expect(answered.code).toBe(0);
    const [turn] = answered.stdout.trim().split('\n').map((l) => JSON.parse(l));
    expect(turn).toMatchObject({ project: 'payments', investigation: 'inc-7', nodeId: 'H1', kind: 'answered' });

    // Waiting reads the graph without a session, so it does not look like the child read the answer.
    const sessions = server.registry.getInvestigationSummary('payments', 'inc-7').activeSessions.map((s) => s.sessionId);
    expect(sessions).toEqual(['child']);

    const rearmed = await runScript('verigraph-cli.mjs', ['wait-turn', '--watch', 'payments/inc-7', '--since', turn.at, '--timeout', '1s'], env);
    expect(rearmed.code).toBe(124);
    expect(rearmed.stdout).toBe('');

    expect((await human('/nodes/H1/request-agent', { ask: 'Check the logs too' })).status).toBe(200);
    const requested = await runScript('verigraph-cli.mjs', ['wait-turn', '--watch', 'payments/inc-7', '--since', turn.at, '--timeout', '10s'], env);
    expect(requested.code).toBe(0);
    expect(JSON.parse(requested.stdout)).toMatchObject({ nodeId: 'H1', kind: 'requested' });

    // An answer waits while another request is still open; a memo does not.
    await runScript('verigraph-cli.mjs', [...agent, 'add-hypothesis', '--id', 'H2', '--title', 'Queue'], env);
    await runScript('verigraph-cli.mjs', [...agent, 'request-human', '--id', 'H2', '--ask', 'Drain?'], env);
    const later = requested.stdout && JSON.parse(requested.stdout).at;
    expect((await human('/nodes/H1/respond-human', { outcome: 'respond', text: 'no' })).status).toBe(200);
    const held = await runScript('verigraph-cli.mjs', ['wait-turn', '--watch', 'payments/inc-7', '--since', later, '--timeout', '1s'], env);
    expect(held.code).toBe(124);
    expect((await human('/memos', { text: 'Also check retries' })).status).toBe(201);
    const memo = await runScript('verigraph-cli.mjs', ['wait-turn', '--watch', 'payments/inc-7', '--since', later, '--timeout', '10s'], env);
    expect(memo.code).toBe(0);
    expect(JSON.parse(memo.stdout)).toMatchObject({ kind: 'memo', memoId: expect.any(String) });

    const missing = await runScript('verigraph-cli.mjs', ['wait-turn', '--watch', 'payments/nope', '--timeout', '10s'], env);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain('payments/nope');
    expect((await runScript('verigraph-cli.mjs', ['wait-turn'], env)).code).toBe(64);
  });
});

describe('stale nodes in scoped investigations', () => {
  it('clears a stale node through the scoped clear-stale route and reports it from MCP', async () => {
    const { request, mcpClient } = await setup();
    await request('POST', '/api/projects', { name: 'Checkout', id: 'checkout' });
    await request('POST', workspacePaths.investigations('checkout'), { title: 'p99', id: 'inc-1' });
    const graph = (sub: string) => workspacePaths.graph('checkout', 'inc-1', sub);
    await request('POST', graph('/symptoms'), { id: 'S1', title: 'p99 spike' });
    await request('POST', graph('/hypotheses'), { id: 'H1', title: 'Pool', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    await request('POST', graph('/conclusions'), { id: 'C1', title: 'Fix pool', links: [{ fromNodeId: 'H1' }] });

    const client = mcpClient();
    await client.initialize('claude-db');
    const status = await client.call('verigraph_update_hypothesis_status', {
      projectId: 'checkout',
      investigationId: 'inc-1',
      id: 'H1',
      status: 'validated',
    });
    expect(status.structuredContent.staleNodes).toEqual([
      expect.objectContaining({ id: 'C1', stale: expect.objectContaining({ fromNodeIds: ['H1'], reason: 'status_changed' }) }),
    ]);
    // Other investigations are unaffected.
    expect((await request('GET', '/api/graph')).body).not.toHaveProperty('staleNodes');

    const cleared = await request<{ node: GraphNode; version: number }>(
      'POST',
      workspacePaths.graphNodeClearStale('checkout', 'inc-1', 'C1'),
      {},
    );
    expect(cleared.status).toBe(200);
    expect(cleared.body.node).not.toHaveProperty('stale');
    expect((await request('GET', graph(''))).body).not.toHaveProperty('staleNodes');
    expect((await request('POST', workspacePaths.graphNodeClearStale('checkout', 'inc-1', 'H9'))).status).toBe(404);
  });
});

describe('mentions across investigations', () => {
  it('reports them over /mentions and as mentionedBy from verigraph_get_nodes', async () => {
    const { request, mcpClient } = await setup();
    await request('POST', workspacePaths.investigations('payments'), { title: 'Refunds', id: 'inc-1', createProjectIfMissing: true });
    await request('POST', workspacePaths.investigations('payments'), { title: 'Follow-up', id: 'inc-2' });
    await request('POST', workspacePaths.graph('payments', 'inc-1', '/hypotheses'), { id: 'H1', title: 'PSP rejects the refund' });
    await request('POST', workspacePaths.graph('payments', 'inc-2', '/symptoms'), { id: 'S1', title: 'Picks up payments/inc-1 の H1' });

    const mentions = await request('GET', workspacePaths.mentions('payments', 'inc-1'));
    expect(mentions.body).toEqual({ mentionedBy: [{ from: 'payments/inc-2/S1', to: 'payments/inc-1', toNodeId: 'H1' }], mentions: [] });

    const client = mcpClient();
    await client.initialize('agent');
    const nodes = await client.call('verigraph_get_nodes', { ids: ['H1'], projectId: 'payments', investigationId: 'inc-1' });
    expect(nodes.structuredContent.mentionedBy).toEqual({ H1: ['payments/inc-2/S1'] });
  });
});

describe('search across investigations', () => {
  it('searches over /api/search, MCP list_investigations and verigraph-cli search, leaving the demo out', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { baseUrl, request, mcpClient } = await setup();
    // 一致の近さが同じ調査は更新の新しい順に並ぶ。時計を止めて、メモの前だけ進める。
    let now = Date.parse('2026-01-01T00:00:00Z');
    vi.useFakeTimers({ toFake: ['Date'], now });
    cleanups.push(() => vi.useRealTimers());
    await request('POST', workspacePaths.investigations('payments'), { title: 'Refund failures', id: 'inc-1', createProjectIfMissing: true, projectName: 'Payments' });
    await request('POST', workspacePaths.investigations('payments'), { title: 'Old refund batch', id: 'inc-0' });
    await request('POST', workspacePaths.investigations('ops'), { title: 'Disk full', id: 'disk', createProjectIfMissing: true, projectName: 'Ops' });
    const longDetail = `${'x'.repeat(500)} refund ${'y'.repeat(500)}`;
    await request('POST', workspacePaths.graph('payments', 'inc-1', '/hypotheses'), { id: 'H1', title: 'PSP rejects the refund', detail: longDetail });
    await request('POST', workspacePaths.graph('payments', 'inc-0', '/symptoms'), { id: 'S1', title: 'Refund batch stuck' });
    await request('PATCH', workspacePaths.investigation('payments', 'inc-0'), { status: 'archived' });
    vi.setSystemTime((now += 1000));
    await request('POST', workspacePaths.graph('ops', 'disk', '/memos'), { text: 'ＲＥＦＵＮＤ logs fill the disk' }, { 'X-Verigraph-Human': '1' });

    const found = await request('GET', `/api/search?q=${encodeURIComponent('refund')}`);
    expect(found.status).toBe(200);
    expect(found.body.investigations.map((i: Json) => `${i.projectId}/${i.investigationId}`)).toEqual(['ops/disk', 'payments/inc-1', 'payments/inc-0']);
    expect(found.body.investigations[0].hits).toEqual([{ type: 'memo', id: 'M1', snippet: 'ＲＥＦＵＮＤ logs fill the disk', snippetMarks: [[0, 6]] }]);
    const hit = found.body.investigations[1].hits.find((h: Json) => h.id === 'H1');
    expect(hit.snippet.length).toBeLessThan(100);
    // The scripted demo matches nothing even for a word in its own title.
    expect((await request('GET', '/api/search?q=latency')).body.investigations).toEqual([]);

    const scoped = await request('GET', '/api/search?q=refund&projectId=payments&limit=1');
    expect(scoped.body).toMatchObject({ total: 2, investigations: [{ investigationId: 'inc-1' }] });
    expect((await request('GET', '/api/search?q=refund&limit=0')).status).toBe(400);
    expect((await request('GET', '/api/search')).status).toBe(400);
    expect((await request('GET', '/api/search?q=x&projectId=nope')).status).toBe(404);

    const mcp = mcpClient();
    await mcp.initialize('search-test');
    const viaMcp = (await mcp.call('verigraph_list_investigations', { query: '"PSP rejects"' })).structuredContent;
    expect(viaMcp.investigations).toHaveLength(1);
    expect(JSON.stringify(viaMcp)).not.toContain('x'.repeat(100));
    expect((await mcp.call('verigraph_list_investigations', { projectId: 'ops' })).structuredContent.investigations).toHaveLength(1);

    const cli = await runScript('verigraph-cli.mjs', ['search', 'refund disk', '--limit', '5'], { VERIGRAPH_URL: baseUrl });
    expect(cli.stderr).toBe('');
    expect(JSON.parse(cli.stdout).investigations.map((i: Json) => i.investigationId)).toEqual(['disk']);
    const usage = await runScript('verigraph-cli.mjs', ['search'], { VERIGRAPH_URL: baseUrl });
    expect(usage.code).toBe(64);
  });

  it('takes a fuzzy or regex mode, and stops a regex that runs too long', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { baseUrl, request, mcpClient } = await setup();
    await request('POST', workspacePaths.investigations('ops'), { title: 'Gateway errors', id: 'gw', createProjectIfMissing: true, projectName: 'Ops' });
    await request('POST', workspacePaths.graph('ops', 'gw', '/symptoms'), { id: 'S1', title: 'HTTP 503 from the gateway', summary: `connection timeout ${'a'.repeat(40)}!` });

    expect((await request('GET', '/api/search?q=timout')).body.total).toBe(0);
    const fuzzy = await request('GET', '/api/search?q=timout&mode=fuzzy');
    expect(fuzzy.body).toMatchObject({ mode: 'fuzzy', total: 1 });
    expect(fuzzy.body.investigations[0].hits[0].snippetMarks).toEqual([[11, 18]]);
    expect((await request('GET', `/api/search?q=${encodeURIComponent('http 50[23]')}&mode=regex`)).body.total).toBe(1);
    expect((await request('GET', '/api/search?q=x&mode=glob')).status).toBe(400);
    const invalid = await request('GET', `/api/search?q=${encodeURIComponent('(unclosed')}&mode=regex`);
    expect(invalid.status).toBe(400);
    const slow = await request('GET', `/api/search?q=${encodeURIComponent('(a+)+$')}&mode=regex`);
    expect(slow.status).toBe(422);
    expect(slow.body.error.code).toBe('TIMEOUT');

    const mcp = mcpClient();
    await mcp.initialize('search-mode-test');
    const viaMcp = (await mcp.call('verigraph_list_investigations', { query: 'gatewey', mode: 'fuzzy' })).structuredContent;
    expect(viaMcp.investigations[0].hits[0]).not.toHaveProperty('titleMarks');
    expect(viaMcp.total).toBe(1);

    const cli = await runScript('verigraph-cli.mjs', ['search', 'HTTP 50[23]', '--regex'], { VERIGRAPH_URL: baseUrl });
    expect(JSON.parse(cli.stdout).total).toBe(1);
    const both = await runScript('verigraph-cli.mjs', ['search', 'x', '--fuzzy', '--regex'], { VERIGRAPH_URL: baseUrl });
    expect(both.code).toBe(64);
  });
});

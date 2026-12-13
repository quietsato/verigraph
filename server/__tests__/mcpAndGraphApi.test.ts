import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { GraphEvent } from '../../src/domain/events.ts';
import type { GraphEdge, GraphNode, HypothesisGraph, HypothesisNode } from '../../src/domain/types.ts';
import { ANSWER_SUMMARY_MAX_LENGTH, ASK_MAX_LENGTH } from '../graphOperations.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { connectSse, listen } from './sseTestClient.ts';

const SCRIPTS = fileURLToPath(new URL('../../scripts/', import.meta.url));
const DEFAULT_TARGET = { projectId: 'demo', investigationId: 'inc-4127' };
const WORKSPACE_TOOL_NAMES = new Set(['verigraph_list_projects', 'verigraph_list_investigations', 'verigraph_open_investigation', 'verigraph_upload_image']);

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function setup() {
  const runtime = createScenarioServer({ intervalMs: 100 });
  const http = await listen((req, res) =>
    runtime.middleware(req, res, () => {
      res.writeHead(404).end();
    }),
  );
  cleanups.push(() => runtime.dispose(), http.close);

  const api = async <T = Record<string, unknown>>(method: string, path: string, body?: unknown) => {
    const res = await fetch(`${http.baseUrl}/api/graph${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as T };
  };

  let rpcId = 0;
  const rpcRaw = (message: unknown) =>
    fetch(`${http.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify(message),
    });
  const rpc = async (method: string, params?: unknown) => {
    const res = await rpcRaw({ jsonrpc: '2.0', id: ++rpcId, method, ...(params === undefined ? {} : { params }) });
    expect(res.status).toBe(200);
    return (await res.json()) as { id: number; result?: any; error?: { code: number; message: string } };
  };
  // Graph tools name their investigation on every call; these tests work on the default one.
  const callTool = async (name: string, args: Record<string, unknown> = {}) =>
    (await rpc('tools/call', { name, arguments: WORKSPACE_TOOL_NAMES.has(name) ? args : { ...DEFAULT_TARGET, ...args } })).result;

  return { runtime, ...http, api, rpc, rpcRaw, callTool };
}

// Each script run starts a Node process. While the whole suite runs in parallel, that start can be slow enough to pass the default 5-second timeout.
const SCRIPT_TIMEOUT_MS = 20_000;

function runScript(script: string, args: string[], env: Record<string, string>, stdin?: string) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [`${SCRIPTS}${script}`, ...args], {
      env: { ...process.env, ...env },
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

describe('/api/graph REST API', () => {
  it('runs a full investigation lifecycle and streams it to SSE clients', async () => {
    const { runtime, baseUrl, api } = await setup();
    const conn = await connectSse(baseUrl);
    cleanups.push(() => conn.close());
    await conn.waitForEvents(1);

    // A running demo is paused by the first external write.
    await fetch(`${baseUrl}/api/scenario/start`, { method: 'POST' });
    expect(runtime.getStatus().playing).toBe(true);

    const s1 = await api<{ node: GraphNode }>('POST', '/symptoms', { title: 'p99 latency spike', severity: 'high', source: 'Grafana' });
    expect(s1.status).toBe(201);
    expect(s1.body.node).toMatchObject({ id: 'S1', kind: 'symptom', severity: 'high' });
    expect(runtime.getStatus().playing).toBe(false);

    await api('POST', '/symptoms', { title: '5xx on checkout' });
    const h1 = await api<{ node: HypothesisNode }>('POST', '/hypotheses', {
      title: 'DB pool exhausted',
      links: [
        { fromNodeId: 'S1', relation: 'suggests' },
        { fromNodeId: 'S2', relation: 'suggests' },
      ],
    });
    expect(h1.status).toBe(201);
    expect(h1.body.node).toMatchObject({ id: 'H1', status: 'pending' });
    const h2 = await api<{ node: HypothesisNode }>('POST', '/hypotheses', { title: 'Bad deploy', links: [{ fromNodeId: 'S2', relation: 'suggests' }] });
    expect(h2.body.node.id).toBe('H2');

    const e1 = await api<{ node: GraphNode }>('POST', '/evidence', {
      title: 'Pool wait time 3.8s',
      detail: '```sql\nSELECT *\nFROM pg_stat_activity\n```',
      evaluations: [
        { targetId: 'H1', relation: 'supports' },
        { targetId: 'H2', relation: 'refutes' },
      ],
    });
    expect(e1.status).toBe(201);

    const status = await api<{ node: HypothesisNode }>('PATCH', '/hypotheses/H1/status', { status: 'validated', summary: 'Confirmed' });
    expect(status.status).toBe(200);
    expect(status.body.node).toMatchObject({ status: 'validated', summary: 'Confirmed' });

    const updated = await api<{ node: HypothesisNode }>('PATCH', '/nodes/H2', { detail: 'kubectl rollout history: rev 41 -> 42' });
    expect(updated.status).toBe(200);
    expect(updated.body.node).toMatchObject({ detail: 'kubectl rollout history: rev 41 -> 42', status: 'pending' });

    // H1 -> H3 -> H1 would close a cycle.
    await api('POST', '/hypotheses', { title: 'Slow query', links: [{ fromNodeId: 'H1', relation: 'derives' }] });
    const cycle = await api<{ error: { code: string; cyclePath: string[] } }>('POST', '/edges', { source: 'H3', target: 'H1', relation: 'derives' });
    expect(cycle.status).toBe(409);
    expect(cycle.body.error.code).toBe('CYCLE_DETECTED');
    expect(cycle.body.error.cyclePath).toEqual(['H3', 'H1', 'H3']);

    const link = await api<{ edge: GraphEdge }>('POST', '/edges', { source: 'S1', target: 'H2', relation: 'suggests', label: 'timing' });
    expect(link.status).toBe(201);
    const unlink = await api('DELETE', `/edges/${link.body.edge.id}`);
    expect(unlink).toMatchObject({ status: 200, body: { edgeId: 'S1-suggests-H2' } });
    // H2 lost its premise, so the response asks for its re-verification.
    expect(unlink.body).toMatchObject({ staleNodes: [{ id: 'H2', stale: { fromNodeIds: ['S1'], reason: 'edge_removed' } }] });

    const graph = await api<{ graph: HypothesisGraph; version: number; seq: number }>('GET', '');
    expect(graph.status).toBe(200);
    expect(Object.keys(graph.body.graph.nodes).sort()).toEqual(['E1', 'H1', 'H2', 'H3', 'S1', 'S2']);
    expect(graph.body.seq).toBe(runtime.controller.store.seq);

    // Graphs are never wiped.
    expect((await api('POST', '/reset')).status).toBe(404);

    const events = await conn.waitForEvents(1 + runtime.controller.store.seq);
    const types = new Set(events.map((e: GraphEvent) => e.type));
    for (const type of ['node_added', 'edge_added', 'status_changed', 'node_updated', 'edge_removed']) {
      expect(types).toContain(type);
    }
  });

  it('returns structured 400s for invalid requests and domain errors, and 404s for what the path names', async () => {
    const { api, baseUrl } = await setup();
    const badJson = await api<{ error: { code: string } }>('POST', '/symptoms', '{nope');
    expect(badJson).toMatchObject({ status: 400, body: { error: { code: 'INVALID_REQUEST' } } });

    const missing = await api<{ error: { code: string; message: string } }>('POST', '/symptoms', { severity: 'high' });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining('title') });

    const unknownField = await api<{ error: { code: string } }>('POST', '/symptoms', { title: 'x', descripton: 'typo' });
    expect(unknownField.body.error.code).toBe('INVALID_REQUEST');

    const notFound = await api<{ error: { code: string; details: unknown } }>('PATCH', '/hypotheses/H9/status', { status: 'validated' });
    expect(notFound).toMatchObject({ status: 404, body: { error: { code: 'NODE_NOT_FOUND', details: { nodeId: 'H9' } } } });
    expect(await api('PATCH', '/nodes/H9', { title: 'x' })).toMatchObject({ status: 404, body: { error: { code: 'NODE_NOT_FOUND' } } });
    expect(await api('DELETE', '/edges/nope')).toMatchObject({ status: 404, body: { error: { code: 'EDGE_NOT_FOUND' } } });

    const wrongMethod = await fetch(`${baseUrl}/api/graph/symptoms`);
    expect(wrongMethod.status).toBe(405);
  });

  it('rejects cross-origin browser requests', async () => {
    const { baseUrl } = await setup();
    const res = await fetch(`${baseUrl}/api/graph/symptoms`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'x' }),
    });
    expect(res.status).toBe(403);
  });
});

describe('references', () => {
  const DOCS = { title: 'PostgreSQL docs: pg_stat_activity view', url: 'https://www.postgresql.org/docs/current/monitoring-stats.html#MONITORING-PG-STAT-ACTIVITY-VIEW' };
  const PR = { title: 'PR #1234: retry payment capture', url: 'https://github.com/acme/checkout/pull/1234' };
  const STATUS = { title: 'Stripe system status', url: 'https://status.stripe.com/' };

  it('accepts, persists and streams references over REST', async () => {
    const { runtime, baseUrl, api } = await setup();
    const conn = await connectSse(baseUrl);
    cleanups.push(() => conn.close());
    await conn.waitForEvents(1);

    const s1 = await api<{ node: GraphNode }>('POST', '/symptoms', { title: 'p99 spike', references: [STATUS] });
    expect(s1.status).toBe(201);
    expect(s1.body.node.references).toEqual([STATUS]);
    const h1 = await api<{ node: GraphNode }>('POST', '/hypotheses', {
      title: 'Pool exhausted',
      references: [DOCS],
      links: [{ fromNodeId: 'S1', relation: 'suggests' }],
    });
    expect(h1.body.node.references).toEqual([DOCS]);
    const e1 = await api<{ node: GraphNode }>('POST', '/evidence', {
      title: 'idle in transaction = 147',
      references: [DOCS, PR],
      evaluations: [{ targetId: 'H1', relation: 'supports' }],
    });
    expect(e1.body.node.references).toEqual([DOCS, PR]);

    const status = await api<{ node: GraphNode }>('PATCH', '/hypotheses/H1/status', { status: 'validated', references: [DOCS, PR] });
    expect(status.body.node.references).toEqual([DOCS, PR]);
    const kept = await api<{ node: GraphNode }>('PATCH', '/hypotheses/H1/status', { status: 'validated', summary: 'Still confirmed' });
    expect(kept.body.node.references).toEqual([DOCS, PR]);
    const patched = await api<{ node: GraphNode }>('PATCH', '/nodes/E1', { references: [PR] });
    expect(patched.body.node.references).toEqual([PR]);
    const updated = await api<{ node: GraphNode }>('PATCH', '/nodes/H1', { summary: 'Docs attached', references: [DOCS] });
    expect(updated.body.node).toMatchObject({ summary: 'Docs attached', references: [DOCS] });

    const graph = await api<{ graph: HypothesisGraph }>('GET', '');
    expect(graph.body.graph.nodes.S1?.references).toEqual([STATUS]);
    expect(graph.body.graph.nodes.H1?.references).toEqual([DOCS]);
    expect(graph.body.graph.nodes.E1?.references).toEqual([PR]);

    const events = await conn.waitForEvents(1 + runtime.controller.store.seq);
    const added = events.find((e) => e.type === 'node_added' && e.payload.node.id === 'E1');
    expect(added?.type === 'node_added' && added.payload.node.references).toEqual([DOCS, PR]);
    const statusEvent = events.find((e) => e.type === 'status_changed' && e.payload.references !== undefined);
    expect(statusEvent?.payload).toMatchObject({ hypothesisId: 'H1', references: [DOCS, PR] });
    const updatedEvent = [...events].reverse().find((e) => e.type === 'node_updated' && e.payload.nodeId === 'H1');
    expect(updatedEvent?.type === 'node_updated' && updatedEvent.payload.node.references).toEqual([DOCS]);
  });

  it('rejects unsafe or malformed references', async () => {
    const { api, runtime } = await setup();
    const js = await api<{ error: { code: string } }>('POST', '/symptoms', { title: 'x', references: [{ title: 'x', url: 'javascript:alert(1)' }] });
    expect(js).toMatchObject({ status: 400, body: { error: { code: 'INVALID_REFERENCE' } } });
    const data = await api<{ error: { code: string } }>('POST', '/evidence', { title: 'x', references: [{ title: 'x', url: 'data:text/html,hi' }] });
    expect(data.body.error.code).toBe('INVALID_REFERENCE');
    const noTitle = await api<{ error: { code: string } }>('POST', '/symptoms', { title: 'x', references: [{ url: 'https://example.com' }] });
    expect(noTitle).toMatchObject({ status: 400, body: { error: { code: 'INVALID_REQUEST' } } });
    const extra = await api<{ error: { code: string } }>('POST', '/symptoms', { title: 'x', references: [{ title: 'x', url: 'https://example.com', note: 'y' }] });
    expect(extra.body.error.code).toBe('INVALID_REQUEST');
    expect(runtime.controller.store.getGraph().nodes).toEqual({});
  });

  it('accepts references through MCP tools/call and advertises them in tools/list', async () => {
    const { rpc, callTool, runtime } = await setup();
    const { tools } = (await rpc('tools/list')).result as {
      tools: Array<{ name: string; inputSchema: { properties: Record<string, { type: string; description: string; items?: unknown }> } }>;
    };
    for (const name of [
      'verigraph_add_symptom',
      'verigraph_add_hypothesis',
      'verigraph_add_evidence',
      'verigraph_update_hypothesis_status',
      'verigraph_update_node',
    ]) {
      const prop = tools.find((t) => t.name === name)?.inputSchema.properties.references;
      expect(prop, name).toMatchObject({
        type: 'array',
        items: { type: 'object', required: ['title', 'url'], additionalProperties: false },
      });
      expect(prop?.description, name).toMatch(/primary source/i);
    }

    await callTool('verigraph_add_symptom', { title: 'Latency', references: [STATUS] });
    await callTool('verigraph_add_hypothesis', { title: 'Pool', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    const evidence = await callTool('verigraph_add_evidence', {
      title: 'pg_stat_activity',
      references: [DOCS],
      evaluations: [{ targetId: 'H1', relation: 'supports' }],
    });
    // A write replies with the node's outline; the text and sources are read back with verigraph_get_nodes.
    expect(evidence.structuredContent.node).toEqual({ id: 'E1', kind: 'evidence', title: 'pg_stat_activity', refCount: 1 });
    expect((await callTool('verigraph_get_nodes', { ids: ['E1'] })).structuredContent.nodes[0].references).toEqual([DOCS]);
    await callTool('verigraph_update_hypothesis_status', { id: 'H1', status: 'validated', references: [PR] });
    expect((await callTool('verigraph_get_nodes', { ids: ['H1'] })).structuredContent.nodes[0].references).toEqual([PR]);
    await callTool('verigraph_update_node', { id: 'S1', references: [] });
    expect((await callTool('verigraph_get_nodes', { ids: ['S1'] })).structuredContent.nodes[0].references).toEqual([]);

    const bad = await callTool('verigraph_add_evidence', { title: 'x', references: [{ title: 'x', url: 'javascript:void(0)' }] });
    expect(bad.isError).toBe(true);
    expect(JSON.parse(bad.content[0].text).error.code).toBe('INVALID_REFERENCE');

    expect(runtime.controller.store.getNode('E1')?.references).toEqual([DOCS]);
  });
});

describe('/mcp Streamable HTTP', () => {
  it('speaks MCP JSON-RPC and exposes only domain tools', async () => {
    const { baseUrl, rpc, rpcRaw, callTool, runtime } = await setup();
    const conn = await connectSse(baseUrl);
    cleanups.push(() => conn.close());
    await conn.waitForEvents(1);

    const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(init.result).toMatchObject({
      protocolVersion: '2025-03-26',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'verigraph', version: '0.1.0' },
    });

    const initialized = await rpcRaw({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(initialized.status).toBe(202);
    expect(await initialized.text()).toBe('');

    expect((await rpc('ping')).result).toEqual({});

    const { tools } = (await rpc('tools/list')).result as {
      tools: Array<{ name: string; inputSchema: { type: string }; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }>;
    };
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'verigraph_add_conclusion',
        'verigraph_add_decision',
        'verigraph_add_evidence',
        'verigraph_add_hypothesis',
        'verigraph_add_next_action',
        'verigraph_add_objective',
        'verigraph_add_symptom',
        'verigraph_clear_stale',
        'verigraph_get_graph',
        'verigraph_get_nodes',
        'verigraph_link_nodes',
        'verigraph_list_investigations',
        'verigraph_list_journeys',
        'verigraph_list_projects',
        'verigraph_open_investigation',
        'verigraph_pr_gate',
        'verigraph_proxy_answer',
        'verigraph_request_human',
        'verigraph_resolve_agent',
        'verigraph_resolve_human',
        'verigraph_resolve_memo',
        'verigraph_save_journey',
        'verigraph_suggest_preset',
        'verigraph_unlink_nodes',
        'verigraph_update_hypothesis_status',
        'verigraph_update_node',
        'verigraph_upload_image',
        'verigraph_wait_on',
        'verigraph_cancel_wait',
      ].sort(),
    );
    expect(tools.find((t) => t.name === 'verigraph_get_nodes')?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
    });
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.name).not.toMatch(/sse|stream|broadcast|scenario|playback|client|connection/i);
    }

    const symptom = await callTool('verigraph_add_symptom', { title: 'Queue backlog', severity: 'critical' });
    expect(symptom.isError).toBeUndefined();
    expect(symptom.structuredContent.node).toMatchObject({ id: 'S1', kind: 'symptom' });
    expect(JSON.parse(symptom.content[0].text)).toEqual(symptom.structuredContent);
    expect(symptom.content[0].text).toBe(JSON.stringify(symptom.structuredContent));

    await callTool('verigraph_add_hypothesis', { title: 'Consumer crashloop', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    await callTool('verigraph_add_hypothesis', { title: 'Producer burst', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    const evidence = await callTool('verigraph_add_evidence', {
      title: 'OOMKilled events',
      evaluations: [
        { targetId: 'H1', relation: 'supports' },
        { targetId: 'H2', relation: 'refutes' },
      ],
    });
    expect(evidence.structuredContent.node.id).toBe('E1');

    const status = await callTool('verigraph_update_hypothesis_status', { id: 'H1', status: 'validated' });
    expect(status.structuredContent.node).toMatchObject({ status: 'validated' });
    const update = await callTool('verigraph_update_node', { id: 'E1', detail: 'Reason: OOMKilled' });
    expect(update.structuredContent.node).toEqual({ id: 'E1', kind: 'evidence', title: 'OOMKilled events', hasDetail: true });
    expect((await callTool('verigraph_get_nodes', { ids: ['E1'] })).structuredContent.nodes[0].detail).toBe('Reason: OOMKilled');

    await callTool('verigraph_link_nodes', { source: 'H1', target: 'H2', relation: 'derives' });
    const cycle = await callTool('verigraph_link_nodes', { source: 'H2', target: 'H1', relation: 'derives' });
    expect(cycle.isError).toBe(true);
    expect(JSON.parse(cycle.content[0].text).error).toMatchObject({ code: 'CYCLE_DETECTED', cyclePath: ['H2', 'H1', 'H2'] });

    const invalid = await callTool('verigraph_update_hypothesis_status', { id: 'H1', status: 'done' });
    expect(invalid.isError).toBe(true);
    expect(JSON.parse(invalid.content[0].text).error.code).toBe('INVALID_REQUEST');

    const unlink = await callTool('verigraph_unlink_nodes', { edgeId: 'H1-derives-H2' });
    expect(unlink.structuredContent).toMatchObject({ edgeId: 'H1-derives-H2', staleNodes: [{ id: 'H2' }] });

    const got = await callTool('verigraph_get_graph', { view: 'full' });
    expect(Object.keys(got.structuredContent.graph.nodes)).toHaveLength(4);

    const unknownTool = await rpc('tools/call', { name: 'sse_broadcast', arguments: {} });
    expect(unknownTool.error?.code).toBe(-32602);
    expect((await rpc('resources/list')).error?.code).toBe(-32601);

    const events = await conn.waitForEvents(1 + runtime.controller.store.seq);
    const types = new Set(events.map((e) => e.type));
    for (const type of ['node_added', 'edge_added', 'status_changed', 'node_updated', 'edge_removed']) {
      expect(types).toContain(type);
    }
  });

  it('handles parse errors, batches and non-POST methods', async () => {
    const { baseUrl, rpcRaw } = await setup();
    const parse = await fetch(`${baseUrl}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
    expect(parse.status).toBe(400);
    expect(((await parse.json()) as { error: { code: number } }).error.code).toBe(-32700);

    const batch = await rpcRaw([
      { jsonrpc: '2.0', id: 'a', method: 'ping' },
      { jsonrpc: '2.0', id: 'b', method: 'ping' },
    ]);
    expect(await batch.json()).toEqual([
      { jsonrpc: '2.0', id: 'a', result: {} },
      { jsonrpc: '2.0', id: 'b', result: {} },
    ]);

    expect((await fetch(`${baseUrl}/mcp`)).status).toBe(405);
    expect((await fetch(`${baseUrl}/mcp`, { method: 'OPTIONS' })).status).toBe(204);
  });
});

describe('scripts', () => {
  it('verigraph-mcp.mjs bridges stdio to /mcp', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { baseUrl } = await setup();
    const lines = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'verigraph_add_symptom', arguments: { title: 'from stdio', projectId: 'demo', investigationId: 'inc-4127' } } },
    ];
    const out = await runScript('verigraph-mcp.mjs', [], { VERIGRAPH_URL: baseUrl }, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    expect(out.code).toBe(0);
    const replies = out.stdout.trim().split('\n').map((l) => JSON.parse(l));
    expect(replies.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(replies[0].result.protocolVersion).toBe('2024-11-05');
    expect(replies[1].result.tools).toHaveLength(29);
    expect(replies[2].result.structuredContent.node).toMatchObject({ id: 'S1', title: 'from stdio' });
  });

  it('verigraph-mcp.mjs reports an unreachable server clearly', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const input = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verigraph_get_graph', arguments: {} } },
    ];
    const out = await runScript('verigraph-mcp.mjs', [], { VERIGRAPH_URL: 'http://127.0.0.1:9' }, input.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const [init, call] = out.stdout.trim().split('\n').map((l) => JSON.parse(l));
    expect(init.error.message).toContain('npm start');
    expect(call.result.isError).toBe(true);
    expect(call.result.content[0].text).toContain('npm start');
  });

  it('verigraph-cli.mjs drives /api/graph', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { baseUrl, runtime } = await setup();
    const cli = async (...args: string[]) => {
      const out = await runScript('verigraph-cli.mjs', args, { VERIGRAPH_URL: baseUrl });
      expect(out.stderr).toBe('');
      expect(out.code).toBe(0);
      return JSON.parse(out.stdout);
    };

    expect((await cli('add-symptom', '--title', 'Disk full', '--severity', 'high')).node.id).toBe('S1');
    await cli('add-symptom', '--title', 'Writes failing');
    const h = await cli('add-hypothesis', '--title', 'Log rotation broken', '--from', 'S1:suggests,S2');
    expect(h.node).toMatchObject({ id: 'H1', status: 'pending' });
    await cli('add-hypothesis', '--json', JSON.stringify({ title: 'Backup job', detail: '```bash\ndu -sh /var/*\n| sort -h\n```' }), '--from', 'S1');
    const e = await cli(
      'add-evidence',
      '--title',
      'logrotate.status stale',
      '--supports',
      'H1',
      '--refutes',
      'H2',
      '--ref',
      'logrotate(8) man page=https://man7.org/linux/man-pages/man8/logrotate.8.html',
      '--ref=Runbook: disk full=https://wiki.example.com/runbooks/disk?section=a=b',
    );
    expect(e.node.id).toBe('E1');
    expect(e.node.references).toEqual([
      { title: 'logrotate(8) man page', url: 'https://man7.org/linux/man-pages/man8/logrotate.8.html' },
      { title: 'Runbook: disk full', url: 'https://wiki.example.com/runbooks/disk?section=a=b' },
    ]);
    const s = await cli('set-status', '--id', 'H1', '--status', 'validated', '--ref', 'Ticket OPS-42=https://example.com/OPS-42');
    expect(s.node).toMatchObject({ status: 'validated', references: [{ title: 'Ticket OPS-42', url: 'https://example.com/OPS-42' }] });
    const u = await cli('update-node', '--id', 'S1', '--ref', 'Grafana: disk=https://grafana.example.com/d/disk');
    expect(u.node.references).toEqual([{ title: 'Grafana: disk', url: 'https://grafana.example.com/d/disk' }]);
    const badRef = await runScript('verigraph-cli.mjs', ['add-symptom', '--title', 'x', '--ref', 'no url here'], { VERIGRAPH_URL: baseUrl });
    expect(badRef.code).toBe(64);
    expect(badRef.stderr).toContain('Title=https://');

    const got = await cli('get');
    expect(got.graph).toEqual(JSON.parse(JSON.stringify(runtime.controller.store.getGraph())));
    expect(got.graph.nodes.H2.detail).toBe('```bash\ndu -sh /var/*\n| sort -h\n```');
    expect(Object.keys(got.graph.edges)).toHaveLength(5);

    for (const removedArgs of [
      ['add-symptom', '--title', 'x', '--query', 'SELECT 1'],
      ['add-symptom', '--title', 'x', '--snippet', 'out'],
      ['add-hypothesis', '--title', 'x', '--confidence', '50'],
      ['set-status', '--id', 'H1', '--status', 'validated', '--confidence', '90'],
      ['update-node', '--id', 'H1', '--query', 'SELECT 1'],
    ]) {
      const rejected = await runScript('verigraph-cli.mjs', removedArgs, { VERIGRAPH_URL: baseUrl });
      expect(rejected.code, removedArgs.join(' ')).toBe(64);
      expect(rejected.stderr).toContain('Unknown option');
    }

    const bad = await runScript('verigraph-cli.mjs', ['link', '--source', 'H1', '--target', 'H1', '--relation', 'derives'], { VERIGRAPH_URL: baseUrl });
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain('CYCLE_DETECTED');
  });
});

describe('conclusions over REST, MCP and CLI', () => {
  async function seed(api: Awaited<ReturnType<typeof setup>>['api'], prefix = '') {
    await api('POST', `${prefix}/symptoms`, { title: 'p99 spike' });
    await api('POST', `${prefix}/hypotheses`, { title: 'Pool exhausted', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    await api('POST', `${prefix}/hypotheses`, { title: 'Retry leak', links: [{ fromNodeId: 'H1', relation: 'derives' }] });
  }

  it('preserves decision snapshots and authorship across REST, MCP and CLI', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { api, runtime, callTool, baseUrl } = await setup();
    await seed(api);
    for (const id of ['H1', 'H2']) await api('POST', '/conclusions', { title: 'Based on ' + id, links: [{ fromNodeId: id }] });
    const input = { title: 'Reduce retries', summary: 'Free connections', decider: 'ai', priority: 'availability',
      tradeoff: 'more failures', links: [{ fromNodeId: 'C1' }, { fromNodeId: 'C2' }] };
    const store = runtime.controller.store;
    const before = store.version;
    expect((await api('POST', '/decisions', input)).status).toBe(400);
    expect(store.version).toBe(before);
    const result = await callTool('verigraph_add_decision', { ...input, delegation: 'ops runbook v2, retry limit only' });
    expect(result.isError).toBeFalsy();
    expect((await callTool('verigraph_get_nodes', { ids: ['D1'] })).structuredContent.nodes[0]).toMatchObject({ id: 'D1', kind: 'decision', decider: 'ai', basisVersion: before,
      basis: [{ id: 'C1', title: 'Based on H1' }, { id: 'C2', title: 'Based on H2' }] });
    expect(result.structuredContent.edges.map((e: GraphEdge) => e.relation)).toEqual(['informs', 'informs']);
    expect((await api('PATCH', '/nodes/D1', { title: 'Overwrite' })).status).toBe(400);
    const revised = await runScript('verigraph-cli.mjs', ['add-decision', '--title', 'Rollback', '--from', 'C1,C2',
      '--decider', 'human', '--actor', 'scribe', '--summary', 'Limit failures', '--priority', 'completion',
      '--tradeoff', 'old code', '--replaces', 'D1'], { VERIGRAPH_URL: baseUrl });
    expect(revised.code).toBe(0);
    expect(store.getNode('D2')).toMatchObject({ decider: 'human', replaces: 'D1', createdBy: { label: 'scribe' } });
    expect((await api('POST', '/decisions', { ...input, decider: 'human', replaces: 'D1' })).status).toBe(400);
    expect((await api('POST', '/next-actions', { title: 'Deploy', links: [{ fromNodeId: 'D2' }] })).status).toBe(201);
    await api('PATCH', '/nodes/C1', { title: 'New evidence' });
    expect(store.getNode('D2')).toMatchObject({ stale: { fromNodeIds: ['C1'] }, basis: [{ title: 'Based on H1' }, { id: 'C2' }] });
    expect(store.getNode('A1')?.stale).toBeDefined();
  });

  it('keeps a review open over REST and MCP until the CLI records the choice', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { api, runtime, callTool, baseUrl } = await setup();
    await seed(api);
    await api('POST', '/conclusions', { title: 'Retries hold connections', links: [{ fromNodeId: 'H2' }] });
    const review = {
      title: 'Retry policy', summary: 'A smaller retry budget may ease contention', priority: 'availability',
      links: [{ fromNodeId: 'C1' }],
      comparison: {
        phase: 'review', question: 'Should we limit retries?', criteria: ['availability', 'cost'],
        options: [
          { id: 'cap', title: 'Limit retries', status: 'recommended', reason: 'Free connections',
            assessments: [{ criterion: 'availability', text: 'Shorter waits', basis: ['C1'] }] },
          { id: 'keep', title: 'Keep retries', status: 'considering', reason: 'Protect transient failures', assessments: [] },
        ],
      },
    };
    const deprecated = { ...review, comparison: { ...review.comparison, caveat: 'No cost data yet' } };
    expect((await api('POST', '/decisions', deprecated)).status).toBe(400);
    const badBasis = structuredClone(review);
    badBasis.comparison.options[0]!.assessments[0]!.basis = ['H1'];
    expect((await api('POST', '/decisions', badBasis)).status).toBe(400);
    const created = await api('POST', '/decisions', review);
    expect(created.status).toBe(201);
    expect(created.body.node).toMatchObject({ id: 'D1', comparison: review.comparison });
    expect(created.body.node).not.toHaveProperty('decidedAt');
    const outline = (await callTool('verigraph_get_graph')).structuredContent.nodes;
    expect(outline).toContainEqual({ id: 'D1', kind: 'decision', title: review.title, comparisonPhase: 'review' });
    const before = runtime.controller.store.version;
    expect((await callTool('verigraph_add_decision', { ...review, decider: 'human' })).isError).toBe(true);
    expect(runtime.controller.store.version).toBe(before);

    const options = review.comparison.options.map(o => ({ ...o, status: o.id === 'cap' ? 'selected' : 'deferred' }));
    const comparison = { ...review.comparison, phase: 'decided', options };
    const choice = { ...review, comparison, title: 'Limit retries', decider: 'human', tradeoff: 'Earlier failures', replaces: 'D1' };
    const result = await runScript('verigraph-cli.mjs', ['add-decision', '--json', JSON.stringify(choice)], { VERIGRAPH_URL: baseUrl });
    expect(result.code).toBe(0);
    const nodes = (await callTool('verigraph_get_nodes', { ids: ['D1', 'D2'] })).structuredContent.nodes;
    expect(nodes).toMatchObject([{ comparison: review.comparison }, { comparison, decider: 'human', replaces: 'D1' }]);
  });

  it('POST /conclusions adds the node and its concludes edges atomically', async () => {
    const { api, runtime } = await setup();
    await seed(api);

    const added = await api<{ node: GraphNode; edges: GraphEdge[]; version: number }>('POST', '/conclusions', {
      title: 'Move retry out of the transaction',
      summary: 'H2 is the root cause, H1 the mechanism.',
      detail: '**Fix**',
      references: [{ title: 'Docs', url: 'https://example.com/docs' }],
      links: [{ fromNodeId: 'H2', label: 'root cause' }, { fromNodeId: 'H1' }],
    });
    expect(added.status).toBe(201);
    expect(added.body.node).toMatchObject({ id: 'C1', kind: 'conclusion', detail: '**Fix**' });
    expect(added.body.edges.map((e) => `${e.source}-${e.relation}-${e.target}`)).toEqual(['H2-concludes-C1', 'H1-concludes-C1']);
    expect(added.body.version).toBe(runtime.controller.store.version);

    const bad = await api<{ error: { code: string } }>('POST', '/conclusions', { title: 'Bad', links: [{ fromNodeId: 'S1' }] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_EDGE_ENDPOINTS');
    expect(runtime.controller.store.getNode('C2')).toBeUndefined();

    const stale = await api<{ error: { code: string } }>('POST', '/conclusions', { title: 'Stale', expectedVersion: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const unknown = await api<{ error: { code: string } }>('POST', '/conclusions', { title: 'x', links: [{ fromNodeId: 'H1', relation: 'concludes' }] });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe('INVALID_REQUEST');

    const second = await api<{ node: GraphNode }>('POST', '/conclusions', { title: 'Also cap the pool wait' });
    expect(second.body.node.id).toBe('C2');
    const link = await api<{ edge: GraphEdge }>('POST', '/edges', { source: 'H1', target: 'C2', relation: 'concludes' });
    expect(link.status).toBe(201);
    expect(link.body.edge.id).toBe('H1-concludes-C2');

    const patched = await api<{ node: GraphNode }>('PATCH', '/nodes/C2', { title: 'Cap HikariCP wait at 3s' });
    expect(patched.body.node).toMatchObject({ kind: 'conclusion', title: 'Cap HikariCP wait at 3s' });
    const noRisk = await api<{ error: { code: string } }>('PATCH', '/nodes/C2', { risk: true });
    expect(noRisk.body.error.code).toBe('INVALID_PATCH');
  });

  it('serves /conclusions on the scoped investigation graph API', async () => {
    const { baseUrl, api } = await setup();
    const post = (path: string, body: unknown) =>
      fetch(`${baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect((await post('/api/projects', { name: 'Checkout', id: 'checkout' })).status).toBe(201);
    expect((await post('/api/projects/checkout/investigations', { title: 'p99', id: 'inc-42' })).status).toBe(201);
    const scoped = '/api/projects/checkout/investigations/inc-42/graph';
    await post(`${scoped}/symptoms`, { title: 'p99 spike' });
    await post(`${scoped}/hypotheses`, { title: 'Pool', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });

    const res = await post(`${scoped}/conclusions`, { title: 'Fix the pool', links: [{ fromNodeId: 'H1' }] });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { node: GraphNode; edges: GraphEdge[]; version: number };
    expect(body.node.id).toBe('C1');
    expect(body.edges).toHaveLength(1);
    const current = (await (await fetch(`${baseUrl}${scoped}`)).json()) as { version: number };
    expect(body.version).toBe(current.version);

    // The default investigation is untouched.
    const graph = await api<{ graph: HypothesisGraph }>('GET', '');
    expect(graph.body.graph.nodes.C1).toBeUndefined();
  });

  it('exposes verigraph_add_conclusion and concludes over MCP', async () => {
    const { rpc, callTool, api } = await setup();
    await seed(api);
    const { tools } = (await rpc('tools/list')).result as {
      tools: Array<{ name: string; description: string; inputSchema: { properties: Record<string, any>; required?: string[] } }>;
    };
    const add = tools.find((t) => t.name === 'verigraph_add_conclusion')!;
    expect(add.inputSchema.required).toEqual(['title', 'projectId', 'investigationId']);
    expect(Object.keys(add.inputSchema.properties)).toEqual(
      expect.arrayContaining(['id', 'title', 'summary', 'detail', 'references', 'links', 'expectedVersion']),
    );
    expect(add.inputSchema.properties.links.items.required).toEqual(['fromNodeId']);
    const link = tools.find((t) => t.name === 'verigraph_link_nodes')!;
    expect(link.inputSchema.properties.relation.enum).toContain('concludes');
    expect(link.description).toContain('hypothesis --concludes--> conclusion');

    const result = await callTool('verigraph_add_conclusion', { title: 'Fix', links: [{ fromNodeId: 'H2', label: 'root cause' }] });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent.node).toMatchObject({ id: 'C1', kind: 'conclusion' });
    expect(result.structuredContent.edges[0]).toMatchObject({ source: 'H2', target: 'C1', relation: 'concludes', label: 'root cause' });

    const linked = await callTool('verigraph_link_nodes', { source: 'H1', target: 'C1', relation: 'concludes' });
    expect(linked.structuredContent.edge.id).toBe('H1-concludes-C1');
    const wrong = await callTool('verigraph_link_nodes', { source: 'S1', target: 'C1', relation: 'concludes' });
    expect(wrong.isError).toBe(true);
    expect(JSON.parse(wrong.content[0].text).error.code).toBe('INVALID_EDGE_ENDPOINTS');
  });

  it('adds objectives over MCP, HTTP and the CLI and links them to hypotheses', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { baseUrl, api, callTool } = await setup();
    const added = await callTool('verigraph_add_objective', { title: 'Pick a scanner', doneWhen: 'One model chosen', constraints: ['Mac'] });
    expect(added.isError).toBeFalsy();
    expect(added.structuredContent.node).toMatchObject({ id: 'O1', kind: 'objective' });
    expect((await callTool('verigraph_get_nodes', { ids: ['O1'] })).structuredContent.nodes[0]).toMatchObject({ doneWhen: 'One model chosen', constraints: ['Mac'] });

    const posted = await api<{ node: { id: string } }>('POST', '/objectives', { title: 'Also scores' });
    expect(posted.status).toBe(201);
    expect(posted.body.node.id).toBe('O2');

    const out = await runScript(
      'verigraph-cli.mjs',
      ['add-objective', '--title', 'Third', '--done-when', 'Decided', '--constraint', 'A', '--constraint', 'B'],
      { VERIGRAPH_URL: baseUrl },
    );
    expect(out.code).toBe(0);
    expect(JSON.parse(out.stdout).node).toMatchObject({ id: 'O3', doneWhen: 'Decided', constraints: ['A', 'B'] });

    await callTool('verigraph_add_hypothesis', { title: 'Overhead scanner', links: [{ fromNodeId: 'O1', relation: 'suggests' }] });
    const linked = await runScript('verigraph-cli.mjs', ['link', '--source', 'O2', '--target', 'H1'], { VERIGRAPH_URL: baseUrl });
    expect(linked.code).toBe(0);
    expect(JSON.parse(linked.stdout).edge).toMatchObject({ source: 'O2', target: 'H1', relation: 'suggests' });
  });

  it('leaves out humanInstructions on a read that passes back the mark of the same ones', async () => {
    const { callTool } = await setup();
    expect((await callTool('verigraph_get_graph')).structuredContent).not.toHaveProperty('instructionsMark');
    await callTool('verigraph_add_objective', { title: 'Pick a scanner', constraints: ['Mac'] });
    const first = (await callTool('verigraph_get_graph')).structuredContent;
    expect(first.humanInstructions.objectives).toHaveLength(1);
    const mark = first.instructionsMark;
    expect(mark).toEqual(expect.any(String));

    const again = (await callTool('verigraph_get_graph', { instructionsMark: mark })).structuredContent;
    expect(again).not.toHaveProperty('humanInstructions');
    expect(again.instructionsMark).toBe(mark);
    expect(again.humanInstructionsGuidance).toContain('without instructionsMark');
    // Any other mark, such as one from before a change, gets them in full.
    expect((await callTool('verigraph_get_graph', { instructionsMark: 'stale' })).structuredContent.humanInstructions.objectives).toHaveLength(1);

    await callTool('verigraph_update_node', { id: 'O1', constraints: ['Mac', 'Under $300'] });
    const changed = (await callTool('verigraph_get_graph', { instructionsMark: mark, view: 'full' })).structuredContent;
    expect(changed.humanInstructions.objectives[0].constraints).toEqual(['Mac', 'Under $300']);
    expect(changed.instructionsMark).not.toBe(mark);
  });

  it('sends only the nodes and edges changed since the seq the agent passes back', async () => {
    const { callTool } = await setup();
    await callTool('verigraph_add_symptom', { title: 'Slow login' });
    // Titles long enough that the changes, guidance included, are smaller than the whole outline.
    for (const cause of ['DNS', 'Cache', 'Disk', 'Pool'])
      await callTool('verigraph_add_hypothesis', { title: `${cause} slows every login request after the deploy`, links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    const first = (await callTool('verigraph_get_graph')).structuredContent;
    expect(first.nodes).toHaveLength(5);

    const same = (await callTool('verigraph_get_graph', { sinceSeq: first.seq })).structuredContent;
    expect(same).toMatchObject({ sinceSeq: first.seq, nodeCount: 5, edgeCount: 4, nodes: [], edges: [] });
    expect(same.sinceSeqGuidance).toContain('without sinceSeq');

    await callTool('verigraph_update_hypothesis_status', { id: 'H2', status: 'investigating' });
    await callTool('verigraph_unlink_nodes', { edgeId: 'S1-suggests-H4' });
    const changed = (await callTool('verigraph_get_graph', { sinceSeq: same.seq })).structuredContent;
    // Unlinking marks H4 stale: a change to its outline though nobody edited it.
    expect(changed.nodes).toEqual([expect.objectContaining({ id: 'H2', status: 'investigating' }), expect.objectContaining({ id: 'H4', stale: true })]);
    expect(changed.edges).toEqual([]);
    expect(changed.removedEdgeIds).toEqual(['S1-suggests-H4']);
    expect(changed.edgeCount).toBe(3);
    // Each read is remembered, so the agent can chain from the seq it got last.
    expect((await callTool('verigraph_get_graph', { sinceSeq: changed.seq })).structuredContent.nodes).toEqual([]);

    // A seq the server never returned gets the full outline, said so.
    const unknown = (await callTool('verigraph_get_graph', { sinceSeq: 9999 })).structuredContent;
    expect(unknown.nodes).toHaveLength(5);
    expect(unknown).not.toHaveProperty('sinceSeq');
    expect(unknown.sinceSeqGuidance).toContain('full outline');
  });

  it('verigraph-cli.mjs adds conclusions and infers concludes on link', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { baseUrl, api, runtime } = await setup();
    await seed(api);
    const cli = async (...args: string[]) => {
      const out = await runScript('verigraph-cli.mjs', args, { VERIGRAPH_URL: baseUrl });
      expect(out.stderr).toBe('');
      expect(out.code).toBe(0);
      return JSON.parse(out.stdout);
    };

    const c1 = await cli('conclusion', '--title', 'Fix', '--from', 'H2:root cause', '--summary', 'H2 + H1', '--ref', 'Docs=https://example.com/docs');
    expect(c1.node).toMatchObject({ id: 'C1', kind: 'conclusion', summary: 'H2 + H1', references: [{ title: 'Docs', url: 'https://example.com/docs' }] });
    expect(c1.edges).toEqual([expect.objectContaining({ source: 'H2', target: 'C1', relation: 'concludes', label: 'root cause' })]);
    const c2 = await cli('add-conclusion', '--title', 'Cap pool wait', '--id', 'C7');
    expect(c2.node.id).toBe('C7');

    const linked = await cli('link', '--from', 'H1', '--to', 'C1', '--label', 'mechanism');
    expect(linked.edge).toMatchObject({ id: 'H1-concludes-C1', relation: 'concludes', label: 'mechanism' });
    expect((await cli('link', '--source', 'S1', '--target', 'H2')).edge.relation).toBe('suggests');
    expect(runtime.controller.store.getEdge('H1-concludes-C1')).toBeDefined();

    const ambiguous = await runScript('verigraph-cli.mjs', ['link', '--from', 'C1', '--to', 'H1'], { VERIGRAPH_URL: baseUrl });
    expect(ambiguous.code).toBe(64);
    expect(ambiguous.stderr).toContain('--relation is required');
  });

  it('carries conclusion polarity through REST, MCP and the CLI', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { baseUrl, api, rpc, callTool, runtime } = await setup();
    await seed(api);

    // REST: POST /conclusions and PATCH /nodes/:id
    const added = await api<{ node: GraphNode }>('POST', '/conclusions', {
      title: 'Block merge: critical vulnerability confirmed',
      polarity: 'negative',
      links: [{ fromNodeId: 'H2' }],
    });
    expect(added.status).toBe(201);
    expect(added.body.node).toMatchObject({ id: 'C1', kind: 'conclusion', polarity: 'negative' });
    const flipped = await api<{ node: GraphNode }>('PATCH', '/nodes/C1', { polarity: 'positive' });
    expect(flipped.body.node).toMatchObject({ id: 'C1', polarity: 'positive' });
    expect((await api<{ node: GraphNode }>('PATCH', '/nodes/C1', { polarity: 'negative' })).body.node).toMatchObject({ polarity: 'negative' });
    const badValue = await api<{ error: { code: string } }>('POST', '/conclusions', { title: 'x', polarity: 'meh' });
    expect(badValue.status).toBe(400);
    expect(badValue.body.error.code).toBe('INVALID_REQUEST');
    const onHypothesis = await api<{ error: { code: string } }>('PATCH', '/nodes/H1', { polarity: 'negative' });
    expect(onHypothesis.status).toBe(400);
    expect(onHypothesis.body.error.code).toBe('INVALID_PATCH');

    // MCP: schema advertises the enum on both tools, and the calls round-trip it
    const { tools } = (await rpc('tools/list')).result as {
      tools: Array<{ name: string; inputSchema: { properties: Record<string, any> } }>;
    };
    for (const name of ['verigraph_add_conclusion', 'verigraph_update_node']) {
      const polarity = tools.find((t) => t.name === name)!.inputSchema.properties.polarity;
      expect(polarity.enum, name).toEqual(['positive', 'negative']);
      expect(polarity.description, name).toContain("'negative' (rose/red");
    }
    const viaMcp = await callTool('verigraph_add_conclusion', { title: 'Rollback required', polarity: 'negative' });
    expect(viaMcp.isError).toBeFalsy();
    expect(viaMcp.structuredContent.node).toMatchObject({ id: 'C2', polarity: 'negative' });
    const updated = await callTool('verigraph_update_node', { id: 'C2', polarity: 'positive' });
    expect(updated.structuredContent.node).toMatchObject({ id: 'C2', polarity: 'positive' });

    // CLI: --polarity on add-conclusion and update-node
    const cli = async (...args: string[]) => {
      const out = await runScript('verigraph-cli.mjs', args, { VERIGRAPH_URL: baseUrl });
      expect(out.stderr).toBe('');
      expect(out.code).toBe(0);
      return JSON.parse(out.stdout);
    };
    const c3 = await cli('add-conclusion', '--title', 'Root cause unresolved', '--from', 'H1', '--polarity', 'negative');
    expect(c3.node).toMatchObject({ id: 'C3', polarity: 'negative' });
    expect((await cli('update-node', '--id', 'C3', '--polarity', 'positive')).node).toMatchObject({ polarity: 'positive' });
    expect(runtime.controller.store.getNode('C3')).toMatchObject({ polarity: 'positive' });
    const badFlag = await runScript('verigraph-cli.mjs', ['conclusion', '--title', 'x', '--polarity', 'meh'], { VERIGRAPH_URL: baseUrl });
    expect(badFlag.code).toBe(64);
    expect(badFlag.stderr).toContain('--polarity must be positive or negative');
  });

  it('carries hypothesis risk through REST, MCP and the CLI', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { baseUrl, api, rpc, callTool, runtime } = await setup();
    await seed(api);

    // REST: POST /hypotheses and PATCH /nodes/:id
    const added = await api<{ node: GraphNode }>('POST', '/hypotheses', {
      title: 'PR leaks the session token into logs',
      risk: true,
      links: [{ fromNodeId: 'S1', relation: 'suggests' }],
    });
    expect(added.status).toBe(201);
    expect(added.body.node).toMatchObject({ id: 'H3', kind: 'hypothesis', risk: true });
    const cleared = await api<{ node: GraphNode }>('PATCH', '/nodes/H3', { risk: false });
    expect(cleared.body.node).toMatchObject({ id: 'H3', risk: false });
    expect((await api<{ node: GraphNode }>('PATCH', '/nodes/H1', { risk: true })).body.node).toMatchObject({ id: 'H1', risk: true });
    const badValue = await api<{ error: { code: string } }>('POST', '/hypotheses', { title: 'x', risk: 'yes' });
    expect(badValue.status).toBe(400);
    expect(badValue.body.error.code).toBe('INVALID_REQUEST');
    const badPatch = await api<{ error: { code: string } }>('PATCH', '/nodes/H1', { risk: 1 });
    expect(badPatch.status).toBe(400);
    expect(badPatch.body.error.code).toBe('INVALID_REQUEST');
    await api('POST', '/conclusions', { title: 'Block merge', links: [{ fromNodeId: 'H1' }] });
    const onConclusion = await api<{ error: { code: string } }>('PATCH', '/nodes/C1', { risk: true });
    expect(onConclusion.status).toBe(400);
    expect(onConclusion.body.error.code).toBe('INVALID_PATCH');

    // MCP: schema advertises a boolean on both tools, and the calls round-trip it
    const { tools } = (await rpc('tools/list')).result as {
      tools: Array<{ name: string; inputSchema: { properties: Record<string, any> } }>;
    };
    for (const name of ['verigraph_add_hypothesis', 'verigraph_update_node']) {
      const risk = tools.find((t) => t.name === name)!.inputSchema.properties.risk;
      expect(risk.type, name).toBe('boolean');
      expect(risk.description, name).toContain('adverse risk');
    }
    const viaMcp = await callTool('verigraph_add_hypothesis', { title: 'Auth check skipped', risk: true });
    expect(viaMcp.isError).toBeFalsy();
    expect(viaMcp.structuredContent.node).toMatchObject({ id: 'H4', risk: true });
    const updated = await callTool('verigraph_update_node', { id: 'H4', risk: false });
    expect(updated.structuredContent.node).not.toHaveProperty('risk');
    expect((await callTool('verigraph_get_nodes', { ids: ['H4'] })).structuredContent.nodes[0]).toMatchObject({ id: 'H4', risk: false });
    const rejected = await callTool('verigraph_update_node', { id: 'H4', risk: 'true' });
    expect(rejected.isError).toBe(true);

    // CLI: --risk on add-hypothesis, --risk / --no-risk on update-node
    const cli = async (...args: string[]) => {
      const out = await runScript('verigraph-cli.mjs', args, { VERIGRAPH_URL: baseUrl });
      expect(out.stderr).toBe('');
      expect(out.code).toBe(0);
      return JSON.parse(out.stdout);
    };
    const h5 = await cli('add-hypothesis', '--title', 'Migration drops a column', '--risk', '--from', 'S1');
    expect(h5.node).toMatchObject({ id: 'H5', risk: true });
    expect((await cli('update-node', '--id', 'H5', '--no-risk')).node).toMatchObject({ risk: false });
    expect((await cli('update-node', '--id', 'H5', '--risk')).node).toMatchObject({ risk: true });
    expect(runtime.controller.store.getNode('H5')).toMatchObject({ risk: true });
    const plain = await cli('add-hypothesis', '--title', 'Plain cause');
    expect(plain.node).not.toHaveProperty('risk');
    const both = await runScript('verigraph-cli.mjs', ['update-node', '--id', 'H5', '--risk', '--no-risk'], { VERIGRAPH_URL: baseUrl });
    expect(both.code).toBe(64);
    expect(both.stderr).toContain('--risk and --no-risk cannot be combined');
    const noRiskOnAdd = await runScript('verigraph-cli.mjs', ['add-hypothesis', '--title', 'x', '--no-risk'], { VERIGRAPH_URL: baseUrl });
    expect(noRiskOnAdd.code).toBe(64);
    expect(noRiskOnAdd.stderr).toContain('Unknown option --no-risk');
  });
});

describe('next actions over REST, MCP and CLI', () => {
  /** S1 -> H1 -> H2 -> C1: a conclusion and hypotheses that can propose actions. */
  async function seed(api: Awaited<ReturnType<typeof setup>>['api'], prefix = '') {
    await api('POST', `${prefix}/symptoms`, { title: 'p99 spike' });
    await api('POST', `${prefix}/hypotheses`, { title: 'Pool exhausted', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    await api('POST', `${prefix}/hypotheses`, { title: 'Retry leak', links: [{ fromNodeId: 'H1', relation: 'derives' }] });
    await api('POST', `${prefix}/conclusions`, { title: 'Move retry out', links: [{ fromNodeId: 'H2' }] });
  }

  it('POST /next-actions adds the node and its proposes edges atomically', async () => {
    const { api, runtime } = await setup();
    await seed(api);

    const added = await api<{ node: GraphNode; edges: GraphEdge[]; version: number }>('POST', '/next-actions', {
      title: 'Ship fix PR',
      summary: 'Implements C1.',
      detail: '1. Move the retry',
      references: [{ title: 'Docs', url: 'https://example.com/docs' }],
      links: [{ fromNodeId: 'C1', label: 'fix PR' }, { fromNodeId: 'H1' }],
    });
    expect(added.status).toBe(201);
    expect(added.body.node).toMatchObject({ id: 'A1', kind: 'next_action', summary: 'Implements C1.', detail: '1. Move the retry' });
    expect(added.body.edges.map((e) => `${e.source}-${e.relation}-${e.target}:${e.label ?? ''}`)).toEqual([
      'C1-proposes-A1:fix PR',
      'H1-proposes-A1:',
    ]);
    expect(added.body.version).toBe(runtime.controller.store.version);

    for (const fromNodeId of ['S1', 'A1']) {
      const bad = await api<{ error: { code: string } }>('POST', '/next-actions', { title: 'Bad', links: [{ fromNodeId }] });
      expect(bad.status, fromNodeId).toBe(400);
      expect(bad.body.error.code).toBe('INVALID_EDGE_ENDPOINTS');
    }
    expect(runtime.controller.store.getNode('A2')).toBeUndefined();

    const stale = await api<{ error: { code: string } }>('POST', '/next-actions', { title: 'Stale', expectedVersion: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const second = await api<{ node: GraphNode }>('POST', '/next-actions', { title: 'Add pool alert' });
    expect(second.body.node.id).toBe('A2');
    const link = await api<{ edge: GraphEdge }>('POST', '/edges', { source: 'C1', target: 'A2', relation: 'proposes' });
    expect(link.status).toBe(201);
    expect(link.body.edge.id).toBe('C1-proposes-A2');
    const backwards = await api<{ error: { code: string } }>('POST', '/edges', { source: 'A2', target: 'C1', relation: 'proposes' });
    expect(backwards.body.error.code).toBe('INVALID_EDGE_ENDPOINTS');

    const patched = await api<{ node: GraphNode }>('PATCH', '/nodes/A2', { title: 'Alert on pool pending > 0' });
    expect(patched.body.node).toMatchObject({ kind: 'next_action', title: 'Alert on pool pending > 0' });
    const noRisk = await api<{ error: { code: string } }>('PATCH', '/nodes/A2', { risk: true });
    expect(noRisk.body.error.code).toBe('INVALID_PATCH');
  });

  it('serves /next-actions on the scoped investigation graph API', async () => {
    const { baseUrl, api } = await setup();
    const post = (path: string, body: unknown) =>
      fetch(`${baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect((await post('/api/projects', { name: 'Checkout', id: 'checkout' })).status).toBe(201);
    expect((await post('/api/projects/checkout/investigations', { title: 'p99', id: 'inc-42' })).status).toBe(201);
    const scoped = '/api/projects/checkout/investigations/inc-42/graph';
    await post(`${scoped}/symptoms`, { title: 'p99 spike' });
    await post(`${scoped}/hypotheses`, { title: 'Pool', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    await post(`${scoped}/conclusions`, { title: 'Fix the pool', links: [{ fromNodeId: 'H1' }] });

    const res = await post(`${scoped}/next-actions`, { title: 'Ship fix PR', links: [{ fromNodeId: 'C1' }] });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { node: GraphNode; edges: GraphEdge[]; version: number };
    expect(body.node.id).toBe('A1');
    expect(body.edges).toHaveLength(1);
    const current = (await (await fetch(`${baseUrl}${scoped}`)).json()) as { version: number };
    expect(body.version).toBe(current.version);

    const graph = await api<{ graph: HypothesisGraph }>('GET', '');
    expect(graph.body.graph.nodes.A1).toBeUndefined();
  });

  it('exposes verigraph_add_next_action and proposes over MCP', async () => {
    const { rpc, callTool, api } = await setup();
    await seed(api);
    const { tools } = (await rpc('tools/list')).result as {
      tools: Array<{ name: string; description: string; inputSchema: { properties: Record<string, any>; required?: string[] } }>;
    };
    const add = tools.find((t) => t.name === 'verigraph_add_next_action')!;
    expect(add.inputSchema.required).toEqual(['title', 'projectId', 'investigationId']);
    expect(Object.keys(add.inputSchema.properties)).toEqual(
      expect.arrayContaining(['id', 'title', 'summary', 'detail', 'references', 'links', 'expectedVersion', 'projectId']),
    );
    expect(add.inputSchema.properties.links.items.required).toEqual(['fromNodeId']);
    const link = tools.find((t) => t.name === 'verigraph_link_nodes')!;
    expect(link.inputSchema.properties.relation.enum).toContain('proposes');
    expect(link.description).toContain('conclusion|hypothesis --proposes--> next_action');

    const result = await callTool('verigraph_add_next_action', { title: 'Ship fix PR', links: [{ fromNodeId: 'C1', label: 'fix PR' }] });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent.node).toMatchObject({ id: 'A1', kind: 'next_action' });
    expect(result.structuredContent.edges[0]).toMatchObject({ source: 'C1', target: 'A1', relation: 'proposes', label: 'fix PR' });
    expect(result.structuredContent.nextActionGuidance).toContain('verigraph_request_human');

    const linked = await callTool('verigraph_link_nodes', { source: 'H2', target: 'A1', relation: 'proposes' });
    expect(linked.structuredContent.edge.id).toBe('H2-proposes-A1');
    const wrong = await callTool('verigraph_link_nodes', { source: 'S1', target: 'A1', relation: 'proposes' });
    expect(wrong.isError).toBe(true);
    expect(JSON.parse(wrong.content[0].text).error.code).toBe('INVALID_EDGE_ENDPOINTS');

    // Record execution evidence targeting A1 and mark A1 finished via update_node.
    const proof = await callTool('verigraph_add_evidence', {
      title: 'Fix PR #42 merged and verified in prod',
      evaluations: [{ targetId: 'A1', relation: 'supports', label: 'verified' }],
    });
    expect(proof.isError).toBeFalsy();
    const finished = await callTool('verigraph_update_node', { id: 'A1', status: 'finished' });
    expect(finished.isError).toBeFalsy();
    expect(finished.structuredContent.node).toMatchObject({ id: 'A1', kind: 'next_action', status: 'finished' });

    // Mark an obsolete action via add_next_action or update_node.
    const a2 = await callTool('verigraph_add_next_action', {
      title: 'Manual restart workaround',
      status: 'obsolete',
      links: [{ fromNodeId: 'C1' }],
    });
    expect(a2.isError).toBeFalsy();
    expect(a2.structuredContent.node).toMatchObject({ id: 'A2', kind: 'next_action', status: 'obsolete' });

    // Hypotheses cannot patch status through update_node (must use update_hypothesis_status).
    const badHypStatus = await callTool('verigraph_update_node', { id: 'H1', status: 'finished' });
    expect(badHypStatus.isError).toBe(true);
  });

  it('verigraph-cli.mjs adds next actions under every alias and infers proposes on link', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { baseUrl, api, runtime } = await setup();
    await seed(api);
    const cli = async (...args: string[]) => {
      const out = await runScript('verigraph-cli.mjs', args, { VERIGRAPH_URL: baseUrl });
      expect(out.stderr).toBe('');
      expect(out.code).toBe(0);
      return JSON.parse(out.stdout);
    };

    const a1 = await cli('add-next-action', '--title', 'Ship fix PR', '--from', 'C1:fix PR,H2', '--summary', 'Implements C1', '--ref', 'Docs=https://example.com/docs');
    expect(a1.node).toMatchObject({ id: 'A1', kind: 'next_action', summary: 'Implements C1', references: [{ title: 'Docs', url: 'https://example.com/docs' }] });
    expect(a1.edges).toEqual([
      expect.objectContaining({ source: 'C1', target: 'A1', relation: 'proposes', label: 'fix PR' }),
      expect.objectContaining({ source: 'H2', target: 'A1', relation: 'proposes' }),
    ]);
    expect((await cli('next-action', '--title', 'Add alert')).node.id).toBe('A2');
    expect((await cli('action', '--title', 'Load test', '--id', 'A9')).node.id).toBe('A9');

    expect((await cli('link', '--from', 'C1', '--to', 'A2')).edge).toMatchObject({ id: 'C1-proposes-A2', relation: 'proposes' });
    expect((await cli('link', '--from', 'H1', '--to', 'A9', '--label', 'check')).edge).toMatchObject({
      id: 'H1-proposes-A9',
      relation: 'proposes',
      label: 'check',
    });
    expect(runtime.controller.store.getEdge('H1-proposes-A9')).toBeDefined();

    // Update next action status and attach execution evidence via CLI.
    const proof = await cli('add-evidence', '--title', 'PR #42 deployed', '--supports', 'A1');
    expect(proof.node.kind).toBe('evidence');
    expect(runtime.controller.store.getEdge(`${proof.node.id}-supports-A1`)).toBeDefined();
    const done = await cli('update-node', '--id', 'A1', '--status', 'finished');
    expect(done.node).toMatchObject({ id: 'A1', status: 'finished' });
    const obsolete = await cli('update-node', '--id', 'A2', '--status', 'obsolete');
    expect(obsolete.node).toMatchObject({ id: 'A2', status: 'obsolete' });

    const ambiguous = await runScript('verigraph-cli.mjs', ['link', '--from', 'A1', '--to', 'C1'], { VERIGRAPH_URL: baseUrl });
    expect(ambiguous.code).toBe(64);
    expect(ambiguous.stderr).toContain('--relation is required');
  });
});

describe('stale propagation over REST, MCP and CLI', () => {
  /** S1 -> H1 -> H2 --concludes--> C1 --proposes--> A1, created over REST. */
  async function seedChain(api: Awaited<ReturnType<typeof setup>>['api']) {
    await api('POST', '/symptoms', { id: 'S1', title: 'p99 spike' });
    await api('POST', '/hypotheses', { id: 'H1', title: 'Pool exhaustion', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    await api('POST', '/hypotheses', { id: 'H2', title: 'Retry leak', links: [{ fromNodeId: 'H1', relation: 'derives' }] });
    await api('POST', '/conclusions', { id: 'C1', title: 'Move retry out of the transaction', links: [{ fromNodeId: 'H2' }] });
    await api('POST', '/next-actions', { id: 'A1', title: 'Ship fix PR', links: [{ fromNodeId: 'C1' }] });
  }

  const ids = (staleNodes: Array<{ id: string }> | undefined) => staleNodes?.map((n) => n.id);

  it('returns staleNodes and guidance from MCP writes and lists them in verigraph_get_graph', async () => {
    const { api, callTool } = await setup();
    await seedChain(api);

    const plain = await callTool('verigraph_get_graph');
    expect(plain.structuredContent).not.toHaveProperty('staleNodes');
    expect(plain.structuredContent).not.toHaveProperty('guidance');

    const updated = await callTool('verigraph_update_node', { id: 'H2', summary: 'revised after the thread dump' });
    expect(updated.isError).toBeFalsy();
    const content = updated.structuredContent;
    expect(content.node).toMatchObject({ id: 'H2' });
    expect((await callTool('verigraph_get_nodes', { ids: ['H2'] })).structuredContent.nodes[0].summary).toBe('revised after the thread dump');
    expect(content.node).not.toHaveProperty('stale');
    expect(content.staleNodes).toEqual([
      {
        id: 'C1',
        kind: 'conclusion',
        title: 'Move retry out of the transaction',
        stale: { fromNodeIds: ['H2'], reason: 'node_updated', markedAt: expect.any(String) },
      },
      { id: 'A1', kind: 'next_action', title: 'Ship fix PR', stale: expect.objectContaining({ fromNodeIds: ['H2'] }) },
    ]);
    expect(content.guidance).toContain('verigraph_get_nodes');
    expect(content.guidance).toContain('verigraph_clear_stale');
    expect(content.guidance).toContain('verigraph_update_hypothesis_status');

    const status = await callTool('verigraph_update_hypothesis_status', { id: 'H1', status: 'validated', summary: 'confirmed' });
    expect(ids(status.structuredContent.staleNodes)).toEqual(['H2', 'C1', 'A1']);
    expect(status.structuredContent.staleNodes[1].stale).toMatchObject({ fromNodeIds: ['H2', 'H1'], reason: 'status_changed' });

    const startOnly = await callTool('verigraph_update_hypothesis_status', { id: 'H2', status: 'investigating' });
    expect(startOnly.structuredContent).not.toHaveProperty('staleNodes');
    expect(startOnly.structuredContent.node).not.toHaveProperty('stale');

    const got = await callTool('verigraph_get_graph');
    expect(ids(got.structuredContent.staleNodes)).toEqual(['A1', 'C1']);
    expect(got.structuredContent.guidance).toContain('verigraph_clear_stale');

    const cleared = await callTool('verigraph_clear_stale', { id: 'C1' });
    expect(cleared.isError).toBeFalsy();
    expect(cleared.structuredContent.node).toMatchObject({ id: 'C1' });
    expect(cleared.structuredContent.node).not.toHaveProperty('stale');
    expect(cleared.structuredContent).not.toHaveProperty('staleNodes');
    expect(cleared.structuredContent.version).toBe(got.structuredContent.version + 1);
    expect(ids((await callTool('verigraph_get_graph')).structuredContent.staleNodes)).toEqual(['A1']);

    const conflict = await callTool('verigraph_clear_stale', { id: 'A1', expectedVersion: 0 });
    expect(conflict.isError).toBe(true);
    expect(JSON.stringify(conflict.structuredContent ?? conflict.content)).toContain('VERSION_CONFLICT');
  });

  it('flags a node as waiting on a human without touching its status or downstream', async () => {
    const { api, callTool } = await setup();
    await seedChain(api);
    await callTool('verigraph_update_hypothesis_status', { id: 'H2', status: 'investigating' });

    const requested = await callTool('verigraph_request_human', { id: 'H2', ask: 'Check the pool size on the device' });
    expect(requested.isError).toBeFalsy();
    expect(requested.structuredContent.node).toMatchObject({
      id: 'H2',
      status: 'investigating',
      awaitingHuman: 'asked',
    });
    expect(requested.structuredContent).not.toHaveProperty('staleNodes');

    const got = await callTool('verigraph_get_graph');
    expect(got.structuredContent.awaitingHumanNodes).toEqual([
      expect.objectContaining({ id: 'H2', kind: 'hypothesis', ask: 'Check the pool size on the device' }),
    ]);
    expect(got.structuredContent.nodes.find((n: { id: string }) => n.id === 'H2')).toMatchObject({ awaitingHuman: 'asked' });

    const blank = await callTool('verigraph_request_human', { id: 'H2', ask: '   ' });
    expect(blank.isError).toBe(true);

    // An ask past the limit is refused with how to shorten it, and the earlier request stays.
    const long = await callTool('verigraph_request_human', { id: 'H2', ask: 'あ'.repeat(ASK_MAX_LENGTH + 1) });
    expect(long.isError).toBe(true);
    expect(JSON.stringify(long.content)).toContain(`${ASK_MAX_LENGTH + 1} characters; the limit is ${ASK_MAX_LENGTH}`);
    expect(JSON.stringify(long.content)).toContain("node's detail field");
    const atLimit = await callTool('verigraph_request_human', { id: 'H2', ask: 'あ'.repeat(ASK_MAX_LENGTH) });
    expect(atLimit.isError).toBeFalsy();

    const resolved = await callTool('verigraph_resolve_human', { id: 'H2' });
    expect(resolved.structuredContent.node).not.toHaveProperty('awaitingHuman');
    expect(resolved.structuredContent.node.status).toBe('investigating');
    expect((await callTool('verigraph_get_graph')).structuredContent).not.toHaveProperty('awaitingHumanNodes');

    const again = await callTool('verigraph_resolve_human', { id: 'H2' });
    expect(again.structuredContent.version).toBe(resolved.structuredContent.version);
  });

  it('lets the user ask an agent from the UI and the agent clear it over MCP', async () => {
    const { api, callTool, rpc, baseUrl } = await setup();
    await seedChain(api);
    const { tools } = (await rpc('tools/list')).result as { tools: Array<{ name: string }> };
    expect(tools.map((t) => t.name)).not.toContain('verigraph_request_agent');

    const human = (path: string, body: unknown) =>
      fetch(`${baseUrl}/api/graph${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Verigraph-Human': '1' },
        body: JSON.stringify(body),
      }).then(async (res) => ({ status: res.status, body: (await res.json()) as any }));

    const added = await human('/objectives', { title: 'Restore checkout' });
    expect(added.body.node.createdBy).toEqual({ sessionId: 'human', kind: 'human' });
    const asked = await human('/nodes/H2/request-agent', { ask: 'Ruled out too early' });
    expect(asked.status).toBe(200);
    expect(asked.body.node.awaitingAgent).toMatchObject({ ask: 'Ruled out too early', requestedBy: { kind: 'human' } });

    const got = await callTool('verigraph_get_graph');
    expect(got.structuredContent.awaitingAgentNodes).toEqual([expect.objectContaining({ id: 'H2', ask: 'Ruled out too early' })]);
    expect(got.structuredContent.awaitingAgentGuidance).toContain('verigraph_resolve_agent');
    const outline = got.structuredContent.nodes as Array<{ id: string; byHuman?: boolean; awaitingAgent?: boolean }>;
    expect(outline.find((n) => n.id === 'O1')).toMatchObject({ byHuman: true });
    expect(outline.find((n) => n.id === 'H2')).toMatchObject({ awaitingAgent: true });

    const listed = await callTool('verigraph_list_projects');
    const sessions = (listed.structuredContent.projects as Array<{ investigations: Array<{ activeSessions: Array<{ sessionId: string }> }> }>)
      .flatMap((p) => p.investigations)
      .flatMap((i) => i.activeSessions);
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.map((x) => x.sessionId)).not.toContain('human');

    // A node that is not there is refused; the nodes that hold the result and a note are taken.
    expect((await callTool('verigraph_resolve_agent', { id: 'H2', nodeIds: ['E99'] })).isError).toBe(true);
    const resolved = await callTool('verigraph_resolve_agent', { id: 'H2', nodeIds: ['H1'], note: 'Checked against H1.' });
    expect(resolved.structuredContent.node).not.toHaveProperty('awaitingAgent');
    expect((await callTool('verigraph_get_graph')).structuredContent).not.toHaveProperty('awaitingAgentNodes');

    // A question the user asked is answered, not cleared: it needs evidence, and only the user settles it.
    await human('/nodes/H2/request-agent', { ask: 'Is it the pool?', origin: 'human' });
    expect((await callTool('verigraph_get_graph')).structuredContent.awaitingAgentNodes).toEqual([expect.objectContaining({ id: 'H2', question: true })]);
    const bare = await callTool('verigraph_resolve_agent', { id: 'H2', nodeIds: [], note: 'Fine.' });
    expect(bare.isError).toBe(true);
    expect(JSON.stringify(bare.content)).toContain('evidence node in nodeIds');
    const answered = await callTool('verigraph_resolve_agent', { id: 'H2', nodeIds: ['H1'], note: 'あ'.repeat(ANSWER_SUMMARY_MAX_LENGTH + 1) });
    expect(answered.structuredContent.warning).toContain(`${ANSWER_SUMMARY_MAX_LENGTH} characters`);
    const answer = (await callTool('verigraph_get_nodes', { ids: ['H2'] })).structuredContent.nodes[0].awaitingAgent.answer;
    expect(answer.summary).toHaveLength(ANSWER_SUMMARY_MAX_LENGTH);
    expect((await callTool('verigraph_get_graph')).structuredContent).not.toHaveProperty('awaitingAgentNodes');
    expect((await human('/nodes/H2/settle-request', { answeredAt: 'earlier' })).status).not.toBe(200);
    const settled = await human('/nodes/H2/settle-request', { answeredAt: answer.answeredAt });
    expect(settled.status).toBe(200);
    expect(settled.body.node).not.toHaveProperty('awaitingAgent');
  });

  it('answers the user\'s questions in the same call as the write that holds the evidence', async () => {
    const { api, callTool, baseUrl } = await setup();
    await seedChain(api);
    const ask = (id: string, origin?: 'human') =>
      fetch(`${baseUrl}/api/graph/nodes/${id}/request-agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Verigraph-Human': '1' },
        body: JSON.stringify({ ask: 'Is it the pool?', ...(origin ? { origin } : {}) }),
      });
    await ask('H1', 'human');
    await ask('H2', 'human');
    await ask('C1');
    const answerOf = async (id: string) => (await callTool('verigraph_get_nodes', { ids: [id] })).structuredContent.nodes[0].awaitingAgent?.answer;

    // A plain request, a missing node, unknown evidence or a bad answer refuses the whole call, the write included.
    for (const answers of [[{ id: 'C1', note: 'Done.' }], [{ id: 'H9', note: 'Yes.' }], [{ id: 'H1', note: 'Yes.', nodeIds: ['E9'] }], [{ id: 'H1', note: 'Yes.' }, { id: 'S1', note: 'Yes.' }], [{ id: 'H1', note: 'Yes.' }, { id: 'H1', note: 'No.' }]]) {
      expect((await callTool('verigraph_add_evidence', { id: 'E1', title: 'Pool at max', answers })).isError).toBe(true);
    }
    expect(await answerOf('H1')).toBeUndefined();
    expect((await callTool('verigraph_get_nodes', { ids: ['E1'] })).structuredContent.missingIds).toEqual(['E1']);

    // The written node joins the evidence, and one call answers several questions.
    const added = await callTool('verigraph_add_evidence', {
      id: 'E1',
      title: 'Pool at max',
      evaluations: [{ targetId: 'H1', relation: 'supports' }],
      answers: [{ id: 'H1', note: 'Yes, the pool hit its limit.' }, { id: 'H2', note: 'No, but '.concat('x'.repeat(ANSWER_SUMMARY_MAX_LENGTH)), nodeIds: ['S1'] }],
    });
    expect(added.isError).toBeFalsy();
    expect(added.structuredContent.node.id).toBe('E1');
    expect(added.structuredContent.answered.map((n: GraphNode) => n.id)).toEqual(['H1', 'H2']);
    expect(added.structuredContent.warning).toContain('H2');
    expect(await answerOf('H1')).toMatchObject({ summary: 'Yes, the pool hit its limit.', nodeIds: ['E1'], withWrite: true });
    expect(await answerOf('H2')).toMatchObject({ nodeIds: ['S1', 'E1'], withWrite: true });
    expect((await callTool('verigraph_get_graph')).structuredContent.awaitingAgentNodes.map((n: { id: string }) => n.id)).toEqual(['C1']);

    // An update answers too, and a separate resolve_agent is not marked as riding on a write.
    await ask('H1', 'human');
    await callTool('verigraph_update_node', { id: 'E1', summary: 'Pool at 50/50', answers: [{ id: 'H1', note: 'Still yes.' }] });
    expect(await answerOf('H1')).toMatchObject({ summary: 'Still yes.', nodeIds: ['E1'], withWrite: true });
    // Answers alone are no write; evidence that is already there goes through resolve_agent.
    await ask('H1', 'human');
    expect((await callTool('verigraph_update_node', { id: 'E1', answers: [{ id: 'H1', note: 'Yes again.' }] })).isError).toBe(true);
    await callTool('verigraph_resolve_agent', { id: 'H1', nodeIds: ['E1'], note: 'Yes.' });
    expect(await answerOf('H1')).not.toHaveProperty('withWrite');
  });

  it('lets an agent wait on another investigation over MCP and hands the turn back once the target settles', async () => {
    const { callTool } = await setup();
    const target = { projectId: 'p', investigationId: 'target' };
    const waiter = { projectId: 'p', investigationId: 'waiter' };
    await callTool('verigraph_open_investigation', target);
    await callTool('verigraph_open_investigation', waiter);
    await callTool('verigraph_add_next_action', { title: 'build it', ...target });
    await callTool('verigraph_add_symptom', { title: 'blocked', ...waiter });

    const refused = await callTool('verigraph_wait_on', { id: 'S1', target: 'p/target/Z9', reason: 'x', ...waiter });
    expect(refused.isError).toBe(true);
    const waited = await callTool('verigraph_wait_on', { id: 'S1', target: 'p/target/A1', reason: 'needs the build', ...waiter });
    expect(waited.structuredContent.node.awaitingNode).toBe('p/target/A1');
    const outline = (await callTool('verigraph_get_graph', waiter)).structuredContent.nodes as Array<{ id: string; awaitingNode?: string }>;
    expect(outline.find((n) => n.id === 'S1')?.awaitingNode).toBe('p/target/A1');

    await callTool('verigraph_update_node', { id: 'A1', status: 'finished', ...target });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const got = await callTool('verigraph_get_graph', waiter);
    expect(got.structuredContent.awaitingAgentNodes).toEqual([
      expect.objectContaining({ id: 'S1', ask: expect.stringContaining('p/target/A1 has settled') }),
    ]);
  });

  it('takes memos from the UI over HTTP only and lets the agent resolve them over MCP and the CLI', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { api, callTool, rpc, baseUrl } = await setup();
    await seedChain(api);
    const { tools } = (await rpc('tools/list')).result as { tools: Array<{ name: string }> };
    expect(tools.map((t) => t.name)).not.toContain('verigraph_add_memo');
    expect(tools.map((t) => t.name)).not.toContain('verigraph_withdraw_memo');

    const human = (path: string, body: unknown = {}) =>
      fetch(`${baseUrl}/api/graph${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Verigraph-Human': '1' },
        body: JSON.stringify(body),
      }).then(async (res) => ({ status: res.status, body: (await res.json()) as any }));

    expect((await human('/memos', { text: '  ' })).status).toBe(400);
    const first = await human('/memos', { text: 'The pool was resized last week' });
    expect(first.status).toBe(201);
    expect(first.body.memo).toMatchObject({ text: 'The pool was resized last week', createdBy: { sessionId: 'human', kind: 'human' } });
    const second = (await human('/memos', { text: 'Never mind' })).body.memo;
    const third = (await human('/memos', { text: 'Nothing to do' })).body.memo;
    expect(new Set([first.body.memo.id, second.id, third.id]).size).toBe(3);

    expect((await human(`/memos/${second.id}/withdraw`)).status).toBe(200);
    expect((await human(`/memos/${second.id}/withdraw`)).status).toBe(404);

    const got = await callTool('verigraph_get_graph');
    expect(got.structuredContent.memos).toEqual([
      expect.objectContaining({ id: first.body.memo.id, text: 'The pool was resized last week' }),
      expect.objectContaining({ id: third.id }),
    ]);
    expect(got.structuredContent.memoGuidance).toContain('verigraph_resolve_memo');

    const unexplained = await callTool('verigraph_resolve_memo', { id: third.id, nodeIds: [] });
    expect(unexplained.isError).toBe(true);
    const dangling = await callTool('verigraph_resolve_memo', { id: first.body.memo.id, nodeIds: ['H9'] });
    expect(dangling.isError).toBe(true);
    const resolved = await callTool('verigraph_resolve_memo', { id: first.body.memo.id, nodeIds: ['H1'], note: 'Recorded on H1' });
    expect(resolved.isError).toBeUndefined();
    expect(resolved.structuredContent.memo.resolution).toMatchObject({ nodeIds: ['H1'], note: 'Recorded on H1' });
    expect((await callTool('verigraph_resolve_memo', { id: first.body.memo.id, nodeIds: ['H1'] })).isError).toBe(true);
    const onH1 = await callTool('verigraph_get_nodes', { ids: ['H1'] });
    expect(onH1.structuredContent.archivedMemos).toEqual([expect.objectContaining({ id: first.body.memo.id })]);
    expect((await callTool('verigraph_get_nodes', { ids: ['H2'] })).structuredContent).not.toHaveProperty('archivedMemos');
    // A resolved memo stays in front of every later agent, not only of those who open H1.
    expect((await callTool('verigraph_get_graph')).structuredContent.humanInstructions.archivedMemos).toEqual([
      { id: first.body.memo.id, text: 'The pool was resized last week', nodeIds: ['H1'] },
    ]);

    const out = await runScript('verigraph-cli.mjs', ['resolve-memo', '--id', third.id, '--note', 'Not about this investigation'], {
      VERIGRAPH_URL: baseUrl,
    });
    expect(out.stderr).toBe('');
    expect(out.code).toBe(0);
    expect((await callTool('verigraph_get_graph')).structuredContent).not.toHaveProperty('memos');
  });

  it('keeps draft requests and memos from agents until the user sends them all at once', async () => {
    const { api, callTool, rpc, baseUrl } = await setup();
    await seedChain(api);
    const { tools } = (await rpc('tools/list')).result as { tools: Array<{ name: string }> };
    expect(tools.map((t) => t.name)).not.toContain('verigraph_send_drafts');
    expect(tools.map((t) => t.name)).not.toContain('verigraph_withdraw_request');

    const human = (path: string, body: unknown = {}) =>
      fetch(`${baseUrl}/api/graph${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Verigraph-Human': '1' },
        body: JSON.stringify(body),
      }).then(async (res) => ({ status: res.status, body: (await res.json()) as any }));

    expect((await human('/nodes/H1/request-agent', { ask: 'Recheck the pool', draft: true })).status).toBe(200);
    expect((await human('/nodes/H2/request-agent', { ask: 'Drop this one', draft: true })).status).toBe(200);
    const memo = (await human('/memos', { text: 'Look at the deploy too', draft: true })).body.memo;
    expect(memo.draft).toBe(true);

    // Agents see none of it, and cannot clear or resolve what they cannot see.
    const before = (await callTool('verigraph_get_graph')).structuredContent;
    expect(before).not.toHaveProperty('awaitingAgentNodes');
    expect(before).not.toHaveProperty('memos');
    expect((await callTool('verigraph_get_nodes', { ids: ['H1'] })).structuredContent.nodes[0]).not.toHaveProperty('awaitingAgent');
    expect((await callTool('verigraph_resolve_agent', { id: 'H1' })).isError).toBeUndefined();
    expect((await callTool('verigraph_resolve_memo', { id: memo.id, nodeIds: ['H1'], note: 'x' })).isError).toBe(true);

    // The user discards one draft and sends the rest together.
    expect((await human('/nodes/H2/withdraw-request')).status).toBe(200);
    const sent = await human('/drafts/send');
    expect(sent.body.sent).toBe(2);
    expect((await human('/drafts/send')).body.sent).toBe(0);

    const after = (await callTool('verigraph_get_graph')).structuredContent;
    expect(after.awaitingAgentNodes).toEqual([expect.objectContaining({ id: 'H1', ask: 'Recheck the pool' })]);
    expect(after.memos).toEqual([expect.objectContaining({ id: memo.id })]);
    expect(after.memos[0]).not.toHaveProperty('draft');
  });

  it('keeps a draft answer from agents until the user sends it with the other drafts', async () => {
    const { api, callTool, baseUrl } = await setup();
    await seedChain(api);
    const human = (path: string, body: unknown = {}) =>
      fetch(`${baseUrl}/api/graph${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Verigraph-Human': '1' },
        body: JSON.stringify(body),
      }).then(async (res) => ({ status: res.status, body: (await res.json()) as any }));
    await callTool('verigraph_request_human', { id: 'H1', ask: 'Which pool?' });
    await callTool('verigraph_request_human', { id: 'H2', ask: 'Which region?' });

    expect((await human('/nodes/H1/respond-human', { outcome: 'respond', text: 'pool-a', draft: true })).status).toBe(200);
    expect((await human('/nodes/H2/respond-human', { outcome: 'respond', text: 'eu', draft: true })).status).toBe(200);
    // A write on the node replies with its outline, which must not show the unsent answer either.
    expect((await callTool('verigraph_update_node', { id: 'H1', summary: 'still open' })).structuredContent.node.awaitingHuman).toBe('asked');

    // The agent still sees both questions as open, and cannot clear a flag over a draft answer.
    const before = (await callTool('verigraph_get_graph')).structuredContent;
    expect(before.awaitingHumanNodes.map((n: any) => n.response)).toEqual([undefined, undefined]);
    await callTool('verigraph_resolve_human', { id: 'H1' });

    // Discarding one reopens the question; sending delivers the rest.
    expect((await human('/nodes/H2/discard-response')).status).toBe(200);
    expect((await human('/drafts/send')).body.sent).toBe(1);
    const after = (await callTool('verigraph_get_graph')).structuredContent;
    const byId = Object.fromEntries(after.awaitingHumanNodes.map((n: any) => [n.id, n]));
    expect(byId.H1.response).toEqual(expect.objectContaining({ text: 'pool-a' }));
    expect(byId.H1.response).not.toHaveProperty('draft');
    expect(byId.H2.response).toBeUndefined();
  });

  it('lets the user dismiss a question without telling the agent, and restore it as it was', async () => {
    const { api, callTool, baseUrl } = await setup();
    await seedChain(api);
    const human = (path: string) =>
      fetch(`${baseUrl}/api/graph${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Verigraph-Human': '1' }, body: '{}' })
        .then(async (res) => ({ status: res.status, body: (await res.json()) as any }));
    await callTool('verigraph_request_human', { id: 'H2', ask: 'Which port?', options: ['7070', '8374'] });
    const asked = (await callTool('verigraph_get_nodes', { ids: ['H2'] })).structuredContent.nodes[0].awaitingHuman;

    expect((await human('/nodes/H2/resolve-human')).status).toBe(200);
    expect((await callTool('verigraph_get_graph')).structuredContent).not.toHaveProperty('awaitingHumanNodes');

    const restored = await human('/nodes/H2/restore-human');
    expect(restored.status).toBe(200);
    expect(restored.body.node.awaitingHuman).toEqual(asked);
    expect(JSON.stringify((await human('/nodes/H2/restore-human')).body)).toContain('ALREADY_AWAITING_HUMAN');

    // A question the agent cleared itself was not dismissed, and agents cannot restore.
    await callTool('verigraph_resolve_human', { id: 'H2' });
    expect(JSON.stringify((await human('/nodes/H2/restore-human')).body)).toContain('NOT_DISMISSED');
    expect((await callTool('verigraph_restore_human', { id: 'H2' }))).toBeUndefined();
  });

  it('lets another session answer in the user\'s place, on a conclusion too, and tells the asker it was a proxy', async () => {
    const { api, callTool, baseUrl } = await setup();
    await seedChain(api);
    const post = (session: string, path: string, body: unknown) =>
      fetch(`${baseUrl}/api/graph${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Verigraph-Session': session },
        body: JSON.stringify(body),
      }).then(async (res) => ({ status: res.status, body: (await res.json()) as any }));

    expect((await post('child', '/nodes/C1/request-human', { ask: 'Merge it?', options: ['Yes', 'No'] })).status).toBe(200);
    const answer = { option: 'Yes', basis: ['H2'], reason: 'Checks passed' };

    const own = await post('child', '/nodes/C1/proxy-answer', answer);
    expect(own.status).toBe(400);
    expect(own.body.error.code).toBe('PROXY_NOT_ALLOWED');
    expect((await post('parent', '/nodes/C1/proxy-answer', { basis: ['H2'], reason: 'x' })).status).toBe(400);

    const ok = await post('parent', '/nodes/C1/proxy-answer', answer);
    expect(ok.status).toBe(200);
    expect(ok.body.node.awaitingHuman.response).toMatchObject({
      outcome: 'respond',
      option: 'Yes',
      respondedBy: { sessionId: 'parent' },
      proxy: { basis: ['H2'], reason: 'Checks passed' },
    });
    expect((await post('other', '/nodes/C1/proxy-answer', answer)).body.error.code).toBe('ALREADY_ANSWERED');

    const got = await callTool('verigraph_get_graph');
    expect(got.structuredContent.awaitingHumanNodes[0].response.proxy).toEqual({ basis: ['H2'], reason: 'Checks passed' });
    expect(got.structuredContent.answeredGuidance).toContain('response.proxy');
  });

  it('takes several proxy picks only on a multi-choice question', async () => {
    const { api, baseUrl } = await setup();
    await seedChain(api);
    const post = (session: string, path: string, body: unknown) =>
      fetch(`${baseUrl}/api/graph${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Verigraph-Session': session },
        body: JSON.stringify(body),
      }).then(async (res) => ({ status: res.status, body: (await res.json()) as any }));
    const picks = { options: ['Unit', 'E2E'], basis: ['H2'], reason: 'Both changed' };

    await post('child', '/nodes/C1/request-human', { ask: 'Which suites?', options: ['Unit', 'E2E', 'Lint'] });
    expect((await post('parent', '/nodes/C1/proxy-answer', picks)).status).toBe(400);
    const multi = await post('child', '/nodes/C1/request-human', { ask: 'Which suites?', options: ['Unit', 'E2E', 'Lint'], multiSelect: true });
    expect(multi.body.node.awaitingHuman.multiSelect).toBe(true);
    const ok = await post('parent', '/nodes/C1/proxy-answer', picks);
    expect(ok.status).toBe(200);
    expect(ok.body.node.awaitingHuman.response).toMatchObject({ options: ['Unit', 'E2E'] });
  });

  it('lets the user keep or overturn a proxy answer after the agent cleared it, and no agent do either', async () => {
    const { api, callTool, baseUrl } = await setup();
    await seedChain(api);
    const post = (headers: Record<string, string>, path: string, body: unknown = {}) =>
      fetch(`${baseUrl}/api/graph${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(
        async (res) => ({ status: res.status, body: (await res.json()) as any }),
      );
    const child = { 'X-Verigraph-Session': 'child' };
    const parent = { 'X-Verigraph-Session': 'parent' };
    const human = { 'X-Verigraph-Human': '1' };
    const proxied = async () => {
      await post(child, '/nodes/H2/request-human', { ask: 'Merge it?', options: ['Yes', 'No'] });
      await post(parent, '/nodes/H2/proxy-answer', { option: 'Yes', basis: ['H1'], reason: 'Checks passed' });
      await post(child, '/nodes/H2/resolve-human');
    };

    expect((await post(human, '/nodes/H2/keep-proxy')).body.error.code).toBe('NO_PROXY_ANSWER');
    await proxied();
    expect((await post(parent, '/nodes/H2/keep-proxy')).body.error.code).toBe('PROXY_NOT_ALLOWED');
    const kept = await post(human, '/nodes/H2/keep-proxy');
    expect(kept.status).toBe(200);
    expect(kept.body.node.awaitingHuman).toBeUndefined();

    await proxied();
    const overturned = await post(human, '/nodes/H2/overturn-proxy', { outcome: 'respond', option: 'No' });
    expect(overturned.status).toBe(200);
    expect(overturned.body.node.awaitingHuman.response).toMatchObject({ option: 'No', overturns: { option: 'Yes', proxy: { reason: 'Checks passed' } } });

    const got = await callTool('verigraph_get_graph');
    expect(got.structuredContent.awaitingHumanNodes[0].response.overturns.option).toBe('Yes');
    expect(got.structuredContent.answeredGuidance).toContain('response.overturns');
    expect(got.structuredContent.staleNodes.map((n: { id: string }) => n.id)).toEqual(['A1', 'C1']);
    const { tools } = (await (await setup()).rpc('tools/list')).result as { tools: Array<{ name: string }> };
    expect(tools.map((t) => t.name)).not.toContain('verigraph_keep_proxy');
    expect(tools.map((t) => t.name)).not.toContain('verigraph_overturn_proxy');
  });

  it('carries a human answer back to the agent until the agent clears it', async () => {
    const { api, callTool, rpc } = await setup();
    await seedChain(api);

    const { tools } = (await rpc('tools/list')).result as { tools: Array<{ name: string }> };
    expect(tools.map((t) => t.name)).not.toContain('verigraph_respond_human');
    const viaMcp = await rpc('tools/call', { name: 'verigraph_respond_human', arguments: { id: 'H2', outcome: 'respond' } });
    expect(viaMcp.error?.message).toContain('Unknown tool');

    const notAsked = await api('POST', '/nodes/H2/respond-human', { outcome: 'respond' });
    expect(notAsked.status).toBe(400);
    expect(JSON.stringify(notAsked.body)).toContain('NOT_AWAITING_HUMAN');

    const asked = await callTool('verigraph_request_human', { id: 'H2', ask: 'Which port?', options: ['7070', '8374'] });
    expect(asked.structuredContent.node.awaitingHuman).toBe('asked');
    expect((await callTool('verigraph_get_nodes', { ids: ['H2'] })).structuredContent.nodes[0].awaitingHuman).toMatchObject({ ask: 'Which port?', options: ['7070', '8374'] });

    const wrongOption = await api('POST', '/nodes/H2/respond-human', { outcome: 'respond', option: '9999' });
    expect(wrongOption.status).toBe(400);
    expect(JSON.stringify(wrongOption.body)).toContain('INVALID_AWAITING_HUMAN');

    const answered = await api<{ node: { awaitingHuman: Record<string, unknown> } }>('POST', '/nodes/H2/respond-human', {
      outcome: 'respond',
      option: '7070',
      text: 'Easy to remember',
    });
    expect(answered.status).toBe(200);
    expect(answered.body.node.awaitingHuman.response).toMatchObject({
      outcome: 'respond',
      option: '7070',
      text: 'Easy to remember',
      respondedAt: expect.any(String),
    });

    const got = await callTool('verigraph_get_graph');
    expect(got.structuredContent.awaitingHumanNodes).toEqual([
      expect.objectContaining({ id: 'H2', options: ['7070', '8374'], response: expect.objectContaining({ option: '7070' }) }),
    ]);
    expect(got.structuredContent.answeredGuidance).toContain('verigraph_resolve_human');
    expect(got.structuredContent.nodes.find((n: { id: string }) => n.id === 'H2').awaitingHuman).toBe('answered');

    // Asking again starts over: the earlier answer belonged to the previous question.
    const again = await callTool('verigraph_request_human', { id: 'H2', ask: 'Which host?' });
    expect(again.structuredContent.node.awaitingHuman).not.toHaveProperty('response');
    expect((await callTool('verigraph_get_graph')).structuredContent.nodes.find((n: { id: string }) => n.id === 'H2').awaitingHuman).toBe(
      'asked',
    );

    const declined = await api<{ node: { awaitingHuman: Record<string, unknown> } }>('POST', '/nodes/H2/respond-human', {
      outcome: 'decline',
      text: 'Not now',
    });
    expect(declined.body.node.awaitingHuman.response).toMatchObject({ outcome: 'decline', text: 'Not now' });

    await callTool('verigraph_resolve_human', { id: 'H2' });
    expect((await callTool('verigraph_get_graph')).structuredContent).not.toHaveProperty('awaitingHumanNodes');
  });

  it('reports evidence on a settled hypothesis and unlinked edges', async () => {
    const { api, callTool } = await setup();
    await seedChain(api);
    await callTool('verigraph_update_hypothesis_status', { id: 'H2', status: 'validated' });
    await callTool('verigraph_clear_stale', { id: 'C1' });
    await callTool('verigraph_clear_stale', { id: 'A1' });

    const evidence = await callTool('verigraph_add_evidence', {
      id: 'E1',
      title: 'Retries do not hold connections',
      evaluations: [{ targetId: 'H2', relation: 'refutes' }],
    });
    expect(ids(evidence.structuredContent.staleNodes)).toEqual(['H2', 'C1', 'A1']);
    expect(evidence.structuredContent.staleNodes[0].stale).toMatchObject({ fromNodeIds: ['E1'], reason: 'evidence_added' });

    const unlink = await callTool('verigraph_unlink_nodes', { edgeId: 'H1-derives-H2' });
    expect(unlink.structuredContent.edgeId).toBe('H1-derives-H2');
    expect(unlink.structuredContent.staleNodes[0]).toMatchObject({
      id: 'H2',
      stale: { fromNodeIds: ['E1', 'H1'], reason: 'edge_removed' },
    });
  });

  it('clears stale flags over POST /nodes/:id/clear-stale', async () => {
    const { api } = await setup();
    await seedChain(api);
    const patched = await api<{ staleNodes: Array<{ id: string }>; guidance: string }>('PATCH', '/nodes/H1', { summary: 'revised' });
    expect(patched.status).toBe(200);
    expect(ids(patched.body.staleNodes)).toEqual(['H2', 'C1', 'A1']);
    expect(patched.body.guidance).toContain('verigraph_clear_stale');

    const graph = await api<{ version: number; staleNodes: Array<{ id: string }> }>('GET', '');
    expect(ids(graph.body.staleNodes)).toEqual(['A1', 'C1', 'H2']);

    const cleared = await api<{ node: GraphNode; version: number }>('POST', '/nodes/H2/clear-stale');
    expect(cleared.status).toBe(200);
    expect(cleared.body.node).toMatchObject({ id: 'H2' });
    expect(cleared.body.node).not.toHaveProperty('stale');
    expect(cleared.body.version).toBe(graph.body.version + 1);

    const again = await api<{ node: GraphNode; version: number }>('POST', '/nodes/H2/clear-stale', { expectedVersion: cleared.body.version });
    expect(again).toMatchObject({ status: 200, body: { version: cleared.body.version } });

    const conflict = await api('POST', '/nodes/C1/clear-stale', { expectedVersion: 0 });
    expect(conflict).toMatchObject({ status: 409, body: { error: { code: 'VERSION_CONFLICT' } } });
    const missing = await api('POST', '/nodes/H9/clear-stale');
    expect(missing).toMatchObject({ status: 404, body: { error: { code: 'NODE_NOT_FOUND' } } });
    const wrongMethod = await api('GET', '/nodes/H2/clear-stale');
    expect(wrongMethod.status).toBe(405);
  });

  it('prints staleNodes from CLI writes and clears them with clear-stale', { timeout: SCRIPT_TIMEOUT_MS }, async () => {
    const { baseUrl, api } = await setup();
    await seedChain(api);
    const cli = async (...args: string[]) => {
      const out = await runScript('verigraph-cli.mjs', args, { VERIGRAPH_URL: baseUrl });
      expect(out.stderr).toBe('');
      expect(out.code).toBe(0);
      return JSON.parse(out.stdout);
    };

    const set = await cli('set-status', '--id', 'H2', '--status', 'invalidated', '--summary', 'ruled out');
    expect(ids(set.staleNodes)).toEqual(['C1', 'A1']);
    expect(set.guidance).toContain('verigraph_clear_stale');

    const { version } = await cli('get');
    const cleared = await cli('clear-stale', '--id', 'C1', '--expected-version', String(version));
    expect(cleared.node).toMatchObject({ id: 'C1' });
    expect(cleared.node).not.toHaveProperty('stale');
    expect(ids((await cli('get')).staleNodes)).toEqual(['A1']);

    const missingId = await runScript('verigraph-cli.mjs', ['clear-stale'], { VERIGRAPH_URL: baseUrl });
    expect(missingId.code).toBe(64);
    expect(missingId.stderr).toContain('--id is required');
  });
});

describe('graph outline and verigraph_get_nodes', () => {
  it('returns outline by default, omits empty fields, and preserves full view and HTTP GET /api/graph', async () => {
    const { api, callTool } = await setup();

    // Populate every node kind with both minimal and populated variants.
    await callTool('verigraph_add_symptom', { id: 'S1', title: 'Minimal symptom' });
    await callTool('verigraph_add_symptom', {
      id: 'S2',
      title: 'High latency',
      severity: 'high',
      source: 'Grafana',
      summary: 'p99 spiked',
      detail: '```promql\nup\n```',
      references: [{ title: 'Dashboard', url: 'https://grafana.example.com/d/1' }],
    });
    await callTool('verigraph_add_hypothesis', {
      id: 'H2',
      title: 'Auth bypass risk',
      status: 'investigating',
      risk: true,
      summary: 'Checking middleware',
      links: [{ fromNodeId: 'S2', relation: 'suggests', label: 'primary' }],
    });
    await callTool('verigraph_add_hypothesis', {
      id: 'H10',
      title: 'Non-risk hypothesis',
      risk: false,
      detail: '```sql\nSELECT 1\n```',
      links: [{ fromNodeId: 'S1', relation: 'suggests' }],
    });
    await callTool('verigraph_add_evidence', {
      id: 'E1',
      title: 'Trace log',
      source: 'Tempo',
      detail: 'trace output',
      references: [
        { title: 'Trace', url: 'https://tempo.example.com/1' },
        { title: 'Runbook', url: 'https://wiki.example.com/rb' },
      ],
      evaluations: [{ targetId: 'H2', relation: 'supports' }],
    });
    await callTool('verigraph_add_conclusion', {
      id: 'C1',
      title: 'Minimal conclusion',
      links: [{ fromNodeId: 'H2' }],
    });
    await callTool('verigraph_add_conclusion', {
      id: 'C2',
      title: 'Block release',
      polarity: 'negative',
      links: [{ fromNodeId: 'H2', label: 'blocker' }],
    });
    await callTool('verigraph_add_next_action', {
      id: 'A1',
      title: 'Minimal action',
      links: [{ fromNodeId: 'C1' }],
    });
    await callTool('verigraph_add_next_action', {
      id: 'A2',
      title: 'Patch middleware',
      status: 'in_progress',
      links: [{ fromNodeId: 'C2', label: 'urgent' }],
    });
    // Mark C1/C2/A1/A2 stale by revising H2.
    await callTool('verigraph_update_node', { id: 'H2', summary: 'Updated premise' });

    const outlineRes = await callTool('verigraph_get_graph');
    expect(outlineRes.isError).toBeUndefined();
    const outline = outlineRes.structuredContent;
    expect(outline.view).toBe('outline');
    expect(outline).not.toHaveProperty('graph');
    expect(typeof outline.version).toBe('number');
    expect(typeof outline.seq).toBe('number');

    // Numeric-aware id order (H2 before H10).
    expect(outline.nodes.map((n: { id: string }) => n.id)).toEqual(['A1', 'A2', 'C1', 'C2', 'E1', 'H2', 'H10', 'S1', 'S2']);

    expect(outline.nodes).toEqual([
      { id: 'A1', kind: 'next_action', title: 'Minimal action', stale: true },
      { id: 'A2', kind: 'next_action', title: 'Patch middleware', status: 'in_progress', stale: true },
      { id: 'C1', kind: 'conclusion', title: 'Minimal conclusion', stale: true },
      { id: 'C2', kind: 'conclusion', title: 'Block release', polarity: 'negative', stale: true },
      { id: 'E1', kind: 'evidence', title: 'Trace log', source: 'Tempo', hasDetail: true, refCount: 2 },
      { id: 'H2', kind: 'hypothesis', title: 'Auth bypass risk', status: 'investigating', risk: true },
      { id: 'H10', kind: 'hypothesis', title: 'Non-risk hypothesis', status: 'pending', hasDetail: true },
      { id: 'S1', kind: 'symptom', title: 'Minimal symptom' },
      { id: 'S2', kind: 'symptom', title: 'High latency', severity: 'high', source: 'Grafana', hasDetail: true, refCount: 1 },
    ]);

    for (const node of outline.nodes) {
      expect(node).not.toHaveProperty('confidence');
      expect(node).not.toHaveProperty('summary');
      expect(node).not.toHaveProperty('detail');
      expect(node).not.toHaveProperty('references');
      expect(node).not.toHaveProperty('createdAt');
    }

    // Edges include id and optional label (omitted when unset; no createdAt).
    expect(outline.edges).toEqual(
      expect.arrayContaining([
        { id: 'S2-suggests-H2', source: 'S2', relation: 'suggests', target: 'H2', label: 'primary' },
        { id: 'S1-suggests-H10', source: 'S1', relation: 'suggests', target: 'H10' },
        { id: 'H2-concludes-C2', source: 'H2', relation: 'concludes', target: 'C2', label: 'blocker' },
      ]),
    );
    const unlabeled = outline.edges.find((e: { id: string }) => e.id === 'S1-suggests-H10');
    expect(unlabeled).not.toHaveProperty('label');
    expect(unlabeled).not.toHaveProperty('createdAt');

    expect(outline.staleNodes.map((n: { id: string }) => n.id)).toEqual(['A1', 'A2', 'C1', 'C2']);
    expect(outline.guidance).toContain('verigraph_get_nodes');

    // Explicit view: "outline" matches default.
    const explicitOutline = await callTool('verigraph_get_graph', { view: 'outline' });
    expect(explicitOutline.structuredContent).toEqual(outline);

    // view: "full" returns the full graph payload without view field.
    const fullRes = await callTool('verigraph_get_graph', { view: 'full' });
    const full = fullRes.structuredContent;
    expect(full).not.toHaveProperty('view');
    expect(full.version).toBe(outline.version);
    expect(full.seq).toBe(outline.seq);
    expect(full.graph.nodes.S2).toMatchObject({
      id: 'S2',
      summary: 'p99 spiked',
      detail: '```promql\nup\n```',
      references: [{ title: 'Dashboard', url: 'https://grafana.example.com/d/1' }],
    });
    expect(full.graph.nodes.H2).toMatchObject({ status: 'investigating', risk: true, summary: 'Updated premise' });
    expect(full.graph.edges['S2-suggests-H2']).toMatchObject({ id: 'S2-suggests-H2', label: 'primary' });

    // HTTP GET /api/graph keeps returning the full graph.
    const httpGraph = await api<{ graph: HypothesisGraph; version: number; seq: number }>('GET', '');
    expect(httpGraph.status).toBe(200);
    expect(httpGraph.body).not.toHaveProperty('view');
    expect(httpGraph.body.graph.nodes.S2?.detail).toBe('```promql\nup\n```');
    expect(httpGraph.body.graph.nodes.H2).toMatchObject({ status: 'investigating', summary: 'Updated premise' });
  });

  it('verigraph_get_nodes preserves order, deduplicates ids and incident edges, and reports missingIds', async () => {
    const { callTool } = await setup();
    await callTool('verigraph_add_symptom', { id: 'S1', title: 'Error burst', summary: '5xx > 10%' });
    await callTool('verigraph_add_symptom', { id: 'S2', title: 'Unrelated symptom' });
    await callTool('verigraph_add_hypothesis', {
      id: 'H1',
      title: 'Pool leak',
      detail: '```sql\nSELECT count(*) FROM pg_stat_activity;\n```',
      links: [{ fromNodeId: 'S1', relation: 'suggests', label: 'causes' }],
    });
    await callTool('verigraph_add_hypothesis', {
      id: 'H2',
      title: 'Unrelated hypothesis',
      links: [{ fromNodeId: 'S2', relation: 'suggests' }],
    });
    await callTool('verigraph_add_evidence', {
      id: 'E1',
      title: 'Connections maxed',
      evaluations: [{ targetId: 'H1', relation: 'supports' }],
    });

    // Order preserved, duplicate ids deduplicated, shared edge S1->H1 returned once, unrelated S2->H2 excluded.
    const partial = await callTool('verigraph_get_nodes', {
      ids: ['H1', 'MISSING_1', 'S1', 'H1', 'MISSING_1', 'MISSING_2'],
    });
    expect(partial.isError).toBeUndefined();
    const res = partial.structuredContent;
    expect(typeof res.version).toBe('number');
    expect(res.nodes.map((n: { id: string }) => n.id)).toEqual(['H1', 'S1']);
    expect(res.nodes[0]).toMatchObject({
      id: 'H1',
      detail: '```sql\nSELECT count(*) FROM pg_stat_activity;\n```',
    });
    expect(res.nodes[1]).toMatchObject({ id: 'S1', summary: '5xx > 10%' });
    expect(res.edges).toEqual([
      { id: 'E1-supports-H1', source: 'E1', relation: 'supports', target: 'H1' },
      { id: 'S1-suggests-H1', source: 'S1', relation: 'suggests', target: 'H1', label: 'causes' },
    ]);
    expect(res.missingIds).toEqual(['MISSING_1', 'MISSING_2']);

    // When all ids exist, missingIds is omitted.
    const foundAll = await callTool('verigraph_get_nodes', { ids: ['E1'] });
    expect(foundAll.structuredContent).not.toHaveProperty('missingIds');
    expect(foundAll.structuredContent.nodes.map((n: { id: string }) => n.id)).toEqual(['E1']);
    expect(foundAll.structuredContent.edges).toEqual([
      { id: 'E1-supports-H1', source: 'E1', relation: 'supports', target: 'H1' },
    ]);

    // When no ids exist, succeeds with empty nodes/edges and missingIds.
    const foundNone = await callTool('verigraph_get_nodes', { ids: ['NOPE'] });
    expect(foundNone.isError).toBeUndefined();
    expect(foundNone.structuredContent).toEqual({
      version: res.version,
      nodes: [],
      edges: [],
      missingIds: ['NOPE'],
    });

    // Empty ids array is rejected.
    const emptyIds = await callTool('verigraph_get_nodes', { ids: [] });
    expect(emptyIds.isError).toBe(true);
    expect(JSON.parse(emptyIds.content[0].text).error.code).toBe('INVALID_REQUEST');
  });

  it('returns the post-write version from every write tool so callers can chain expectedVersion', async () => {
    const { api, callTool, runtime } = await setup();
    const store = runtime.controller.store;

    const s1 = await callTool('verigraph_add_symptom', { id: 'S1', title: 'Error burst' });
    expect(s1.structuredContent.version).toBe(store.version);

    const h1 = await callTool('verigraph_add_hypothesis', {
      id: 'H1',
      title: 'Pool exhausted',
      links: [{ fromNodeId: 'S1', relation: 'suggests' }],
    });
    expect(h1.structuredContent.version).toBe(store.version);
    expect(h1.structuredContent.version).toBeGreaterThan(s1.structuredContent.version);

    const h2 = await callTool('verigraph_add_hypothesis', {
      id: 'H2',
      title: 'Retry leak',
      links: [{ fromNodeId: 'S1', relation: 'suggests' }],
    });
    expect(h2.structuredContent.version).toBe(store.version);

    const e1 = await callTool('verigraph_add_evidence', {
      id: 'E1',
      title: 'Wait p99 = 3.8s',
      evaluations: [{ targetId: 'H1', relation: 'supports' }],
    });
    expect(e1.structuredContent.version).toBe(store.version);

    // Chain expectedVersion directly from each previous write without calling verigraph_get_graph.
    const status = await callTool('verigraph_update_hypothesis_status', {
      id: 'H1',
      status: 'validated',
      expectedVersion: e1.structuredContent.version,
    });
    expect(status.isError).toBeUndefined();
    expect(status.structuredContent.version).toBe(store.version);

    const updated = await callTool('verigraph_update_node', {
      id: 'S1',
      severity: 'high',
      expectedVersion: status.structuredContent.version,
    });
    expect(updated.isError).toBeUndefined();
    expect(updated.structuredContent.version).toBe(store.version);

    const updatedH2 = await callTool('verigraph_update_node', {
      id: 'H2',
      summary: 'Assessing retry path',
      expectedVersion: updated.structuredContent.version,
    });
    expect(updatedH2.isError).toBeUndefined();
    expect(updatedH2.structuredContent.version).toBe(store.version);

    const linked = await callTool('verigraph_link_nodes', {
      source: 'H1',
      target: 'H2',
      relation: 'derives',
      expectedVersion: updatedH2.structuredContent.version,
    });
    expect(linked.isError).toBeUndefined();
    expect(linked.structuredContent.edge.id).toBe('H1-derives-H2');
    expect(linked.structuredContent.version).toBe(store.version);

    const unlinked = await callTool('verigraph_unlink_nodes', {
      edgeId: 'H1-derives-H2',
      expectedVersion: linked.structuredContent.version,
    });
    expect(unlinked.isError).toBeUndefined();
    expect(unlinked.structuredContent.edgeId).toBe('H1-derives-H2');
    expect(unlinked.structuredContent.version).toBe(store.version);

    // HTTP write responses share the same operation and also return version.
    const httpAdded = await api<{ node: GraphNode; version: number }>('POST', '/symptoms', { title: 'HTTP symptom' });
    expect(httpAdded.status).toBe(201);
    expect(httpAdded.body.version).toBe(store.version);
  });

  it('rejects removed fields (query, snippet, confidence, faviconUrl, evaluations[].hypothesisId) with INVALID_REQUEST', async () => {
    const { api, callTool } = await setup();
    await callTool('verigraph_add_symptom', { id: 'S1', title: 'Latency spike' });
    await callTool('verigraph_add_hypothesis', { id: 'H1', title: 'Pool exhausted', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });

    const invalidMcpCalls: Array<[string, Record<string, unknown>]> = [
      ['verigraph_add_symptom', { title: 'x', query: 'up' }],
      ['verigraph_add_symptom', { title: 'x', snippet: 'out' }],
      ['verigraph_add_hypothesis', { title: 'x', confidence: 50 }],
      ['verigraph_add_hypothesis', { title: 'x', query: 'up' }],
      ['verigraph_add_hypothesis', { title: 'x', snippet: 'out' }],
      ['verigraph_add_evidence', { title: 'x', query: 'up' }],
      ['verigraph_add_evidence', { title: 'x', snippet: 'out' }],
      ['verigraph_add_evidence', { title: 'x', evaluations: [{ hypothesisId: 'H1', relation: 'supports' }] }],
      ['verigraph_add_evidence', { title: 'x', evaluations: [{ relation: 'supports' }] }],
      ['verigraph_add_symptom', { title: 'x', references: [{ title: 'Docs', url: 'https://example.com', faviconUrl: 'https://example.com/favicon.ico' }] }],
      ['verigraph_update_hypothesis_status', { id: 'H1', status: 'validated', confidence: 90 }],
      ['verigraph_update_node', { id: 'H1', confidence: 70 }],
      ['verigraph_update_node', { id: 'H1', query: 'up' }],
      ['verigraph_update_node', { id: 'H1', snippet: 'out' }],
    ];
    for (const [tool, args] of invalidMcpCalls) {
      const res = await callTool(tool, args);
      expect(res.isError, `${tool} ${JSON.stringify(args)}`).toBe(true);
      expect(JSON.parse(res.content[0].text).error.code, `${tool} ${JSON.stringify(args)}`).toBe('INVALID_REQUEST');
    }

    const httpChecks = await Promise.all([
      api<{ error: { code: string } }>('POST', '/symptoms', { title: 'x', query: 'up' }),
      api<{ error: { code: string } }>('POST', '/hypotheses', { title: 'x', confidence: 50 }),
      api<{ error: { code: string } }>('POST', '/evidence', { title: 'x', evaluations: [{ hypothesisId: 'H1', relation: 'supports' }] }),
      api<{ error: { code: string } }>('PATCH', '/nodes/H1', { snippet: 'out' }),
      api<{ error: { code: string } }>('POST', '/symptoms', {
        title: 'x',
        references: [{ title: 'Docs', url: 'https://example.com', faviconUrl: 'https://example.com/favicon.ico' }],
      }),
    ]);
    for (const res of httpChecks) {
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_REQUEST');
    }
  });
});

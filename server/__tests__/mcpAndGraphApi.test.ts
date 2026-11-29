import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { GraphEvent } from '../../src/domain/events';
import type { GraphEdge, GraphNode, HypothesisGraph, HypothesisNode } from '../../src/domain/types';
import { createScenarioServer } from '../scenarioServer';
import { connectSse, listen } from './sseTestClient';

const SCRIPTS = fileURLToPath(new URL('../../scripts/', import.meta.url));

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
  const callTool = async (name: string, args: Record<string, unknown> = {}) => (await rpc('tools/call', { name, arguments: args })).result;

  return { runtime, ...http, api, rpc, rpcRaw, callTool };
}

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
    expect(h1.body.node).toMatchObject({ id: 'H1', status: 'pending', confidence: 50 });
    const h2 = await api<{ node: HypothesisNode }>('POST', '/hypotheses', { title: 'Bad deploy', links: [{ fromNodeId: 'S2', relation: 'suggests' }] });
    expect(h2.body.node.id).toBe('H2');

    const e1 = await api<{ node: GraphNode }>('POST', '/evidence', {
      title: 'Pool wait time 3.8s',
      query: 'SELECT *\nFROM pg_stat_activity',
      evaluations: [
        { hypothesisId: 'H1', relation: 'supports' },
        { hypothesisId: 'H2', relation: 'refutes' },
      ],
    });
    expect(e1.status).toBe(201);

    const status = await api<{ node: HypothesisNode }>('PATCH', '/hypotheses/H1/status', { status: 'validated', confidence: 92, summary: 'Confirmed' });
    expect(status.status).toBe(200);
    expect(status.body.node).toMatchObject({ status: 'validated', confidence: 92, summary: 'Confirmed' });

    const updated = await api<{ node: HypothesisNode }>('PATCH', '/nodes/H2', { query: 'kubectl rollout history', snippet: 'rev 41 -> 42' });
    expect(updated.status).toBe(200);
    expect(updated.body.node).toMatchObject({ query: 'kubectl rollout history', snippet: 'rev 41 -> 42', status: 'pending' });
    const assessed = await api<{ node: HypothesisNode }>('PATCH', '/nodes/H2', { confidence: 10 });
    expect(assessed.body.node.confidence).toBe(10);

    // H1 -> H3 -> H1 would close a cycle.
    await api('POST', '/hypotheses', { title: 'Slow query', links: [{ fromNodeId: 'H1', relation: 'derives' }] });
    const cycle = await api<{ error: { code: string; cyclePath: string[] } }>('POST', '/edges', { source: 'H3', target: 'H1', relation: 'derives' });
    expect(cycle.status).toBe(409);
    expect(cycle.body.error.code).toBe('CYCLE_DETECTED');
    expect(cycle.body.error.cyclePath).toEqual(['H3', 'H1', 'H3']);

    const link = await api<{ edge: GraphEdge }>('POST', '/edges', { source: 'S1', target: 'H2', relation: 'suggests', label: 'timing' });
    expect(link.status).toBe(201);
    const unlink = await api('DELETE', `/edges/${link.body.edge.id}`);
    expect(unlink).toEqual({ status: 200, body: { edgeId: 'S1-suggests-H2' } });

    const graph = await api<{ graph: HypothesisGraph; version: number; seq: number }>('GET', '');
    expect(graph.status).toBe(200);
    expect(Object.keys(graph.body.graph.nodes).sort()).toEqual(['E1', 'H1', 'H2', 'H3', 'S1', 'S2']);
    expect(graph.body.seq).toBe(runtime.controller.store.seq);

    const reset = await api<{ graph: HypothesisGraph }>('POST', '/reset');
    expect(reset.status).toBe(200);
    expect(reset.body.graph.nodes).toEqual({});

    const events = await conn.waitForEvents(1 + runtime.controller.store.seq);
    const types = new Set(events.map((e: GraphEvent) => e.type));
    for (const type of ['node_added', 'edge_added', 'status_changed', 'node_updated', 'edge_removed', 'snapshot']) {
      expect(types).toContain(type);
    }
    expect(events.at(-1)?.type).toBe('snapshot');
  });

  it('returns structured 400s for invalid requests and domain errors', async () => {
    const { api, baseUrl } = await setup();
    const badJson = await api<{ error: { code: string } }>('POST', '/symptoms', '{nope');
    expect(badJson).toMatchObject({ status: 400, body: { error: { code: 'INVALID_REQUEST' } } });

    const missing = await api<{ error: { code: string; message: string } }>('POST', '/symptoms', { severity: 'high' });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining('title') });

    const unknownField = await api<{ error: { code: string } }>('POST', '/symptoms', { title: 'x', descripton: 'typo' });
    expect(unknownField.body.error.code).toBe('INVALID_REQUEST');

    const notFound = await api<{ error: { code: string; details: unknown } }>('PATCH', '/hypotheses/H9/status', { status: 'validated' });
    expect(notFound).toMatchObject({ status: 400, body: { error: { code: 'NODE_NOT_FOUND', details: { nodeId: 'H9' } } } });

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

    const { tools } = (await rpc('tools/list')).result as { tools: Array<{ name: string; inputSchema: { type: string } }> };
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'verigraph_add_evidence',
        'verigraph_add_hypothesis',
        'verigraph_add_symptom',
        'verigraph_get_graph',
        'verigraph_link_nodes',
        'verigraph_reset_graph',
        'verigraph_unlink_nodes',
        'verigraph_update_hypothesis_status',
        'verigraph_update_node',
      ].sort(),
    );
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.name).not.toMatch(/sse|stream|broadcast|scenario|playback|client|connection/i);
    }

    const symptom = await callTool('verigraph_add_symptom', { title: 'Queue backlog', severity: 'critical' });
    expect(symptom.isError).toBeUndefined();
    expect(symptom.structuredContent.node).toMatchObject({ id: 'S1', kind: 'symptom' });
    expect(JSON.parse(symptom.content[0].text)).toEqual(symptom.structuredContent);

    await callTool('verigraph_add_hypothesis', { title: 'Consumer crashloop', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    await callTool('verigraph_add_hypothesis', { title: 'Producer burst', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    const evidence = await callTool('verigraph_add_evidence', {
      title: 'OOMKilled events',
      evaluations: [
        { hypothesisId: 'H1', relation: 'supports' },
        { hypothesisId: 'H2', relation: 'refutes' },
      ],
    });
    expect(evidence.structuredContent.node.id).toBe('E1');

    const status = await callTool('verigraph_update_hypothesis_status', { id: 'H1', status: 'validated', confidence: 95 });
    expect(status.structuredContent.node).toMatchObject({ status: 'validated', confidence: 95 });
    const update = await callTool('verigraph_update_node', { id: 'E1', snippet: 'Reason: OOMKilled' });
    expect(update.structuredContent.node.snippet).toBe('Reason: OOMKilled');

    await callTool('verigraph_link_nodes', { source: 'H1', target: 'H2', relation: 'derives' });
    const cycle = await callTool('verigraph_link_nodes', { source: 'H2', target: 'H1', relation: 'derives' });
    expect(cycle.isError).toBe(true);
    expect(JSON.parse(cycle.content[0].text).error).toMatchObject({ code: 'CYCLE_DETECTED', cyclePath: ['H2', 'H1', 'H2'] });

    const invalid = await callTool('verigraph_update_hypothesis_status', { id: 'H1', status: 'done' });
    expect(invalid.isError).toBe(true);
    expect(JSON.parse(invalid.content[0].text).error.code).toBe('INVALID_REQUEST');

    const unlink = await callTool('verigraph_unlink_nodes', { edgeId: 'H1-derives-H2' });
    expect(unlink.structuredContent).toEqual({ edgeId: 'H1-derives-H2' });

    const got = await callTool('verigraph_get_graph');
    expect(Object.keys(got.structuredContent.graph.nodes)).toHaveLength(4);
    await callTool('verigraph_reset_graph');

    const unknownTool = await rpc('tools/call', { name: 'sse_broadcast', arguments: {} });
    expect(unknownTool.error?.code).toBe(-32602);
    expect((await rpc('resources/list')).error?.code).toBe(-32601);

    const events = await conn.waitForEvents(1 + runtime.controller.store.seq);
    const types = new Set(events.map((e) => e.type));
    for (const type of ['node_added', 'edge_added', 'status_changed', 'node_updated', 'edge_removed', 'snapshot']) {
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
      { jsonrpc: '2.0', method: 'notifications/initialized' },
    ]);
    expect(await batch.json()).toEqual([{ jsonrpc: '2.0', id: 'a', result: {} }]);

    expect((await fetch(`${baseUrl}/mcp`)).status).toBe(405);
    expect((await fetch(`${baseUrl}/mcp`, { method: 'OPTIONS' })).status).toBe(204);
  });
});

describe('scripts', () => {
  it('verigraph-mcp.mjs bridges stdio to /mcp', async () => {
    const { baseUrl } = await setup();
    const lines = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'verigraph_add_symptom', arguments: { title: 'from stdio' } } },
    ];
    const out = await runScript('verigraph-mcp.mjs', [], { VERIGRAPH_URL: baseUrl }, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    expect(out.code).toBe(0);
    const replies = out.stdout.trim().split('\n').map((l) => JSON.parse(l));
    expect(replies.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(replies[0].result.protocolVersion).toBe('2024-11-05');
    expect(replies[1].result.tools).toHaveLength(9);
    expect(replies[2].result.structuredContent.node).toMatchObject({ id: 'S1', title: 'from stdio' });
  });

  it('verigraph-mcp.mjs reports an unreachable server clearly', async () => {
    const input = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verigraph_get_graph', arguments: {} } },
    ];
    const out = await runScript('verigraph-mcp.mjs', [], { VERIGRAPH_URL: 'http://127.0.0.1:9' }, input.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const [init, call] = out.stdout.trim().split('\n').map((l) => JSON.parse(l));
    expect(init.error.message).toContain('npm run dev');
    expect(call.result.isError).toBe(true);
    expect(call.result.content[0].text).toContain('npm run dev');
  });

  it('verigraph-cli.mjs drives /api/graph', async () => {
    const { baseUrl, runtime } = await setup();
    const cli = async (...args: string[]) => {
      const out = await runScript('verigraph-cli.mjs', args, { VERIGRAPH_URL: baseUrl });
      expect(out.stderr).toBe('');
      expect(out.code).toBe(0);
      return JSON.parse(out.stdout);
    };

    expect((await cli('add-symptom', '--title', 'Disk full', '--severity', 'high')).node.id).toBe('S1');
    await cli('add-symptom', '--title', 'Writes failing');
    const h = await cli('add-hypothesis', '--title', 'Log rotation broken', '--from', 'S1:suggests,S2', '--confidence', '60');
    expect(h.node).toMatchObject({ id: 'H1', confidence: 60 });
    await cli('add-hypothesis', '--json', JSON.stringify({ title: 'Backup job', query: 'du -sh /var/*\n| sort -h' }), '--from', 'S1');
    const e = await cli('add-evidence', '--title', 'logrotate.status stale', '--supports', 'H1', '--refutes', 'H2');
    expect(e.node.id).toBe('E1');
    const s = await cli('set-status', '--id', 'H1', '--status', 'validated', '--confidence', '90');
    expect(s.node).toMatchObject({ status: 'validated', confidence: 90 });

    const got = await cli('get');
    expect(got.graph).toEqual(JSON.parse(JSON.stringify(runtime.controller.store.getGraph())));
    expect(got.graph.nodes.H2.query).toBe('du -sh /var/*\n| sort -h');
    expect(Object.keys(got.graph.edges)).toHaveLength(5);

    const bad = await runScript('verigraph-cli.mjs', ['link', '--source', 'H1', '--target', 'H1', '--relation', 'derives'], { VERIGRAPH_URL: baseUrl });
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain('CYCLE_DETECTED');
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { PRESETS_API_PATH } from '../../src/sse/protocol.ts';
import { MemoryWorkspacePersistence } from '../persistence.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';
import { listen } from './sseTestClient.ts';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

type Json = Record<string, any>;

async function setup() {
  const server = createScenarioServer({ intervalMs: 100 });
  const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
  cleanups.push(() => server.dispose(), http.close);

  const request = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${http.baseUrl}${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Json };
  };

  let rpcId = 0;
  const mcpClient = async () => {
    let sessionId: string | null = null;
    const rpc = async (method: string, params: unknown) => {
      const res = await fetch(`${http.baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
      });
      sessionId = res.headers.get('mcp-session-id') ?? sessionId;
      return ((await res.json()) as { result: any }).result;
    };
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    return {
      instructions: init.instructions as string,
      call: async (name: string, args: Json = {}) => (await rpc('tools/call', { name, arguments: args })).structuredContent as Json,
    };
  };

  return { request, mcpClient };
}

describe('presets', () => {
  it('are added, edited and deleted over HTTP, and an id is never reused', async () => {
    const { request } = await setup();
    const created = await request('POST', PRESETS_API_PATH, { text: '  Review UI copy with Gemini ', when: 'UI copy changed', projects: ['verigraph'] });
    expect(created.status).toBe(201);
    expect(created.body.preset).toMatchObject({ id: 'P1', text: 'Review UI copy with Gemini', when: 'UI copy changed', projects: ['verigraph'], enabled: true });

    const second = await request('POST', PRESETS_API_PATH, { text: 'No ids in PRs' });
    expect(second.body.preset).toMatchObject({ id: 'P2', when: '', projects: [] });

    const patched = await request('PATCH', `${PRESETS_API_PATH}/P1`, { enabled: false });
    expect(patched.body.preset).toMatchObject({ id: 'P1', enabled: false, text: 'Review UI copy with Gemini' });

    expect((await request('DELETE', `${PRESETS_API_PATH}/P2`)).status).toBe(200);
    expect((await request('POST', PRESETS_API_PATH, { text: 'Third' })).body.preset.id).toBe('P3');
    expect((await request('GET', PRESETS_API_PATH)).body.presets.map((p: Json) => p.id)).toEqual(['P1', 'P3']);

    expect((await request('POST', PRESETS_API_PATH, { text: '' })).status).toBe(400);
    expect((await request('POST', PRESETS_API_PATH, { text: 'x', projects: ['Bad Id!'] })).status).toBe(400);
    expect((await request('PATCH', `${PRESETS_API_PATH}/P9`, { text: 'x' })).status).toBe(404);
  });

  it('reach an agent through open_investigation, filtered by project, and again through get_graph only after a change', async () => {
    const { request, mcpClient } = await setup();
    await request('POST', PRESETS_API_PATH, { text: 'Everywhere' });
    await request('POST', PRESETS_API_PATH, { text: 'Only verigraph', when: 'UI copy changed', projects: ['verigraph'] });
    await request('POST', PRESETS_API_PATH, { text: 'Paused', enabled: false });

    const agent = await mcpClient();
    expect(agent.instructions).toContain('presets');

    const opened = await agent.call('verigraph_open_investigation', { projectId: 'ops', investigationId: 'inc-1', title: 'Disk' });
    expect(opened.presets).toEqual([{ id: 'P1', text: 'Everywhere' }]);
    expect(opened.presetsGuidance).toEqual(expect.any(String));
    expect((await agent.call('verigraph_get_graph', { projectId: 'ops', investigationId: 'inc-1' })).presets).toBeUndefined();

    const reopened = await agent.call('verigraph_open_investigation', { projectId: 'verigraph', investigationId: 'ui', title: 'UI' });
    expect(reopened.presets).toEqual([
      { id: 'P1', text: 'Everywhere' },
      { id: 'P2', text: 'Only verigraph', when: 'UI copy changed' },
    ]);

    await request('PATCH', `${PRESETS_API_PATH}/P1`, { enabled: false });
    const graph = await agent.call('verigraph_get_graph', { projectId: 'verigraph', investigationId: 'ui' });
    expect(graph.presets).toEqual([{ id: 'P2', text: 'Only verigraph', when: 'UI copy changed' }]);
    expect((await agent.call('verigraph_get_graph', { projectId: 'verigraph', investigationId: 'ui' })).presets).toBeUndefined();

    await request('DELETE', `${PRESETS_API_PATH}/P2`);
    expect((await agent.call('verigraph_get_graph', { projectId: 'verigraph', investigationId: 'ui' })).presets).toEqual([]);
  });

  it('survive a restart', async () => {
    const persistence = new MemoryWorkspacePersistence();
    const first = new WorkspaceRegistry({ persistence });
    first.createPreset({ text: 'One' });
    first.createPreset({ text: 'Two' });
    first.deletePreset('P2');
    await first.dispose();

    const second = new WorkspaceRegistry({ persistence });
    expect(second.listPresets().map((p) => p.text)).toEqual(['One']);
    expect(second.createPreset({ text: 'Three' }).id).toBe('P3');
    await second.dispose();
  });
});

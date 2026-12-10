import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { PRESETS_API_PATH, PRESET_SUGGESTIONS_API_PATH } from '../../src/sse/protocol.ts';
import { MemoryWorkspacePersistence } from '../persistence.ts';
import { CLAUDE_TOOL_USE_PATH } from '../clientResume.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';
import { listen } from './sseTestClient.ts';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

type Json = Record<string, any>;

const SESSION_START_HOOK = fileURLToPath(new URL('../../scripts/verigraph-session-start-hook.mjs', import.meta.url));

const CLAUDE_HOOK_INPUT = { session_id: 'b02908b9-38ea-49db-bbcd-f267b50a29d0', cwd: '/work/repo', hook_event_name: 'SessionStart', source: 'startup' };
const ANTIGRAVITY_HOOK_INPUT = { conversationId: 'ec33ebf9-0cba-4100-8142-c61503f6c587', cwd: '/work/repo', workspacePaths: ['/work/repo'], hookEventName: 'SessionStart' };

/** Runs the SessionStart hook against `baseUrl` and returns its stdout. */
async function runSessionStartHook(baseUrl: string, project: string | undefined, input: object = CLAUDE_HOOK_INPUT, investigation?: string): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env, VERIGRAPH_URL: baseUrl };
  if (project === undefined) delete env.VERIGRAPH_PROJECT;
  else env.VERIGRAPH_PROJECT = project;
  if (investigation === undefined) delete env.VERIGRAPH_INVESTIGATION;
  else env.VERIGRAPH_INVESTIGATION = investigation;
  const child = promisify(execFile)(process.execPath, [SESSION_START_HOOK], { env });
  child.child.stdin?.end(JSON.stringify(input));
  return (await child).stdout;
}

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
      call: async (name: string, args: Json = {}, meta?: Json) => {
        const result = await rpc('tools/call', { name, arguments: args, ...(meta ? { _meta: meta } : {}) });
        // Errors carry no structuredContent, only the same JSON as text.
        return (result.structuredContent ?? JSON.parse(result.content[0].text)) as Json;
      },
    };
  };

  return { request, mcpClient, baseUrl: http.baseUrl };
}

describe('presets', () => {
  it('are added, edited, archived and deleted over HTTP, and an id is never reused', async () => {
    const { request } = await setup();
    const created = await request('POST', PRESETS_API_PATH, { text: '  Review UI copy with Gemini ', when: 'UI copy changed', projects: ['verigraph'] });
    expect(created.status).toBe(201);
    expect(created.body.preset).toMatchObject({ id: 'P1', text: 'Review UI copy with Gemini', when: 'UI copy changed', projects: ['verigraph'], enabled: true });

    const second = await request('POST', PRESETS_API_PATH, { text: 'No ids in PRs' });
    expect(second.body.preset).toMatchObject({ id: 'P2', when: '', projects: [] });

    const patched = await request('PATCH', `${PRESETS_API_PATH}/P1`, { enabled: false });
    expect(patched.body.preset).toMatchObject({ id: 'P1', enabled: false, text: 'Review UI copy with Gemini' });

    expect((await request('DELETE', `${PRESETS_API_PATH}/P2`)).status).toBe(409);
    expect((await request('PATCH', `${PRESETS_API_PATH}/P2`, { archived: true })).body.preset).toMatchObject({ archivedAt: expect.any(String) });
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

    await request('PATCH', `${PRESETS_API_PATH}/P2`, { archived: true });
    expect((await agent.call('verigraph_get_graph', { projectId: 'verigraph', investigationId: 'ui' })).presets).toEqual([]);

    const restored = await request('PATCH', `${PRESETS_API_PATH}/P2`, { archived: false });
    expect(restored.body.preset).toMatchObject({ enabled: true });
    expect(restored.body.preset.archivedAt).toBeUndefined();
    expect((await agent.call('verigraph_get_graph', { projectId: 'verigraph', investigationId: 'ui' })).presets).toEqual([{ id: 'P2', text: 'Only verigraph', when: 'UI copy changed' }]);
  });

  it('reach a Claude Code session through the SessionStart hook for the project in VERIGRAPH_PROJECT', async () => {
    const { request, baseUrl } = await setup();
    await request('POST', PRESETS_API_PATH, { text: 'Everywhere' });
    await request('POST', PRESETS_API_PATH, { text: 'Only verigraph', when: 'UI copy changed', projects: ['verigraph'] });

    expect((await request('GET', `${PRESETS_API_PATH}?project=ops`)).body).toEqual({ presets: [{ id: 'P1', text: 'Everywhere' }], presetsGuidance: expect.any(String) });

    const output = JSON.parse(await runSessionStartHook(baseUrl, 'verigraph'));
    expect(output.hookSpecificOutput.hookEventName).toBe('SessionStart');
    const context: string = output.hookSpecificOutput.additionalContext;
    expect(context).toContain('Verigraph project "verigraph"');
    expect(context).toContain(JSON.stringify([{ id: 'P1', text: 'Everywhere' }, { id: 'P2', text: 'Only verigraph', when: 'UI copy changed' }]));

    const antigravity = JSON.parse(await runSessionStartHook(baseUrl, 'verigraph', ANTIGRAVITY_HOOK_INPUT));
    expect(antigravity).toEqual({ injectSteps: [{ systemMessage: { systemMessage: context } }] });

    expect(await runSessionStartHook(baseUrl, undefined)).toBe('');
    await request('PATCH', `${PRESETS_API_PATH}/P1`, { enabled: false });
    expect(await runSessionStartHook(baseUrl, 'ops')).toBe('');
    expect(await runSessionStartHook('http://127.0.0.1:9', 'verigraph')).toBe('');
  });

  it('are not handed again to the Claude Code session the SessionStart hook already gave them', async () => {
    const { request, mcpClient, baseUrl } = await setup();
    await request('POST', PRESETS_API_PATH, { text: 'Everywhere' });
    await runSessionStartHook(baseUrl, 'ops');
    const toolUse = async (toolUseId: string) => {
      const body = JSON.stringify({ toolUseId, sessionId: CLAUDE_HOOK_INPUT.session_id, cwd: CLAUDE_HOOK_INPUT.cwd });
      await fetch(`${baseUrl}${CLAUDE_TOOL_USE_PATH}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      return { 'claudecode/toolUseId': toolUseId };
    };
    const ids = { projectId: 'ops', investigationId: 'inc-1' };

    const agent = await mcpClient();
    expect((await agent.call('verigraph_open_investigation', { ...ids, title: 'Disk' }, await toolUse('toolu_1'))).presets).toBeUndefined();
    expect((await (await mcpClient()).call('verigraph_open_investigation', ids)).presets).toEqual([{ id: 'P1', text: 'Everywhere' }]);

    await request('POST', PRESETS_API_PATH, { text: 'Later' });
    expect((await agent.call('verigraph_get_graph', ids, await toolUse('toolu_2'))).presets).toHaveLength(2);

    // Claude Code cuts a longer context short, so MCP still hands them over.
    await request('POST', PRESETS_API_PATH, { text: 'x'.repeat(10_000) });
    await runSessionStartHook(baseUrl, 'ops');
    expect((await (await mcpClient()).call('verigraph_open_investigation', ids, await toolUse('toolu_3'))).presets).toHaveLength(3);
  });

  it('bring the objectives of the investigation in VERIGRAPH_INVESTIGATION through the SessionStart hook, even with no presets', async () => {
    const { mcpClient, baseUrl } = await setup();
    const agent = await mcpClient();
    const ids = { projectId: 'ops', investigationId: 'inc-1' };
    await agent.call('verigraph_open_investigation', { ...ids, title: 'Disk' });
    await agent.call('verigraph_add_objective', { ...ids, title: 'Free disk space', constraints: ['Do not delete logs younger than 7 days'] });

    const context: string = JSON.parse(await runSessionStartHook(baseUrl, 'ops', CLAUDE_HOOK_INPUT, 'inc-1')).hookSpecificOutput.additionalContext;
    expect(context).toContain('Verigraph investigation ops/inc-1');
    expect(context).toContain('Do not delete logs younger than 7 days');
    expect(context).not.toContain('presets:');

    expect(await runSessionStartHook(baseUrl, 'ops', CLAUDE_HOOK_INPUT, 'missing')).toBe('');
  });

  it('survive a restart', async () => {
    const persistence = new MemoryWorkspacePersistence();
    const first = new WorkspaceRegistry({ persistence });
    first.createPreset({ text: 'One' });
    first.createPreset({ text: 'Two' });
    first.updatePreset('P2', { archived: true });
    first.deletePreset('P2');
    first.setExtractPrompt('demo', 'Only review habits');
    await first.dispose();

    const second = new WorkspaceRegistry({ persistence });
    expect(second.listPresets().map((p) => p.text)).toEqual(['One']);
    expect(second.getExtractPrompt('demo')).toBe('Only review habits');
    expect(second.createPreset({ text: 'Three' }).id).toBe('P3');
    await second.dispose();
  });

  it('are proposed by an agent for its project and reach agents only once the user adopts them', async () => {
    const { request, mcpClient } = await setup();
    const agent = await mcpClient();
    expect(agent.instructions).toContain('verigraph_suggest_preset');
    await agent.call('verigraph_open_investigation', { projectId: 'verigraph', investigationId: 'ui', title: 'UI' });
    const target = { projectId: 'verigraph', investigationId: 'ui' };

    const first = await agent.call('verigraph_suggest_preset', { ...target, text: 'Use the existing icon', rationale: 'Asked for the icon', nodeIds: ['A2'] });
    expect(first.suggestion).toMatchObject({
      id: 'S1',
      projects: ['verigraph'],
      status: 'pending',
      source: { projectId: 'verigraph', investigationId: 'ui', nodeIds: ['A2'] },
    });
    await agent.call('verigraph_suggest_preset', { ...target, text: 'Split off-scope work', rationale: 'Asked for another session' });
    const again = await agent.call('verigraph_suggest_preset', { ...target, text: '  use the existing  ICON ', rationale: 'again' });
    expect(again.error.code).toBe('CONFLICT');
    expect((await agent.call('verigraph_suggest_preset', { projectId: 'verigraph', investigationId: 'nope', text: 'x', rationale: 'y' })).error.code).toBe('NOT_FOUND');

    const listed = await request('GET', PRESETS_API_PATH);
    expect(listed.body.presets).toEqual([]);
    expect(listed.body.suggestions.map((s: Json) => s.id)).toEqual(['S1', 'S2']);
    expect((await agent.call('verigraph_get_graph', target)).presets).toBeUndefined();

    const adopted = await request('POST', `${PRESET_SUGGESTIONS_API_PATH}/S1/accept`, { projects: [] });
    expect(adopted.status).toBe(201);
    expect(adopted.body.preset).toMatchObject({ id: 'P1', text: 'Use the existing icon', projects: [], enabled: true });
    expect((await agent.call('verigraph_get_graph', target)).presets).toEqual([{ id: 'P1', text: 'Use the existing icon' }]);

    expect((await request('POST', `${PRESET_SUGGESTIONS_API_PATH}/S2/reject`, {})).status).toBe(200);
    expect((await request('GET', PRESETS_API_PATH)).body.suggestions).toEqual([]);
    const rejectedAgain = await agent.call('verigraph_suggest_preset', { ...target, text: 'Split off-scope work', rationale: 'again' });
    expect(rejectedAgain.error.message).toContain('rejected');
    expect((await agent.call('verigraph_suggest_preset', { ...target, text: 'Use the existing icon', rationale: 'again' })).error.code).toBe('CONFLICT');
    expect((await request('POST', `${PRESET_SUGGESTIONS_API_PATH}/S2/accept`, {})).status).toBe(404);
  });

  it('keep suggestions and their numbering across a restart', async () => {
    const persistence = new MemoryWorkspacePersistence();
    const first = new WorkspaceRegistry({ persistence });
    first.suggestPreset({ projectId: 'p', investigationId: 'i', text: 'One' });
    first.suggestPreset({ projectId: 'p', investigationId: 'i', text: 'Two' });
    first.rejectSuggestion('S2');
    await first.dispose();

    const second = new WorkspaceRegistry({ persistence });
    expect(second.listSuggestions().map((s) => s.id)).toEqual(['S1']);
    expect(() => second.suggestPreset({ projectId: 'p', investigationId: 'i', text: 'Two' })).toThrow(/rejected/);
    expect(second.suggestPreset({ projectId: 'p', investigationId: 'i', text: 'Three' }).id).toBe('S3');
    await second.dispose();
  });
});

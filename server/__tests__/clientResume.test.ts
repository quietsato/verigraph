import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { GraphNode } from '../../src/domain/types.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { listen } from './sseTestClient.ts';

const HOOK = fileURLToPath(new URL('../../scripts/verigraph-claude-hook.mjs', import.meta.url));

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function setup() {
  const runtime = createScenarioServer({ intervalMs: 100 });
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
        params: { name: 'verigraph_add_symptom', arguments: { title: `s${rpcId}` }, ...(meta ? { _meta: meta } : {}) },
      }),
    });
    const { result } = (await res.json()) as { result: { isError?: boolean; structuredContent: { node: GraphNode } } };
    expect(result.isError).toBeFalsy();
    return result.structuredContent.node;
  };
  const register = (body: unknown) =>
    fetch(`${http.baseUrl}/api/claude-code/tool-uses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { ...http, addSymptom, register };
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

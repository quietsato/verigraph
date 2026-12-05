import { afterEach, describe, expect, it } from 'vitest';
import { INC_4127_STEPS } from '../../src/agent/scenarioRunner.ts';
import { applyGraphEvents, createInitialStreamState } from '../../src/domain/graphReducer.ts';
import type { RunAllResponse, ScenarioStatus, StepResponse } from '../../src/sse/protocol.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { connectSse, listen, waitUntil } from './sseTestClient.ts';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function setup(intervalMs = 100) {
  const runtime = createScenarioServer({ intervalMs });
  const http = await listen((req, res) =>
    runtime.middleware(req, res, () => {
      res.writeHead(404).end();
    }),
  );
  cleanups.push(() => runtime.dispose(), http.close);
  const post = async <T>(path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${http.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as T;
  };
  return { runtime, ...http, post };
}

describe('createScenarioServer', () => {
  it('drives the scenario through the API and streams the result over SSE', async () => {
    const { runtime, baseUrl, post } = await setup();
    const total = INC_4127_STEPS.length;

    const conn = await connectSse(baseUrl);
    cleanups.push(() => conn.close());
    await conn.waitForEvents(1);

    const status = (await (await fetch(`${baseUrl}/api/scenario/status`)).json()) as ScenarioStatus;
    expect(status).toMatchObject({ playing: false, clients: 1, complete: false, seq: 0 });
    expect(status.progress).toMatchObject({ completed: 0, total });

    const stepped = await post<StepResponse>('/api/scenario/step');
    expect(stepped.step).toMatchObject({ index: 0, id: INC_4127_STEPS[0]!.id, eventCount: 1 });
    expect(stepped.status.progress.completed).toBe(1);

    const ran = await post<RunAllResponse>('/api/scenario/run-all');
    expect(ran.stepsRun).toBe(total - 1);
    expect(ran.status.complete).toBe(true);

    const events = await conn.waitForEvents(1 + runtime.controller.store.seq);
    const reduced = applyGraphEvents(createInitialStreamState(), events);
    expect(reduced.graph).toEqual(runtime.controller.store.getGraph());

    const reset = await post<ScenarioStatus>('/api/scenario/reset');
    expect(reset.progress.completed).toBe(0);
    const afterReset = await conn.waitForEvents(events.length + 1);
    expect(afterReset.at(-1)!.type).toBe('snapshot');
  });

  it('plays on a timer, pauses, and restarts from the top once complete', async () => {
    const { runtime, post } = await setup(100);

    const started = await post<ScenarioStatus>('/api/scenario/start');
    expect(started.playing).toBe(true);
    await waitUntil(() => runtime.controller.getProgress().completed >= 2, 3000);

    const paused = await post<ScenarioStatus>('/api/scenario/pause');
    expect(paused.playing).toBe(false);
    const at = paused.progress.completed;
    await new Promise((r) => setTimeout(r, 250));
    expect(runtime.controller.getProgress().completed).toBe(at);

    await post('/api/scenario/run-all');
    const replay = await post<ScenarioStatus>('/api/scenario/start');
    expect(replay).toMatchObject({ playing: true, complete: false });
    expect(replay.progress.completed).toBe(0);
  });

  it('rejects wrong methods and passes unknown paths through', async () => {
    const { baseUrl } = await setup();
    expect((await fetch(`${baseUrl}/api/scenario/step`)).status).toBe(405);
    expect((await fetch(`${baseUrl}/api/scenario/start`, { method: 'POST', body: '{bad' })).status).toBe(400);
    expect((await fetch(`${baseUrl}/index.html`)).status).toBe(404);
  });

  it('rejects cross-origin requests on every API route, including the default investigation', async () => {
    const { runtime, baseUrl } = await setup();
    const evil = { Origin: 'https://evil.example' };

    const reset = await fetch(`${baseUrl}/api/scenario/run-all`, { method: 'POST', headers: evil });
    expect(reset.status).toBe(403);
    expect(await reset.json()).toMatchObject({ error: { code: 'FORBIDDEN_ORIGIN' } });
    expect(runtime.controller.store.seq).toBe(0);
    expect((await fetch(`${baseUrl}/api/events`, { headers: evil })).status).toBe(403);

    const mcp = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { ...evil, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(mcp.status).toBe(403);
    expect(await mcp.json()).toMatchObject({ jsonrpc: '2.0', id: null, error: { message: 'Forbidden origin' } });

    // A local page and a client without an Origin header (CLI, MCP bridge) still get through.
    expect((await fetch(`${baseUrl}/api/scenario/status`, { headers: { Origin: 'http://localhost:5173' } })).status).toBe(200);
    expect((await fetch(`${baseUrl}/api/scenario/status`)).status).toBe(200);
  });
});

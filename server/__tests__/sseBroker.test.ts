import { afterEach, describe, expect, it } from 'vitest';
import { InvestigationAgent } from '../../src/agent/investigationAgent';
import type { GraphEvent } from '../../src/domain/events';
import { applyGraphEvents, createInitialStreamState } from '../../src/domain/graphReducer';
import { GraphStore } from '../../src/domain/graphStore';
import { SseBroker, formatSseFrame } from '../sseBroker';
import { connectSse, listen, parseSseFrames, waitUntil, type SseConnection } from './sseTestClient';

const T0 = '2026-11-30T09:00:00.000Z';

async function setup(options: ConstructorParameters<typeof SseBroker>[1] = {}) {
  const store = new GraphStore({ now: () => T0 });
  const agent = new InvestigationAgent(store);
  const broker = new SseBroker(store, options);
  const http = await listen((req, res) => broker.handleStreamRequest(req, res));
  return { store, agent, broker, ...http };
}

/** Drives every agent operation that maps to an incremental event type. */
function investigate(agent: InvestigationAgent): void {
  agent.addSymptom({ id: 'S1', title: 'P99 spike', severity: 'critical' });
  agent.addHypothesis({ id: 'H1', title: 'Pool exhaustion', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
  agent.addHypothesis({ id: 'H2', title: 'Retry storm' });
  agent.linkNodes({ source: 'H1', target: 'H2', relation: 'derives' });
  agent.updateHypothesisStatus('H1', 'investigating', { confidence: 65 });
  agent.updateHypothesisAssessment('H2', { confidence: 70, summary: 'retries hold connections' });
  agent.unlinkNodes('H1-derives-H2');
}

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function tracked(conn: Promise<SseConnection>): Promise<SseConnection> {
  const c = await conn;
  cleanups.push(() => c.close());
  return c;
}

describe('formatSseFrame', () => {
  it('emits id, event and single-line JSON data terminated by a blank line', () => {
    const store = new GraphStore({ now: () => T0 });
    const events: GraphEvent[] = [];
    store.subscribe((e) => events.push(e));
    new InvestigationAgent(store).addSymptom({ id: 'S1', title: 'multi\nline', snippet: 'a\n\nb' });

    const frame = formatSseFrame(events[0]!);
    expect(frame.startsWith('id: evt-1\nevent: node_added\ndata: ')).toBe(true);
    expect(frame.endsWith('\n\n')).toBe(true);
    expect(frame.split('\n')).toHaveLength(5);
    const [parsed] = parseSseFrames(frame);
    expect(JSON.parse(parsed!.data!)).toEqual(events[0]);
  });
});

describe('SseBroker', () => {
  it('sends SSE headers and an initial snapshot frame', async () => {
    const { agent, broker, baseUrl, close } = await setup();
    cleanups.push(() => broker.dispose(), close);
    agent.addSymptom({ id: 'S1', title: 'already there' });

    const conn = await tracked(connectSse(baseUrl));
    expect(conn.status).toBe(200);
    expect(conn.headers['content-type']).toBe('text/event-stream; charset=utf-8');
    expect(conn.headers['cache-control']).toBe('no-cache, no-transform');
    expect(conn.headers['x-accel-buffering']).toBe('no');

    const snapshot = (await conn.waitForEvents(1))[0]!;
    const frame = conn.frames().find((f) => f.data !== undefined)!;
    expect(frame.event).toBe('snapshot');
    expect(frame.id).toBe('snapshot@1');
    expect(snapshot.type).toBe('snapshot');
    if (snapshot.type !== 'snapshot') return;
    expect(Object.keys(snapshot.payload.graph.nodes)).toEqual(['S1']);
    expect(conn.frames()[0]!.retry).toBeGreaterThan(0);
    await waitUntil(() => broker.getClientCount() === 1);
  });

  it('broadcasts every incremental event type produced by InvestigationAgent', async () => {
    const { store, agent, broker, baseUrl, close } = await setup();
    cleanups.push(() => broker.dispose(), close);
    const a = await tracked(connectSse(baseUrl));
    const b = await tracked(connectSse(baseUrl));
    await a.waitForEvents(1);
    await b.waitForEvents(1);
    await waitUntil(() => broker.getClientCount() === 2);

    investigate(agent);
    const total = 1 + store.seq;
    const received = await a.waitForEvents(total);
    await b.waitForEvents(total);

    expect(new Set(received.map((e) => e.type))).toEqual(
      new Set(['snapshot', 'node_added', 'edge_added', 'status_changed', 'node_updated', 'edge_removed']),
    );
    expect(a.frames().filter((f) => f.event).map((f) => f.event)).toEqual(received.map((e) => e.type));
    expect(received.slice(1).map((e) => e.seq)).toEqual(Array.from({ length: store.seq }, (_, i) => i + 1));

    const reduced = applyGraphEvents(createInitialStreamState(), received);
    expect(reduced.graph).toEqual(store.getGraph());
  });

  it('replays only missed events for a known Last-Event-ID', async () => {
    const { store, agent, broker, baseUrl, close } = await setup();
    cleanups.push(() => broker.dispose(), close);
    agent.addSymptom({ id: 'S1', title: 'P99 spike' });
    agent.addHypothesis({ id: 'H1', title: 'Pool exhaustion', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    const seen = store.seq;
    agent.updateHypothesisStatus('H1', 'investigating');
    agent.addHypothesis({ id: 'H2', title: 'Retry storm' });

    const conn = await tracked(connectSse(baseUrl, '/api/events', { 'Last-Event-ID': `evt-${seen}` }));
    const replayed = await conn.waitForEvents(2);
    expect(replayed.map((e) => e.seq)).toEqual([seen + 1, seen + 2]);
    expect(replayed.some((e) => e.type === 'snapshot')).toBe(false);

    // Same via query param, from a snapshot id handed out earlier.
    const viaQuery = await tracked(connectSse(baseUrl, `/api/events?lastEventId=snapshot@${seen}`));
    expect((await viaQuery.waitForEvents(2)).map((e) => e.seq)).toEqual([seen + 1, seen + 2]);

    // Up to date: nothing to replay, then live events flow.
    const current = await tracked(connectSse(baseUrl, '/api/events', { 'Last-Event-ID': `evt-${store.seq}` }));
    await waitUntil(() => broker.getClientCount() === 3);
    agent.updateHypothesisStatus('H2', 'investigating');
    const live = await current.waitForEvents(1);
    expect(live.map((e) => e.seq)).toEqual([store.seq]);
  });

  it('falls back to a snapshot for unknown or evicted Last-Event-IDs', async () => {
    const { store, agent, broker, baseUrl, close } = await setup({ replayLimit: 2 });
    cleanups.push(() => broker.dispose(), close);
    for (let i = 1; i <= 4; i += 1) agent.addSymptom({ id: `S${i}`, title: `S${i}` });

    const unknown = await tracked(connectSse(baseUrl, '/api/events', { 'Last-Event-ID': 'evt-from-another-server' }));
    const evicted = await tracked(connectSse(baseUrl, '/api/events', { 'Last-Event-ID': 'evt-1' }));
    for (const conn of [unknown, evicted]) {
      const [first] = await conn.waitForEvents(1);
      expect(first!.type).toBe('snapshot');
      expect(first!.seq).toBe(store.seq);
    }
  });

  it('removes clients when they disconnect and ends streams on dispose', async () => {
    const { agent, broker, baseUrl, close } = await setup({ heartbeatMs: 20 });
    cleanups.push(close);
    const a = await tracked(connectSse(baseUrl));
    const b = await tracked(connectSse(baseUrl));
    await waitUntil(() => broker.getClientCount() === 2);

    // Heartbeats are SSE comments and carry no event.
    await waitUntil(() => b.frames().some((f) => f.comments.includes('keep-alive')));

    a.close();
    await waitUntil(() => broker.getClientCount() === 1);
    agent.addSymptom({ id: 'S1', title: 'after a left' });
    await b.waitForEvents(2);

    broker.dispose();
    expect(broker.getClientCount()).toBe(0);
    agent.addSymptom({ id: 'S2', title: 'after dispose' });
    await new Promise((r) => setTimeout(r, 30));
    expect(b.events()).toHaveLength(2);
  });
});

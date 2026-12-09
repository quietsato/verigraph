import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { JOURNEYS_API_PATH, KPI_API_PATH, type KpiReport } from '../../src/sse/protocol.ts';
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
  const dir = mkdtempSync(path.join(tmpdir(), 'verigraph-journeys-'));
  const draftsFile = path.join(dir, 'drafts.jsonl');
  const server = createScenarioServer({ intervalMs: 100, draftsFile });
  const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }), () => server.dispose(), http.close);
  const request = async (method: string, url: string, body?: unknown) => {
    const res = await fetch(`${http.baseUrl}${url}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Json };
  };
  let rpcId = 0;
  let sessionId: string | null = null;
  const rpc = async (method: string, params: unknown) => {
    const res = await fetch(`${http.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
    });
    sessionId = res.headers.get('mcp-session-id') ?? sessionId;
    return ((await res.json()) as { result: any }).result;
  };
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } });
  const call = async (name: string, args: Json = {}) => {
    const result = await rpc('tools/call', { name, arguments: args });
    return (result.structuredContent ?? JSON.parse(result.content[0].text)) as Json;
  };
  await request('POST', '/api/projects', { id: 'shop', name: 'Shop' });
  const url = `${JOURNEYS_API_PATH}?project=shop`;
  return { request, call, url, records: () => readFileSync(draftsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Json) };
}

it('lets the user add, reorder and archive journeys, and never drops one', async () => {
  const { request, url } = await setup();
  expect((await request('GET', url)).body).toEqual({ journeys: [] });

  const added = await request('PUT', url, { journeys: [{ title: 'Buy a book', body: '1. Search\n2. Pay' }, { title: 'Return a book', body: '' }] });
  expect(added.status).toBe(200);
  expect(added.body.journeys).toMatchObject([{ id: 'J1', title: 'Buy a book', updatedBy: 'human' }, { id: 'J2', title: 'Return a book' }]);

  // Reordered, the second archived, a third added: ids stay, and the untouched one keeps its time.
  const [buy, back] = added.body.journeys;
  const next = await request('PUT', url, { journeys: [{ id: 'J2', title: back.title, body: back.body, archived: true }, { id: 'J1', title: buy.title, body: buy.body }, { title: 'Track an order', body: '' }] });
  expect(next.body.journeys.map((j: Json) => [j.id, j.archived ?? false])).toEqual([['J2', true], ['J1', false], ['J3', false]]);
  expect(next.body.journeys[1].updatedAt).toBe(buy.updatedAt);

  // Leaving a journey out is refused rather than read as a deletion.
  const dropped = await request('PUT', url, { journeys: [{ id: 'J1', title: 'Buy a book', body: '' }] });
  expect(dropped.status).toBe(400);
  expect(dropped.body.error.message).toContain('Missing journey J2');
  expect((await request('PUT', url, { journeys: [...next.body.journeys.map((j: Json) => ({ id: j.id, title: j.title, body: j.body })), { id: 'J9', title: 'x', body: '' }] })).status).toBe(404);
  expect((await request('PUT', url, { journeys: [{ title: '  ', body: '' }] })).status).toBe(400);
  expect((await request('GET', `${JOURNEYS_API_PATH}?project=nope`)).status).toBe(404);
  expect((await request('GET', url)).body.journeys).toHaveLength(3);
});

it('gives agents the titles on opening an investigation, the bodies on asking, and lets them write', async () => {
  const { request, call, url, records } = await setup();
  const opened = await call('verigraph_open_investigation', { projectId: 'shop', title: 'Checkout is slow' });
  expect(opened).not.toHaveProperty('journeys');

  await request('PUT', url, { journeys: [{ title: 'Buy a book', body: '1. Search\n2. Pay' }, { title: 'Old flow', body: '', archived: true }] });
  const saved = await call('verigraph_save_journey', { projectId: 'shop', title: 'Return a book', body: '1. Open the order' });
  expect(saved.journey).toMatchObject({ id: 'J3', title: 'Return a book', updatedBy: 'claude-code' });
  const changed = await call('verigraph_save_journey', { projectId: 'shop', id: 'J1', title: 'Buy a book', body: '1. Search\n2. Pay\n3. Get a receipt' });
  expect(changed.journey).toMatchObject({ id: 'J1', updatedBy: 'claude-code' });
  expect((await call('verigraph_save_journey', { projectId: 'shop', id: 'J8', title: 'x', body: '' })).error.code).toBe('NOT_FOUND');

  // Archived journeys are left out of what an agent gets unasked, and kept in the full list.
  const again = await call('verigraph_open_investigation', { projectId: 'shop', title: 'Checkout is slow' });
  expect(again.journeys).toEqual([{ id: 'J1', title: 'Buy a book' }, { id: 'J3', title: 'Return a book' }]);
  expect(again.journeysGuidance).toContain('verigraph_list_journeys');
  const listed = await call('verigraph_list_journeys', { projectId: 'shop' });
  expect(listed.journeys.map((j: Json) => j.id)).toEqual(['J1', 'J2', 'J3']);
  expect(listed.journeys[0].body).toContain('Get a receipt');

  // Reads and writes are recorded, and an investigation that names a journey is counted.
  expect(records().filter((r) => r.type === 'journey').map((r) => `${r.by} ${r.action}`)).toEqual(['human write', 'agent write', 'agent write', 'agent read']);
  await call('verigraph_add_objective', { projectId: 'shop', investigationId: again.investigationId, title: 'Make paying faster (J1)' });
  const kpis = (await request('GET', `${KPI_API_PATH}?project=shop`)).body as unknown as KpiReport;
  expect(kpis.journeys).toEqual({ reads: 1, agentWrites: 2, humanWrites: 1, inspections: 0, investigations: 1 });
});

it('ties a journey to metrics, keeps them through writes that leave them out, and takes a name the code does not know', async () => {
  const { request, call, url } = await setup();
  const saved = await call('verigraph_save_journey', { projectId: 'shop', title: 'Buy a book', body: '', metrics: ['since-review', 'gone'] });
  expect(saved.journey.metrics).toEqual(['since-review', 'gone']);
  // The screen sends no metrics when it reorders, archives or edits the text; an agent may leave them out too.
  await request('PUT', url, { journeys: [{ id: 'J1', title: 'Buy a book', body: 'steps', archived: true }] });
  expect((await call('verigraph_save_journey', { projectId: 'shop', id: 'J1', title: 'Buy a novel', body: 'steps' })).journey).toMatchObject({ archived: true, metrics: ['since-review', 'gone'] });
  const put = await request('PUT', url, { journeys: [{ id: 'J1', title: 'Buy a novel', body: 'steps', archived: false, metrics: ['draft-match'] }] });
  expect((put.body as Json).journeys[0]).toMatchObject({ metrics: ['draft-match'] });
  expect((put.body as Json).journeys[0]).not.toHaveProperty('archived');
  const listed = await call('verigraph_list_journeys', { projectId: 'shop' });
  expect(listed.metrics).toEqual(['since-review', 'draft-match', 'new-investigation', 'markdown-export', 'answer-day', 'request-result']);
  const kpis = (await request('GET', `${KPI_API_PATH}?project=shop`)).body as unknown as KpiReport;
  expect(kpis.metrics).toEqual({ 'since-review': { opportunities: 0, uses: 0 }, 'draft-match': { opportunities: 0, uses: 0 }, 'new-investigation': { opportunities: 0, uses: 0 }, 'markdown-export': { opportunities: 0, uses: 0 }, 'answer-day': { opportunities: 0, uses: 0 }, 'request-result': { opportunities: 0, uses: 0 } });
});

it('keeps journeys and their numbering across a restart', async () => {
  const persistence = new MemoryWorkspacePersistence();
  const first = new WorkspaceRegistry({ persistence });
  const { id } = first.createProject({ name: 'Shop' });
  first.setJourneys(id, [{ title: 'Buy a book', body: '' }, { title: 'Return a book', body: '' }], 'human');
  await first.dispose();
  const second = new WorkspaceRegistry({ persistence });
  expect(second.listJourneys(id).items.map((j) => j.id)).toEqual(['J1', 'J2']);
  expect(second.saveJourney(id, { title: 'Track an order', body: '' }, 'agent').items.at(-1)).toMatchObject({ id: 'J3' });
  await second.dispose();
});

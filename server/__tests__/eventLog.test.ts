import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GraphEvent } from '../../src/domain/events.ts';
import { workspacePaths } from '../../src/sse/protocol.ts';
import { FileEventLog, MemoryEventLog } from '../eventLog.ts';
import { MemoryWorkspacePersistence } from '../persistence.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';
import { listen } from './sseTestClient.ts';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'verigraph-events-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const event = (seq: number): GraphEvent => ({
  id: `evt-${seq}`,
  seq,
  type: 'edge_removed',
  timestamp: '2026-12-05T09:00:00.000Z',
  version: seq,
  payload: { edgeId: `e${seq}` },
});

describe('FileEventLog', () => {
  it('reads back what it appended, skipping a torn last line, and knows which ids have a log', () => {
    const dir = tempDir();
    const log = new FileEventLog({ dir, log: () => {} });
    log.append('p', 'a', event(1));
    log.append('p', 'a', event(2));
    log.append('p', 'b', event(1));
    appendFileSync(path.join(dir, 'p', 'a.jsonl'), '{"id":"evt-3","se');

    expect(log.read('p', 'a').map((e) => e.seq)).toEqual([1, 2]);
    expect(log.read('p', 'missing')).toEqual([]);

    expect(log.has('p', 'a')).toBe(true);
    expect(log.has('p', 'missing')).toBe(false);
  });
});

describe('WorkspaceRegistry event log', () => {
  it('logs every event and keeps logging after a restart', async () => {
    const persistence = new MemoryWorkspacePersistence();
    const eventLog = new MemoryEventLog();
    const first = new WorkspaceRegistry({ persistence, eventLog });
    const inv = first.createInvestigation('demo', { id: 'logged', title: 'Logged' });
    inv.agent.addSymptom({ title: 'Slow' });
    inv.agent.requestHuman('S1', 'Which?');
    inv.agent.resolveHuman('S1');
    expect(first.readHistory('demo', 'logged').map((e) => e.seq)).toEqual([1, 2, 3]);
    await first.dispose();

    const second = new WorkspaceRegistry({ persistence, eventLog });
    second.getInvestigation('demo', 'logged')!.agent.addSymptom({ title: 'Still slow' });
    expect(second.readHistory('demo', 'logged').map((e) => e.seq)).toEqual([1, 2, 3, 4]);
    await second.dispose();
  });

  it('keeps a log left under an id and never hands that id to a new investigation', async () => {
    const eventLog = new MemoryEventLog();
    eventLog.append('demo', 'reused', event(7));
    eventLog.append('demo', 'inc-4127', event(7));
    const registry = new WorkspaceRegistry({ eventLog });
    cleanups.push(() => registry.dispose());
    expect(() => registry.createInvestigation('demo', { id: 'reused', title: 'Reused' })).toThrow(/already exists or existed/);
    expect(registry.createInvestigation('demo', { title: 'Reused' }).meta.id).toBe('reused-2');
    expect(eventLog.read('demo', 'reused').map((e) => e.seq)).toEqual([7]);
    // The default investigation moves aside instead of failing the start.
    expect(registry.getInvestigation('demo', 'inc-4127')).toBeUndefined();
    expect(registry.getInvestigation('demo', 'inc-4127-2')).toBeDefined();
  });
});

describe('GET history', () => {
  it('returns the logged events of one investigation', async () => {
    const server = createScenarioServer();
    const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
    cleanups.push(() => server.dispose(), http.close);
    const inv = server.registry.createInvestigation('demo', { id: 'api', title: 'API' });
    inv.agent.addSymptom({ title: 'Slow' });

    const res = await fetch(`${http.baseUrl}${workspacePaths.history('demo', 'api')}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: GraphEvent[] };
    expect(body.events.map((e) => e.type)).toEqual(['node_added']);

    expect((await fetch(`${http.baseUrl}${workspacePaths.history('demo', 'nope')}`)).status).toBe(404);
  });
});

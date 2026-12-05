import { appendFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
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
  it('reads back what it appended, skipping a torn last line, and removes per investigation or project', () => {
    const dir = tempDir();
    const log = new FileEventLog({ dir, log: () => {} });
    log.append('p', 'a', event(1));
    log.append('p', 'a', event(2));
    log.append('p', 'b', event(1));
    appendFileSync(path.join(dir, 'p', 'a.jsonl'), '{"id":"evt-3","se');

    expect(log.read('p', 'a').map((e) => e.seq)).toEqual([1, 2]);
    expect(log.read('p', 'missing')).toEqual([]);

    log.remove('p', 'a');
    expect(log.read('p', 'a')).toEqual([]);
    expect(log.read('p', 'b')).toHaveLength(1);
    log.remove('p');
    expect(existsSync(path.join(dir, 'p'))).toBe(false);
  });
});

describe('WorkspaceRegistry event log', () => {
  it('logs every event, keeps logging after a restart, and forgets a deleted investigation', async () => {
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

    second.deleteInvestigation('demo', 'logged');
    expect(eventLog.read('demo', 'logged')).toEqual([]);
    second.createInvestigation('demo', { id: 'logged', title: 'Again' });
    expect(second.readHistory('demo', 'logged')).toEqual([]);
    await second.dispose();
  });

  it('starts a new investigation with an empty log even when one was left under its id', async () => {
    const eventLog = new MemoryEventLog();
    eventLog.append('demo', 'reused', event(7));
    const registry = new WorkspaceRegistry({ eventLog });
    cleanups.push(() => registry.dispose());
    registry.createInvestigation('demo', { id: 'reused', title: 'Reused' });
    expect(registry.readHistory('demo', 'reused')).toEqual([]);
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

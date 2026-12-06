import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

  it('keeps workspace events in one file beside the project folders', () => {
    const dir = tempDir();
    const log = new FileEventLog({ dir, log: () => {} });
    expect(log.readWorkspace()).toEqual([]);
    log.appendWorkspace({ type: 'project_created', at: '2026-12-05T09:00:00.000Z', projectId: 'p', name: 'P' });
    log.append('p', 'a', event(1));
    log.appendWorkspace({ type: 'project_updated', at: '2026-12-05T09:01:00.000Z', projectId: 'p', archived: true });
    expect(log.readWorkspace().map((e) => e.type)).toEqual(['project_created', 'project_updated']);
    expect(readFileSync(path.join(dir, '_workspace.jsonl'), 'utf8').split('\n').filter(Boolean)).toHaveLength(2);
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

describe('WorkspaceRegistry workspace log', () => {
  it('logs creating, renaming, archiving and handing over, with only the fields that changed', () => {
    const eventLog = new MemoryEventLog();
    const registry = new WorkspaceRegistry({ eventLog, now: () => '2026-12-05T09:00:00.000Z' });
    cleanups.push(() => registry.dispose());
    const actor = { sessionId: 's1', label: 'claude-code' };
    registry.createProject({ id: 'p', name: 'P' });
    registry.updateProject('p', { archived: true });
    registry.openInvestigation({ projectId: 'p', investigationId: 'i', actor });
    registry.updateInvestigation('p', 'i', { title: 'Renamed' });
    registry.assignLaunched('p', 'i', 'conv-1');
    registry.assignLaunched('p', 'i', 'conv-1');
    registry.updateInvestigation('p', 'i', { status: 'archived' });

    const logged = eventLog.readWorkspace().filter((e) => e.projectId === 'p');
    expect(logged.map(({ at: _at, ...rest }) => rest)).toEqual([
      { type: 'project_created', projectId: 'p', name: 'P' },
      { type: 'project_updated', projectId: 'p', archived: true },
      { type: 'investigation_created', projectId: 'p', investigationId: 'i', title: 'i', actor },
      { type: 'investigation_updated', projectId: 'p', investigationId: 'i', title: 'Renamed' },
      { type: 'investigation_updated', projectId: 'p', investigationId: 'i', assignee: { conversationId: 'conv-1', linkedBy: 'human' } },
      // The second assignLaunched changed nothing, and archiving keeps the assignee.
      { type: 'investigation_updated', projectId: 'p', investigationId: 'i', status: 'archived' },
    ]);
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

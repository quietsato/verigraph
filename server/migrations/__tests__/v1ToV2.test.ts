import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileWorkspacePersistence } from '../../persistence.ts';
import { WorkspaceRegistry } from '../../workspaceRegistry.ts';
import { upgradePersistedState, type Migration } from '..';
import { migrateV1ToV2 } from '../v1ToV2.ts';

/** Only this step, so the assertions stay about v2 as later versions are added. */
const ONLY_V1: ReadonlyMap<number, Migration> = new Map([[1, migrateV1ToV2]]);

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'verigraph-migration-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function createRegistry(persistence: FileWorkspacePersistence) {
  const registry = new WorkspaceRegistry({ log: () => {}, persistence });
  cleanups.push(() => registry.dispose());
  return registry;
}

const NOW = '2026-11-30T10:00:00.000Z';

/** A node that already has the version 2 shape, saved inside a version 1 file. */
const V2_SHAPED_EVIDENCE = {
  id: 'E1',
  kind: 'evidence',
  title: 'Pool wait p99 = 3.8s',
  detail: '#### Query\n```promql\nhistogram_quantile(0.99, rate(db_pool_wait_seconds_bucket[5m]))\n```',
  references: [{ title: 'HikariCP README', url: 'https://github.com/brettwooldridge/HikariCP#frequently-used' }],
  createdAt: NOW,
  updatedAt: NOW,
};

describe('schema v1 → v2 migration', () => {
  it('loads a v1 file, moves query/snippet into detail, drops confidence and faviconUrl, and saves it as v2', async () => {
    const dir = tempDir();
    const filePath = path.join(dir, 'state.json');
    const now = NOW;
    const rawState = {
      schemaVersion: 1,
      savedAt: now,
      projects: [{ id: 'ops', name: 'Ops', createdAt: now, updatedAt: now }],
      investigations: [
        {
          meta: { id: 'inc-v1', projectId: 'ops', title: 'Saved incident', status: 'active', createdAt: now, updatedAt: now },
          seq: 5,
          graph: {
            version: 5,
            nodes: {
              S1: {
                id: 'S1',
                kind: 'symptom',
                title: 'P99 spike',
                query: 'rate(http_requests[5m])',
                snippet: 'p99=4.2s',
                references: [
                  { title: 'Grafana', url: 'https://grafana.example/d/1', faviconUrl: 'https://grafana.example/favicon.ico' },
                ],
                createdAt: now,
                updatedAt: now,
              },
              H1: {
                id: 'H1',
                kind: 'hypothesis',
                title: 'DB pool exhausted',
                status: 'validated',
                confidence: 92,
                detail: 'Existing notes\n',
                query: 'SELECT count(*) FROM pg_stat_activity;',
                snippet: 'with ``` backticks',
                createdAt: now,
                updatedAt: now,
              },
              H2: {
                id: 'H2',
                kind: 'hypothesis',
                title: 'Already embedded',
                status: 'invalidated',
                confidence: 5,
                detail: '#### Query\n```\nup\n```',
                query: 'up',
                createdAt: now,
                updatedAt: now,
              },
              E1: V2_SHAPED_EVIDENCE,
            },
            edges: {
              'S1-suggests-H1': { id: 'S1-suggests-H1', source: 'S1', target: 'H1', relation: 'suggests', createdAt: now },
              'S1-suggests-H2': { id: 'S1-suggests-H2', source: 'S1', target: 'H2', relation: 'suggests', createdAt: now },
              'E1-supports-H1': { id: 'E1-supports-H1', source: 'E1', target: 'H1', relation: 'supports', createdAt: now },
            },
          },
        },
      ],
    };
    writeFileSync(filePath, JSON.stringify(rawState));

    const persistence = new FileWorkspacePersistence({ filePath, log: () => {} });
    const registry = createRegistry(persistence);
    const inv = registry.getInvestigation('ops', 'inc-v1')!;
    expect(inv).toBeDefined();

    const s1 = inv.store.getNode('S1')!;
    expect(s1.detail).toBe('#### Query\n```\nrate(http_requests[5m])\n```\n\n#### Output\n```\np99=4.2s\n```');
    expect(s1.references).toEqual([{ title: 'Grafana', url: 'https://grafana.example/d/1' }]);
    expect(s1).not.toHaveProperty('query');
    expect(s1).not.toHaveProperty('snippet');

    const h1 = inv.store.getNode('H1')!;
    expect(h1.detail).toBe(
      'Existing notes\n\n#### Query\n```\nSELECT count(*) FROM pg_stat_activity;\n```\n\n#### Output\n````\nwith ``` backticks\n````',
    );
    expect(h1).not.toHaveProperty('confidence');
    expect(h1).not.toHaveProperty('query');
    expect(h1).not.toHaveProperty('snippet');

    const h2 = inv.store.getNode('H2')!;
    expect(h2.detail).toBe('#### Query\n```\nup\n```');
    expect(h2).not.toHaveProperty('confidence');
    expect(h2).not.toHaveProperty('query');

    // A node that already has the v2 shape comes through untouched.
    expect(inv.store.getNode('E1')).toEqual(V2_SHAPED_EVIDENCE);

    // Saving back writes the migrated shape as v2.
    await registry.dispose();
    const savedOnDisk = JSON.parse(readFileSync(filePath, 'utf8'));
    // Later migrations run too, so the file is saved as the current version.
    expect(savedOnDisk.schemaVersion).toBe(3);
    const savedNodes = savedOnDisk.investigations[0].graph.nodes;
    expect(savedNodes.S1.detail).toBe('#### Query\n```\nrate(http_requests[5m])\n```\n\n#### Output\n```\np99=4.2s\n```');
    expect(savedNodes.S1).not.toHaveProperty('query');
    expect(savedNodes.S1.references[0]).not.toHaveProperty('faviconUrl');
    expect(savedNodes.H1).not.toHaveProperty('confidence');
    expect(savedNodes.E1).toEqual(V2_SHAPED_EVIDENCE);
  });

  it('lifts a v1 state to v2 once and leaves a v2 state as it is', () => {
    const state = {
      schemaVersion: 1,
      savedAt: NOW,
      projects: [],
      investigations: [
        {
          meta: { id: 'mixed', projectId: 'ops', title: 'Mixed', status: 'active', createdAt: NOW, updatedAt: NOW },
          seq: 2,
          graph: {
            version: 2,
            nodes: {
              S1: { id: 'S1', kind: 'symptom', title: 'Saved in v1', query: 'up', snippet: 'ok', createdAt: NOW, updatedAt: NOW },
              E1: V2_SHAPED_EVIDENCE,
            },
            edges: {},
          },
        },
      ],
    };

    const v2 = upgradePersistedState(state, ONLY_V1) as typeof state;
    expect(v2.schemaVersion).toBe(2);
    expect(upgradePersistedState(v2, ONLY_V1)).toBe(v2);
    expect(v2.investigations[0]!.graph.nodes.E1).toEqual(V2_SHAPED_EVIDENCE);
    expect(v2.investigations[0]!.graph.nodes.S1).toEqual({
      id: 'S1',
      kind: 'symptom',
      title: 'Saved in v1',
      detail: '#### Query\n```\nup\n```\n\n#### Output\n```\nok\n```',
      createdAt: NOW,
      updatedAt: NOW,
    });
  });

  it('sets a corrupt v1 file aside unchanged instead of overwriting it', async () => {
    const dir = tempDir();
    const filePath = path.join(dir, 'state.json');
    const corrupt = JSON.stringify({ schemaVersion: 1, savedAt: NOW, projects: [], investigations: [{ meta: {}, graph: { nodes: null } }] });
    writeFileSync(filePath, corrupt);

    expect(new FileWorkspacePersistence({ filePath, log: () => {} }).load()).toBeNull();
    const backups = readdirSync(dir).filter((f) => f.startsWith('state.json.unusable-'));
    expect(backups).toHaveLength(1);
    expect(readFileSync(path.join(dir, backups[0]!), 'utf8')).toBe(corrupt);
  });

  it('leaves a node with a non-string detail untouched, query and snippet included', () => {
    const corruptNode = { id: 'S1', kind: 'symptom', title: 'x', detail: 123, query: 'up', snippet: 'ok', confidence: 1 };
    const state = { schemaVersion: 1, investigations: [{ graph: { nodes: { S1: corruptNode }, edges: {} } }] };
    const v2 = upgradePersistedState(state, ONLY_V1) as typeof state;
    expect(v2.schemaVersion).toBe(2);
    expect(v2.investigations[0]!.graph.nodes.S1).toEqual(corruptNode);
  });
});

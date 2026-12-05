import { describe, expect, it } from 'vitest';
import { upgradePersistedState } from '..';
import { describePersistedStateProblem } from '../../persistence.ts';

const NOW = '2026-12-05T00:00:00.000Z';

describe('schema v2 → v3 migration', () => {
  it('gives every investigation an empty memo inbox and keeps one that already has memos', () => {
    const meta = { id: 'inc-1', projectId: 'p', title: 'T', status: 'active', createdAt: NOW, updatedAt: NOW };
    const memo = { id: 'M3', text: 'check the pool', createdAt: NOW };
    const state = {
      schemaVersion: 2,
      savedAt: NOW,
      projects: [{ id: 'p', name: 'P', createdAt: NOW, updatedAt: NOW }],
      investigations: [
        { meta, graph: { nodes: {}, edges: {}, version: 1 }, seq: 1 },
        { meta: { ...meta, id: 'inc-2' }, graph: { nodes: {}, edges: {}, memos: { M3: memo }, version: 1 }, seq: 3 },
      ],
    };
    expect(describePersistedStateProblem(state)).not.toBeNull();

    const v3 = upgradePersistedState(state) as typeof state;
    expect(v3.schemaVersion).toBe(3);
    expect(v3.investigations.map((i) => i.graph.memos)).toEqual([{}, { M3: memo }]);
    expect(describePersistedStateProblem(v3)).toBeNull();
    expect(upgradePersistedState(v3)).toBe(v3);
  });
});

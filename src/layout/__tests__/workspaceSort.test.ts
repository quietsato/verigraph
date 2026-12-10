import { describe, expect, it } from 'vitest';
import type { InvestigationSummary, ProjectSummary } from '../../domain/workspace.ts';
import { flattenInvestigations, movedOnItsOwn, rowMoveStep, projectDagUpdatedAt, sortProjects } from '../workspaceSort.ts';

const inv = (id: string, projectId: string, title: string, createdAt: string, updatedAt: string): InvestigationSummary => ({
  id,
  projectId,
  title,
  status: 'active',
  createdAt,
  updatedAt,
  nodeCount: 2,
  edgeCount: 1,
  graphVersion: 2,
  activeSessions: [],
});

const proj = (id: string, name: string, createdAt: string, updatedAt: string, investigations: InvestigationSummary[]): ProjectSummary => ({
  id,
  name,
  createdAt,
  updatedAt,
  investigations,
});

describe('workspaceSort', () => {
  const sample: ProjectSummary[] = [
    proj('alpha', 'Alpha', '2026-11-30T01:00:00Z', '2026-11-30T05:00:00Z', [
      inv('a1', 'alpha', 'Zeta issue', '2026-11-30T01:00:00Z', '2026-11-30T02:00:00Z'),
      inv('a2', 'alpha', 'Beta issue', '2026-11-30T01:30:00Z', '2026-11-30T04:00:00Z'),
    ]),
    proj('gamma', 'Gamma', '2026-11-30T03:00:00Z', '2026-11-30T03:00:00Z', [
      inv('g1', 'gamma', 'Fresh DAG update', '2026-11-30T03:00:00Z', '2026-11-30T09:00:00Z'),
    ]),
    proj('beta', 'Beta', '2026-11-30T06:00:00Z', '2026-11-30T06:00:00Z', []),
  ];

  it('computes projectDagUpdatedAt from the latest child investigation or project updatedAt if empty', () => {
    expect(projectDagUpdatedAt(sample[0]!)).toBe('2026-11-30T04:00:00Z');
    expect(projectDagUpdatedAt(sample[1]!)).toBe('2026-11-30T09:00:00Z');
    expect(projectDagUpdatedAt(sample[2]!)).toBe('2026-11-30T06:00:00Z');
  });

  it('sorts projects and child investigations by latest DAG updatedAt descending', () => {
    const sorted = sortProjects(sample, 'updated', 'ja');
    expect(sorted.map((p) => p.id)).toEqual(['gamma', 'beta', 'alpha']);
    expect(sorted[2]!.investigations.map((i) => i.id)).toEqual(['a2', 'a1']);
  });

  it('sorts projects and investigations alphabetically by name/title', () => {
    const sorted = sortProjects(sample, 'name', 'en');
    expect(sorted.map((p) => p.id)).toEqual(['alpha', 'beta', 'gamma']);
    expect(sorted[0]!.investigations.map((i) => i.id)).toEqual(['a2', 'a1']);
  });

  it('sorts projects and investigations by createdAt descending', () => {
    const sorted = sortProjects(sample, 'created', 'ja');
    expect(sorted.map((p) => p.id)).toEqual(['beta', 'gamma', 'alpha']);
    expect(sorted[2]!.investigations.map((i) => i.id)).toEqual(['a2', 'a1']);
  });

  it('does not mutate the input array', () => {
    const copy = sample.map((p) => p.id);
    sortProjects(sample, 'updated', 'ja');
    expect(sample.map((p) => p.id)).toEqual(copy);
  });

  it('flattens all investigations across projects sorted by updated, name, or created', () => {
    expect(flattenInvestigations(sample, 'updated', 'ja').map((e) => e.investigation.id)).toEqual(['g1', 'a2', 'a1']);
    expect(flattenInvestigations(sample, 'name', 'en').map((e) => e.investigation.id)).toEqual(['a2', 'g1', 'a1']);
    expect(flattenInvestigations(sample, 'created', 'ja').map((e) => e.investigation.id)).toEqual(['g1', 'a2', 'a1']);
    expect(flattenInvestigations(sample, 'updated', 'ja')[0]!.project.id).toBe('gamma');
  });

  it('ranks only by saved status, so an agent at work or every action done does not move a row', () => {
    const at = '2026-11-30T01:00:00Z';
    const agent = (status: 'working' | 'blocked' | 'idle') => ({ target: 't', paneId: status, status });
    const projects = [
      proj('p', 'P', at, at, [
        { ...inv('archived', 'p', 'A archived', at, '2026-11-30T09:30:00Z'), status: 'archived' },
        { ...inv('resolved', 'p', 'B resolved', at, '2026-11-30T09:00:00Z'), status: 'resolved', agents: [agent('working')] },
        { ...inv('done', 'p', 'C done', at, '2026-11-30T08:00:00Z'), actionsDone: true },
        { ...inv('working', 'p', 'D working', '2026-11-30T03:00:00Z', '2026-11-30T03:00:00Z'), agents: [agent('working')] },
        { ...inv('blocked', 'p', 'E blocked', at, '2026-11-30T02:00:00Z'), agents: [agent('blocked')] },
        { ...inv('idle', 'p', 'F idle', at, '2026-11-30T01:00:00Z'), agents: [agent('idle')] },
      ]),
    ];
    expect(sortProjects(projects, 'updated', 'en')[0]!.investigations.map((i) => i.id)).toEqual([
      'done', 'working', 'blocked', 'idle', 'resolved', 'archived',
    ]);
    expect(flattenInvestigations(projects, 'name', 'en').map((e) => e.investigation.id)).toEqual([
      'done', 'working', 'blocked', 'idle', 'resolved', 'archived',
    ]);
  });
});

describe('movedOnItsOwn', () => {
  const rows = (...keys: string[]) => keys.map((key) => ({ key, status: 'active' as const, label: key }));

  it('counts a row that rows it shares with the last order now pass', () => {
    expect(movedOnItsOwn(rows('a', 'b', 'c'), rows('c', 'a', 'b'), 'b')).toBe(true);
    expect(movedOnItsOwn(rows('a', 'b', 'c'), rows('b', 'a', 'c'), 'b')).toBe(true);
  });

  it('ignores rows added or removed, a resolve, archive or rename, and an order where the row is gone', () => {
    expect(movedOnItsOwn(rows('a', 'b'), rows('new', 'a', 'b'), 'b')).toBe(false);
    expect(movedOnItsOwn(rows('a', 'gone', 'b'), rows('a', 'b'), 'b')).toBe(false);
    expect(movedOnItsOwn(rows('a', 'b'), [{ key: 'b', status: 'active', label: 'b' }, { key: 'a', status: 'resolved', label: 'a' }], 'b')).toBe(false);
    expect(movedOnItsOwn(rows('a', 'b'), [{ key: 'b', status: 'active', label: 'b' }, { key: 'a', status: 'active', label: 'renamed' }], 'b')).toBe(false);
    expect(movedOnItsOwn(rows('a', 'b'), rows('a'), 'b')).toBe(false);
    expect(movedOnItsOwn(rows('a', 'b'), rows('a', 'b'), 'b')).toBe(false);
  });
});

describe('rowMoveStep', () => {
  const rows = (...keys: string[]) => keys.map((key) => ({ key, status: 'active' as const, label: key }));
  const seen = (key: string, ...order: string[]) => ({ rows: rows(...order), key, view: 'updated' });

  it('records an open, then a move of the same row', () => {
    expect(rowMoveStep(null, seen('b', 'a', 'b'), true)).toBe('open');
    expect(rowMoveStep(seen('b', 'a', 'b'), seen('b', 'b', 'a'), true)).toBe('use');
  });

  it('counts every investigation opened while the sidebar is hidden, but no move it could not show', () => {
    expect(rowMoveStep(seen('a', 'a', 'b', 'c'), seen('b', 'a', 'b', 'c'), false)).toBe('open');
    expect(rowMoveStep(seen('b', 'a', 'b', 'c'), seen('c', 'a', 'b', 'c'), false)).toBe('open');
    expect(rowMoveStep(seen('c', 'a', 'b', 'c'), seen('c', 'c', 'a', 'b'), false)).toBeNull();
  });

  it('records nothing with no investigation open', () => {
    expect(rowMoveStep(null, seen('', 'a'), true)).toBeNull();
  });
});

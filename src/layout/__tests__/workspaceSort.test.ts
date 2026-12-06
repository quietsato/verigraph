import { describe, expect, it } from 'vitest';
import type { InvestigationSummary, ProjectSummary } from '../../domain/workspace.ts';
import { flattenInvestigations, projectDagUpdatedAt, sortProjects } from '../workspaceSort.ts';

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

  it('puts investigations in progress first, then those with every action done, then resolved ones, whatever the order', () => {
    const at = '2026-11-30T01:00:00Z';
    const projects = [
      proj('p', 'P', at, at, [
        { ...inv('resolved', 'p', 'A resolved', at, '2026-11-30T09:00:00Z'), status: 'resolved' },
        { ...inv('done', 'p', 'B done', at, '2026-11-30T08:00:00Z'), actionsDone: true },
        inv('open', 'p', 'C open', at, '2026-11-30T02:00:00Z'),
        { ...inv('emptyDone', 'p', 'D no actions', at, '2026-11-30T01:00:00Z'), actionsDone: false },
      ]),
    ];
    expect(sortProjects(projects, 'updated', 'en')[0]!.investigations.map((i) => i.id)).toEqual(['open', 'emptyDone', 'done', 'resolved']);
    expect(flattenInvestigations(projects, 'name', 'en').map((e) => e.investigation.id)).toEqual(['open', 'emptyDone', 'done', 'resolved']);
  });

  it('puts investigations whose agent is working first, above those asking the user, keeping them in created order so writes do not reshuffle them', () => {
    const at = '2026-11-30T01:00:00Z';
    const agent = (status: 'working' | 'blocked' | 'idle') => ({ target: 't', paneId: status, status });
    const projects = [
      proj('p', 'P', at, at, [
        { ...inv('workNew', 'p', 'A working', '2026-11-30T03:00:00Z', '2026-11-30T03:00:00Z'), agents: [agent('working')] },
        { ...inv('workOld', 'p', 'B working', '2026-11-30T02:00:00Z', '2026-11-30T09:00:00Z'), agents: [agent('working')] },
        { ...inv('blocked', 'p', 'C blocked', at, '2026-11-30T01:00:00Z'), agents: [agent('working'), agent('blocked')] },
        { ...inv('asks', 'p', 'D asks', at, '2026-11-30T01:00:00Z'), agents: [agent('working')], awaitingHumanCount: 1 },
        { ...inv('idle', 'p', 'E idle', at, '2026-11-30T01:00:00Z'), agents: [agent('idle')] },
        { ...inv('done', 'p', 'F done', at, '2026-11-30T08:00:00Z'), actionsDone: true },
        { ...inv('resolved', 'p', 'G resolved', at, '2026-11-30T09:00:00Z'), status: 'resolved', agents: [agent('working')] },
      ]),
    ];
    expect(sortProjects(projects, 'updated', 'en')[0]!.investigations.map((i) => i.id)).toEqual([
      'workNew', 'workOld', 'blocked', 'asks', 'idle', 'done', 'resolved',
    ]);
    expect(flattenInvestigations(projects, 'name', 'en').map((e) => e.investigation.id)).toEqual([
      'workNew', 'workOld', 'blocked', 'asks', 'idle', 'done', 'resolved',
    ]);
  });
});

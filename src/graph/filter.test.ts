import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../data/sampleGraph';
import {
  applyFilter,
  clearActiveFilter,
  computeStats,
  countActiveFilters,
  createDefaultFilter,
  isDefaultFilter,
  listActiveFilters,
} from './filter';

describe('applyFilter', () => {
  it('shows everything with the default filter', () => {
    const { nodes, edges } = applyFilter(sampleGraph, createDefaultFilter());
    expect(nodes).toHaveLength(Object.keys(sampleGraph.nodes).length);
    expect(edges).toHaveLength(Object.keys(sampleGraph.edges).length);
  });

  it('hides filtered statuses and their dangling edges', () => {
    const filter = createDefaultFilter();
    filter.statuses.invalidated = false;
    const { nodes, edges } = applyFilter(sampleGraph, filter);
    expect(nodes.some((n) => n.kind === 'hypothesis' && n.status === 'invalidated')).toBe(false);
    const ids = new Set(nodes.map((n) => n.id));
    for (const e of edges) {
      expect(ids.has(e.source) && ids.has(e.target)).toBe(true);
    }
    expect(isDefaultFilter(filter)).toBe(false);
  });

  it('hides whole kinds', () => {
    const filter = createDefaultFilter();
    filter.kinds.evidence = false;
    const { nodes, edges } = applyFilter(sampleGraph, filter);
    expect(nodes.every((n) => n.kind !== 'evidence')).toBe(true);
    expect(edges.every((e) => e.relation !== 'supports' && e.relation !== 'refutes')).toBe(true);
  });

  it('hides evidence whose linked hypotheses are all hidden by a status filter', () => {
    const filter = createDefaultFilter();
    filter.statuses.invalidated = false;
    const ids = new Set(applyFilter(sampleGraph, filter).nodes.map((n) => n.id));
    expect(ids.has('H2')).toBe(false);
    // E2 only refutes H2, so it would be stranded.
    expect(ids.has('E2')).toBe(false);
    // E1 refutes H2 but also supports H1, which is still visible.
    expect(ids.has('E1')).toBe(true);
    expect(ids.has('E3')).toBe(true);
    expect(ids.has('E4')).toBe(true);
  });

  it('keeps every evidence node when the hypothesis kind is turned off', () => {
    const filter = createDefaultFilter();
    filter.kinds.hypothesis = false;
    filter.statuses.invalidated = false;
    const { nodes } = applyFilter(sampleGraph, filter);
    expect(nodes.filter((n) => n.kind === 'evidence').map((n) => n.id).sort()).toEqual(['E1', 'E2', 'E3', 'E4']);
    expect(nodes.some((n) => n.kind === 'hypothesis')).toBe(false);
  });

  it('searches id, title, summary and query case-insensitively', () => {
    const filter = { ...createDefaultFilter(), search: 'pg_stat_activity' };
    const ids = applyFilter(sampleGraph, filter).nodes.map((n) => n.id).sort();
    expect(ids).toEqual(['E1', 'H4']);
    expect(applyFilter(sampleGraph, { ...filter, search: 'h3' }).nodes.map((n) => n.id)).toContain('H3');
  });
});

describe('computeStats', () => {
  it('counts kinds and statuses', () => {
    const stats = computeStats(sampleGraph);
    expect(stats.kinds).toEqual({ symptom: 3, hypothesis: 6, evidence: 4, conclusion: 1, next_action: 1 });
    expect(stats.statuses.pending).toBe(2);
    expect(stats.edges).toBe(Object.keys(sampleGraph.edges).length);
  });
});

describe('conclusions in filters', () => {
  it('keeps conclusions and their concludes edges under hypothesis status filters', () => {
    const filter = createDefaultFilter();
    filter.statuses.pending = false;
    filter.statuses.invalidated = false;
    const { nodes, edges } = applyFilter(sampleGraph, filter);
    expect(nodes.some((n) => n.id === 'C1')).toBe(true);
    // H5 is pending in the static sample, so only H1 -> C1 stays visible.
    expect(edges.filter((e) => e.relation === 'concludes').map((e) => e.source)).toEqual(['H1']);
  });

  it('hides conclusions through their kind chip', () => {
    const filter = createDefaultFilter();
    filter.kinds.conclusion = false;
    const { nodes, edges } = applyFilter(sampleGraph, filter);
    expect(nodes.every((n) => n.kind !== 'conclusion')).toBe(true);
    expect(edges.every((e) => e.relation !== 'concludes')).toBe(true);
  });
});

describe('next actions in filters', () => {
  it('keeps next actions and their proposes edges under hypothesis status filters', () => {
    const filter = createDefaultFilter();
    filter.statuses.pending = false;
    filter.statuses.invalidated = false;
    filter.statuses.inconclusive = false;
    const { nodes, edges } = applyFilter(sampleGraph, filter);
    expect(nodes.some((n) => n.id === 'A1')).toBe(true);
    expect(edges.filter((e) => e.relation === 'proposes').map((e) => e.id)).toEqual(['e18-C1-A1']);
  });

  it('hides next actions through their kind chip, and their edges when the conclusion is hidden', () => {
    const noActions = createDefaultFilter();
    noActions.kinds.next_action = false;
    const hidden = applyFilter(sampleGraph, noActions);
    expect(hidden.nodes.every((n) => n.kind !== 'next_action')).toBe(true);
    expect(hidden.edges.every((e) => e.relation !== 'proposes')).toBe(true);

    const noConclusions = createDefaultFilter();
    noConclusions.kinds.conclusion = false;
    const orphaned = applyFilter(sampleGraph, noConclusions);
    expect(orphaned.nodes.some((n) => n.id === 'A1')).toBe(true);
    expect(orphaned.edges.every((e) => e.relation !== 'proposes')).toBe(true);
  });
});

describe('active filters', () => {
  it('reports nothing for the default filter, even with a search term', () => {
    expect(listActiveFilters(createDefaultFilter())).toEqual([]);
    expect(countActiveFilters({ ...createDefaultFilter(), search: 'cpu' })).toBe(0);
  });

  it('lists hidden kinds, hidden statuses and the session in display order', () => {
    const filter = createDefaultFilter();
    filter.statuses.invalidated = false;
    filter.kinds.evidence = false;
    filter.sessionId = 's-1';
    expect(listActiveFilters(filter)).toEqual([
      { type: 'kind', kind: 'evidence' },
      { type: 'status', status: 'invalidated' },
      { type: 'session', sessionId: 's-1' },
    ]);
    expect(countActiveFilters(filter)).toBe(3);
  });

  it('lifts a single restriction without touching the others or the input', () => {
    const filter = createDefaultFilter();
    filter.statuses.invalidated = false;
    filter.kinds.evidence = false;
    filter.sessionId = 's-1';

    const noKind = clearActiveFilter(filter, { type: 'kind', kind: 'evidence' });
    expect(noKind.kinds.evidence).toBe(true);
    expect(noKind.statuses.invalidated).toBe(false);
    expect(filter.kinds.evidence).toBe(false);

    const noStatus = clearActiveFilter(filter, { type: 'status', status: 'invalidated' });
    expect(noStatus.statuses.invalidated).toBe(true);
    expect(noStatus.sessionId).toBe('s-1');

    const noSession = clearActiveFilter(filter, { type: 'session', sessionId: 's-1' });
    expect(noSession.sessionId).toBeNull();
    expect(countActiveFilters(noSession)).toBe(2);
  });

  it('agrees with isDefaultFilter apart from search', () => {
    const filter = createDefaultFilter();
    filter.kinds.symptom = false;
    expect(isDefaultFilter(filter)).toBe(false);
    expect(countActiveFilters(filter)).toBe(1);
    expect(isDefaultFilter(clearActiveFilter(filter, { type: 'kind', kind: 'symptom' }))).toBe(true);
  });
});

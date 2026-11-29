import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../data/sampleGraph';
import { applyFilter, computeStats, createDefaultFilter, isDefaultFilter } from './filter';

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
    expect(stats.kinds).toEqual({ symptom: 3, hypothesis: 6, evidence: 4 });
    expect(stats.statuses.pending).toBe(2);
    expect(stats.edges).toBe(Object.keys(sampleGraph.edges).length);
  });
});

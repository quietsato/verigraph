import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../data/sampleGraph.ts';
import type { EdgeRelation, GraphEdge, GraphNode, HypothesisGraph, HypothesisStatus } from '../domain/types.ts';
import {
  applyFilter,
  clearActiveFilter,
  computeStats,
  computeTransitiveLayoutEdges,
  countActiveFilters,
  createDefaultFilter,
  isDefaultFilter,
  listActiveFilters,
  selectFilterOption,
} from './filter.ts';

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

  it('searches id, title, summary and detail case-insensitively', () => {
    const filter = { ...createDefaultFilter(), search: 'pg_stat_activity' };
    const ids = applyFilter(sampleGraph, filter).nodes.map((n) => n.id).sort();
    expect(ids).toEqual(['E1', 'H4']);
    expect(applyFilter(sampleGraph, { ...filter, search: 'h3' }).nodes.map((n) => n.id)).toContain('H3');
  });

  it('normalizes full-width text like the search across investigations', () => {
    const filter = { ...createDefaultFilter(), search: 'ｐｇ＿ｓｔａｔ＿ａｃｔｉｖｉｔｙ' };
    expect(applyFilter(sampleGraph, filter).nodes.map((n) => n.id).sort()).toEqual(['E1', 'H4']);
  });
});

describe('computeStats', () => {
  it('counts kinds and statuses', () => {
    const stats = computeStats(sampleGraph);
    expect(stats.kinds).toEqual({ objective: 0, symptom: 3, hypothesis: 6, evidence: 4, conclusion: 1, decision: 0, next_action: 1 });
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

describe('computeTransitiveLayoutEdges', () => {
  const TS = '2026-01-01T00:00:00Z';
  const hyp = (id: string, status: HypothesisStatus): GraphNode => ({
    id,
    kind: 'hypothesis',
    title: id,
    status,
    createdAt: TS,
    updatedAt: TS,
  });
  const edge = (id: string, source: string, target: string, relation: EdgeRelation): GraphEdge => ({
    id,
    source,
    target,
    relation,
    createdAt: TS,
  });
  const build = (nodes: GraphNode[], edges: GraphEdge[]): HypothesisGraph => ({
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
    edges: Object.fromEntries(edges.map((e) => [e.id, e])),
    version: 1,
  });

  // S1 -> H2 (invalidated) -> H3 (inconclusive)
  //              └──────────> H4 (validated) -> C1 -> A1
  const graph = build(
    [
      { id: 'S1', kind: 'symptom', title: 'S1', createdAt: TS, updatedAt: TS },
      hyp('H2', 'invalidated'),
      hyp('H3', 'inconclusive'),
      hyp('H4', 'validated'),
      { id: 'E1', kind: 'evidence', title: 'E1', createdAt: TS, updatedAt: TS },
      { id: 'C1', kind: 'conclusion', title: 'C1', createdAt: TS, updatedAt: TS },
      { id: 'A1', kind: 'next_action', title: 'A1', status: 'pending', createdAt: TS, updatedAt: TS },
    ],
    [
      edge('e1', 'S1', 'H2', 'suggests'),
      edge('e2', 'H2', 'H3', 'derives'),
      edge('e3', 'H2', 'H4', 'derives'),
      edge('e4', 'H4', 'C1', 'concludes'),
      edge('e5', 'C1', 'A1', 'proposes'),
      edge('e6', 'E1', 'H4', 'supports'),
    ],
  );

  it('returns nothing when every node is visible', () => {
    expect(computeTransitiveLayoutEdges(graph, new Set(Object.keys(graph.nodes)))).toEqual([]);
  });

  it('bridges Hide invalidated: S1 -> H3 and S1 -> H4 across the hidden H2', () => {
    const filter = createDefaultFilter();
    filter.statuses.invalidated = false;
    const visibleIds = new Set(applyFilter(graph, filter).nodes.map((n) => n.id));
    expect(visibleIds.has('H2')).toBe(false);
    expect(computeTransitiveLayoutEdges(graph, visibleIds)).toEqual([
      { from: 'S1', to: 'H3' },
      { from: 'S1', to: 'H4' },
    ]);
  });

  it('bridges chains of several hidden nodes and skips targets already reachable over visible edges', () => {
    // S1 -> H1 (hidden) -> H2 (hidden) -> C1, plus S1 -> C1 directly visible for the second graph.
    const chain = build(
      [
        { id: 'S1', kind: 'symptom', title: 'S1', createdAt: TS, updatedAt: TS },
        hyp('H1', 'invalidated'),
        hyp('H2', 'invalidated'),
        { id: 'C1', kind: 'conclusion', title: 'C1', createdAt: TS, updatedAt: TS },
      ],
      [edge('e1', 'S1', 'H1', 'suggests'), edge('e2', 'H1', 'H2', 'derives'), edge('e3', 'H2', 'C1', 'concludes')],
    );
    const visible = new Set(['S1', 'C1']);
    expect(computeTransitiveLayoutEdges(chain, visible)).toEqual([{ from: 'S1', to: 'C1' }]);

    const withDirect = build(Object.values(chain.nodes), [...Object.values(chain.edges), edge('e4', 'S1', 'C1', 'suggests')]);
    expect(computeTransitiveLayoutEdges(withDirect, visible)).toEqual([]);
  });

  it('follows the drawn flow direction for evidence edges', () => {
    // Stored E1 -> H4 (supports) flows H4 -> E1, so hiding H4 bridges H2 -> E1 and H2 -> C1, never E1 -> C1.
    const visibleIds = new Set(['S1', 'H2', 'H3', 'E1', 'C1', 'A1']);
    expect(computeTransitiveLayoutEdges(graph, visibleIds)).toEqual([
      { from: 'H2', to: 'C1' },
      { from: 'H2', to: 'E1' },
    ]);
  });
});

describe('selectFilterOption', () => {
  const all = { a: true, b: true, c: true };

  it('shows only the clicked option', () => {
    expect(selectFilterOption(all, 'b', false)).toEqual({ a: false, b: true, c: false });
    expect(selectFilterOption({ a: true, b: false, c: true }, 'b', false)).toEqual({ a: false, b: true, c: false });
  });

  it('shows everything again when the option already shown alone is clicked', () => {
    expect(selectFilterOption({ a: false, b: true, c: false }, 'b', false)).toEqual(all);
  });

  it('toggles a single option on an additive click', () => {
    expect(selectFilterOption({ a: false, b: true, c: false }, 'c', true)).toEqual({ a: false, b: true, c: true });
    expect(selectFilterOption(all, 'a', true)).toEqual({ a: false, b: true, c: true });
  });

  it('never leaves every option off', () => {
    expect(selectFilterOption({ a: false, b: true, c: false }, 'b', true)).toEqual(all);
  });
});

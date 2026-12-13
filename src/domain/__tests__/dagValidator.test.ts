import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../../data/sampleGraph.ts';
import {
  CycleDetectedError,
  DagValidationError,
  EDGE_ENDPOINT_RULES,
  assertValidEdgeAddition,
  assertValidNodeAddition,
  findCycle,
  getDownstreamNodeIds,
  isHttpUrl,
  validateEdgeAddition,
  validateAwaitingHuman,
  validateGraph,
  validateNode,
  validateReferences,
  validateStale,
  wouldCreateCycle,
} from '../dagValidator.ts';
import {
  CONCLUSION_POLARITIES,
  EDGE_RELATIONS,
  NODE_KINDS,
  isConclusion,
  isEvidentialRelation,
  isNegativeConclusion,
  isNextAction,
  isRiskHypothesis,
  isValidatedRisk,
} from '../types.ts';
import type { EdgeRelation, GraphEdge, GraphNode, HypothesisGraph, NodeKind } from '../types.ts';

const T = '2026-11-30T09:00:00.000Z';

function node(id: string, kind: NodeKind): GraphNode {
  const base = { id, title: id, createdAt: T, updatedAt: T };
  if (kind === 'hypothesis') return { ...base, kind, status: 'pending' };
  if (kind === 'decision') return { ...base, kind, decider: 'unknown', decidedAt: T, summary: 'why', priority: 'time',
    tradeoff: 'cost', basisVersion: 1, basis: [{ id: 'C1', title: 'finding', updatedAt: T }] };
  return { ...base, kind };
}

function edge(source: string, target: string, relation: EdgeRelation, id = `${source}-${relation}-${target}`): GraphEdge {
  return { id, source, target, relation, createdAt: T };
}

function graph(nodes: GraphNode[], edges: GraphEdge[] = []): HypothesisGraph {
  return {
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
    edges: Object.fromEntries(edges.map((e) => [e.id, e])),
    version: 1,
  };
}

/** S1, S2 -> H1; S1 -> H2; S2 -> H3; H1, H3 -> H5; E1 supports H1, refutes H2. */
function convergingGraph(): HypothesisGraph {
  return graph(
    [
      node('S1', 'symptom'),
      node('S2', 'symptom'),
      node('H1', 'hypothesis'),
      node('H2', 'hypothesis'),
      node('H3', 'hypothesis'),
      node('H5', 'hypothesis'),
      node('E1', 'evidence'),
    ],
    [
      edge('S1', 'H1', 'suggests'),
      edge('S2', 'H1', 'suggests'),
      edge('S1', 'H2', 'suggests'),
      edge('S2', 'H3', 'suggests'),
      edge('H1', 'H5', 'derives'),
      edge('H3', 'H5', 'derives'),
      edge('E1', 'H1', 'supports'),
      edge('E1', 'H2', 'refutes'),
    ],
  );
}

function codes(errors: DagValidationError[]): string[] {
  return errors.map((e) => e.code);
}

function catchError(fn: () => void): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected function to throw');
}

describe('validateGraph', () => {
  it('accepts converging multi-symptom, multi-hypothesis and multi-target evidence DAGs', () => {
    const result = validateGraph(convergingGraph());
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('accepts the Phase 1 sample graph', () => {
    expect(validateGraph(sampleGraph).errors).toEqual([]);
  });

  it('reports a cycle with its path', () => {
    const g = graph(
      [node('H1', 'hypothesis'), node('H2', 'hypothesis'), node('H3', 'hypothesis')],
      [edge('H1', 'H2', 'derives'), edge('H2', 'H3', 'derives'), edge('H3', 'H1', 'derives')],
    );
    const { valid, errors } = validateGraph(g);
    expect(valid).toBe(false);
    const cycle = errors.find((e) => e instanceof CycleDetectedError);
    expect(cycle?.cyclePath).toEqual(['H1', 'H2', 'H3', 'H1']);
  });

  it('reports dangling references, duplicate semantic edges and bad endpoints', () => {
    const g = graph(
      [node('S1', 'symptom'), node('H1', 'hypothesis'), node('E1', 'evidence')],
      [
        edge('S1', 'H1', 'suggests', 'a'),
        edge('S1', 'H1', 'suggests', 'b'),
        edge('E1', 'H404', 'supports'),
        edge('E1', 'S1', 'supports'),
      ],
    );
    expect(codes(validateGraph(g).errors).sort()).toEqual(
      ['DANGLING_REFERENCE', 'DUPLICATE_EDGE', 'INVALID_EDGE_ENDPOINTS'].sort(),
    );
  });

  it('reports record keys that disagree with ids and duplicated node ids', () => {
    const h1 = node('H1', 'hypothesis');
    const g: HypothesisGraph = { nodes: { H1: h1, H1copy: h1 }, edges: {}, version: 1 };
    expect(codes(validateGraph(g).errors)).toEqual(['NODE_ID_MISMATCH', 'DUPLICATE_NODE_ID']);
  });
});

describe('findCycle', () => {
  it('returns null for a DAG', () => {
    expect(findCycle(convergingGraph())).toBeNull();
    expect(findCycle(convergingGraph(), 'flow')).toBeNull();
  });

  it('finds a 2-node derives cycle', () => {
    const g = graph(
      [node('H1', 'hypothesis'), node('H2', 'hypothesis')],
      [edge('H1', 'H2', 'derives'), edge('H2', 'H1', 'derives')],
    );
    expect(findCycle(g)).toEqual(['H1', 'H2', 'H1']);
  });
});

describe('wouldCreateCycle / assertValidEdgeAddition', () => {
  const chain = () =>
    graph(
      [node('H1', 'hypothesis'), node('H2', 'hypothesis'), node('H3', 'hypothesis')],
      [edge('H1', 'H2', 'derives'), edge('H2', 'H3', 'derives')],
    );

  it('rejects self-loops', () => {
    const g = chain();
    expect(wouldCreateCycle(g, 'H1', 'H1')).toEqual(['H1', 'H1']);
    const error = catchError(() => assertValidEdgeAddition(g, edge('H1', 'H1', 'derives')));
    expect(error).toBeInstanceOf(CycleDetectedError);
    expect((error as CycleDetectedError).cyclePath).toEqual(['H1', 'H1']);
  });

  it('rejects 2-node cycles', () => {
    const error = catchError(() => assertValidEdgeAddition(chain(), edge('H2', 'H1', 'derives')));
    expect(error).toBeInstanceOf(CycleDetectedError);
    expect((error as CycleDetectedError).code).toBe('CYCLE_DETECTED');
    expect((error as CycleDetectedError).cyclePath).toEqual(['H2', 'H1', 'H2']);
  });

  it('rejects multi-hop cycles', () => {
    const error = catchError(() => assertValidEdgeAddition(chain(), edge('H3', 'H1', 'derives')));
    expect(error).toBeInstanceOf(CycleDetectedError);
    expect((error as CycleDetectedError).cyclePath).toEqual(['H3', 'H1', 'H2', 'H3']);
  });

  it('accepts convergence that is not a cycle', () => {
    expect(wouldCreateCycle(chain(), 'H1', 'H3')).toBeNull();
    expect(validateEdgeAddition(chain(), edge('H1', 'H3', 'derives'))).toEqual([]);
  });

  it.each([
    ['evidence -> symptom', 'E1', 'S1', 'supports'],
    ['hypothesis -> symptom', 'H1', 'S1', 'derives'],
    ['symptom --supports--> hypothesis', 'S1', 'H1', 'supports'],
    ['hypothesis --suggests--> hypothesis', 'H1', 'H2', 'suggests'],
    ['evidence --derives--> hypothesis', 'E1', 'H1', 'derives'],
  ] as const)('rejects invalid endpoint kinds: %s', (_name, source, target, relation) => {
    const g = graph([node('S1', 'symptom'), node('H1', 'hypothesis'), node('H2', 'hypothesis'), node('E1', 'evidence')]);
    const error = catchError(() => assertValidEdgeAddition(g, edge(source, target, relation)));
    expect(error).toBeInstanceOf(DagValidationError);
    expect((error as DagValidationError).code).toBe('INVALID_EDGE_ENDPOINTS');
  });

  it('rejects dangling references', () => {
    const g = graph([node('H1', 'hypothesis')]);
    expect(codes(validateEdgeAddition(g, edge('E9', 'H1', 'supports')))).toEqual(['DANGLING_REFERENCE']);
    expect(codes(validateEdgeAddition(g, edge('S9', 'H9', 'suggests')))).toEqual([
      'DANGLING_REFERENCE',
      'DANGLING_REFERENCE',
    ]);
  });

  it('rejects duplicate edge ids and duplicate semantic edges', () => {
    const g = convergingGraph();
    expect(codes(validateEdgeAddition(g, edge('S1', 'H1', 'suggests', 'fresh-id')))).toEqual(['DUPLICATE_EDGE']);
    expect(codes(validateEdgeAddition(g, edge('S2', 'H2', 'suggests', 'S1-suggests-H1')))).toEqual([
      'DUPLICATE_EDGE_ID',
    ]);
  });

  it('allows the same endpoints under a different relation', () => {
    const g = convergingGraph();
    expect(validateEdgeAddition(g, edge('E1', 'H5', 'supports'))).toEqual([]);
  });
});

describe('references', () => {
  const withRefs = (references: unknown): GraphNode => ({ ...node('E1', 'evidence'), references } as GraphNode);

  it('accepts http and https references', () => {
    const refs = [
      { title: 'PostgreSQL docs: pg_stat_activity', url: 'https://www.postgresql.org/docs/current/monitoring-stats.html#MONITORING-PG-STAT-ACTIVITY-VIEW' },
      { title: 'Internal runbook', url: 'http://wiki.internal:8080/runbooks/db-pool' },
    ];
    expect(validateReferences(refs, 'E1')).toEqual([]);
    expect(validateNode(withRefs(refs))).toEqual([]);
    expect(validateNode(withRefs([]))).toEqual([]);
    expect(validateNode(node('E1', 'evidence'))).toEqual([]);
  });

  it.each([
    ['javascript: URL', { title: 'x', url: 'javascript:alert(1)' }],
    ['data: URL', { title: 'x', url: 'data:text/html,<script>alert(1)</script>' }],
    ['file: URL', { title: 'x', url: 'file:///etc/passwd' }],
    ['malformed URL', { title: 'x', url: 'not a url' }],
    ['relative URL', { title: 'x', url: '/docs/page' }],
    ['missing URL', { title: 'x' }],
    ['empty title', { title: '', url: 'https://example.com' }],
    ['blank title', { title: '   ', url: 'https://example.com' }],
    ['non-string title', { title: 42, url: 'https://example.com' }],
  ])('rejects a %s', (_label, ref) => {
    const errors = validateReferences([ref], 'E1');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(DagValidationError);
    expect(errors[0]?.code).toBe('INVALID_REFERENCE');
    expect(errors[0]?.details.nodeId).toBe('E1');
  });

  it('rejects non-array lists and non-object items', () => {
    expect(validateReferences('https://example.com')[0]?.code).toBe('INVALID_REFERENCE');
    expect(validateReferences([null, 'https://example.com'])).toHaveLength(2);
  });

  it('throws DagValidationError when adding a node with an unsafe reference', () => {
    const bad = withRefs([{ title: 'Click me', url: 'javascript:alert(1)' }]);
    expect(() => assertValidNodeAddition(graph([]), bad)).toThrow(DagValidationError);
    expect(validateGraph(graph([bad])).errors.map((e) => e.code)).toEqual(['INVALID_REFERENCE']);
  });

  it('isHttpUrl only admits absolute http(s) URLs', () => {
    expect(isHttpUrl('https://status.stripe.com/')).toBe(true);
    expect(isHttpUrl('HTTP://EXAMPLE.COM')).toBe(true);
    expect(isHttpUrl('ftp://example.com')).toBe(false);
    expect(isHttpUrl('https://')).toBe(false);
    expect(isHttpUrl(undefined)).toBe(false);
  });

  it('the static sample cites only valid references', () => {
    const cited = Object.values(sampleGraph.nodes).filter((n) => n.references?.length);
    expect(cited.length).toBeGreaterThan(0);
    expect(validateGraph(sampleGraph).valid).toBe(true);
    // Some nodes deliberately have no references to show the empty state.
    expect(sampleGraph.nodes.H4?.references).toBeUndefined();
    expect(sampleGraph.nodes.H6?.references).toBeUndefined();
  });
});

describe('conclusion nodes and concludes edges', () => {
  /** H1 and H5 both validated candidates converging on conclusion C1. */
  function concludedGraph(): HypothesisGraph {
    const g = convergingGraph();
    return graph(
      [...Object.values(g.nodes), node('C1', 'conclusion')],
      [...Object.values(g.edges), edge('H5', 'C1', 'concludes'), edge('H1', 'C1', 'concludes')],
    );
  }

  it('registers the kind and relation, and keeps concludes non-evidential', () => {
    expect(NODE_KINDS).toEqual(['objective', 'symptom', 'hypothesis', 'evidence', 'conclusion', 'decision', 'next_action']);
    expect(EDGE_RELATIONS).toEqual(['suggests', 'derives', 'supports', 'refutes', 'concludes', 'informs', 'proposes']);
    expect(isEvidentialRelation('concludes')).toBe(false);
    expect(isConclusion(node('C1', 'conclusion'))).toBe(true);
    expect(isConclusion(node('H1', 'hypothesis'))).toBe(false);
  });

  it('accepts a conclusion with only base fields', () => {
    const c1: GraphNode = {
      ...node('C1', 'conclusion'),
      summary: 'Root cause H5',
      detail: '**Fix**',
      references: [{ title: 'Docs', url: 'https://example.com/docs' }],
    };
    expect(validateNode(c1)).toEqual([]);
    expect(() => assertValidNodeAddition(graph([]), c1)).not.toThrow();
  });

  it('accepts positive, negative or omitted polarity and rejects anything else', () => {
    expect(CONCLUSION_POLARITIES).toEqual(['positive', 'negative']);
    const base = node('C1', 'conclusion');
    expect(validateNode(base)).toEqual([]);
    expect(validateNode({ ...base, polarity: 'positive' } as GraphNode)).toEqual([]);
    expect(validateNode({ ...base, polarity: 'negative' } as GraphNode)).toEqual([]);

    const bad = { ...base, polarity: 'bad' } as unknown as GraphNode;
    const [error] = validateNode(bad);
    expect(error).toBeInstanceOf(DagValidationError);
    expect(error?.code).toBe('INVALID_PATCH');
    expect(error?.details).toMatchObject({ nodeId: 'C1', value: 'bad' });
    expect(() => assertValidNodeAddition(graph([]), bad)).toThrow(/polarity/);
  });

  it('flags only conclusions marked negative as negative conclusions', () => {
    const base = node('C1', 'conclusion');
    expect(isNegativeConclusion({ ...base, polarity: 'negative' } as GraphNode)).toBe(true);
    expect(isNegativeConclusion({ ...base, polarity: 'positive' } as GraphNode)).toBe(false);
    expect(isNegativeConclusion(base)).toBe(false);
    expect(isNegativeConclusion({ ...node('H1', 'hypothesis'), polarity: 'negative' } as unknown as GraphNode)).toBe(false);
    expect(isNegativeConclusion(undefined)).toBe(false);
  });

  it('accepts boolean or omitted risk on hypotheses and rejects anything else', () => {
    const base = node('H1', 'hypothesis');
    expect(validateNode(base)).toEqual([]);
    expect(validateNode({ ...base, risk: true } as GraphNode)).toEqual([]);
    expect(validateNode({ ...base, risk: false } as GraphNode)).toEqual([]);

    for (const value of ['yes', 1, null]) {
      const bad = { ...base, risk: value } as unknown as GraphNode;
      const [error] = validateNode(bad);
      expect(error).toBeInstanceOf(DagValidationError);
      expect(error?.code).toBe('INVALID_PATCH');
      expect(error?.details).toMatchObject({ nodeId: 'H1', value });
      expect(() => assertValidNodeAddition(graph([]), bad)).toThrow(/risk must be a boolean/);
    }
  });

  it('flags only risk hypotheses as risks, and only validated ones as validated risks', () => {
    const base = node('H1', 'hypothesis') as Extract<GraphNode, { kind: 'hypothesis' }>;
    const risk = { ...base, risk: true };
    expect(isRiskHypothesis(risk)).toBe(true);
    expect(isRiskHypothesis({ ...base, risk: false })).toBe(false);
    expect(isRiskHypothesis(base)).toBe(false);
    expect(isRiskHypothesis({ ...node('C1', 'conclusion'), risk: true } as unknown as GraphNode)).toBe(false);
    expect(isRiskHypothesis(undefined)).toBe(false);

    expect(isValidatedRisk({ ...risk, status: 'validated' })).toBe(true);
    for (const status of ['pending', 'investigating', 'invalidated', 'inconclusive'] as const) {
      expect(isValidatedRisk({ ...risk, status }), status).toBe(false);
    }
    expect(isValidatedRisk({ ...base, status: 'validated' })).toBe(false);
    expect(isValidatedRisk(undefined)).toBe(false);
  });

  it('lets several hypotheses converge on one conclusion and allows several conclusions', () => {
    const g = concludedGraph();
    expect(validateGraph(g)).toEqual({ valid: true, errors: [] });
    const withC2 = graph([...Object.values(g.nodes), node('C2', 'conclusion')], Object.values(g.edges));
    expect(validateEdgeAddition(withC2, edge('H3', 'C2', 'concludes'))).toEqual([]);
  });

  it('only allows hypothesis -> conclusion for concludes', () => {
    const g = graph([...Object.values(concludedGraph().nodes), node('C2', 'conclusion')]);
    for (const [source, target] of [
      ['S1', 'C1'],
      ['E1', 'C1'],
      ['C2', 'C1'],
      ['H1', 'H2'],
      ['C1', 'H1'],
    ] as const) {
      expect(validateEdgeAddition(g, edge(source, target, 'concludes')).map((e) => e.code), `${source} -> ${target}`).toEqual([
        'INVALID_EDGE_ENDPOINTS',
      ]);
    }
    for (const relation of ['suggests', 'derives', 'supports', 'refutes', 'proposes'] as const) {
      expect(validateEdgeAddition(g, edge('H1', 'C1', relation)).map((e) => e.code), relation).toContain('INVALID_EDGE_ENDPOINTS');
    }
  });

  it('rejects a duplicate concludes edge', () => {
    const errors = validateEdgeAddition(concludedGraph(), edge('H5', 'C1', 'concludes', 'again'));
    expect(errors.map((e) => e.code)).toEqual(['DUPLICATE_EDGE']);
  });
});

describe('next action nodes and proposes edges', () => {
  /** C1 (concluded by H5 and H1) proposes A1. */
  function proposedGraph(): HypothesisGraph {
    const g = convergingGraph();
    return graph(
      [...Object.values(g.nodes), node('C1', 'conclusion'), node('A1', 'next_action'), node('A2', 'next_action')],
      [...Object.values(g.edges), edge('H5', 'C1', 'concludes'), edge('C1', 'A1', 'proposes')],
    );
  }

  it('registers the kind, keeps proposes non-evidential and exposes the type guard', () => {
    expect(isEvidentialRelation('proposes')).toBe(false);
    expect(isNextAction(node('A1', 'next_action'))).toBe(true);
    expect(isNextAction(node('C1', 'conclusion'))).toBe(false);
    expect(EDGE_ENDPOINT_RULES.proposes).toEqual({ source: ['conclusion', 'decision', 'hypothesis'], target: ['next_action'] });
    expect(EDGE_ENDPOINT_RULES.supports).toEqual({ source: ['evidence'], target: ['hypothesis', 'next_action'] });
    expect(EDGE_ENDPOINT_RULES.refutes).toEqual({ source: ['evidence'], target: ['hypothesis', 'next_action'] });
    for (const relation of EDGE_RELATIONS) {
      expect(EDGE_ENDPOINT_RULES[relation].source.length).toBeGreaterThan(0);
      expect(EDGE_ENDPOINT_RULES[relation].target.length).toBeGreaterThan(0);
    }
  });

  it('accepts a next action with base fields and valid execution statuses, rejecting unknown statuses', () => {
    const a1 = {
      ...node('A1', 'next_action'),
      summary: 'Ship the fix (C1)',
      detail: '1. Move retry',
      references: [{ title: 'Docs', url: 'https://example.com/docs' }],
    } as const;
    expect(validateNode(a1)).toEqual([]);
    expect(() => assertValidNodeAddition(graph([]), a1)).not.toThrow();

    for (const status of ['pending', 'in_progress', 'finished', 'obsolete'] as const) {
      expect(validateNode({ ...a1, status } as GraphNode)).toEqual([]);
    }
    const invalid = validateNode({ ...a1, status: 'done' } as unknown as GraphNode);
    expect(invalid.map((e) => e.code)).toEqual(['INVALID_STATUS']);
  });

  it('accepts evidence supporting or refuting a next action', () => {
    const g = proposedGraph();
    expect(validateEdgeAddition(g, edge('E1', 'A1', 'supports'))).toEqual([]);
    expect(validateEdgeAddition(g, edge('E1', 'A1', 'refutes'))).toEqual([]);
    const withProof = graph(Object.values(g.nodes), [...Object.values(g.edges), edge('E1', 'A1', 'supports')]);
    expect(validateGraph(withProof)).toEqual({ valid: true, errors: [] });
  });

  it('accepts conclusion -> next_action and hypothesis -> next_action, many-to-many', () => {
    const g = proposedGraph();
    expect(validateGraph(g)).toEqual({ valid: true, errors: [] });
    // Several proposers converge on one action...
    expect(validateEdgeAddition(g, edge('H1', 'A1', 'proposes'))).toEqual([]);
    // ...and one proposer may propose several actions.
    expect(validateEdgeAddition(g, edge('C1', 'A2', 'proposes'))).toEqual([]);
    expect(validateEdgeAddition(g, edge('H3', 'A2', 'proposes'))).toEqual([]);
    const both = graph(Object.values(g.nodes), [
      ...Object.values(g.edges),
      edge('H1', 'A1', 'proposes'),
      edge('C1', 'A2', 'proposes'),
    ]);
    expect(validateGraph(both).valid).toBe(true);
  });

  it('rejects every other endpoint pair for proposes, and proposes-only targets for other relations', () => {
    const g = proposedGraph();
    for (const [source, target] of [
      ['S1', 'A2'],
      ['E1', 'A2'],
      ['A1', 'A2'],
      ['H1', 'C1'],
    ] as const) {
      expect(validateEdgeAddition(g, edge(source, target, 'proposes')).map((e) => e.code), `${source} -> ${target}`).toEqual([
        'INVALID_EDGE_ENDPOINTS',
      ]);
    }
    // Backwards pairs also close a cycle (C1 -> A1, H1 -> H5 -> C1), so both problems are reported.
    for (const [source, target] of [
      ['A1', 'C1'],
      ['C1', 'H1'],
    ] as const) {
      expect(validateEdgeAddition(g, edge(source, target, 'proposes')).map((e) => e.code)).toEqual(['INVALID_EDGE_ENDPOINTS', 'CYCLE_DETECTED']);
    }
    for (const relation of ['suggests', 'derives', 'supports', 'refutes', 'concludes'] as const) {
      expect(validateEdgeAddition(g, edge('H1', 'A2', relation)).map((e) => e.code), relation).toContain('INVALID_EDGE_ENDPOINTS');
    }
    const [error] = validateEdgeAddition(g, edge('S1', 'A2', 'proposes'));
    expect(error?.message).toContain('conclusion | decision | hypothesis -> next_action');
  });

  it('rejects a duplicate proposes edge', () => {
    const errors = validateEdgeAddition(proposedGraph(), edge('C1', 'A1', 'proposes', 'again'));
    expect(errors.map((e) => e.code)).toEqual(['DUPLICATE_EDGE']);
  });
});

describe('getDownstreamNodeIds', () => {
  /** S1 -> H1 -> H2 -> C1 -> A1, H1 -> C1, E1 supports H1, E2 refutes H2. */
  const chain = () =>
    graph(
      [
        node('S1', 'symptom'),
        node('H1', 'hypothesis'),
        node('H2', 'hypothesis'),
        node('C1', 'conclusion'),
        node('A1', 'next_action'),
        node('E1', 'evidence'),
        node('E2', 'evidence'),
      ],
      [
        edge('S1', 'H1', 'suggests'),
        edge('H1', 'H2', 'derives'),
        edge('H2', 'C1', 'concludes'),
        edge('H1', 'C1', 'concludes'),
        edge('C1', 'A1', 'proposes'),
        edge('E1', 'H1', 'supports'),
        edge('E2', 'H2', 'refutes'),
      ],
    );

  it('follows stored edges of every relation in BFS order, excluding the start', () => {
    expect(getDownstreamNodeIds(chain(), ['S1'])).toEqual(['H1', 'H2', 'C1', 'A1']);
    expect(getDownstreamNodeIds(chain(), ['H1'])).toEqual(['H2', 'C1', 'A1']);
    expect(getDownstreamNodeIds(chain(), ['H2'])).toEqual(['C1', 'A1']);
    expect(getDownstreamNodeIds(chain(), ['A1'])).toEqual([]);
  });

  it('treats evidence as upstream of the hypothesis it evaluates', () => {
    expect(getDownstreamNodeIds(chain(), ['E1'])).toEqual(['H1', 'H2', 'C1', 'A1']);
    expect(getDownstreamNodeIds(chain(), ['E2'])).toEqual(['H2', 'C1', 'A1']);
  });

  it('visits a diamond convergence once and never returns start ids', () => {
    const diamond = graph(
      [node('H1', 'hypothesis'), node('H2', 'hypothesis'), node('H3', 'hypothesis'), node('H4', 'hypothesis')],
      [edge('H1', 'H2', 'derives'), edge('H1', 'H3', 'derives'), edge('H2', 'H4', 'derives'), edge('H3', 'H4', 'derives')],
    );
    expect(getDownstreamNodeIds(diamond, ['H1'])).toEqual(['H2', 'H3', 'H4']);
    expect(getDownstreamNodeIds(diamond, ['H2', 'H3'])).toEqual(['H4']);
    expect(getDownstreamNodeIds(diamond, ['H1', 'H3'])).toEqual(['H2', 'H4']);
  });

  it('returns nothing for unknown ids', () => {
    expect(getDownstreamNodeIds(chain(), ['X9'])).toEqual([]);
  });
});

describe('stale validation', () => {
  const stale = { fromNodeIds: ['H1'], reason: 'node_updated', markedAt: T } as const;

  it('accepts a well-formed stale flag and its absence', () => {
    expect(validateStale(undefined)).toBeNull();
    expect(validateStale(stale, 'H2')).toBeNull();
    expect(validateNode({ ...node('H2', 'hypothesis'), stale })).toEqual([]);
  });

  it.each([
    ['a non-object', 'yes'],
    ['empty fromNodeIds', { ...stale, fromNodeIds: [] }],
    ['non-string fromNodeIds', { ...stale, fromNodeIds: [1] }],
    ['an unknown reason', { ...stale, reason: 'gut_feeling' }],
    ['a missing markedAt', { fromNodeIds: ['H1'], reason: 'node_updated' }],
  ])('rejects %s', (_label, value) => {
    expect(validateStale(value, 'H2')?.code).toBe('INVALID_STALE');
    expect(validateNode({ ...node('H2', 'hypothesis'), stale: value } as unknown as GraphNode)[0]?.code).toBe('INVALID_STALE');
  });
});

describe('validateAwaitingHuman', () => {
  const awaiting = (response: object) => ({
    ask: 'Which apply?',
    options: ['A', 'B', 'C'],
    requestedAt: T,
    response: { outcome: 'respond', respondedAt: T, ...response },
  });

  it('accepts one pick as option and several as options, and nothing else', () => {
    expect(validateAwaitingHuman(awaiting({ option: 'A' }))).toBeNull();
    expect(validateAwaitingHuman(awaiting({ options: ['A', 'C'] }))).toBeNull();
    for (const bad of [{ options: ['A'] }, { options: ['A', 'A'] }, { options: ['A', 'Z'] }, { option: 'B', options: ['A', 'C'] }, { options: 'A' }]) {
      expect(validateAwaitingHuman(awaiting(bad)), JSON.stringify(bad)).not.toBeNull();
    }
  });
});

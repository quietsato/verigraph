import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../../data/sampleGraph';
import {
  CycleDetectedError,
  DagValidationError,
  assertValidEdgeAddition,
  findCycle,
  validateEdgeAddition,
  validateGraph,
  wouldCreateCycle,
} from '../dagValidator';
import type { EdgeRelation, GraphEdge, GraphNode, HypothesisGraph, NodeKind } from '../types';

const T = '2026-11-30T09:00:00.000Z';

function node(id: string, kind: NodeKind, confidence = 50): GraphNode {
  const base = { id, title: id, createdAt: T, updatedAt: T };
  if (kind === 'hypothesis') return { ...base, kind, status: 'pending', confidence };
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

  it('reports dangling references, duplicate semantic edges, bad endpoints and bad confidence', () => {
    const g = graph(
      [node('S1', 'symptom'), node('H1', 'hypothesis', 140), node('E1', 'evidence')],
      [
        edge('S1', 'H1', 'suggests', 'a'),
        edge('S1', 'H1', 'suggests', 'b'),
        edge('E1', 'H404', 'supports'),
        edge('E1', 'S1', 'supports'),
      ],
    );
    expect(codes(validateGraph(g).errors).sort()).toEqual(
      ['CONFIDENCE_OUT_OF_RANGE', 'DANGLING_REFERENCE', 'DUPLICATE_EDGE', 'INVALID_EDGE_ENDPOINTS'].sort(),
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

describe('confidence bounds', () => {
  it.each([-1, 100.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects %s', (confidence) => {
    const { errors } = validateGraph(graph([node('H1', 'hypothesis', confidence)]));
    expect(codes(errors)).toEqual(['CONFIDENCE_OUT_OF_RANGE']);
  });

  it.each([0, 100, 42.5])('accepts %s', (confidence) => {
    expect(validateGraph(graph([node('H1', 'hypothesis', confidence)])).valid).toBe(true);
  });
});

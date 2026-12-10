import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../data/sampleGraph.ts';
import type { HypothesisGraph } from '../domain/types.ts';
import { partitionEvidence } from './evidence.ts';
import { applyFilter, collectSessionActors, computeEvidenceCounts, countHypothesisEvidence, createDefaultFilter } from './filter.ts';

const nodes = Object.values(sampleGraph.nodes);
const edges = Object.values(sampleGraph.edges);

describe('partitionEvidence', () => {
  it('folds linked evidence into hypothesis cards and keeps only forward edges', () => {
    const { nodes: cards, edges: flow, attachments, hostsByEvidence } = partitionEvidence(nodes, edges);
    expect(cards.some((n) => n.id === 'E1')).toBe(false);
    expect(flow.every((e) => e.relation !== 'supports' && e.relation !== 'refutes')).toBe(true);
    expect(hostsByEvidence.E1?.sort()).toEqual(['H1', 'H2']);

    const h1 = attachments.H1!;
    expect(h1.map((a) => a.evidence.id)).toContain('E1');
    expect(h1.find((a) => a.evidence.id === 'E1')).toMatchObject({ relation: 'supports', hostCount: 2 });
    expect(attachments.H2!.find((a) => a.evidence.id === 'E1')?.relation).toBe('refutes');
    // Supports rows come before refutes rows.
    const relations = attachments.H2!.map((a) => a.relation);
    expect([...relations].sort((a, b) => (a === b ? 0 : a === 'supports' ? -1 : 1))).toEqual(relations);
  });

  it('only attaches evidence that is visible under the filter', () => {
    const filter = createDefaultFilter();
    filter.kinds.evidence = false;
    const visible = applyFilter(sampleGraph, filter);
    const { attachments, nodes: cards } = partitionEvidence(visible.nodes, visible.edges);
    expect(Object.keys(attachments)).toHaveLength(0);
    expect(cards).toHaveLength(visible.nodes.length);
  });

  it('folds execution evidence into next_action cards as attached rows', () => {
    const TS = '2026-12-01T00:00:00Z';
    const nextAction = { id: 'A1', kind: 'next_action' as const, title: 'Ship PR', status: 'finished' as const, createdAt: TS, updatedAt: TS };
    const proof = { id: 'E9', kind: 'evidence' as const, title: 'PR #64 merged and verified', createdAt: TS, updatedAt: TS };
    const link = { id: 'E9-supports-A1', source: 'E9', target: 'A1', relation: 'supports' as const, createdAt: TS };
    const { nodes: cards, edges: flow, attachments, hostsByEvidence } = partitionEvidence([nextAction, proof], [link]);
    expect(cards.map((n) => n.id)).toEqual(['A1']);
    expect(flow).toEqual([]);
    expect(hostsByEvidence.E9).toEqual(['A1']);
    expect(attachments.A1).toEqual([
      expect.objectContaining({ evidence: proof, relation: 'supports', edgeId: 'E9-supports-A1', hostCount: 1 }),
    ]);
  });
});

describe('evidence counts', () => {
  it('counts supports and refutes edges targeting a hypothesis', () => {
    expect(countHypothesisEvidence(sampleGraph, 'H1')).toEqual({ supports: 2, refutes: 0 });
    expect(countHypothesisEvidence(sampleGraph, 'H2')).toEqual({ supports: 0, refutes: 2 });
    expect(countHypothesisEvidence(sampleGraph, 'missing')).toEqual({ supports: 0, refutes: 0 });
    expect(computeEvidenceCounts(sampleGraph).H4).toEqual({ supports: 1, refutes: 0 });
  });

  it('leaves retracted evidence out of the counts but keeps it attached', () => {
    const e1 = sampleGraph.nodes.E1!;
    const graph: HypothesisGraph = { ...sampleGraph, nodes: { ...sampleGraph.nodes, E1: { ...e1, kind: 'evidence', retracted: true } as typeof e1 } };
    expect(countHypothesisEvidence(graph, 'H1')).toEqual({ supports: 1, refutes: 0 });
    expect(countHypothesisEvidence(graph, 'H2')).toEqual({ supports: 0, refutes: 1 });
    const { attachments } = partitionEvidence(Object.values(graph.nodes), Object.values(graph.edges));
    expect(attachments.H1!.find((a) => a.evidence.id === 'E1')?.evidence.retracted).toBe(true);
  });
});

describe('session filter', () => {
  const TS = '2026-01-01T00:00:00Z';
  const graph: HypothesisGraph = {
    version: 3,
    edges: {},
    nodes: {
      S1: { id: 'S1', kind: 'symptom', title: 's', createdAt: TS, updatedAt: TS, createdBy: { sessionId: 'a', label: 'claude-db' } },
      H1: {
        id: 'H1',
        kind: 'hypothesis',
        title: 'h',
        status: 'pending',
        createdAt: TS,
        updatedAt: '2026-01-01T00:01:00Z',
        createdBy: { sessionId: 'a' },
        updatedBy: { sessionId: 'b', label: 'agy-app' },
      },
      E1: { id: 'E1', kind: 'evidence', title: 'e', createdAt: TS, updatedAt: TS },
    },
  };

  it('lists distinct contributing sessions', () => {
    expect(collectSessionActors(graph)).toEqual([
      { sessionId: 'a', label: 'claude-db' },
      { sessionId: 'b', label: 'agy-app' },
    ]);
    expect(collectSessionActors(sampleGraph)).toEqual([]);
  });

  it('keeps nodes created or last updated by the session', () => {
    const filter = { ...createDefaultFilter(), sessionId: 'b' };
    expect(applyFilter(graph, filter).nodes.map((n) => n.id)).toEqual(['H1']);
    filter.sessionId = 'a';
    expect(applyFilter(graph, filter).nodes.map((n) => n.id).sort()).toEqual(['H1', 'S1']);
  });
});

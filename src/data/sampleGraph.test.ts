import { describe, expect, it } from 'vitest';
import { validateGraph } from '../domain/dagValidator.ts';
import { HYPOTHESIS_STATUSES } from '../domain/types.ts';
import { sampleGraph } from './sampleGraph.ts';

const nodes = Object.values(sampleGraph.nodes);
const edges = Object.values(sampleGraph.edges);

describe('sampleGraph', () => {
  it('has edges whose endpoints all exist', () => {
    for (const e of edges) {
      expect(sampleGraph.nodes[e.source], `${e.id} source`).toBeDefined();
      expect(sampleGraph.nodes[e.target], `${e.id} target`).toBeDefined();
    }
  });

  it('covers every hypothesis status', () => {
    const statuses = new Set(nodes.flatMap((n) => (n.kind === 'hypothesis' ? [n.status] : [])));
    expect([...statuses].sort()).toEqual([...HYPOTHESIS_STATUSES].sort());
  });

  it('is a DAG rather than a tree (some node has multiple parents)', () => {
    const inDegree = new Map<string, number>();
    for (const e of edges) inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
    expect([...inDegree.values()].some((d) => d > 1)).toBe(true);

    // Kahn's algorithm: every node must be consumed when there is no cycle.
    const remaining = new Map(nodes.map((n) => [n.id, inDegree.get(n.id) ?? 0]));
    const queue = [...remaining].filter(([, d]) => d === 0).map(([id]) => id);
    let visited = 0;
    while (queue.length > 0) {
      const id = queue.shift()!;
      visited += 1;
      for (const e of edges.filter((x) => x.source === id)) {
        const d = remaining.get(e.target)! - 1;
        remaining.set(e.target, d);
        if (d === 0) queue.push(e.target);
      }
    }
    expect(visited).toBe(nodes.length);
  });

  it('has an evidence node that supports one hypothesis and refutes another', () => {
    const found = nodes.some((n) => {
      if (n.kind !== 'evidence') return false;
      const out = edges.filter((e) => e.source === n.id);
      return out.some((e) => e.relation === 'supports') && out.some((e) => e.relation === 'refutes');
    });
    expect(found).toBe(true);
  });
});

describe('sampleGraph conclusion', () => {
  it('ends in conclusion C1 that H5 and H1 converge on', () => {
    expect(sampleGraph.nodes.C1).toMatchObject({ kind: 'conclusion', title: 'Move payment capture retry outside DB transaction' });
    const concludes = edges.filter((e) => e.relation === 'concludes');
    expect(concludes.map((e) => `${e.source}->${e.target}:${e.label}`)).toEqual(['H5->C1:root cause', 'H1->C1:mechanism']);
    // Only the next action flows out of the conclusion.
    expect(edges.filter((e) => e.source === 'C1').map((e) => `${e.relation}:${e.target}`)).toEqual(['proposes:A1']);
  });

  it('passes whole-graph validation', () => {
    expect(validateGraph(sampleGraph)).toEqual({ valid: true, errors: [] });
  });
});

describe('sampleGraph next action', () => {
  it('ends in next action A1 that C1 proposes, matching the streamed demo', () => {
    expect(sampleGraph.nodes.A1).toMatchObject({
      kind: 'next_action',
      title: 'Ship fix PR: decouple capture retry and lower HikariCP timeout',
    });
    expect(sampleGraph.nodes.A1?.detail).toMatch(/\*\*Implementation\*\*[\s\S]*\*\*Rollout verification\*\*/);
    const proposes = edges.filter((e) => e.relation === 'proposes');
    expect(proposes.map((e) => `${e.source}->${e.target}:${e.label}`)).toEqual(['C1->A1:fix PR']);
    expect(edges.filter((e) => e.source === 'A1')).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { HYPOTHESIS_STATUSES } from '../domain/types';
import { sampleGraph } from './sampleGraph';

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

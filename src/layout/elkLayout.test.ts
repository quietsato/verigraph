import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../data/sampleGraph';
import type { GraphNode } from '../domain/types';
import { partitionEvidence } from '../graph/evidence';
import { computeElkLayout, hypothesisHeight, nodeSize, NODE_SIZE, type NodeSize, type Point } from './elkLayout';

const nodes = Object.values(sampleGraph.nodes);
const edges = Object.values(sampleGraph.edges);

function expectNoOverlaps(list: readonly GraphNode[], positions: Record<string, Point>, sizes?: Record<string, NodeSize>) {
  const boxes = list.map((n) => ({ ...positions[n.id]!, ...nodeSize(n, sizes) }));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(overlap).toBe(false);
    }
  }
}

describe('computeElkLayout', () => {
  it('positions every node without overlaps', async () => {
    const { positions } = await computeElkLayout(nodes, edges, 'RIGHT');
    expect(Object.keys(positions).sort()).toEqual(nodes.map((n) => n.id).sort());
    expectNoOverlaps(nodes, positions);
  });

  it('flows symptoms -> hypotheses -> evidence along the layout axis', async () => {
    for (const direction of ['RIGHT', 'DOWN'] as const) {
      const { positions } = await computeElkLayout(nodes, edges, direction);
      const axis = (id: string) => (direction === 'RIGHT' ? positions[id]!.x : positions[id]!.y);
      expect(axis('S1')).toBeLessThan(axis('H1'));
      expect(axis('H1')).toBeLessThan(axis('E1'));
      expect(axis('H1')).toBeLessThan(axis('H5'));
    }
  });

  it('lays out taller hypothesis cards with attached evidence without overlaps', async () => {
    const partition = partitionEvidence(nodes, edges);
    const sizes: Record<string, NodeSize> = {};
    for (const [id, rows] of Object.entries(partition.attachments)) {
      sizes[id] = { width: NODE_SIZE.hypothesis.width, height: hypothesisHeight(rows.length) };
    }
    expect(sizes.H1!.height).toBeGreaterThan(NODE_SIZE.hypothesis.height);

    for (const direction of ['RIGHT', 'DOWN'] as const) {
      const { positions } = await computeElkLayout(partition.nodes, partition.edges, direction, sizes);
      expect(Object.keys(positions).sort()).toEqual(partition.nodes.map((n) => n.id).sort());
      expectNoOverlaps(partition.nodes, positions, sizes);
      const axis = (id: string) => (direction === 'RIGHT' ? positions[id]!.x : positions[id]!.y);
      expect(axis('S1')).toBeLessThan(axis('H1'));
      expect(axis('H1')).toBeLessThan(axis('H5'));
    }
  });
});

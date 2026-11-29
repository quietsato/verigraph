import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../data/sampleGraph';
import { computeElkLayout, NODE_SIZE } from './elkLayout';

const nodes = Object.values(sampleGraph.nodes);
const edges = Object.values(sampleGraph.edges);

describe('computeElkLayout', () => {
  it('positions every node without overlaps', async () => {
    const { positions } = await computeElkLayout(nodes, edges, 'RIGHT');
    expect(Object.keys(positions).sort()).toEqual(nodes.map((n) => n.id).sort());

    const boxes = nodes.map((n) => ({ ...positions[n.id]!, ...NODE_SIZE[n.kind] }));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        expect(overlap).toBe(false);
      }
    }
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
});

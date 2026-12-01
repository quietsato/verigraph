import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../data/sampleGraph';
import type { GraphEdge, GraphNode } from '../domain/types';
import { partitionEvidence } from '../graph/evidence';
import { flowEndpoints } from '../graph/direction';
import {
  MAX_NODES_PER_TRACK,
  SUMMARY_PREVIEW_HEIGHT,
  computeElkLayout,
  estimateEvidenceRowHeight,
  estimateNodeSize,
  hypothesisHeight,
  nodeSize,
  NODE_SIZE,
  type NodeSize,
  type Point,
} from './elkLayout';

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

describe('conclusion layout', () => {
  it('places conclusions downstream of the hypotheses that conclude them', async () => {
    const partition = partitionEvidence(nodes, edges);
    for (const direction of ['RIGHT', 'DOWN'] as const) {
      const { positions } = await computeElkLayout(partition.nodes, partition.edges, direction);
      const axis = (id: string) => (direction === 'RIGHT' ? positions[id]!.x : positions[id]!.y);
      expect(axis('H5')).toBeLessThan(axis('C1'));
      expect(axis('H1')).toBeLessThan(axis('C1'));
    }
  });

  it('draws concludes in stored direction', () => {
    const concludes = edges.find((e) => e.relation === 'concludes')!;
    expect(flowEndpoints(concludes)).toEqual({ from: concludes.source, to: concludes.target, reversed: false });
  });

  it('makes room for the summary excerpt on conclusion cards', () => {
    const c1 = sampleGraph.nodes.C1!;
    expect(estimateNodeSize(c1)).toEqual({
      width: NODE_SIZE.conclusion.width,
      height: NODE_SIZE.conclusion.height + SUMMARY_PREVIEW_HEIGHT,
    });
    const { summary: _summary, ...bare } = c1;
    expect(estimateNodeSize(bare as GraphNode).height).toBe(NODE_SIZE.conclusion.height);
  });
});

describe('next action layout', () => {
  it('places next actions downstream of the conclusion that proposes them', async () => {
    const partition = partitionEvidence(nodes, edges);
    for (const direction of ['RIGHT', 'DOWN'] as const) {
      const { positions } = await computeElkLayout(partition.nodes, partition.edges, direction);
      const axis = (id: string) => (direction === 'RIGHT' ? positions[id]!.x : positions[id]!.y);
      expect(axis('C1')).toBeLessThan(axis('A1'));
    }
  });

  it('draws proposes in stored direction', () => {
    const proposes = edges.find((e) => e.relation === 'proposes')!;
    expect(flowEndpoints(proposes)).toEqual({ from: proposes.source, to: proposes.target, reversed: false });
  });

  it('sizes next action cards like conclusion cards, including the summary excerpt', () => {
    const a1 = sampleGraph.nodes.A1!;
    expect(NODE_SIZE.next_action).toEqual(NODE_SIZE.conclusion);
    const short = { ...a1, title: 'Ship fix PR' };
    expect(estimateNodeSize(short)).toEqual({
      width: NODE_SIZE.next_action.width,
      height: NODE_SIZE.next_action.height + SUMMARY_PREVIEW_HEIGHT,
    });
    const { summary: _summary, ...bare } = short;
    expect(estimateNodeSize(bare as GraphNode).height).toBe(NODE_SIZE.next_action.height);
    // A title long enough to wrap to a third line adds room on top of the excerpt.
    const long = {
      ...a1,
      title: 'Ship fix PR: decouple payment capture retry from OrderTransaction and lower HikariCP timeout with regression test',
    };
    expect(estimateNodeSize(long).height).toBeGreaterThan(estimateNodeSize(short).height);
  });
});

describe('wide fan-out layer wrapping', () => {
  const TS = '2026-12-01T00:00:00Z';
  const makeFanout = (count: number) => {
    const fanoutNodes: GraphNode[] = [
      { id: 'S1', kind: 'symptom', title: 'High latency across checkout', createdAt: TS, updatedAt: TS },
      ...Array.from({ length: count }, (_, i): GraphNode => ({
        id: `H${i + 1}`,
        kind: 'hypothesis',
        title: `Candidate cause #${i + 1} with longer title text`,
        status: i === 0 ? 'validated' : 'investigating',
        confidence: 50,
        createdAt: TS,
        updatedAt: TS,
      })),
      { id: 'C1', kind: 'conclusion', title: 'Confirmed root cause', createdAt: TS, updatedAt: TS },
    ];
    const fanoutEdges: GraphEdge[] = [
      ...Array.from({ length: count }, (_, i): GraphEdge => ({
        id: `S1-suggests-H${i + 1}`,
        source: 'S1',
        target: `H${i + 1}`,
        relation: 'suggests',
        createdAt: TS,
      })),
      ...Array.from({ length: count }, (_, i): GraphEdge => ({
        id: `H${i + 1}-concludes-C1`,
        source: `H${i + 1}`,
        target: 'C1',
        relation: 'concludes',
        createdAt: TS,
      })),
    ];
    return { fanoutNodes, fanoutEdges };
  };

  it('keeps moderate LR fan-outs (6 siblings) on a single clean column so edges never pierce cards', async () => {
    const { fanoutNodes, fanoutEdges } = makeFanout(6);
    const { positions } = await computeElkLayout(fanoutNodes, fanoutEdges, 'RIGHT');
    expectNoOverlaps(fanoutNodes, positions);

    const distinctColumns = new Set(Array.from({ length: 6 }, (_, i) => positions[`H${i + 1}`]!.x));
    expect(distinctColumns.size).toBe(1);
    for (let i = 1; i <= 6; i++) {
      expect(positions.S1!.x).toBeLessThan(positions[`H${i}`]!.x);
      expect(positions[`H${i}`]!.x).toBeLessThan(positions.C1!.x);
    }
  });

  it('wraps very wide sibling layers into multiple sub-tracks without overlaps while preserving flow order', async () => {
    const count = 10;
    const { fanoutNodes, fanoutEdges } = makeFanout(count);
    for (const direction of ['RIGHT', 'DOWN'] as const) {
      const { positions } = await computeElkLayout(fanoutNodes, fanoutEdges, direction);
      expectNoOverlaps(fanoutNodes, positions);

      const primary = (id: string) => (direction === 'RIGHT' ? positions[id]!.x : positions[id]!.y);
      const distinctTracks = new Set(Array.from({ length: count }, (_, i) => primary(`H${i + 1}`)));
      expect(distinctTracks.size).toBe(Math.ceil(count / MAX_NODES_PER_TRACK[direction]));
      expect(distinctTracks.size).toBeGreaterThan(1);

      for (let i = 1; i <= count; i++) {
        expect(primary('S1')).toBeLessThan(primary(`H${i}`));
        expect(primary(`H${i}`)).toBeLessThan(primary('C1'));
      }
    }
  });
});

describe('stale card layout', () => {
  const stale = { fromNodeIds: ['H1'], reason: 'node_updated', markedAt: '2026-11-30T09:00:00.000Z' } as const;

  it('keeps card dimensions unchanged because the Outdated pill lives inside the header', () => {
    for (const node of nodes) {
      const fresh = estimateNodeSize(node);
      expect(estimateNodeSize({ ...node, stale })).toEqual(fresh);
    }
  });

  it('keeps stale cards from overlapping their neighbours', async () => {
    const staleNodes = nodes.map((n) => ({ ...n, stale }));
    const partition = partitionEvidence(staleNodes, edges);
    const sizes: Record<string, NodeSize> = {};
    for (const n of partition.nodes) sizes[n.id] = estimateNodeSize(n);
    for (const direction of ['RIGHT', 'DOWN'] as const) {
      const { positions } = await computeElkLayout(partition.nodes, partition.edges, direction, sizes);
      expectNoOverlaps(partition.nodes, positions, sizes);
    }
  });
});

describe('font scale', () => {
  const sizesAt = (fontScale: number) => {
    const partition = partitionEvidence(nodes, edges);
    const sizes: Record<string, NodeSize> = {};
    for (const n of partition.nodes) {
      const rows = (partition.attachments[n.id] ?? []).map((r) => ({ title: r.evidence.title, shared: r.hostCount > 1 }));
      sizes[n.id] = estimateNodeSize(n, rows, fontScale);
    }
    return { partition, sizes };
  };

  it('defaults to the 100% size', () => {
    for (const node of nodes) expect(estimateNodeSize(node, [], 1)).toEqual(estimateNodeSize(node));
  });

  it('grows every card wider and taller at 130%', () => {
    for (const node of nodes) {
      const base = estimateNodeSize(node);
      const large = estimateNodeSize(node, [], 1.3);
      expect(large.width).toBe(Math.round(NODE_SIZE[node.kind].width * 1.18));
      expect(large.width).toBeGreaterThan(base.width);
      expect(large.height).toBeGreaterThanOrEqual(Math.round(NODE_SIZE[node.kind].height * 1.3));
      expect(large.height).toBeGreaterThan(base.height);
    }
  });

  it('keeps the width at 100% below the default scale while text shrinks', () => {
    const node = nodes[0]!;
    const small = estimateNodeSize(node, [], 0.85);
    expect(small.width).toBe(NODE_SIZE[node.kind].width);
    expect(small.height).toBeLessThan(estimateNodeSize(node).height);
  });

  it('scales the summary excerpt height with the font scale', () => {
    const c1 = sampleGraph.nodes.C1!;
    const { summary: _s, ...bare } = c1;
    const diffBase = estimateNodeSize(c1, [], 1).height - estimateNodeSize(bare as GraphNode, [], 1).height;
    const diffLarge = estimateNodeSize(c1, [], 1.3).height - estimateNodeSize(bare as GraphNode, [], 1.3).height;
    expect(diffLarge).toBeGreaterThan(diffBase);
  });

  it('makes attached evidence rows taller with the text', () => {
    const title = 'p99 レイテンシの急上昇がデプロイ直後のコネクションプール枯渇と一致する';
    expect(estimateEvidenceRowHeight(title, false, 1.3)).toBeGreaterThan(estimateEvidenceRowHeight(title, false));
    expect(estimateEvidenceRowHeight(title, true, 1.3)).toBeGreaterThanOrEqual(estimateEvidenceRowHeight(title, false, 1.3));
  });

  it('falls back to 100% for unusable scales', () => {
    const node = nodes[0]!;
    expect(estimateNodeSize(node, [], Number.NaN)).toEqual(estimateNodeSize(node));
    expect(estimateNodeSize(node, [], 0)).toEqual(estimateNodeSize(node));
  });

  it('lays out 130% cards without overlaps in both directions', async () => {
    const { partition, sizes } = sizesAt(1.3);
    for (const direction of ['RIGHT', 'DOWN'] as const) {
      const { positions } = await computeElkLayout(partition.nodes, partition.edges, direction, sizes);
      expectNoOverlaps(partition.nodes, positions, sizes);
    }
  });

  it('lays out expanded evidence at 140% without overlaps', async () => {
    const sizes: Record<string, NodeSize> = {};
    for (const n of nodes) sizes[n.id] = estimateNodeSize(n, [], 1.4);
    const { positions } = await computeElkLayout(nodes, edges, 'RIGHT', sizes);
    expectNoOverlaps(nodes, positions, sizes);
  });
});

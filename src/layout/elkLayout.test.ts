import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../data/sampleGraph';
import type { GraphEdge, GraphNode } from '../domain/types';
import { partitionEvidence } from '../graph/evidence';
import { flowEndpoints } from '../graph/direction';
import { applyFilter, computeTransitiveLayoutEdges, createDefaultFilter } from '../graph/filter';
import type { HypothesisGraph } from '../domain/types';
import {
  MAX_NODES_PER_TRACK,
  MIN_EDGE_VERTICAL_GAP,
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

  it('caps TB rows at 3 siblings while LR columns keep up to 9', () => {
    expect(MAX_NODES_PER_TRACK.DOWN).toBe(3);
    expect(MAX_NODES_PER_TRACK.RIGHT).toBe(9);
  });

  it('keeps 3 TB siblings on a single row', async () => {
    const { fanoutNodes, fanoutEdges } = makeFanout(3);
    const { positions } = await computeElkLayout(fanoutNodes, fanoutEdges, 'DOWN');
    expectNoOverlaps(fanoutNodes, positions);
    const rows = new Set(Array.from({ length: 3 }, (_, i) => positions[`H${i + 1}`]!.y));
    expect(rows.size).toBe(1);
  });

  it.each([4, 5, 6, 7, 10])('wraps %i TB siblings into rows of at most 3 without overlaps', async (count) => {
    const { fanoutNodes, fanoutEdges } = makeFanout(count);
    const { positions } = await computeElkLayout(fanoutNodes, fanoutEdges, 'DOWN');
    expectNoOverlaps(fanoutNodes, positions);

    const rows = new Map<number, number>();
    for (let i = 1; i <= count; i++) {
      const y = positions[`H${i}`]!.y;
      rows.set(y, (rows.get(y) ?? 0) + 1);
      expect(positions.S1!.y).toBeLessThan(y);
      expect(y).toBeLessThan(positions.C1!.y);
    }
    expect(rows.size).toBe(Math.ceil(count / 3));
    for (const perRow of rows.values()) expect(perRow).toBeLessThanOrEqual(3);
  });

  it.each([4, 6])('keeps %i LR siblings on a single column', async (count) => {
    const { fanoutNodes, fanoutEdges } = makeFanout(count);
    const { positions } = await computeElkLayout(fanoutNodes, fanoutEdges, 'RIGHT');
    expectNoOverlaps(fanoutNodes, positions);
    const columns = new Set(Array.from({ length: count }, (_, i) => positions[`H${i + 1}`]!.x));
    expect(columns.size).toBe(1);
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

describe('TB 3-card corridor', () => {
  const TS = '2026-12-01T00:00:00Z';
  const at = { createdAt: TS, updatedAt: TS };
  const hyp = (id: string, title: string, status: 'investigating' | 'validated' | 'invalidated' | 'inconclusive'): GraphNode => ({
    id,
    kind: 'hypothesis',
    title,
    status,
    confidence: 50,
    ...at,
  });
  const ev = (id: string, title: string): GraphNode => ({ id, kind: 'evidence', title, ...at });
  const con = (id: string, title: string): GraphNode => ({ id, kind: 'conclusion', title, summary: `${title} summary`, ...at });
  const act = (id: string, title: string): GraphNode => ({ id, kind: 'next_action', title, summary: `${title} summary`, ...at });

  /**
   * Two branches from one symptom with shared evidence, sub-hypothesis
   * derivations, two conclusions, and four next actions. Some layers are wide
   * enough to stretch ELK's canvas well beyond three cards.
   */
  const branchyNodes: GraphNode[] = [
    { id: 'S1', kind: 'symptom', title: 'Users want to sort and search by first registration date', ...at },
    hyp('H1', 'Target is the user overview list keyed by app UID', 'investigating'),
    hyp('H2', 'Target is the long-term measurement ID list', 'invalidated'),
    ev('E1', 'No Firestore collection readable by BI stores a registration timestamp'),
    ev('E2', 'Auth creation time is not reachable under the current permission design'),
    ev('E3', 'Usage stats only aggregate within the selected period'),
    ev('E4', 'The measurement list is paginated server-side by a Lambda'),
    ev('E5', 'Measurement subjects carry created_at'),
    ev('E6', 'The long-term ID list is sorted by ID only and has no date column'),
    ev('E7', 'The subject table has a long_term_id-created_at index'),
    hyp('H3', 'Plan A: show the date and sort within the current page only', 'inconclusive'),
    hyp('H4', 'Plan B: project first_registered_at into the catalog and index it', 'validated'),
    hyp('H5', 'Offset notation drift and midnight rounding break correctness', 'validated'),
    ev('E8', 'created_at offsets are inconsistent'),
    con('C1', 'Out of scope: measurement Lambda change on the infra side'),
    act('A1', 'Confirm the target screen and the definition with the user'),
    act('A2', 'Not needed: design catalog projection, GSI and API extension'),
    ev('E9', 'User answer: first registration means the Auth creation time'),
    ev('E10', 'Auth lives in a separate cloud project'),
    hyp('H6', 'Option 1: grant the BI service account read access to Auth', 'invalidated'),
    ev('E11', 'Sign-up writes user_profiles.registered_at'),
    hyp('H7', 'Option 2: BI projects user_profiles.registered_at', 'validated'),
    hyp('H8', 'Backfilling user_profiles documents changes app behaviour', 'inconclusive'),
    hyp('H9', 'Pre-created users will never get registered_at', 'validated'),
    ev('E12', 'user_profiles also holds birth date, height and weight'),
    con('C2', 'Feasible: BI projects user_profiles.registered_at'),
    act('A3', 'Done: registered_at column, sorting and date filter in BI'),
    act('A4', 'Not needed: backfill users without a record'),
  ];
  const branchyEdges: GraphEdge[] = (
    [
      ['S1', 'suggests', 'H1'],
      ['S1', 'suggests', 'H2'],
      ['E1', 'refutes', 'H1'],
      ['E2', 'refutes', 'H1'],
      ['E3', 'refutes', 'H1'],
      ['E4', 'supports', 'H2'],
      ['E5', 'supports', 'H2'],
      ['E6', 'supports', 'H2'],
      ['E7', 'supports', 'H2'],
      ['H2', 'derives', 'H3'],
      ['H2', 'derives', 'H4'],
      ['H4', 'derives', 'H5'],
      ['E8', 'supports', 'H5'],
      ['E7', 'supports', 'H4'],
      ['E6', 'refutes', 'H3'],
      ['H4', 'concludes', 'C1'],
      ['H5', 'concludes', 'C1'],
      ['C1', 'proposes', 'A1'],
      ['C1', 'proposes', 'A2'],
      ['E9', 'supports', 'H1'],
      ['E9', 'refutes', 'H2'],
      ['E10', 'supports', 'H1'],
      ['H1', 'derives', 'H6'],
      ['E2', 'refutes', 'H6'],
      ['H1', 'derives', 'H7'],
      ['E11', 'supports', 'H7'],
      ['H7', 'derives', 'H8'],
      ['H7', 'derives', 'H9'],
      ['E12', 'supports', 'H7'],
      ['H7', 'concludes', 'C2'],
      ['H8', 'concludes', 'C2'],
      ['H9', 'concludes', 'C2'],
      ['C2', 'proposes', 'A3'],
      ['C2', 'proposes', 'A4'],
      ['H8', 'proposes', 'A4'],
    ] as const
  ).map(([source, relation, target]): GraphEdge => ({ id: `${source}-${relation}-${target}`, source, target, relation, createdAt: TS }));

  /** Same sizing path as the canvas: attached evidence folded into hosts, sized at the font scale. */
  const attachedView = (list: readonly GraphNode[], links: readonly GraphEdge[], fontScale: number) => {
    const partition = partitionEvidence(list, links);
    const sizes: Record<string, NodeSize> = {};
    for (const n of partition.nodes) {
      const rows = (partition.attachments[n.id] ?? []).map((r) => ({ title: r.evidence.title, shared: r.hostCount > 1 }));
      sizes[n.id] = estimateNodeSize(n, rows, fontScale);
    }
    return { nodes: partition.nodes, edges: partition.edges, sizes };
  };

  /** Horizontal rows: cards whose vertical extents overlap, each sorted left to right. */
  const rowsOf = (list: readonly GraphNode[], positions: Record<string, Point>, sizes?: Record<string, NodeSize>) => {
    const boxes = list
      .map((n) => ({ id: n.id, ...positions[n.id]!, ...nodeSize(n, sizes) }))
      .sort((a, b) => a.y - b.y);
    const rows: { end: number; boxes: typeof boxes }[] = [];
    for (const box of boxes) {
      const current = rows[rows.length - 1];
      if (current && box.y < current.end) {
        current.boxes.push(box);
        current.end = Math.max(current.end, box.y + box.height);
      } else {
        rows.push({ end: box.y + box.height, boxes: [box] });
      }
    }
    return rows.map((r) => r.boxes.sort((a, b) => a.x - b.x));
  };

  const corridorWidth = (list: readonly GraphNode[], sizes?: Record<string, NodeSize>) => {
    const widest = Math.max(...list.map((n) => nodeSize(n, sizes).width));
    // 3 cards, 2 minimum gaps of 56px, 44px padding per side, and 1px per side for rounding.
    return 3 * widest + 2 * 56 + 2 * 44 + 2;
  };

  const expectCorridorLayout = (
    list: readonly GraphNode[],
    links: readonly GraphEdge[],
    result: { positions: Record<string, Point>; width: number },
    sizes?: Record<string, NodeSize>,
  ) => {
    const { positions, width } = result;
    expectNoOverlaps(list, positions, sizes);
    expect(width).toBeLessThanOrEqual(corridorWidth(list, sizes));
    for (const n of list) {
      expect(positions[n.id]!.x).toBeGreaterThanOrEqual(44);
      expect(positions[n.id]!.x + nodeSize(n, sizes).width).toBeLessThanOrEqual(width - 44);
    }
    for (const row of rowsOf(list, positions, sizes)) {
      expect(row.length).toBeLessThanOrEqual(3);
      for (let i = 1; i < row.length; i++) {
        const gap = row[i]!.x - (row[i - 1]!.x + row[i - 1]!.width);
        expect(gap).toBeGreaterThanOrEqual(55);
        expect(gap).toBeLessThanOrEqual(121);
      }
    }
    // Upstream cards end above downstream cards along every drawn edge.
    for (const edge of links) {
      const { from, to } = flowEndpoints(edge);
      const fromNode = list.find((n) => n.id === from)!;
      expect(positions[from]!.y + nodeSize(fromNode, sizes).height).toBeLessThan(positions[to]!.y);
    }
  };

  it.each([1, 1.3])('fits the two-branch investigation into the 3-card corridor at %sx', async (fontScale) => {
    const view = attachedView(branchyNodes, branchyEdges, fontScale);
    const result = await computeElkLayout(view.nodes, view.edges, 'DOWN', view.sizes);
    expectCorridorLayout(view.nodes, view.edges, result, view.sizes);
    if (fontScale === 1) expect(result.width).toBeLessThanOrEqual(1480);
  });

  it('fits the expanded evidence view into the corridor too', async () => {
    const sizes: Record<string, NodeSize> = {};
    for (const n of branchyNodes) sizes[n.id] = estimateNodeSize(n);
    const result = await computeElkLayout(branchyNodes, branchyEdges, 'DOWN', sizes);
    expectCorridorLayout(branchyNodes, branchyEdges, result, sizes);
  });

  it('keeps each branch on its own side of the rows', async () => {
    const view = attachedView(branchyNodes, branchyEdges, 1);
    const { positions } = await computeElkLayout(view.nodes, view.edges, 'DOWN', view.sizes);
    const center = (id: string) => positions[id]!.x + view.sizes[id]!.width / 2;
    // Parent and children stay side by side: H1's line on one side, H2's on the other.
    const side = Math.sign(center('H1') - center('H2'));
    expect(side).not.toBe(0);
    expect(Math.sign(center('H7') - center('H4'))).toBe(side);
    expect(Math.sign(center('H6') - center('H3'))).toBe(side);
    expect(Math.sign(center('H9') - center('H5'))).toBe(side);
    expect(Math.sign(center('C2') - center('C1'))).toBe(side);
    expect(Math.sign(center('A4') - center('A1'))).toBe(side);
  });

  it.each([2, 3, 4, 5, 6, 10, 14])('keeps a %i-sibling TB fan-out inside the corridor', async (count) => {
    const fanoutNodes: GraphNode[] = [
      { id: 'S1', kind: 'symptom', title: 'High latency across checkout', ...at },
      ...Array.from({ length: count }, (_, i) => hyp(`H${i + 1}`, `Candidate cause #${i + 1}`, 'investigating')),
      con('C1', 'Confirmed root cause'),
    ];
    const fanoutEdges: GraphEdge[] = Array.from({ length: count }, (_, i): GraphEdge[] => [
      { id: `S1-H${i + 1}`, source: 'S1', target: `H${i + 1}`, relation: 'suggests', createdAt: TS },
      { id: `H${i + 1}-C1`, source: `H${i + 1}`, target: 'C1', relation: 'concludes', createdAt: TS },
    ]).flat();
    const result = await computeElkLayout(fanoutNodes, fanoutEdges, 'DOWN');
    expectCorridorLayout(fanoutNodes, fanoutEdges, result);
  });

  it('keeps the sample graph inside the corridor in both evidence views', async () => {
    const attached = attachedView(nodes, edges, 1);
    expectCorridorLayout(
      attached.nodes,
      attached.edges,
      await computeElkLayout(attached.nodes, attached.edges, 'DOWN', attached.sizes),
      attached.sizes,
    );
    expectCorridorLayout(nodes, edges, await computeElkLayout(nodes, edges, 'DOWN'));
  });

  it('drops dead-end hypotheses below the branches that keep flowing in a wrapped TB layer', async () => {
    const view = attachedView(branchyNodes, branchyEdges, 1);
    const { positions } = await computeElkLayout(view.nodes, view.edges, 'DOWN', view.sizes);
    // H6 and H3 only take an input on their top edge; H7 and H4 continue downward.
    for (const sink of ['H6', 'H3']) {
      for (const continuing of ['H7', 'H4']) {
        expect(positions[sink]!.y).toBeGreaterThan(positions[continuing]!.y);
      }
    }
  });

  it.each([false, true])('leaves generous vertical room on every TB edge (expanded evidence: %s)', async (expanded) => {
    const view = expanded
      ? { nodes: branchyNodes, edges: branchyEdges, sizes: Object.fromEntries(branchyNodes.map((n) => [n.id, estimateNodeSize(n)])) }
      : attachedView(branchyNodes, branchyEdges, 1);
    const { positions } = await computeElkLayout(view.nodes, view.edges, 'DOWN', view.sizes);
    for (const edge of view.edges) {
      const { from, to } = flowEndpoints(edge);
      expect(positions[to]!.y - (positions[from]!.y + view.sizes[from]!.height)).toBeGreaterThanOrEqual(MIN_EDGE_VERTICAL_GAP);
    }
  });

  it('leaves the LR layout of the two-branch investigation unchanged', async () => {
    const view = attachedView(branchyNodes, branchyEdges, 1);
    const { positions, width, height } = await computeElkLayout(view.nodes, view.edges, 'RIGHT', view.sizes);
    // LR is not compacted: its layers stay wider than the TB corridor would allow.
    expect(width).toBeGreaterThan(corridorWidth(view.nodes, view.sizes));
    const pinned = view.nodes.map((n) => `${n.id}:${Math.round(positions[n.id]!.x)},${Math.round(positions[n.id]!.y)}`);
    expect({ width: Math.round(width), height: Math.round(height), pinned }).toMatchInlineSnapshot(`
      {
        "height": 1258,
        "pinned": [
          "S1:44,529",
          "H1:620,96",
          "H2:620,694",
          "H3:1224,650",
          "H4:1224,918",
          "H5:1828,860",
          "C1:2432,943",
          "A1:3036,834",
          "A2:3036,1052",
          "H6:1224,44",
          "H7:1224,332",
          "H8:1828,197",
          "H9:1828,393",
          "C2:2432,449",
          "A3:3036,476",
          "A4:3036,190",
        ],
        "width": 3464,
      }
    `);
  });
});

describe('TB disconnected components', () => {
  const TS = '2026-12-01T00:00:00Z';
  const at = { createdAt: TS, updatedAt: TS };
  const sym = (id: string): GraphNode => ({ id, kind: 'symptom', title: `${id}: low contrast on investigation summary and links`, ...at });
  const hyp = (id: string): GraphNode => ({ id, kind: 'hypothesis', title: `${id}: token contrast is too low`, status: 'validated', confidence: 80, ...at });
  const ev = (id: string): GraphNode => ({ id, kind: 'evidence', title: `${id}: measured contrast ratio is below 4.5:1`, ...at });
  const con = (id: string): GraphNode => ({ id, kind: 'conclusion', title: `${id}: raise text tokens`, summary: 'summary', ...at });
  const act = (id: string): GraphNode => ({ id, kind: 'next_action', title: `${id}: adjust tokens`, summary: 'summary', ...at });

  /** Shape of `ui-color-hierarchy-2026-12`: a wide main flow, a short chain, and a lone symptom with its hypothesis. */
  const colorNodes: GraphNode[] = [
    ...['S1', 'S2', 'S3', 'S4'].map(sym),
    ...['H1', 'H2', 'H3', 'H4'].map(hyp),
    ...['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7'].map(ev),
    con('C1'),
    ...['A1', 'A2', 'A3', 'A4'].map(act),
    sym('S5'),
    hyp('H5'),
    con('C2'),
    act('A5'),
    sym('S6'),
    hyp('H6'),
  ];
  const colorEdges: GraphEdge[] = (
    [
      ['S1', 'suggests', 'H1'],
      ['S2', 'suggests', 'H2'],
      ['S3', 'suggests', 'H3'],
      ['S4', 'suggests', 'H4'],
      ['E1', 'supports', 'H1'],
      ['E2', 'supports', 'H2'],
      ['E3', 'supports', 'H3'],
      ['E4', 'supports', 'H4'],
      ['H1', 'concludes', 'C1'],
      ['H2', 'concludes', 'C1'],
      ['H3', 'concludes', 'C1'],
      ['H4', 'concludes', 'C1'],
      ['C1', 'proposes', 'A1'],
      ['C1', 'proposes', 'A2'],
      ['C1', 'proposes', 'A3'],
      ['C1', 'proposes', 'A4'],
      ['E5', 'supports', 'A1'],
      ['E5', 'supports', 'A3'],
      ['E6', 'supports', 'A2'],
      ['E6', 'supports', 'A4'],
      ['S5', 'suggests', 'H5'],
      ['H5', 'concludes', 'C2'],
      ['C2', 'proposes', 'A5'],
      ['E7', 'supports', 'A5'],
      ['S6', 'suggests', 'H6'],
    ] as const
  ).map(([source, relation, target]): GraphEdge => ({ id: `${source}-${relation}-${target}`, source, target, relation, createdAt: TS }));

  const views = () => {
    const partition = partitionEvidence(colorNodes, colorEdges);
    const attachedSizes: Record<string, NodeSize> = {};
    for (const n of partition.nodes) {
      const rows = (partition.attachments[n.id] ?? []).map((r) => ({ title: r.evidence.title, shared: r.hostCount > 1 }));
      attachedSizes[n.id] = estimateNodeSize(n, rows);
    }
    const expandedSizes = Object.fromEntries(colorNodes.map((n) => [n.id, estimateNodeSize(n)]));
    return [
      { label: 'attached', nodes: partition.nodes, edges: partition.edges, sizes: attachedSizes },
      { label: 'expanded', nodes: colorNodes, edges: colorEdges, sizes: expandedSizes },
    ];
  };

  it.each([0, 1])('keeps the main flow on top and short side chains below it (view %i)', async (index) => {
    const view = views()[index]!;
    const { positions, width } = await computeElkLayout(view.nodes, view.edges, 'DOWN', view.sizes);
    expectNoOverlaps(view.nodes, positions, view.sizes);

    const side = new Set(['S5', 'H5', 'C2', 'A5', 'E7', 'S6', 'H6']);
    const mainBottom = Math.max(
      ...view.nodes.filter((n) => !side.has(n.id)).map((n) => positions[n.id]!.y + view.sizes[n.id]!.height),
    );
    for (const n of view.nodes) {
      if (side.has(n.id)) expect(positions[n.id]!.y).toBeGreaterThan(mainBottom);
    }
    // The two short chains share one shelf instead of stacking into a tall column.
    expect(positions.S5!.y).toBe(positions.S6!.y);
    // Every component stays inside the 3-card corridor.
    const widest = Math.max(...view.nodes.map((n) => view.sizes[n.id]!.width));
    expect(width).toBeLessThanOrEqual(3 * widest + 2 * 56 + 2 * 44 + 2);
  });

  it.each([0, 1])('gives every edge at least the minimum vertical clearance (view %i)', async (index) => {
    const view = views()[index]!;
    const { positions } = await computeElkLayout(view.nodes, view.edges, 'DOWN', view.sizes);
    for (const edge of view.edges) {
      const { from, to } = flowEndpoints(edge);
      const clearance = positions[to]!.y - (positions[from]!.y + view.sizes[from]!.height);
      expect(clearance).toBeGreaterThanOrEqual(MIN_EDGE_VERTICAL_GAP);
    }
  });

  it('wraps children onto the same row order as their wrapped parents', async () => {
    const view = views()[0]!;
    const { positions } = await computeElkLayout(view.nodes, view.edges, 'DOWN', view.sizes);
    const pairs = [
      ['S1', 'H1'],
      ['S2', 'H2'],
      ['S3', 'H3'],
      ['S4', 'H4'],
    ] as const;
    for (const [s1, h1] of pairs) {
      for (const [s2, h2] of pairs) {
        if (positions[s1]!.y < positions[s2]!.y) expect(positions[h1]!.y).toBeLessThan(positions[h2]!.y);
      }
    }
  });

  it('packs unconnected cards into rows of at most 3', async () => {
    const lone = Array.from({ length: 7 }, (_, i) => hyp(`H${i + 1}`));
    const { positions } = await computeElkLayout(lone, [], 'DOWN');
    expectNoOverlaps(lone, positions);
    const rows = new Map<number, number>();
    for (const n of lone) rows.set(positions[n.id]!.y, (rows.get(positions[n.id]!.y) ?? 0) + 1);
    expect([...rows.values()]).toEqual([3, 3, 1]);
  });

  it('keeps LR disconnected components in a single ELK run', async () => {
    const view = views()[0]!;
    const { positions } = await computeElkLayout(view.nodes, view.edges, 'RIGHT', view.sizes);
    expectNoOverlaps(view.nodes, positions, view.sizes);
    expect(positions.S1!.x).toBeLessThan(positions.H1!.x);
    expect(positions.S6!.x).toBeLessThan(positions.H6!.x);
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

describe('layout across hidden nodes', () => {
  const TS = '2026-01-01T00:00:00Z';
  const list: GraphNode[] = [
    { id: 'S1', kind: 'symptom', title: 'S1', createdAt: TS, updatedAt: TS },
    { id: 'H2', kind: 'hypothesis', title: 'H2', status: 'invalidated', confidence: 10, createdAt: TS, updatedAt: TS },
    { id: 'H3', kind: 'hypothesis', title: 'H3', status: 'inconclusive', confidence: 40, createdAt: TS, updatedAt: TS },
    { id: 'H4', kind: 'hypothesis', title: 'H4', status: 'validated', confidence: 90, createdAt: TS, updatedAt: TS },
    { id: 'C1', kind: 'conclusion', title: 'C1', createdAt: TS, updatedAt: TS },
    { id: 'A1', kind: 'next_action', title: 'A1', status: 'pending', createdAt: TS, updatedAt: TS },
  ];
  const link = (id: string, source: string, target: string, relation: GraphEdge['relation']): GraphEdge => ({
    id,
    source,
    target,
    relation,
    createdAt: TS,
  });
  const graph: HypothesisGraph = {
    nodes: Object.fromEntries(list.map((n) => [n.id, n])),
    edges: Object.fromEntries(
      [
        link('e1', 'S1', 'H2', 'suggests'),
        link('e2', 'H2', 'H3', 'derives'),
        link('e3', 'H2', 'H4', 'derives'),
        link('e4', 'H4', 'C1', 'concludes'),
        link('e5', 'C1', 'A1', 'proposes'),
      ].map((e) => [e.id, e]),
    ),
    version: 1,
  };

  it('keeps H3, H4, C1 and A1 below S1 when Hide invalidated removes H2', async () => {
    const filter = createDefaultFilter();
    filter.statuses.invalidated = false;
    const visible = applyFilter(graph, filter);
    const visibleIds = new Set(visible.nodes.map((n) => n.id));
    const links = computeTransitiveLayoutEdges(graph, visibleIds);
    expect(links).toEqual([
      { from: 'S1', to: 'H3' },
      { from: 'S1', to: 'H4' },
    ]);

    for (const direction of ['DOWN', 'RIGHT'] as const) {
      const { positions } = await computeElkLayout(visible.nodes, visible.edges, direction, undefined, links);
      const s1 = positions.S1!;
      const s1Size = NODE_SIZE.symptom;
      for (const id of ['H3', 'H4', 'C1', 'A1']) {
        if (direction === 'DOWN') expect(s1.y + s1Size.height).toBeLessThan(positions[id]!.y);
        else expect(s1.x + s1Size.width).toBeLessThan(positions[id]!.x);
      }
      if (direction === 'DOWN') {
        expect(positions.H4!.y).toBeLessThan(positions.C1!.y);
        expect(positions.C1!.y).toBeLessThan(positions.A1!.y);
      }
      expectNoOverlaps(visible.nodes, positions);
    }
  });

  it('lifts the orphaned leaf to the top row without the bridges', async () => {
    const filter = createDefaultFilter();
    filter.statuses.invalidated = false;
    const visible = applyFilter(graph, filter);
    const { positions } = await computeElkLayout(visible.nodes, visible.edges, 'DOWN');
    // The regression the bridges prevent: H3 lands on S1's row.
    expect(positions.H3!.y).toBe(positions.S1!.y);
  });

  it('ignores links to nodes outside the laid out set', async () => {
    const { positions } = await computeElkLayout(list.slice(0, 1), [], 'DOWN', undefined, [{ from: 'S1', to: 'H3' }]);
    expect(Object.keys(positions)).toEqual(['S1']);
  });
});

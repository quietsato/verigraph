import type { ElkNode } from 'elkjs/lib/elk.bundled.js';
import type { GraphEdge, GraphNode, NodeKind } from '../domain/types';
import { flowEndpoints, type LayoutDirection } from '../graph/direction';

export type { LayoutDirection };

/**
 * Fixed node footprint so ELK and the rendered DOM always agree. Widths leave
 * room for two clean lines of a Japanese title without a one-character widow;
 * hypotheses are the widest because they are the canvas centerpiece.
 */
export const NODE_SIZE: Record<NodeKind, { width: number; height: number }> = {
  symptom: { width: 268, height: 108 },
  hypothesis: { width: 288, height: 122 },
  evidence: { width: 276, height: 108 },
};

export interface Point {
  x: number;
  y: number;
}

export interface LayoutResult {
  /** Top-left position per node id. */
  positions: Record<string, Point>;
  width: number;
  height: number;
}

interface ElkEngine {
  layout(graph: ElkNode): Promise<ElkNode>;
}

let elkEngine: Promise<ElkEngine> | null = null;

/**
 * ELK is ~1.4 MB, so it is loaded lazily into its own chunk. The bundled build
 * runs in-thread and needs no Node worker or fs shims under Vite.
 */
function getElk(): Promise<ElkEngine> {
  elkEngine ??= import('elkjs/lib/elk.bundled.js').then(({ default: ELK }) => new ELK());
  return elkEngine;
}

const BASE_OPTIONS: Record<string, string> = {
  'elk.algorithm': 'layered',
  'elk.edgeRouting': 'SPLINES',
  'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
  'elk.layered.crossingMinimization.greedySwitch.type': 'TWO_SIDED',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.layered.spacing.edgeNodeBetweenLayers': '40',
  'elk.spacing.nodeNode': '44',
  'elk.spacing.edgeNode': '30',
  'elk.spacing.edgeEdge': '18',
  'elk.padding': '[top=24,left=24,bottom=24,right=24]',
};

export async function computeElkLayout(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  direction: LayoutDirection,
): Promise<LayoutResult> {
  const nodeIds = new Set(nodes.map((n) => n.id));

  const root: ElkNode = {
    id: '__root__',
    layoutOptions: {
      ...BASE_OPTIONS,
      'elk.direction': direction,
      // Horizontal layouts need extra room between layers for edge labels.
      'elk.layered.spacing.nodeNodeBetweenLayers': direction === 'RIGHT' ? '150' : '96',
    },
    children: nodes.map((n) => ({ id: n.id, ...NODE_SIZE[n.kind] })),
    edges: edges
      .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))
      .map((e) => {
        const { from, to } = flowEndpoints(e);
        return { id: e.id, sources: [from], targets: [to] };
      }),
  };

  const elk = await getElk();
  const laidOut = await elk.layout(root);

  const positions: Record<string, Point> = {};
  for (const child of laidOut.children ?? []) {
    positions[child.id] = { x: child.x ?? 0, y: child.y ?? 0 };
  }
  return { positions, width: laidOut.width ?? 0, height: laidOut.height ?? 0 };
}

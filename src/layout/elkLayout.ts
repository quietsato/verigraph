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
  hypothesis: { width: 288, height: 116 },
  evidence: { width: 276, height: 108 },
  /** Without a summary; `estimateNodeSize` adds `CONCLUSION_SUMMARY_HEIGHT` for the excerpt. */
  conclusion: { width: 288, height: 96 },
};

/** Two-line summary excerpt under a conclusion title (`.dag-node-summary`). */
export const CONCLUSION_SUMMARY_HEIGHT = 40;

export interface NodeSize {
  width: number;
  height: number;
}

/** One attached evidence row inside a hypothesis card (single-line baseline). */
export const EVIDENCE_ROW_HEIGHT = 26;
/** Line height of a wrapped attached evidence title inside `.attached-evidence-row`. */
export const EVIDENCE_LINE_HEIGHT = 17;
/** Vertical padding per `.attached-evidence-row`. */
export const EVIDENCE_ROW_VERTICAL_PADDING = 10;
/** Drawer chrome around the rows: border plus vertical padding, minus the card padding it absorbs. */
export const EVIDENCE_SECTION_PADDING = 14;

/** Estimates rendered visual width (in px) for mixed CJK/ASCII text at a given font size. */
function estimateTextWidthPx(text: string, fontSize: number): number {
  const fullWidth = fontSize * 1.02;
  const asciiWidth = fontSize * 0.58;
  let width = 0;
  for (const ch of text) {
    width += ch.charCodeAt(0) > 0x2e7f ? fullWidth : asciiWidth;
  }
  return width;
}

/** Estimates height of one wrapped attached evidence row inside a 288px hypothesis card. */
export function estimateEvidenceRowHeight(title: string, shared: boolean): number {
  // 288px card - padding - mark(14) - id(~22) - gaps - optional shared badge(~44)
  const availableWidth = shared ? 160 : 196;
  const lines = Math.max(1, Math.ceil(estimateTextWidthPx(title, 11.5) / availableWidth));
  return lines * EVIDENCE_LINE_HEIGHT + EVIDENCE_ROW_VERTICAL_PADDING;
}

/** Estimates extra vertical height needed when a node's own title wraps beyond 2 lines. */
function extraTitleHeight(node: GraphNode): number {
  const cardWidth = NODE_SIZE[node.kind].width;
  const availableWidth = cardWidth - 30;
  const fontSize = node.kind === 'evidence' ? 12.5 : 13;
  // Slightly conservative factor for Japanese phrase-boundary (`word-break: auto-phrase`) wrapping.
  const lines = Math.max(1, Math.ceil((estimateTextWidthPx(node.title, fontSize) * 1.12) / availableWidth));
  return lines > 2 ? (lines - 2) * 20 : 0;
}

/** Height of a hypothesis card that hosts `attachedCount` single-line evidence rows. */
export function hypothesisHeight(attachedCount: number): number {
  const base = NODE_SIZE.hypothesis.height;
  return attachedCount > 0 ? base + attachedCount * EVIDENCE_ROW_HEIGHT + EVIDENCE_SECTION_PADDING : base;
}

/** Computes accurate ELK size for any node, accounting for wrapped titles and attached evidence rows. */
export function estimateNodeSize(
  node: GraphNode,
  attachedRows: readonly { title: string; shared: boolean }[] = [],
): NodeSize {
  const base = NODE_SIZE[node.kind];
  let height = base.height + extraTitleHeight(node);
  if (node.kind === 'conclusion' && node.summary) height += CONCLUSION_SUMMARY_HEIGHT;
  if (node.kind === 'hypothesis' && attachedRows.length > 0) {
    const rowsHeight = attachedRows.reduce((sum, r) => sum + estimateEvidenceRowHeight(r.title, r.shared), 0);
    height += rowsHeight + EVIDENCE_SECTION_PADDING + 8;
  }
  return { width: base.width, height };
}

/** Rendered size of a node; `sizes` overrides the per-kind default (e.g. taller hypothesis cards). */
export function nodeSize(node: GraphNode, sizes?: Readonly<Record<string, NodeSize>>): NodeSize {
  return sizes?.[node.id] ?? NODE_SIZE[node.kind];
}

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
  'elk.layered.spacing.edgeNodeBetweenLayers': '56',
  'elk.spacing.nodeNode': '72',
  'elk.spacing.edgeNode': '44',
  'elk.spacing.edgeEdge': '24',
  'elk.padding': '[top=36,left=36,bottom=36,right=36]',
};

export async function computeElkLayout(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  direction: LayoutDirection,
  sizes?: Readonly<Record<string, NodeSize>>,
): Promise<LayoutResult> {
  const nodeIds = new Set(nodes.map((n) => n.id));

  const root: ElkNode = {
    id: '__root__',
    layoutOptions: {
      ...BASE_OPTIONS,
      'elk.direction': direction,
      // Horizontal layouts need extra room between layers for edge labels.
      'elk.layered.spacing.nodeNodeBetweenLayers': direction === 'RIGHT' ? '200' : '132',
    },
    children: nodes.map((n) => ({ id: n.id, ...nodeSize(n, sizes) })),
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

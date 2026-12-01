import type { ElkNode } from 'elkjs/lib/elk.bundled.js';
import type { GraphEdge, GraphNode, NodeKind } from '../domain/types';
import { flowEndpoints, type LayoutDirection } from '../graph/direction';

export type { LayoutDirection };

/**
 * Node footprint at the default font scale, so ELK and the rendered DOM
 * always agree. Generous widths let Japanese technical titles, attached
 * evidence rows, and two-line summaries read comfortably without cramped
 * wrapping. `estimateNodeSize` scales these with the user's font scale.
 */
export const NODE_SIZE: Record<NodeKind, { width: number; height: number }> = {
  symptom: { width: 356, height: 132 },
  hypothesis: { width: 384, height: 140 },
  evidence: { width: 364, height: 130 },
  /** Without a summary; `estimateNodeSize` adds `SUMMARY_PREVIEW_HEIGHT` for the excerpt. */
  conclusion: { width: 384, height: 118 },
  /** Sized like a conclusion card, including the summary excerpt. */
  next_action: { width: 384, height: 118 },
};

/** Two-line summary excerpt (13.5px, line-height 1.5) under a conclusion or next action title (`.dag-node-summary`). */
export const SUMMARY_PREVIEW_HEIGHT = 44;

/** Strip under the header of a card awaiting re-verification (`.dag-node-stale-bar`, plus its gap). */
export const STALE_BAR_HEIGHT = 24;

/**
 * Maximum sibling nodes kept on a single track inside one layer before the
 * layer wraps into staggered sub-tracks.
 *
 * Keeping moderate fan-outs (e.g. 5–8 hypotheses or next actions) on a single
 * track avoids splitting them into two sub-tracks where edges to the second
 * track slice across the first track's cards.
 */
export const MAX_NODES_PER_TRACK: Record<LayoutDirection, number> = {
  RIGHT: 9,
  DOWN: 7,
};

export interface NodeSize {
  width: number;
  height: number;
}

/** One attached evidence row inside a hypothesis card (single-line baseline). */
export const EVIDENCE_ROW_HEIGHT = 30;
/** Line height of a wrapped attached evidence title (13.5px, line-height 1.45) inside `.attached-evidence-row`. */
export const EVIDENCE_LINE_HEIGHT = 20;
/** Vertical padding per `.attached-evidence-row`. */
export const EVIDENCE_ROW_VERTICAL_PADDING = 10;
/** Drawer chrome around the rows: border plus vertical padding, minus the card padding it absorbs. */
export const EVIDENCE_SECTION_PADDING = 14;

/** Card title font size at 100% (`.dag-node-title`); evidence cards use a slightly smaller title. */
const TITLE_FONT_SIZE = 15;
const EVIDENCE_TITLE_FONT_SIZE = 14.5;
/** Card title line height at 100% (15px × 1.45). */
const TITLE_LINE_HEIGHT = 22;
/** Attached evidence title font size at 100% (`.attached-evidence-title`). */
const EVIDENCE_ROW_FONT_SIZE = 13.5;

/** A usable font scale: anything non-finite or non-positive means the default. */
function normalizeScale(fontScale: number): number {
  return Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
}

/** Cards widen at a gentler rate than the text grows, so large fonts wrap a little more instead of sprawling. */
function widthScaleFor(fontScale: number): number {
  return fontScale > 1 ? 1 + (fontScale - 1) * 0.6 : 1;
}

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

/** Estimates height of one wrapped attached evidence row inside a hypothesis card. */
export function estimateEvidenceRowHeight(title: string, shared: boolean, fontScale = 1): number {
  const scale = normalizeScale(fontScale);
  const cardWidth = NODE_SIZE.hypothesis.width * widthScaleFor(scale);
  // Card padding and gaps stay in px; the mark, id, and optional shared badge grow with the text.
  const availableWidth = cardWidth - 40 - 52 * scale - (shared ? 36 * scale : 0);
  const lines = Math.max(1, Math.ceil(estimateTextWidthPx(title, EVIDENCE_ROW_FONT_SIZE * scale) / availableWidth));
  return Math.ceil(lines * EVIDENCE_LINE_HEIGHT * scale) + EVIDENCE_ROW_VERTICAL_PADDING;
}

/** Estimates extra vertical height needed when a node's own title wraps beyond 2 lines. */
function extraTitleHeight(node: GraphNode, fontScale: number): number {
  const cardWidth = NODE_SIZE[node.kind].width * widthScaleFor(fontScale);
  const availableWidth = cardWidth - 36;
  const fontSize = (node.kind === 'evidence' ? EVIDENCE_TITLE_FONT_SIZE : TITLE_FONT_SIZE) * fontScale;
  const lineHeight = TITLE_LINE_HEIGHT * fontScale;
  // Slightly conservative factor for Japanese phrase-boundary (`word-break: auto-phrase`) wrapping.
  const lines = Math.max(1, Math.ceil((estimateTextWidthPx(node.title, fontSize) * 1.12) / availableWidth));
  return lines > 2 ? Math.ceil((lines - 2) * lineHeight) : 0;
}

/** Height of a hypothesis card that hosts `attachedCount` single-line evidence rows. */
export function hypothesisHeight(attachedCount: number): number {
  const base = NODE_SIZE.hypothesis.height;
  return attachedCount > 0 ? base + attachedCount * EVIDENCE_ROW_HEIGHT + EVIDENCE_SECTION_PADDING : base;
}

/**
 * Computes accurate ELK size for any node, accounting for wrapped titles,
 * attached evidence rows, and the application font scale.
 */
export function estimateNodeSize(
  node: GraphNode,
  attachedRows: readonly { title: string; shared: boolean }[] = [],
  fontScale = 1,
): NodeSize {
  const scale = normalizeScale(fontScale);
  const base = NODE_SIZE[node.kind];
  let height = Math.round(base.height * scale) + extraTitleHeight(node, scale);
  if ((node.kind === 'conclusion' || node.kind === 'next_action') && node.summary) {
    height += Math.round(SUMMARY_PREVIEW_HEIGHT * scale);
  }
  if ((node.kind === 'hypothesis' || node.kind === 'next_action') && attachedRows.length > 0) {
    const rowsHeight = attachedRows.reduce((sum, r) => sum + estimateEvidenceRowHeight(r.title, r.shared, scale), 0);
    height += rowsHeight + EVIDENCE_SECTION_PADDING + 8;
  }
  return { width: Math.round(base.width * widthScaleFor(scale)), height };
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
  'elk.layered.thoroughness': '18',
  'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
  'elk.layered.crossingMinimization.greedySwitch.type': 'TWO_SIDED',
  'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
  'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.layered.spacing.edgeNodeBetweenLayers': '56',
  'elk.spacing.componentComponent': '120',
  'elk.spacing.nodeNode': '56',
  'elk.spacing.edgeNode': '40',
  'elk.spacing.edgeEdge': '22',
  'elk.padding': '[top=44,left=44,bottom=44,right=44]',
};

const LAYOUT_PADDING = 44;
const SUB_TRACK_GAP: Record<LayoutDirection, number> = { RIGHT: 144, DOWN: 116 };
const TRACK_CROSS_GAP: Record<LayoutDirection, number> = { RIGHT: 52, DOWN: 56 };
const TRACK_STAGGER: Record<LayoutDirection, number> = { RIGHT: 56, DOWN: 72 };

interface PlacedNode {
  id: string;
  size: NodeSize;
  x: number;
  y: number;
}

/**
 * Splits any layer that has more than `MAX_NODES_PER_TRACK[direction]` siblings
 * into interleaved, staggered sub-tracks so wide fan-outs stay compact and
 * readable instead of collapsing into a single towering column or ribbon row.
 * Downstream layers shift forward along the flow axis so overlaps never occur.
 */
function wrapWideLayers(
  nodes: readonly GraphNode[],
  positions: Record<string, Point>,
  direction: LayoutDirection,
  sizes?: Readonly<Record<string, NodeSize>>,
): LayoutResult {
  if (nodes.length === 0) return { positions, width: 0, height: 0 };

  const horizontal = direction === 'RIGHT';
  const maxPerTrack = MAX_NODES_PER_TRACK[direction];
  const primaryOf = (p: Point) => (horizontal ? p.x : p.y);
  const crossOf = (p: Point) => (horizontal ? p.y : p.x);
  const primarySpan = (s: NodeSize) => (horizontal ? s.width : s.height);
  const crossSpan = (s: NodeSize) => (horizontal ? s.height : s.width);

  const placed: PlacedNode[] = nodes.map((n) => {
    const pos = positions[n.id] ?? { x: 0, y: 0 };
    return { id: n.id, size: nodeSize(n, sizes), x: pos.x, y: pos.y };
  });

  // Group into ELK layers by overlapping primary-axis intervals.
  placed.sort((a, b) => primaryOf(a) - primaryOf(b));
  const layers: { start: number; end: number; items: PlacedNode[] }[] = [];
  for (const item of placed) {
    const start = primaryOf(item);
    const end = start + primarySpan(item.size);
    const current = layers[layers.length - 1];
    if (current && start < current.end) {
      current.items.push(item);
      if (end > current.end) current.end = end;
    } else {
      layers.push({ start, end, items: [item] });
    }
  }

  const nextPositions: Record<string, Point> = {};
  let primaryShift = 0;
  let wrappedAny = false;

  for (const layer of layers) {
    if (layer.items.length <= maxPerTrack) {
      for (const item of layer.items) {
        nextPositions[item.id] = horizontal
          ? { x: item.x + primaryShift, y: item.y }
          : { x: item.x, y: item.y + primaryShift };
      }
      continue;
    }

    wrappedAny = true;
    // Preserve ELK's crossing-minimized ordering along the cross axis.
    const ordered = [...layer.items].sort((a, b) => crossOf(a) - crossOf(b));
    const origCrossMin = crossOf(ordered[0]!);
    const origCrossMax = Math.max(...ordered.map((it) => crossOf(it) + crossSpan(it.size)));
    const origCrossCenter = (origCrossMin + origCrossMax) / 2;

    const trackCount = Math.ceil(ordered.length / maxPerTrack);
    const tracks: PlacedNode[][] = Array.from({ length: trackCount }, () => []);
    // Interleave across tracks so adjacent siblings keep nearby cross ranks
    // and edges slip through staggered gaps instead of cutting across cards.
    ordered.forEach((item, idx) => {
      tracks[idx % trackCount]!.push(item);
    });

    const subGap = SUB_TRACK_GAP[direction];
    const crossGap = TRACK_CROSS_GAP[direction];
    const stagger = TRACK_STAGGER[direction];

    // Compute per-track primary band and cross coordinates relative to 0.
    const trackPrimaryStarts: number[] = [];
    let primaryCursor = layer.start + primaryShift;
    for (let t = 0; t < tracks.length; t++) {
      trackPrimaryStarts.push(primaryCursor);
      const maxPrimary = Math.max(...tracks[t]!.map((it) => primarySpan(it.size)));
      primaryCursor += maxPrimary + (t < tracks.length - 1 ? subGap : 0);
    }
    const wrappedPrimarySpan = primaryCursor - (layer.start + primaryShift);
    const origPrimarySpan = layer.end - layer.start;

    const localCross: { item: PlacedNode; track: number; cross: number }[] = [];
    let blockCrossMax = 0;
    for (let t = 0; t < tracks.length; t++) {
      let crossCursor = t * stagger;
      for (const item of tracks[t]!) {
        localCross.push({ item, track: t, cross: crossCursor });
        crossCursor += crossSpan(item.size) + crossGap;
      }
      const trackEnd = crossCursor - crossGap;
      if (trackEnd > blockCrossMax) blockCrossMax = trackEnd;
    }

    const crossShift = origCrossCenter - blockCrossMax / 2;
    for (const { item, track, cross } of localCross) {
      const p = trackPrimaryStarts[track]!;
      const c = cross + crossShift;
      nextPositions[item.id] = horizontal ? { x: p, y: c } : { x: c, y: p };
    }

    primaryShift += Math.max(0, wrappedPrimarySpan - origPrimarySpan);
  }

  if (!wrappedAny) {
    let maxW = 0;
    let maxH = 0;
    for (const item of placed) {
      const p = nextPositions[item.id]!;
      maxW = Math.max(maxW, p.x + item.size.width + LAYOUT_PADDING);
      maxH = Math.max(maxH, p.y + item.size.height + LAYOUT_PADDING);
    }
    return { positions: nextPositions, width: maxW, height: maxH };
  }

  // Normalize so every node sits inside the canvas padding (>= LAYOUT_PADDING).
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  for (const item of placed) {
    const p = nextPositions[item.id]!;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
  }
  const shiftX = minX < LAYOUT_PADDING ? LAYOUT_PADDING - minX : 0;
  const shiftY = minY < LAYOUT_PADDING ? LAYOUT_PADDING - minY : 0;

  let width = 0;
  let height = 0;
  for (const item of placed) {
    const p = nextPositions[item.id]!;
    const finalPos = { x: Math.round(p.x + shiftX), y: Math.round(p.y + shiftY) };
    nextPositions[item.id] = finalPos;
    width = Math.max(width, finalPos.x + item.size.width + LAYOUT_PADDING);
    height = Math.max(height, finalPos.y + item.size.height + LAYOUT_PADDING);
  }

  return { positions: nextPositions, width, height };
}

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
      // Extra breathing room between layers lets Bezier curves arc cleanly and keeps labels off cards.
      'elk.layered.spacing.nodeNodeBetweenLayers': direction === 'RIGHT' ? '220' : '148',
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
  return wrapWideLayers(nodes, positions, direction, sizes);
}

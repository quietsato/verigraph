import type { ElkNode } from 'elkjs/lib/elk.bundled.js';
import type { GraphEdge, GraphNode, NodeKind } from '../domain/types.ts';
import { flowEndpoints, type LayoutDirection } from '../graph/direction.ts';

export type { LayoutDirection };

/**
 * Node footprint at the default font scale, so ELK and the rendered DOM
 * always agree. Generous widths let Japanese technical titles, attached
 * evidence rows, and two-line summaries read comfortably without cramped
 * wrapping. `estimateNodeSize` scales these with the user's font scale.
 */
export const NODE_SIZE: Record<NodeKind, { width: number; height: number }> = {
  objective: { width: 356, height: 132 },
  symptom: { width: 356, height: 132 },
  hypothesis: { width: 384, height: 140 },
  evidence: { width: 364, height: 130 },
  /** Without a summary; `estimateNodeSize` adds `SUMMARY_PREVIEW_HEIGHT` for the excerpt. */
  decision: { width: 384, height: 118 },
  conclusion: { width: 384, height: 118 },
  /** Sized like a conclusion card, including the summary excerpt. */
  next_action: { width: 384, height: 118 },
};

/** Two-line summary excerpt (`--text-sm`, line-height 1.5) under a conclusion or next action title (`.dag-node-summary`). */
export const SUMMARY_PREVIEW_HEIGHT = 44;

/** Strip under the header of a card awaiting re-verification (`.dag-node-stale-bar`, plus its gap). */
export const STALE_BAR_HEIGHT = 24;

/**
 * Maximum sibling nodes kept on a single track inside one layer before the
 * layer wraps into staggered sub-tracks.
 *
 * The limits are intentionally asymmetric:
 * - `RIGHT` (LR) keeps up to 9 vertically stacked siblings on a single column,
 *   so moderate fan-outs never split into a second column whose edges would
 *   slice across the first column's cards.
 * - `DOWN` (TB) caps side-by-side siblings at 3 per row (~1,260px at the
 *   384px card width), so TB graphs stay readable on laptop viewports without
 *   heavy zoom-out; larger layers wrap into compact staggered rows.
 */
export const MAX_NODES_PER_TRACK: Record<LayoutDirection, number> = {
  RIGHT: 9,
  DOWN: 3,
};

export interface NodeSize {
  width: number;
  height: number;
}

/** One attached evidence row inside a hypothesis card (single-line baseline). */
export const EVIDENCE_ROW_HEIGHT = 30;
/** Line height of a wrapped attached evidence title (`--text-sm`, line-height 1.45) inside `.attached-evidence-row`, rounded up. */
export const EVIDENCE_LINE_HEIGHT = 20;
/** Vertical padding per `.attached-evidence-row`. */
export const EVIDENCE_ROW_VERTICAL_PADDING = 10;
/** Drawer chrome around the rows: border plus vertical padding, minus the card padding it absorbs. */
export const EVIDENCE_SECTION_PADDING = 14;

/*
 * Text sizes at 100%, in px. Each one is a `--text-*` token in tokens.css; elkLayout.tokens.test.ts
 * fails if the card CSS and these numbers drift apart.
 */
/** Card title (`.dag-node-title`, `--text-base`); evidence cards use `--text-md`. */
export const TITLE_FONT_SIZE = 15;
export const EVIDENCE_TITLE_FONT_SIZE = 14;
/** Card title line height at 100% (15px × 1.45, rounded up). */
export const TITLE_LINE_HEIGHT = 22;
/** Attached evidence title (`.attached-evidence-row`, `--text-sm`). */
export const EVIDENCE_ROW_FONT_SIZE = 13;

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
  if (node.kind === 'decision' && node.comparison) {
    // The scroll area in dag-node.css shows up to five rows, each 2.125rem at 16px.
    height += Math.round(Math.min(5, node.comparison.options.length) * 34 * scale);
  } else if ((node.kind === 'conclusion' || node.kind === 'decision' || node.kind === 'next_action') && node.summary) {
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
const SUB_TRACK_GAP: Record<LayoutDirection, number> = { RIGHT: 144, DOWN: 136 };
/**
 * Minimum vertical room between a TB card's bottom edge and the top of any
 * card it flows into. Bezier curves leaving `out-bottom` and entering
 * `in-top` need this much height to swing across corridor columns without
 * flattening into cramped S-bends.
 */
export const MIN_EDGE_VERTICAL_GAP = 156;
/** Vertical gap between TB shelves of disconnected components. */
const COMPONENT_GAP = 120;
/**
 * Horizontal gap between disconnected TB components that share a shelf. It
 * matches the row gap so three lone cards still fit the 3-card corridor.
 */
const TRACK_CROSS_GAP: Record<LayoutDirection, number> = { RIGHT: 52, DOWN: 56 };
const COMPONENT_CROSS_GAP = TRACK_CROSS_GAP.DOWN;
const TRACK_STAGGER: Record<LayoutDirection, number> = { RIGHT: 56, DOWN: 72 };
/**
 * Widest horizontal gap allowed between adjacent cards on one TB row. Wider
 * gaps only open when the row follows parents that sit far apart, and even
 * then they stay well under one card width.
 */
const TB_MAX_ROW_GAP = 120;

interface PlacedNode {
  id: string;
  size: NodeSize;
  x: number;
  y: number;
}

/** One horizontal TB row: an unwrapped ELK layer or one sub-track of a wrapped layer. */
interface LayoutRow {
  /** Cards in ELK's crossing-minimized left-to-right order. */
  items: PlacedNode[];
  /** Sub-track index inside the wrapped layer (0 for unwrapped layers). */
  track: number;
}

/**
 * Re-places every TB row horizontally inside a corridor exactly as wide as
 * `MAX_NODES_PER_TRACK.DOWN` of the widest cards.
 *
 * ELK runs before wrapping with no width cap, so wide layers stretch its
 * canvas and Brandes-Koepf scatters the small layers across it with huge
 * holes. This pass discards those absolute x values and keeps only ELK's
 * left-to-right order. Walking rows top to bottom, each card aims at the
 * mean center of its already placed upstream neighbours (roots follow ELK's x
 * scaled into the corridor). Gaps between adjacent cards are clamped to
 * `[TRACK_CROSS_GAP.DOWN, TB_MAX_ROW_GAP]` and the row is clamped into the
 * corridor.
 */
function compactRowsIntoCorridor(
  rows: readonly LayoutRow[],
  flowEdges: readonly { from: string; to: string }[],
): Record<string, number> {
  const all = rows.flatMap((r) => r.items);
  const maxWidth = Math.max(...all.map((it) => it.size.width));
  const minGap = TRACK_CROSS_GAP.DOWN;
  const perRow = MAX_NODES_PER_TRACK.DOWN;
  const left = LAYOUT_PADDING;
  const corridor = perRow * maxWidth + (perRow - 1) * minGap;
  const right = left + corridor;

  // Roots have no placed parent to follow, so they keep ELK's relative x, scaled into the corridor.
  const elkCenters = all.map((it) => it.x + it.size.width / 2);
  const elkMin = Math.min(...elkCenters);
  const elkMax = Math.max(...elkCenters);
  const innerMin = left + maxWidth / 2;
  const innerMax = right - maxWidth / 2;
  const scaledElkCenter = (it: PlacedNode) => {
    if (elkMax - elkMin < 1) return (innerMin + innerMax) / 2;
    return innerMin + ((it.x + it.size.width / 2 - elkMin) / (elkMax - elkMin)) * (innerMax - innerMin);
  };

  const upstream = new Map<string, string[]>();
  for (const { from, to } of flowEdges) {
    const list = upstream.get(to);
    if (list) list.push(from);
    else upstream.set(to, [from]);
  }

  const centers = new Map<string, number>();
  const xs: Record<string, number> = {};
  for (const row of rows) {
    const items = row.items;
    const stagger = row.track * TRACK_STAGGER.DOWN;
    const desired = items.map((it) => {
      const parents = (upstream.get(it.id) ?? []).filter((id) => centers.has(id));
      if (parents.length === 0) return scaledElkCenter(it) + stagger;
      return parents.reduce((sum, id) => sum + centers.get(id)!, 0) / parents.length + stagger;
    });

    // Gaps follow the parents' spread but never collapse below or stretch beyond the allowed range.
    const gaps = items.slice(1).map((it, i) => {
      const prev = items[i]!;
      const natural = desired[i + 1]! - desired[i]! - (prev.size.width + it.size.width) / 2;
      return Math.min(TB_MAX_ROW_GAP, Math.max(minGap, natural));
    });
    const cardsWidth = items.reduce((sum, it) => sum + it.size.width, 0);
    const excess = cardsWidth + gaps.reduce((a, b) => a + b, 0) - corridor;
    if (excess > 0 && items.length <= perRow) {
      // At most `perRow` cards always fit at `minGap`, so shrinking the slack above it is enough.
      const slack = gaps.reduce((sum, g) => sum + (g - minGap), 0);
      for (let i = 0; i < gaps.length; i++) gaps[i] = gaps[i]! - ((gaps[i]! - minGap) * excess) / slack;
    }

    const offsets: number[] = [];
    let cursor = 0;
    items.forEach((it, i) => {
      offsets.push(cursor);
      cursor += it.size.width + (gaps[i] ?? 0);
    });
    const rowWidth = cursor;

    // Rigid shift that best matches the desired centers, then clamp into the corridor.
    const meanShift =
      items.reduce((sum, it, i) => sum + desired[i]! - (offsets[i]! + it.size.width / 2), 0) / items.length;
    const start = Math.min(Math.max(meanShift, left), Math.max(left, right - rowWidth));

    items.forEach((it, i) => {
      const x = start + offsets[i]!;
      xs[it.id] = x;
      centers.set(it.id, x + it.size.width / 2);
    });
  }
  return xs;
}

/**
 * Splits a wide TB layer into balanced rows. Cards whose flow continues
 * downward come first and dead-end sinks, which only take an input on their
 * top edge, sink to the last rows so they never sit above the branches that
 * keep going. Among the rest, cards follow the row of their parents, so a
 * parent on an upper row feeds a child on an upper row. Each row keeps ELK's
 * crossing-minimized left-to-right order.
 */
function assignTbTracks(
  ordered: readonly PlacedNode[],
  trackCount: number,
  upstream: ReadonlyMap<string, readonly string[]>,
  outDegree: ReadonlyMap<string, number>,
  rowOf: ReadonlyMap<string, number>,
): PlacedNode[][] {
  const parentRow = (id: string) => {
    const rowsAbove = (upstream.get(id) ?? []).map((p) => rowOf.get(p)).filter((r): r is number => r !== undefined);
    return rowsAbove.length === 0 ? -1 : rowsAbove.reduce((a, b) => a + b, 0) / rowsAbove.length;
  };
  const ranked = ordered
    .map((item, idx) => ({ item, idx, sink: (outDegree.get(item.id) ?? 0) === 0 ? 1 : 0, parent: parentRow(item.id) }))
    .sort((a, b) => a.sink - b.sink || a.parent - b.parent || a.idx - b.idx);

  const base = Math.floor(ordered.length / trackCount);
  const extra = ordered.length % trackCount;
  const tracks: PlacedNode[][] = [];
  let cursor = 0;
  for (let t = 0; t < trackCount; t++) {
    const size = base + (t < extra ? 1 : 0);
    const chunk = ranked.slice(cursor, cursor + size);
    cursor += size;
    tracks.push(chunk.sort((a, b) => a.idx - b.idx).map((r) => r.item));
  }
  return tracks;
}

/**
 * Walks TB rows top to bottom and pushes a row (and everything below it)
 * down until every incoming edge has at least `MIN_EDGE_VERTICAL_GAP` of
 * vertical room above it. Rows move rigidly, so spacing between later rows
 * is preserved and no overlaps appear.
 */
function enforceVerticalClearance(
  rows: readonly LayoutRow[],
  positions: Record<string, Point>,
  upstream: ReadonlyMap<string, readonly string[]>,
): void {
  const rowOf = new Map<string, number>();
  const heightOf = new Map<string, number>();
  rows.forEach((row, i) => {
    for (const it of row.items) {
      rowOf.set(it.id, i);
      heightOf.set(it.id, it.size.height);
    }
  });
  let shift = 0;
  rows.forEach((row, i) => {
    for (const it of row.items) positions[it.id]!.y += shift;
    let delta = 0;
    for (const it of row.items) {
      for (const parent of upstream.get(it.id) ?? []) {
        const parentRow = rowOf.get(parent);
        if (parentRow === undefined || parentRow >= i) continue;
        const required = positions[parent]!.y + heightOf.get(parent)! + MIN_EDGE_VERTICAL_GAP;
        delta = Math.max(delta, required - positions[it.id]!.y);
      }
    }
    if (delta > 0) {
      for (const it of row.items) positions[it.id]!.y += delta;
      shift += delta;
    }
  });
}

/**
 * Splits any layer that has more than `MAX_NODES_PER_TRACK[direction]` siblings
 * into interleaved, staggered sub-tracks so wide fan-outs stay compact and
 * readable instead of collapsing into a single towering column or ribbon row.
 * Downstream layers shift forward along the flow axis so overlaps never occur.
 * In TB every row is then re-placed horizontally by `compactRowsIntoCorridor`.
 */
function wrapWideLayers(
  nodes: readonly GraphNode[],
  positions: Record<string, Point>,
  direction: LayoutDirection,
  flowEdges: readonly { from: string; to: string }[],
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

  const upstream = new Map<string, string[]>();
  const outDegree = new Map<string, number>();
  for (const { from, to } of flowEdges) {
    const list = upstream.get(to);
    if (list) list.push(from);
    else upstream.set(to, [from]);
    outDegree.set(from, (outDegree.get(from) ?? 0) + 1);
  }

  const nextPositions: Record<string, Point> = {};
  let primaryShift = 0;
  let wrappedAny = false;
  const rows: LayoutRow[] = [];
  const rowOf = new Map<string, number>();
  const pushRow = (row: LayoutRow) => {
    for (const it of row.items) rowOf.set(it.id, rows.length);
    rows.push(row);
  };

  for (const layer of layers) {
    if (layer.items.length <= maxPerTrack) {
      for (const item of layer.items) {
        nextPositions[item.id] = horizontal
          ? { x: item.x + primaryShift, y: item.y }
          : { x: item.x, y: item.y + primaryShift };
      }
      pushRow({ items: [...layer.items].sort((a, b) => crossOf(a) - crossOf(b)), track: 0 });
      continue;
    }

    wrappedAny = true;
    // Preserve ELK's crossing-minimized ordering along the cross axis.
    const ordered = [...layer.items].sort((a, b) => crossOf(a) - crossOf(b));
    const origCrossMin = crossOf(ordered[0]!);
    const origCrossMax = Math.max(...ordered.map((it) => crossOf(it) + crossSpan(it.size)));
    const origCrossCenter = (origCrossMin + origCrossMax) / 2;

    const trackCount = Math.ceil(ordered.length / maxPerTrack);
    let tracks: PlacedNode[][];
    if (horizontal) {
      // Interleave across tracks so adjacent siblings keep nearby cross ranks
      // and edges slip through staggered gaps instead of cutting across cards.
      tracks = Array.from({ length: trackCount }, () => []);
      ordered.forEach((item, idx) => {
        tracks[idx % trackCount]!.push(item);
      });
    } else {
      // TB re-places x afterwards, so only row membership matters here.
      tracks = assignTbTracks(ordered, trackCount, upstream, outDegree, rowOf);
    }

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
    tracks.forEach((items, track) => pushRow({ items, track }));

    primaryShift += Math.max(0, wrappedPrimarySpan - origPrimarySpan);
  }

  if (!horizontal) {
    enforceVerticalClearance(rows, nextPositions, upstream);
    // TB rows are re-placed in the 3-card corridor; sub-track y positions stay as computed above.
    const xs = compactRowsIntoCorridor(rows, flowEdges);
    for (const item of placed) nextPositions[item.id]!.x = xs[item.id]!;
  }

  if (horizontal && !wrappedAny) {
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
  // TB rows may all sit right of the corridor's left edge, so pull them back flush with the padding.
  const shiftX = !horizontal || minX < LAYOUT_PADDING ? LAYOUT_PADDING - minX : 0;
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

type FlowEdge = { id: string; from: string; to: string };

/** Connected components over the flow edges, largest first, ties in input order. */
function connectedComponents(nodes: readonly GraphNode[], flowEdges: readonly FlowEdge[]): GraphNode[][] {
  const parent = new Map<string, string>(nodes.map((n) => [n.id, n.id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  for (const { from, to } of flowEdges) parent.set(find(from), find(to));
  const groups = new Map<string, GraphNode[]>();
  for (const n of nodes) {
    const key = find(n.id);
    const group = groups.get(key);
    if (group) group.push(n);
    else groups.set(key, [n]);
  }
  // `sort` is stable, so equal-sized components keep their first node's input order.
  return [...groups.values()].sort((a, b) => b.length - a.length);
}

/**
 * Lays out each disconnected TB component on its own and packs them into
 * shelves no wider than the 3-card corridor, largest component first.
 *
 * A single ELK run would start every component at the top and let
 * `wrapWideLayers` merge their layers by y, so a short side chain such as a
 * lone symptom and its hypothesis would land among the main graph's top rows
 * and share its wrapped tracks. Packing per component keeps the main flow
 * clean, and small components sit side by side below it.
 */
async function layoutTbComponents(
  components: readonly GraphNode[][],
  flowEdges: readonly FlowEdge[],
  sizes?: Readonly<Record<string, NodeSize>>,
): Promise<LayoutResult> {
  const all = components.flat();
  const maxWidth = Math.max(...all.map((n) => nodeSize(n, sizes).width));
  const perRow = MAX_NODES_PER_TRACK.DOWN;
  const shelfLimit = LAYOUT_PADDING + perRow * maxWidth + (perRow - 1) * TRACK_CROSS_GAP.DOWN;

  const results = await Promise.all(
    components.map((group) => {
      const ids = new Set(group.map((n) => n.id));
      return layoutConnected(group, flowEdges.filter((e) => ids.has(e.from)), 'DOWN', sizes);
    }),
  );

  const positions: Record<string, Point> = {};
  let shelfTop = LAYOUT_PADDING;
  let shelfHeight = 0;
  let cursorX = LAYOUT_PADDING;
  let shelfEmpty = true;
  let width = 0;
  let height = 0;
  components.forEach((group, i) => {
    const local = results[i]!.positions;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const n of group) {
      const p = local[n.id]!;
      const s = nodeSize(n, sizes);
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + s.width);
      maxY = Math.max(maxY, p.y + s.height);
    }
    const contentWidth = maxX - minX;
    if (!shelfEmpty && cursorX + contentWidth > shelfLimit) {
      shelfTop += shelfHeight + COMPONENT_GAP;
      shelfHeight = 0;
      cursorX = LAYOUT_PADDING;
      shelfEmpty = true;
    }
    const dx = cursorX - minX;
    const dy = shelfTop - minY;
    for (const n of group) {
      const p = local[n.id]!;
      const s = nodeSize(n, sizes);
      const placed = { x: Math.round(p.x + dx), y: Math.round(p.y + dy) };
      positions[n.id] = placed;
      width = Math.max(width, placed.x + s.width + LAYOUT_PADDING);
      height = Math.max(height, placed.y + s.height + LAYOUT_PADDING);
    }
    cursorX += contentWidth + COMPONENT_CROSS_GAP;
    shelfHeight = Math.max(shelfHeight, maxY - minY);
    shelfEmpty = false;
  });
  return { positions, width, height };
}

/**
 * Lays out the visible graph. `layoutLinks` are extra ordering constraints in
 * flow direction that are never drawn, e.g. bridges across nodes hidden by a
 * filter (`computeTransitiveLayoutEdges`), so downstream cards keep their
 * layer instead of floating up to the top row. They take part in layering,
 * component grouping, row centering and vertical clearance like real edges.
 */
export async function computeElkLayout(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  direction: LayoutDirection,
  sizes?: Readonly<Record<string, NodeSize>>,
  layoutLinks: readonly { from: string; to: string }[] = [],
): Promise<LayoutResult> {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const flowEdges: FlowEdge[] = edges
    .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))
    .map((e) => ({ id: e.id, ...flowEndpoints(e) }));
  const linked = new Set(flowEdges.map(({ from, to }) => `${from}\u0000${to}`));
  for (const { from, to } of layoutLinks) {
    const key = `${from}\u0000${to}`;
    if (from === to || !nodeIds.has(from) || !nodeIds.has(to) || linked.has(key)) continue;
    linked.add(key);
    flowEdges.push({ id: `__layout__:${from}->${to}`, from, to });
  }

  if (direction === 'DOWN') {
    const components = connectedComponents(nodes, flowEdges);
    if (components.length > 1) return layoutTbComponents(components, flowEdges, sizes);
  }
  return layoutConnected(nodes, flowEdges, direction, sizes);
}

/** One ELK run followed by layer wrapping (and the TB corridor pass). */
async function layoutConnected(
  nodes: readonly GraphNode[],
  flowEdges: readonly FlowEdge[],
  direction: LayoutDirection,
  sizes?: Readonly<Record<string, NodeSize>>,
): Promise<LayoutResult> {
  const root: ElkNode = {
    id: '__root__',
    layoutOptions: {
      ...BASE_OPTIONS,
      'elk.direction': direction,
      // Extra breathing room between layers lets Bezier curves arc cleanly and keeps labels off cards.
      'elk.layered.spacing.nodeNodeBetweenLayers': direction === 'RIGHT' ? '220' : String(MIN_EDGE_VERTICAL_GAP),
    },
    children: nodes.map((n) => ({ id: n.id, ...nodeSize(n, sizes) })),
    edges: flowEdges.map(({ id, from, to }) => ({ id, sources: [from], targets: [to] })),
  };

  const elk = await getElk();
  const laidOut = await elk.layout(root);

  const positions: Record<string, Point> = {};
  for (const child of laidOut.children ?? []) {
    positions[child.id] = { x: child.x ?? 0, y: child.y ?? 0 };
  }
  return wrapWideLayers(nodes, positions, direction, flowEdges, sizes);
}

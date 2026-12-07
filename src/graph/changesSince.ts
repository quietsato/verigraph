import type { GraphEvent } from '../domain/events.ts';
import type { GraphNode, HypothesisGraph } from '../domain/types.ts';

/**
 * Spike: what changed in a graph since a baseline time, so a reader who looked
 * away can see which nodes were added and how the others read before.
 */

/** Where the baseline sits: the reader's last "seen" click, the start of the latest burst of writes, or a fixed time ago. */
export type SinceMode = 'seen' | 'burst' | 'window';
export const SINCE_MODES: readonly SinceMode[] = ['seen', 'burst', 'window'];

/** Fields a reader sees on a card or in the details. Flags such as `awaitingHuman` or `stale` are not changes of content. */
const FIELDS = ['title', 'summary', 'detail', 'status', 'polarity', 'doneWhen'] as const;
export type ChangedField = (typeof FIELDS)[number];

export type SinceChange = { kind: 'added' } | { kind: 'updated'; before: GraphNode; fields: readonly ChangedField[] };

// ponytail: a quiet gap stands in for "the agent's last reply", since the server never sees chat turns.
// Report turn ends from a Stop hook if the gap proves too coarse.
export const BURST_GAP_MS = 90_000;
export const WINDOW_MS = 10 * 60_000;

const timeOf = (event: GraphEvent): number => Date.parse(event.timestamp);

/** The time the latest burst of writes began after: the newest event that a gap of `gapMs` separates from its successor. */
export function burstBaseline(events: readonly GraphEvent[], gapMs = BURST_GAP_MS): number {
  for (let i = events.length - 1; i > 0; i--) {
    if (timeOf(events[i]!) - timeOf(events[i - 1]!) > gapMs) return timeOf(events[i - 1]!);
  }
  return Number.NEGATIVE_INFINITY;
}

/** Nodes as they were at `baseline`, replayed from the event log (oldest first). */
function nodesAt(events: readonly GraphEvent[], baseline: number): Map<string, GraphNode> {
  const nodes = new Map<string, GraphNode>();
  for (const event of events) {
    if (timeOf(event) > baseline) break;
    switch (event.type) {
      case 'snapshot':
        nodes.clear();
        for (const node of Object.values((event.payload as { graph: HypothesisGraph }).graph.nodes)) nodes.set(node.id, node);
        break;
      case 'node_added':
      case 'node_updated': {
        const { node } = event.payload as { node: GraphNode };
        nodes.set(node.id, node);
        break;
      }
      case 'status_changed': {
        const { hypothesisId, status, summary, detail } = event.payload as {
          hypothesisId: string;
          status: string;
          summary?: string;
          detail?: string;
        };
        const prev = nodes.get(hypothesisId);
        if (prev) {
          nodes.set(hypothesisId, {
            ...prev,
            status,
            ...(summary !== undefined ? { summary } : {}),
            ...(detail !== undefined ? { detail } : {}),
          } as GraphNode);
        }
        break;
      }
      case 'drafts_sent':
        for (const node of (event.payload as { nodes: readonly GraphNode[] }).nodes) nodes.set(node.id, node);
        break;
    }
  }
  return nodes;
}

/**
 * Nodes of `graph` that were added or read differently at `baseline`.
 * Empty when the log has nothing at or before the baseline to compare with
 * and the baseline is a real time: an unknown past is not news.
 */
export function changesSince(events: readonly GraphEvent[], baseline: number, graph: HypothesisGraph): Map<string, SinceChange> {
  const changes = new Map<string, SinceChange>();
  const before = nodesAt(events, baseline);
  if (before.size === 0 && Number.isFinite(baseline) && (events.length === 0 || timeOf(events[0]!) > baseline)) {
    // The log starts after the baseline: everything in it is new since then.
    for (const node of Object.values(graph.nodes)) if (Date.parse(node.createdAt) > baseline) changes.set(node.id, { kind: 'added' });
    return changes;
  }
  for (const node of Object.values(graph.nodes)) {
    const prev = before.get(node.id);
    if (!prev) {
      changes.set(node.id, { kind: 'added' });
      continue;
    }
    const read = (n: GraphNode, f: ChangedField): unknown => (n as unknown as Record<string, unknown>)[f];
    const fields = FIELDS.filter((f) => read(prev, f) !== read(node, f));
    if (fields.length > 0) changes.set(node.id, { kind: 'updated', before: prev, fields });
  }
  return changes;
}

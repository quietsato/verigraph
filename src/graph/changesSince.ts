import type { GraphEvent } from '../domain/events.ts';
import type { GraphNode, HypothesisGraph } from '../domain/types.ts';

/**
 * What changed in a graph since a baseline time, so a reader who looked
 * away can see which nodes were added and how the others read before.
 */

/** Fields a reader sees on a card or in the details. Flags such as `awaitingHuman` or `stale` are not changes of content. */
export const CHANGED_FIELDS = ['title', 'summary', 'detail', 'status', 'polarity', 'doneWhen', 'retracted', 'retractedReason', 'source', 'references', 'constraints'] as const;
export type ChangedField = (typeof CHANGED_FIELDS)[number];

export type SinceChange = { kind: 'added' } | { kind: 'updated'; before: GraphNode; fields: readonly ChangedField[] };

/** Compare the content of sources and constraints even across separate history/graph responses. */
export function fieldText(node: GraphNode, field: ChangedField): string {
  if (field === 'references') return node.references?.map(ref => ref.title + ' <' + ref.url + '>').join('\n') ?? '';
  if (field === 'constraints') return node.kind === 'objective' ? node.constraints?.join('\n') ?? '' : '';
  if (field === 'retracted') return node.kind === 'evidence' && node.retracted ? '✓' : '';
  return String((node as unknown as Record<string, unknown>)[field] ?? '');
}

const timeOf = (event: GraphEvent): number => Date.parse(event.timestamp);

/** Replays one logged event onto `nodes`, the graph's nodes by id. */
function applyEvent(nodes: Map<string, GraphNode>, event: GraphEvent): void {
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
      const { hypothesisId, status, summary, detail, references } = event.payload as {
        hypothesisId: string;
        status: string;
        summary?: string;
        detail?: string;
        references?: GraphNode['references'];
      };
      const prev = nodes.get(hypothesisId);
      if (prev) {
        // The store clears the node's own outdated mark when it changes status.
        const { stale: _stale, ...rest } = prev;
        nodes.set(hypothesisId, {
          ...rest,
          status,
          ...(summary !== undefined ? { summary } : {}),
          ...(detail !== undefined ? { detail } : {}),
          ...(references !== undefined ? { references } : {}),
        } as GraphNode);
      }
      break;
    }
    case 'drafts_sent':
      for (const node of (event.payload as { nodes: readonly GraphNode[] }).nodes) nodes.set(node.id, node);
      break;
  }
}

/** Nodes as they were at `baseline`, replayed from the event log (oldest first). */
function nodesAt(events: readonly GraphEvent[], baseline: number): Map<string, GraphNode> {
  const nodes = new Map<string, GraphNode>();
  for (const event of events) {
    if (timeOf(event) > baseline) break;
    applyEvent(nodes, event);
  }
  return nodes;
}

/** For each `node_updated` and `status_changed` in the log (oldest first), the node as it read just before, by event id; absent when the log does not reach back to it. */
export function nodesBeforeUpdates(events: readonly GraphEvent[]): Map<string, GraphNode> {
  const nodes = new Map<string, GraphNode>();
  const before = new Map<string, GraphNode>();
  for (const event of events) {
    const id = event.type === 'node_updated' ? event.payload.nodeId : event.type === 'status_changed' ? event.payload.hypothesisId : undefined;
    const prev = id && nodes.get(id);
    if (prev) before.set(event.id, prev);
    applyEvent(nodes, event);
  }
  return before;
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
      // A log begun after the investigation leaves out the nodes nobody touched since, so only a later creation time means added.
      if (!(Date.parse(node.createdAt) <= baseline)) changes.set(node.id, { kind: 'added' });
      continue;
    }
    const fields = CHANGED_FIELDS.filter((f) => fieldText(prev, f) !== fieldText(node, f));
    if (fields.length > 0) changes.set(node.id, { kind: 'updated', before: prev, fields });
  }
  return changes;
}

import { isStaleMarkEvent, type GraphEvent } from '../domain/events.ts';
import type { HypothesisGraph } from '../domain/types.ts';

/**
 * Pure helpers behind the "auto-follow the latest updated node" mode: which
 * node the canvas should move to after a batch of streamed events, or right
 * after the mode is switched on.
 */

const timeOf = (iso: string): number => {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
};

/** Hypotheses or next actions an evidence node backs through `supports` / `refutes` edges, in edge order. */
function evidenceHosts(graph: HypothesisGraph, evidenceId: string): string[] {
  const hosts: string[] = [];
  for (const edge of Object.values(graph.edges)) {
    if (edge.source !== evidenceId || (edge.relation !== 'supports' && edge.relation !== 'refutes')) continue;
    if (!hosts.includes(edge.target)) hosts.push(edge.target);
  }
  return hosts;
}

/**
 * The id the canvas can actually focus for `id`. A visible node is itself.
 * Evidence hidden by a filter falls back to its first visible host card, so
 * a new evidence row still moves the view to the hypothesis it lands on.
 * Without `visibleIds` every existing node counts as visible.
 * Returns null when the node is gone or nothing of it is on the canvas.
 */
export function resolveFocusTarget(
  graph: HypothesisGraph,
  id: string,
  visibleIds?: ReadonlySet<string>,
): string | null {
  const node = graph.nodes[id];
  if (!node) return null;
  if (!visibleIds || visibleIds.has(id)) return id;
  if (node.kind !== 'evidence') return null;
  return evidenceHosts(graph, id).find((hostId) => visibleIds.has(hostId)) ?? null;
}

/**
 * The node with the newest `updatedAt`. Ties go to the node inserted later,
 * since `GraphStore` keeps `nodes` in creation order. With `visibleIds`,
 * nodes that have no card on the canvas, neither their own nor a visible
 * host for attached evidence, are skipped.
 */
export function findLatestUpdatedNodeId(graph: HypothesisGraph, visibleIds?: ReadonlySet<string>): string | null {
  let latestId: string | null = null;
  let latestTime = Number.NEGATIVE_INFINITY;
  for (const [id, node] of Object.entries(graph.nodes)) {
    if (visibleIds && resolveFocusTarget(graph, id, visibleIds) === null) continue;
    const time = timeOf(node.updatedAt);
    if (latestId === null || time >= latestTime) {
      latestId = id;
      latestTime = time;
    }
  }
  return latestId;
}

/** The node an event is "about", or undefined when the event should not move the view. */
function subjectOf(event: GraphEvent, graph: HypothesisGraph, addedInBatch: ReadonlySet<string>): string | undefined {
  switch (event.type) {
    case 'node_added':
      return event.payload.node.id;
    case 'status_changed':
      return event.payload.hypothesisId;
    case 'node_updated': {
      // A stale mark is a side effect on downstream nodes; the write that caused it is the news.
      // `isStaleMarkEvent` is a type guard, so read the id before it narrows `event` away.
      const { nodeId } = event.payload;
      return isStaleMarkEvent(event) ? undefined : nodeId;
    }
    case 'edge_added': {
      const { edge } = event.payload;
      if ((edge.relation === 'supports' || edge.relation === 'refutes') && graph.nodes[edge.source]?.kind === 'evidence') {
        // New evidence is the news itself; linking existing evidence changes its host card.
        return addedInBatch.has(edge.source) ? edge.source : edge.target;
      }
      return edge.target;
    }
    default:
      return undefined;
  }
}

/**
 * Picks the node to focus after the events newer than `afterSeq`.
 * `events` is newest first, as kept in `GraphStreamState.recentEvents`; only
 * the leading run with `seq > afterSeq` is considered, so events from before
 * a reset with a higher seq never leak in. The chronologically last
 * meaningful change wins; a snapshot discards what came before it and
 * contributes the latest updated node of its graph. `graph` is the current
 * graph, used to drop nodes that no longer exist and, with `visibleIds`, to
 * skip changes that have no card on the canvas.
 */
export function targetNodeIdFromEvents(
  events: readonly GraphEvent[],
  afterSeq: number,
  graph: HypothesisGraph,
  visibleIds?: ReadonlySet<string>,
): { nodeId: string | null; maxSeq: number } {
  const fresh: GraphEvent[] = [];
  for (const event of events) {
    if (event.seq <= afterSeq) break;
    fresh.push(event);
  }
  fresh.reverse();

  let maxSeq = afterSeq;
  const addedInBatch = new Set<string>();
  let candidates: string[] = [];
  for (const event of fresh) {
    maxSeq = Math.max(maxSeq, event.seq);
    if (event.type === 'snapshot') {
      addedInBatch.clear();
      const latest = findLatestUpdatedNodeId(event.payload.graph, visibleIds);
      candidates = latest ? [latest] : [];
      continue;
    }
    if (event.type === 'node_added') addedInBatch.add(event.payload.node.id);
    const subject = subjectOf(event, graph, addedInBatch);
    if (subject !== undefined) candidates.push(subject);
  }

  for (let i = candidates.length - 1; i >= 0; i--) {
    const id = candidates[i]!;
    if (resolveFocusTarget(graph, id, visibleIds) !== null) return { nodeId: id, maxSeq };
  }
  return { nodeId: null, maxSeq };
}

export type NodeChangeKind = 'added' | 'updated';

/**
 * The cards that changed in `events` (newest first, as in `recentEvents`),
 * for the change highlight on the canvas. A node added in the batch is
 * `added`; anything else that moved, including a card that only received a
 * new evidence row, is `updated`. Snapshots and stale marks highlight
 * nothing: a snapshot is a (re)load, not news, and a stale mark already has
 * its own pill.
 */
export function changedNodesFromEvents(
  events: readonly GraphEvent[],
  graph: HypothesisGraph,
  visibleIds?: ReadonlySet<string>,
): Map<string, NodeChangeKind> {
  const changes = new Map<string, NodeChangeKind>();
  const addedInBatch = new Set<string>();
  for (const event of [...events].reverse()) {
    if (event.type === 'snapshot') continue;
    if (event.type === 'node_added') addedInBatch.add(event.payload.node.id);
    const subject = subjectOf(event, graph, addedInBatch);
    if (subject === undefined) continue;
    const id = resolveFocusTarget(graph, subject, visibleIds);
    if (id === null) continue;
    const kind: NodeChangeKind = id === subject && addedInBatch.has(id) ? 'added' : 'updated';
    if (changes.get(id) !== 'added') changes.set(id, kind);
  }
  return changes;
}

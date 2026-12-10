import { validateEdgeAddition } from './dagValidator.ts';
import type { GraphEvent } from './events.ts';
import type { GraphEdge, GraphNode, HypothesisGraph } from './types.ts';

/**
 * Client-side projection of a `GraphEvent` stream.
 *
 * `applyGraphEvent` is pure and idempotent: re-delivered events (same id) and
 * stale events (seq already applied) leave the state untouched, so it is safe
 * to feed it from an at-least-once transport such as SSE with reconnects.
 */

/** Maximum number of events kept in `recentEvents`. */
export const RECENT_EVENT_LIMIT = 100;

export interface GraphStreamState {
  graph: HypothesisGraph;
  /** Highest seq applied so far (0 before any event). */
  lastSeq: number;
  /** Ids applied since the last snapshot. */
  seenEventIds: ReadonlySet<string>;
  /** Applied events, newest first, bounded by `RECENT_EVENT_LIMIT`. */
  recentEvents: readonly GraphEvent[];
}

const EMPTY_GRAPH: HypothesisGraph = { nodes: {}, edges: {}, memos: {}, version: 0 };

export function createInitialStreamState(graph: HypothesisGraph = EMPTY_GRAPH): GraphStreamState {
  return { graph, lastSeq: 0, seenEventIds: new Set(), recentEvents: [] };
}

function recordEvent(recent: readonly GraphEvent[], event: GraphEvent): readonly GraphEvent[] {
  return [event, ...recent].slice(0, RECENT_EVENT_LIMIT);
}

function hasNode(graph: HypothesisGraph, id: string): boolean {
  return Object.hasOwn(graph.nodes, id);
}

/**
 * Mirrors `GraphStore`: an update's `updatedBy` is its actor, and an
 * unattributed update clears it. `createdBy` is never touched by updates.
 */
function withUpdatedBy(node: GraphNode, updatedBy: GraphNode['updatedBy']): GraphNode {
  if (updatedBy) return { ...node, updatedBy } as GraphNode;
  const { updatedBy: _previous, ...rest } = node;
  return rest as GraphNode;
}

/** Returns the next `nodes`/`edges`/`memos` maps, or the current ones when the event is a no-op. */
function reduceGraphContent(
  graph: HypothesisGraph,
  event: Exclude<GraphEvent, { type: 'snapshot' }>,
): Omit<HypothesisGraph, 'version'> {
  const unchanged = { nodes: graph.nodes, edges: graph.edges, memos: graph.memos ?? {} };

  switch (event.type) {
    case 'memo_added': {
      const { memo } = event.payload;
      return { ...unchanged, memos: { ...unchanged.memos, [memo.id]: memo } };
    }

    case 'memo_resolved': {
      const { memoId, memo, withdrawn } = event.payload;
      if (!Object.hasOwn(unchanged.memos, memoId)) return unchanged;
      const memos = { ...unchanged.memos };
      // An agent's resolution archives the memo; a withdrawal deletes it.
      if (withdrawn) delete memos[memoId];
      else memos[memoId] = memo;
      return { ...unchanged, memos };
    }

    case 'drafts_sent': {
      const nodes = { ...graph.nodes };
      for (const node of event.payload.nodes) if (Object.hasOwn(nodes, node.id)) nodes[node.id] = node;
      const memos = { ...unchanged.memos };
      for (const memo of event.payload.memos) if (Object.hasOwn(memos, memo.id)) memos[memo.id] = memo;
      return { ...unchanged, nodes, memos };
    }

    case 'node_added': {
      const { node } = event.payload;
      return { ...unchanged, nodes: { ...graph.nodes, [node.id]: node } };
    }

    case 'node_updated': {
      const { nodeId, node, patch } = event.payload;
      if (!hasNode(graph, nodeId)) return unchanged;
      const current = graph.nodes[nodeId]!;
      // The full node carries createdBy/updatedBy as the store committed them;
      // the patch-only fallback rebuilds attribution from the event actor.
      const next: GraphNode =
        node && node.id === nodeId && node.kind === current.kind
          ? node
          : withUpdatedBy({ ...current, ...patch, id: nodeId, kind: current.kind } as GraphNode, event.actor);
      return { ...unchanged, nodes: { ...graph.nodes, [nodeId]: next } };
    }

    case 'status_changed': {
      const { hypothesisId, status, summary, detail, references, updatedAt, updatedBy } = event.payload;
      if (!hasNode(graph, hypothesisId)) return unchanged;
      const current = graph.nodes[hypothesisId]!;
      if (current.kind !== 'hypothesis') return unchanged;
      // Mirrors `GraphStore`: a status change re-asserts the hypothesis, so its stale flag goes.
      const { stale: _cleared, ...rest } = current;
      const next: GraphNode = withUpdatedBy(
        {
          ...rest,
          status,
          ...(summary !== undefined ? { summary } : {}),
          ...(detail !== undefined ? { detail } : {}),
          ...(references !== undefined ? { references } : {}),
          updatedAt,
        },
        updatedBy ?? event.actor,
      );
      return { ...unchanged, nodes: { ...graph.nodes, [hypothesisId]: next } };
    }

    case 'edge_added': {
      const { edge } = event.payload;
      // Covers duplicate ids, duplicate (source, target, relation), dangling
      // endpoints and cycles: any of them leaves the client graph untouched.
      if (validateEdgeAddition(graph, edge).length > 0) return unchanged;
      return { ...unchanged, edges: { ...graph.edges, [edge.id]: edge } };
    }

    case 'edge_removed': {
      const { edgeId } = event.payload;
      if (!Object.hasOwn(graph.edges, edgeId)) return unchanged;
      const edges: Record<string, GraphEdge> = { ...graph.edges };
      delete edges[edgeId];
      return { ...unchanged, edges };
    }
  }
}

export function applyGraphEvent(state: GraphStreamState, event: GraphEvent): GraphStreamState {
  if (state.seenEventIds.has(event.id)) return state;

  if (event.type === 'snapshot') {
    return {
      graph: event.payload.graph,
      lastSeq: event.seq,
      seenEventIds: new Set([event.id]),
      recentEvents: recordEvent(state.recentEvents, event),
    };
  }

  if (event.seq > 0 && event.seq <= state.lastSeq) return state;

  const content = reduceGraphContent(state.graph, event);
  const seenEventIds = new Set(state.seenEventIds);
  seenEventIds.add(event.id);
  return {
    graph: { ...content, version: Math.max(state.graph.version, event.version) },
    lastSeq: Math.max(state.lastSeq, event.seq),
    seenEventIds,
    recentEvents: recordEvent(state.recentEvents, event),
  };
}

/** Folds a sequence of events into a state. */
export function applyGraphEvents(state: GraphStreamState, events: Iterable<GraphEvent>): GraphStreamState {
  let next = state;
  for (const event of events) next = applyGraphEvent(next, event);
  return next;
}

/**
 * The graph as it stood at `version`, replayed from the log (oldest first).
 * Undefined when the log does not reach back that far, or a snapshot after
 * `version` replaced the graph, so a comparison with today would mislead.
 */
export function graphAtVersion(events: readonly GraphEvent[], version: number): HypothesisGraph | undefined {
  const first = events[0];
  if (version > 0 && !(first && first.version <= version && (first.type === 'snapshot' || first.version <= 1))) return undefined;
  if (events.some((e) => e.type === 'snapshot' && e.version > version)) return undefined;
  const upTo = events.filter((e) => e.version <= version);
  return { ...applyGraphEvents(createInitialStreamState(), upTo).graph, version };
}

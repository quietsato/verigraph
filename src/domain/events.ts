import type { ActorMeta } from './workspace.ts';
import type { GraphEdge, GraphNode, HypothesisGraph, HypothesisStatus, Memo, NodeReference, RequestAnswer, Timestamp } from './types.ts';

/**
 * Domain events emitted by `GraphStore`. They describe graph changes only;
 * how they are transported (SSE, WebSocket, in-process) is decided elsewhere.
 */

export type GraphEventType =
  | 'snapshot'
  | 'node_added'
  | 'node_updated'
  | 'status_changed'
  | 'edge_added'
  | 'edge_removed'
  | 'memo_added'
  | 'memo_resolved'
  | 'drafts_sent';

export const GRAPH_EVENT_TYPES: readonly GraphEventType[] = [
  'snapshot',
  'node_added',
  'node_updated',
  'status_changed',
  'edge_added',
  'edge_removed',
  'memo_added',
  'memo_resolved',
  'drafts_sent',
];

export interface SnapshotPayload {
  graph: HypothesisGraph;
}

export interface NodeAddedPayload {
  node: GraphNode;
}

export interface NodeUpdatedPayload {
  nodeId: string;
  /** Fields that changed, excluding the store-managed `updatedAt`. */
  patch: Partial<GraphNode>;
  /** Node state after the patch. */
  node: GraphNode;
  /** Set when this update cleared a request to an agent and the agent said what came of it. */
  resolution?: RequestResolution;
  /** The answer the user accepted when this update settled their question. */
  settled?: RequestAnswer;
  /** The answer the user rejected when this update sent their question back. */
  sentBack?: RequestAnswer;
  /** The user withdrew their question, and the request held behind it took its place. */
  heldReleased?: true;
}

/** What an agent did about a request it cleared: the nodes that hold the result, and a word on it. */
export interface RequestResolution {
  nodeIds: readonly string[];
  note?: string;
}

export interface StatusChangedPayload {
  hypothesisId: string;
  previousStatus: HypothesisStatus;
  status: HypothesisStatus;
  summary?: string;
  /** Present only when the status change also replaced the verification details. */
  detail?: string;
  /** Present only when the status change also replaced the references. */
  references?: readonly NodeReference[];
  updatedAt: Timestamp;
  /** Session behind this change; absent when it was unattributed. */
  updatedBy?: ActorMeta;
}

export interface EdgeAddedPayload {
  edge: GraphEdge;
}

export interface EdgeRemovedPayload {
  edgeId: string;
}

export interface MemoAddedPayload {
  memo: Memo;
}

export interface MemoResolvedPayload {
  memoId: string;
  /**
   * The memo after the change: archived with its `resolution`, or as it was
   * when withdrawn, so the event log still shows what it said.
   */
  memo: Memo;
  /** Nodes the agent added or updated from the memo; empty when it made none or the memo was withdrawn. */
  nodeIds: readonly string[];
  /** What the agent did with the memo, or why it made no node. */
  note?: string;
  /** True when the user took the memo back before an agent handled it; the memo is then deleted, not archived. */
  withdrawn?: true;
}

/** The user sent every draft request and memo at once; each carries its state after sending. */
export interface DraftsSentPayload {
  nodes: readonly GraphNode[];
  memos: readonly Memo[];
}

export interface GraphEventPayloadMap {
  snapshot: SnapshotPayload;
  node_added: NodeAddedPayload;
  node_updated: NodeUpdatedPayload;
  status_changed: StatusChangedPayload;
  edge_added: EdgeAddedPayload;
  edge_removed: EdgeRemovedPayload;
  memo_added: MemoAddedPayload;
  memo_resolved: MemoResolvedPayload;
  drafts_sent: DraftsSentPayload;
}

export interface GraphEventEnvelope<T extends GraphEventType = GraphEventType> {
  id: string;
  /**
   * Monotonic sequence of the last applied change. A snapshot produced by
   * `GraphStore.createSnapshotEvent()` reuses the current seq, so the next
   * incremental event a subscriber receives is always `seq + 1`.
   */
  seq: number;
  type: T;
  timestamp: Timestamp;
  /** `graph.version` after this event was applied. */
  version: number;
  /** Session whose write produced this event, when attributed. */
  actor?: ActorMeta;
  payload: GraphEventPayloadMap[T];
}

export type SnapshotEvent = GraphEventEnvelope<'snapshot'>;
export type NodeAddedEvent = GraphEventEnvelope<'node_added'>;
export type NodeUpdatedEvent = GraphEventEnvelope<'node_updated'>;
export type StatusChangedEvent = GraphEventEnvelope<'status_changed'>;
export type EdgeAddedEvent = GraphEventEnvelope<'edge_added'>;
export type EdgeRemovedEvent = GraphEventEnvelope<'edge_removed'>;
export type MemoAddedEvent = GraphEventEnvelope<'memo_added'>;
export type MemoResolvedEvent = GraphEventEnvelope<'memo_resolved'>;
export type DraftsSentEvent = GraphEventEnvelope<'drafts_sent'>;

/** Discriminated union over `type`. */
export type GraphEvent = { [K in GraphEventType]: GraphEventEnvelope<K> }[GraphEventType];

export type GraphEventListener = (event: GraphEvent) => void;

/**
 * True for the `node_updated` a write emits as a side effect when it marks a
 * downstream node stale. Such events are not writes of their own.
 */
export function isStaleMarkEvent(event: GraphEvent): event is NodeUpdatedEvent {
  if (event.type !== 'node_updated') return false;
  const keys = Object.keys(event.payload.patch);
  return keys.length === 1 && keys[0] === 'stale';
}

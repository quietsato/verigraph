import type { ActorMeta } from './workspace';
import type { GraphEdge, GraphNode, HypothesisGraph, HypothesisStatus, NodeReference, Timestamp } from './types';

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
  | 'edge_removed';

export const GRAPH_EVENT_TYPES: readonly GraphEventType[] = [
  'snapshot',
  'node_added',
  'node_updated',
  'status_changed',
  'edge_added',
  'edge_removed',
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
}

export interface StatusChangedPayload {
  hypothesisId: string;
  previousStatus: HypothesisStatus;
  status: HypothesisStatus;
  confidence: number;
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

export interface GraphEventPayloadMap {
  snapshot: SnapshotPayload;
  node_added: NodeAddedPayload;
  node_updated: NodeUpdatedPayload;
  status_changed: StatusChangedPayload;
  edge_added: EdgeAddedPayload;
  edge_removed: EdgeRemovedPayload;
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

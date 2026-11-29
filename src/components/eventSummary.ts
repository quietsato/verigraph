import type { GraphEvent } from '../domain/events';
import { STATUS_META } from './presentation';

export interface EventSummary {
  /** Short human-readable description of what the event touched. */
  text: string;
  /** Node to select when the log row is clicked, if any. */
  nodeId?: string;
}

export function summarizeEvent(event: GraphEvent): EventSummary {
  switch (event.type) {
    case 'snapshot': {
      const { nodes, edges } = event.payload.graph;
      return { text: `${Object.keys(nodes).length} nodes · ${Object.keys(edges).length} edges · v${event.version}` };
    }
    case 'node_added': {
      const { node } = event.payload;
      return { text: `${node.id} · ${node.title}`, nodeId: node.id };
    }
    case 'node_updated': {
      const { nodeId, patch } = event.payload;
      const fields = Object.keys(patch);
      return { text: `${nodeId} · ${fields.length > 0 ? fields.join(', ') : 'updated'}`, nodeId };
    }
    case 'status_changed': {
      const { hypothesisId, previousStatus, status, confidence } = event.payload;
      return {
        text: `${hypothesisId} · ${STATUS_META[previousStatus].label} → ${STATUS_META[status].label} · ${confidence}%`,
        nodeId: hypothesisId,
      };
    }
    case 'edge_added': {
      const { edge } = event.payload;
      return { text: `${edge.source} —${edge.relation}→ ${edge.target}`, nodeId: edge.target };
    }
    case 'edge_removed':
      return { text: event.payload.edgeId };
  }
}

/** `HH:MM:SS` in UTC, matching the scenario's virtual clock. */
export function formatEventTime(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : date.toISOString().slice(11, 19);
}

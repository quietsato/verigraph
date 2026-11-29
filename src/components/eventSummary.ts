import type { GraphEvent } from '../domain/events';
import type { Messages } from '../i18n/messages';

export interface EventSummary {
  /** Short human-readable description of what the event touched. */
  text: string;
  /** Node to select when the log row is clicked, if any. */
  nodeId?: string;
}

/** Localizes free text carried by an event; identity for unknown text. */
export type ContentLocalizer = (text: string) => string;

export function summarizeEvent(
  event: GraphEvent,
  t: Messages,
  content: ContentLocalizer = (text) => text,
): EventSummary {
  switch (event.type) {
    case 'snapshot': {
      const { nodes, edges } = event.payload.graph;
      return { text: t.events.snapshot(Object.keys(nodes).length, Object.keys(edges).length, event.version) };
    }
    case 'node_added': {
      const { node } = event.payload;
      return { text: `${node.id} · ${content(node.title)}`, nodeId: node.id };
    }
    case 'node_updated': {
      const { nodeId, patch } = event.payload;
      // Patch keys are field names from the wire format, kept verbatim for engineers.
      const fields = Object.keys(patch);
      return { text: `${nodeId} · ${fields.length > 0 ? fields.join(', ') : t.events.updated}`, nodeId };
    }
    case 'status_changed': {
      const { hypothesisId, previousStatus, status, confidence } = event.payload;
      return {
        text: `${hypothesisId} · ${t.status[previousStatus]} → ${t.status[status]} · ${confidence}%`,
        nodeId: hypothesisId,
      };
    }
    case 'edge_added': {
      const { edge } = event.payload;
      return { text: `${edge.source} —${t.relation[edge.relation]}→ ${edge.target}`, nodeId: edge.target };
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

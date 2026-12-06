import type { GraphEvent } from '../domain/events.ts';
import type { Messages } from '../i18n/messages.ts';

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
      const { hypothesisId, previousStatus, status } = event.payload;
      return {
        text: `${hypothesisId} · ${t.status[previousStatus]} → ${t.status[status]}`,
        nodeId: hypothesisId,
      };
    }
    case 'edge_added': {
      const { edge } = event.payload;
      return { text: `${edge.source} —${t.relation[edge.relation]}→ ${edge.target}`, nodeId: edge.target };
    }
    case 'edge_removed':
      return { text: event.payload.edgeId };
    case 'memo_added': {
      const { memo } = event.payload;
      return { text: (memo.draft ? t.events.memoDrafted : t.events.memoAdded)(memo.id, firstLine(memo.text)) };
    }
    case 'memo_resolved': {
      const { memoId, nodeIds, note, withdrawn } = event.payload;
      if (withdrawn) return { text: t.events.memoWithdrawn(memoId) };
      if (nodeIds.length > 0) {
        return { text: t.events.memoResolved(memoId, nodeIds), nodeId: nodeIds[0]! };
      }
      return { text: t.events.memoDropped(memoId, note ?? '') };
    }
    case 'drafts_sent': {
      const { nodes, memos } = event.payload;
      return { text: t.events.draftsSent(nodes.length + memos.length) };
    }
  }
}

function firstLine(text: string): string {
  return text.trim().split('\n', 1)[0]!;
}

/** `HH:MM:SS` in UTC, matching the scenario's virtual clock. */
export function formatEventTime(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : date.toISOString().slice(11, 19);
}

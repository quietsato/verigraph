import type { GraphEvent, GraphEventType } from '../domain/events.ts';
import type { GraphEdge } from '../domain/types.ts';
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
  /** Edges known from earlier in the log, so a removed one reads like it was added. */
  removed?: ReadonlyMap<string, GraphEdge>,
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
      if (onlyOutdatedMark(event)) return { text: (patch.stale ? t.events.markedOutdated : t.events.clearedOutdated)([nodeId]), nodeId };
      const fields = Object.keys(patch).map((f) => (t.since.field as Record<string, string>)[f] ?? f);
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
    case 'edge_removed': {
      const edge = removed?.get(event.payload.edgeId);
      return edge ? { text: `${edge.source} —${t.relation[edge.relation]}→ ${edge.target}`, nodeId: edge.target } : { text: event.payload.edgeId };
    }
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

/** `HH:MM:SS` in the viewer's time zone. */
export function formatEventTime(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}

/** The local calendar day of an event, for the day headings; null when the timestamp is unreadable. */
export function eventDay(timestamp: string, locale: string): { key: string; label: string } | null {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  return {
    key: `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`,
    label: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date),
  };
}

/**
 * The events tab's list, newest first: the investigation's whole logged
 * history, plus live events it does not have yet. Without the history (not
 * loaded yet or unreadable) only the live events are shown. Snapshots are
 * dropped next to the history, since they restate the graph rather than change it.
 */
export function eventLogEntries(history: readonly GraphEvent[] | null, live: readonly GraphEvent[]): readonly GraphEvent[] {
  if (!history) return live;
  const logged = new Set(history.map((e) => e.id));
  const newer = live.filter((e) => e.type !== 'snapshot' && !logged.has(e.id));
  return [...newer, ...[...history].reverse()];
}

/** A `node_updated` that only set or cleared the outdated mark; clearing logs `stale` as undefined live and drops it from the stored log. */
export function onlyOutdatedMark(event: GraphEvent): event is GraphEvent & { type: 'node_updated' } {
  return event.type === 'node_updated' && Object.keys(event.payload.patch).every((k) => k === 'stale');
}

/**
 * Splits the log (newest first) into writes, newest first, each oldest
 * first. One write commits all its events under one timestamp and actor
 * with consecutive seqs, so a run sharing those is taken as one write.
 */
export function groupWrites(events: readonly GraphEvent[]): GraphEvent[][] {
  const groups: GraphEvent[][] = [];
  for (const event of events) {
    const group = groups.at(-1);
    const head = group?.[0];
    if (
      head &&
      event.type !== 'snapshot' &&
      head.type !== 'snapshot' &&
      event.seq === head.seq - 1 &&
      event.timestamp === head.timestamp &&
      event.actor?.sessionId === head.actor?.sessionId
    ) {
      group.unshift(event);
    } else {
      groups.push([event]);
    }
  }
  return groups;
}

/** Whether `event` concerns node `id`: adds, changes or links it. `edges` resolves removed links, whose payload carries only the edge id. */
export function eventTouches(event: GraphEvent, id: string, edges: ReadonlyMap<string, GraphEdge>): boolean {
  switch (event.type) {
    case 'node_added':
      return event.payload.node.id === id;
    case 'node_updated':
      return event.payload.nodeId === id;
    case 'status_changed':
      return event.payload.hypothesisId === id;
    case 'edge_added':
      return event.payload.edge.source === id || event.payload.edge.target === id;
    case 'edge_removed': {
      const edge = edges.get(event.payload.edgeId);
      return edge !== undefined && (edge.source === id || edge.target === id);
    }
    case 'memo_resolved':
      return event.payload.nodeIds.includes(id);
    case 'drafts_sent':
      return event.payload.nodes.some((n) => n.id === id);
    default:
      return false;
  }
}

export interface EventFilter {
  type: GraphEventType | '';
  /** Session id of the writer; empty for all. */
  actorId: string;
  /** Node whose events to keep; null for all. */
  nodeId: string | null;
}

/** Events that pass every filter that is set. */
export function filterEvents(events: readonly GraphEvent[], filter: EventFilter, edges: ReadonlyMap<string, GraphEdge>): GraphEvent[] {
  const { type, actorId, nodeId } = filter;
  return events.filter((e) => (!type || e.type === type) && (!actorId || e.actor?.sessionId === actorId) && (!nodeId || eventTouches(e, nodeId, edges)));
}

/** The links the log has seen added, by id, so removals and node filters can read them. */
export function addedEdges(events: readonly GraphEvent[]): Map<string, GraphEdge> {
  return new Map(events.flatMap((e) => (e.type === 'edge_added' ? [[e.payload.edge.id, e.payload.edge] as const] : [])));
}

import type { GraphEvent, GraphEventType, NodeUpdatedEvent } from '../domain/events.ts';
import { pickedOptions, type GraphEdge, type GraphNode, type HumanResponse } from '../domain/types.ts';
import type { Messages } from '../i18n/messages.ts';

export interface EventSummary {
  /** Short human-readable description of what the event touched. */
  text: string;
  /** Node to select when the log row is clicked, if any. */
  nodeId?: string;
  /** For a `node_updated` that set or cleared a request or wait. */
  kind?: RequestKind;
}

/** Update kinds about requests and waits, which a row shows by what was asked or answered. */
export type RequestKind = Exclude<UpdateKind, 'outdated_set' | 'outdated_cleared' | 'fields'>;

/** One-line gist of an answer for lists: outcome, picked option, then the text. */
export function answerGist(response: HumanResponse, t: Messages): string {
  return [t.awaitingHuman.outcome[response.outcome], ...pickedOptions(response), response.text].filter(Boolean).join(' · ');
}

/** What a request row reads: the ask or answer it wrote, or for a clear the ask it closed; the kind's name when the log does not hold it. */
function requestBody(kind: RequestKind, node: GraphNode, prev: GraphNode | undefined, t: Messages): string {
  const human = node.awaitingHuman;
  switch (kind) {
    case 'human_asked':
      return human ? firstLine(human.ask) : '';
    case 'human_answered':
    case 'human_declined':
    case 'answer_drafted':
      return human?.response ? firstLine(answerGist(human.response, t)) : '';
    case 'human_closed':
    case 'answer_discarded':
      return prev?.awaitingHuman ? firstLine(prev.awaitingHuman.ask) : '';
    case 'agent_asked':
    case 'agent_drafted':
      return node.awaitingAgent ? firstLine(node.awaitingAgent.ask) : '';
    case 'wait_released':
    case 'request_held': {
      const held = node.awaitingAgent?.held;
      return held && held.requestedAt !== prev?.awaitingAgent?.held?.requestedAt ? firstLine(held.ask.split('\n\n---\n\n').at(-1)!) : node.awaitingAgent ? firstLine(node.awaitingAgent.ask) : '';
    }
    case 'agent_answered':
      return node.awaitingAgent?.answer ? firstLine(node.awaitingAgent.answer.summary) : '';
    case 'answer_sent_back': {
      // The reason comes last, ahead of any request that was held behind the question.
      const parts = node.awaitingAgent?.ask.split('\n\n---\n\n') ?? [];
      const held = prev?.awaitingAgent?.held?.ask.split('\n\n---\n\n').length ?? 0;
      return parts.length > held ? firstLine(parts[parts.length - 1 - held]!) : '';
    }
    case 'answer_settled':
      return prev?.awaitingAgent?.answer ? firstLine(prev.awaitingAgent.answer.summary) : '';
    case 'agent_closed':
    case 'agent_draft_discarded':
      return prev?.awaitingAgent ? firstLine(prev.awaitingAgent.ask) : '';
    case 'wait_started':
      return node.awaitingNode ? firstLine(node.awaitingNode.reason) : '';
    case 'wait_cancelled':
      return prev?.awaitingNode ? firstLine(prev.awaitingNode.reason) : '';
  }
}

/** Localizes free text carried by an event; identity for unknown text. */
export type ContentLocalizer = (text: string) => string;

export function summarizeEvent(
  event: GraphEvent,
  t: Messages,
  content: ContentLocalizer = (text) => text,
  /** Edges known from earlier in the log, so a removed one reads like it was added. */
  removed?: ReadonlyMap<string, GraphEdge>,
  /** For a `node_updated`, the node as it read just before, which tells what an update with an empty patch cleared. */
  prev?: GraphNode,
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
      const kind = updateKind(event, prev);
      if (kind === 'outdated_set' || kind === 'outdated_cleared') {
        return { text: (kind === 'outdated_set' ? t.events.markedOutdated : t.events.clearedOutdated)([nodeId]), nodeId };
      }
      if (kind !== 'fields') return { text: `${nodeId} · ${requestBody(kind, event.payload.node, prev, t) || t.events.update[kind]}`, nodeId, kind };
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

/** Flags a `node_updated` may set or clear on its own, apart from the content a reader sees. */
const FLAGS = ['stale', 'awaitingHuman', 'awaitingAgent', 'awaitingNode'] as const;

/** What a `node_updated` did: set or cleared one flag, or changed content (`fields`, also an empty patch the log cannot reach back from). */
export type UpdateKind =
  | 'outdated_set'
  | 'outdated_cleared'
  | 'human_asked'
  | 'human_answered'
  | 'human_declined'
  | 'answer_drafted'
  | 'answer_discarded'
  | 'human_closed'
  | 'agent_asked'
  | 'agent_drafted'
  | 'agent_draft_discarded'
  | 'agent_closed'
  | 'agent_answered'
  | 'answer_settled'
  | 'answer_sent_back'
  | 'request_held'
  | 'wait_started'
  | 'wait_released'
  | 'wait_cancelled'
  | 'fields';

/**
 * Reads a `node_updated` by comparing the node before and after: the store
 * writes every cleared flag as an empty patch, so the patch alone cannot tell
 * them apart. No store write sets more than one flag in the patch.
 */
export function updateKind(event: NodeUpdatedEvent, prev?: GraphNode): UpdateKind {
  const { patch, node } = event.payload;
  const keys = Object.keys(patch);
  if (keys.some((k) => !(FLAGS as readonly string[]).includes(k))) return 'fields';
  const flag = keys.length > 0 ? (keys[0] as (typeof FLAGS)[number]) : FLAGS.find((f) => prev?.[f] !== undefined && node[f] === undefined);
  switch (flag) {
    case 'stale':
      return node.stale ? 'outdated_set' : 'outdated_cleared';
    case 'awaitingHuman': {
      const ask = node.awaitingHuman;
      if (!ask) return 'human_closed';
      if (ask.response) return ask.response.draft ? 'answer_drafted' : ask.response.outcome === 'decline' ? 'human_declined' : 'human_answered';
      const answer = prev?.awaitingHuman;
      // Throwing a draft answer away keeps the request it answered.
      return answer?.response?.draft && answer.requestedAt === ask.requestedAt && answer.ask === ask.ask ? 'answer_discarded' : 'human_asked';
    }
    case 'awaitingAgent':
      // A settle, send-back or withdrawal that sends the held request leaves a request on the node.
      if (event.payload.settled) return 'answer_settled';
      if (event.payload.sentBack) return 'answer_sent_back';
      if (event.payload.heldReleased) return 'agent_closed';
      if (!node.awaitingAgent) return prev?.awaitingAgent?.draft ? 'agent_draft_discarded' : prev?.awaitingAgent?.answer ? 'answer_settled' : 'agent_closed';
      // A wait that ends behind the user's question is held there.
      if (prev?.awaitingNode && !node.awaitingNode) return 'wait_released';
      if (node.awaitingAgent.held && node.awaitingAgent.held.requestedAt !== prev?.awaitingAgent?.held?.requestedAt) return 'request_held';
      if (node.awaitingAgent.answer) return 'agent_answered';
      if (prev?.awaitingAgent?.answer) return 'answer_sent_back';
      return node.awaitingAgent.draft ? 'agent_drafted' : 'agent_asked';
    case 'awaitingNode':
      return node.awaitingNode ? 'wait_started' : 'wait_cancelled';
    default:
      return 'fields';
  }
}

/** Request kinds that are drafts the agents cannot see yet; `drafts_sent` marks when they go out. */
const DRAFT_KINDS: ReadonlySet<UpdateKind> = new Set(['answer_drafted', 'answer_discarded', 'agent_drafted', 'agent_draft_discarded']);

/**
 * Events kept by the milestones toggle: added nodes, status changes (a next
 * action's arrives as a `node_updated` with `status`), requests, answers and
 * memos. Links, outdated marks, text-only edits and unsent drafts drop out.
 */
export function isMilestone(event: GraphEvent, prev?: GraphNode): boolean {
  if (event.type === 'memo_added') return !event.payload.memo.draft;
  if (event.type !== 'node_updated') return event.type === 'node_added' || event.type === 'status_changed' || event.type === 'memo_resolved' || event.type === 'drafts_sent';
  if ('status' in event.payload.patch) return true;
  const kind = updateKind(event, prev);
  return kind !== 'fields' && kind !== 'outdated_set' && kind !== 'outdated_cleared' && !DRAFT_KINDS.has(kind);
}

/**
 * The writes as listed: grouped before non-milestones drop, so a write whose
 * links or edits hide still reads as one entry; newest write first unless
 * `oldest`, rows inside a write oldest first either way.
 */
export function shownWrites(events: readonly GraphEvent[], before: ReadonlyMap<string, GraphNode>, view: { milestones: boolean; oldest: boolean }): GraphEvent[][] {
  const writes = groupWrites(events)
    .map((write) => (view.milestones ? write.filter((e) => isMilestone(e, before.get(e.id))) : write))
    .filter((write) => write.length > 0);
  return view.oldest ? writes.reverse() : writes;
}

/** A `node_updated` that only set or cleared the outdated mark. */
export function onlyOutdatedMark(event: GraphEvent, prev?: GraphNode): event is NodeUpdatedEvent {
  if (event.type !== 'node_updated') return false;
  const kind = updateKind(event, prev);
  return kind === 'outdated_set' || kind === 'outdated_cleared';
}

/** One line standing for the outdated marks a write moved: `set` for marks it left, else cleared or set and cleared again. */
export type Fold = { seq: string; text: string; set: boolean; ids: string[] };

/**
 * Folds a write's outdated-mark updates (oldest first) into a line per
 * outcome, reading each node from before its first update to after its last:
 * a write may mark a node that was already marked, so a set-then-clear pair
 * alone does not say the node ends where it began.
 */
export function foldOutdated(marks: readonly NodeUpdatedEvent[], before: ReadonlyMap<string, GraphNode>, t: Messages['events']): Fold[] {
  const byNode = new Map<string, NodeUpdatedEvent[]>();
  for (const e of marks) byNode.set(e.payload.nodeId, [...(byNode.get(e.payload.nodeId) ?? []), e]);
  const groups = { set: [] as string[], cleared: [] as string[], both: [] as string[] };
  for (const [id, events] of byNode) {
    const was = before.get(events[0]!.id)?.stale !== undefined;
    const is = events.at(-1)!.payload.node.stale !== undefined;
    groups[is ? 'set' : was ? 'cleared' : 'both'].push(id);
  }
  const range = (ids: string[]) => {
    const s = marks.filter((e) => ids.includes(e.payload.nodeId)).map((e) => e.seq);
    return `#${s[0]}${s.length > 1 ? `–${s.at(-1)}` : ''}`;
  };
  return [
    ...(groups.set.length > 0 ? [{ seq: range(groups.set), text: t.markedOutdated(groups.set), set: true, ids: groups.set }] : []),
    ...(groups.cleared.length > 0 ? [{ seq: range(groups.cleared), text: t.clearedOutdated(groups.cleared), set: false, ids: groups.cleared }] : []),
    ...(groups.both.length > 0 ? [{ seq: range(groups.both), text: t.markedThenClearedOutdated(groups.both), set: false, ids: groups.both }] : []),
  ];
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

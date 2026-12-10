import type { GraphEvent, RequestResolution } from './events.ts';
import { isHumanActor, type ActorMeta } from './workspace.ts';
import type { GraphNode, HumanResponse, RequestAnswer, Timestamp } from './types.ts';

/**
 * Requests between humans and agents, rebuilt from the event log.
 *
 * A node holds only its current `awaitingHuman` / `awaitingAgent`, and
 * resolving one deletes it, answer included. Every event carries the node as
 * it was after the write, so following those snapshots in seq order recovers
 * each request: when it was made, the human's answer, and when it ended.
 */

/** `human`: an agent asked the human (`awaitingHuman`). `agent`: the human asked an agent (`awaitingAgent`). */
export type RequestTurn = 'human' | 'agent';

export interface RequestRecord {
  nodeId: string;
  turn: RequestTurn;
  ask: string;
  options?: readonly string[];
  multiSelect?: true;
  requestedAt: Timestamp;
  requestedBy?: ActorMeta;
  /** The human's answer; only for `human` requests. */
  response?: HumanResponse;
  /** When the request was cleared, replaced by a newer one, or its node vanished; absent while open. */
  endedAt?: Timestamp;
  endedBy?: ActorMeta;
  /** Ended because a newer request on the same node took its place. */
  replaced?: true;
  /** What the agent said came of it when it cleared the request; only for `agent` requests. */
  result?: RequestResolution;
  /** Not sent yet: the user is still writing it. Sending it moves `requestedAt` to the send time. */
  draft?: true;
  /** A question the user asked (`origin: 'human'`); only for `agent` requests. */
  question?: true;
  /** Each answer an agent gave to the question, oldest first. */
  answers?: RequestAnswer[];
  /** The user accepted the last answer. */
  settled?: true;
  /** The user sent the last answer back; the question goes on as a new record. */
  sentBack?: true;
  /** Held behind a question and sent when the user settled or withdrew it; only for `agent` requests. */
  released?: true;
}

/** A question an agent answered at least once, whatever the user did with it. */
export function wasAnswered(record: RequestRecord): boolean {
  return (record.answers?.length ?? 0) > 0;
}

/** A request an agent cleared without saying what came of it. One the human withdrew or replaced has no result to miss. */
export function lacksResult(record: RequestRecord): boolean {
  return closedByAgent(record) && !record.result;
}

/** A request to an agent that an agent cleared: one the human withdrew or replaced was never the agent's to answer. */
export function closedByAgent(record: RequestRecord): boolean {
  return record.turn === 'agent' && record.endedAt !== undefined && !record.replaced && !isHumanActor(record.endedBy);
}

/**
 * A question the human closed without answering: the agent was never told,
 * and it can be put back with `restoreHuman`.
 */
export function isDismissed(record: RequestRecord): boolean {
  return record.turn === 'human' && !record.response && !record.replaced && record.endedAt !== undefined && isHumanActor(record.endedBy);
}

type Flag = NonNullable<GraphNode['awaitingHuman']> | NonNullable<GraphNode['awaitingAgent']>;

const flagOf = (node: GraphNode | undefined, turn: RequestTurn): Flag | undefined =>
  turn === 'human' ? node?.awaitingHuman : node?.awaitingAgent;

/** Every request found in `events` (oldest first), in the order they were made. */
export function listRequestHistory(events: Iterable<GraphEvent>): RequestRecord[] {
  const records: RequestRecord[] = [];
  /** Open record per `${turn} ${nodeId}`. */
  const open = new Map<string, RequestRecord>();
  /** Last ended record per key, which a restore reopens. */
  const ended = new Map<string, RequestRecord>();

  const noteAnswer = (record: RequestRecord, flag: Flag) => {
    const answer = 'answer' in flag ? flag.answer : undefined;
    if (answer && record.answers?.at(-1)?.answeredAt !== answer.answeredAt) (record.answers ??= []).push(answer);
  };

  const observe = (nodeId: string, node: GraphNode | undefined, event: GraphEvent, outcome?: { resolution?: RequestResolution; settled?: RequestAnswer; sentBack?: RequestAnswer; heldReleased?: true }) => {
    for (const turn of ['human', 'agent'] as const) {
      const key = `${turn} ${nodeId}`;
      const current = open.get(key);
      const flag = flagOf(node, turn);
      // Sending a draft stamps the send time: it is the same request, made now.
      if (current?.draft && flag && !('draft' in flag && flag.draft) && current.ask === flag.ask) current.requestedAt = flag.requestedAt;
      if (current && flag && current.requestedAt === flag.requestedAt) {
        if ('response' in flag && flag.response) current.response = flag.response;
        if (!('draft' in flag && flag.draft)) delete current.draft;
        noteAnswer(current, flag);
        continue;
      }
      if (current) {
        current.endedAt = event.timestamp;
        if (event.actor) current.endedBy = event.actor;
        if (turn === 'agent' && outcome?.settled) current.settled = true;
        if (turn === 'agent' && outcome?.sentBack) current.sentBack = true;
        // A send-back keeps the question open with a new ask, and a settle or a
        // withdrawal may send the request held behind it; none is a replacement.
        if (flag && !current.sentBack && !current.settled && !outcome?.heldReleased) current.replaced = true;
        else if (turn === 'agent' && outcome?.resolution) current.result = outcome.resolution;
        open.delete(key);
        ended.set(key, current);
      }
      const last = ended.get(key);
      if (flag && last && !last.replaced && last.requestedAt === flag.requestedAt) {
        // The same request put back (`restoreHuman`): it is open again, not a new one.
        delete last.endedAt;
        delete last.endedBy;
        delete last.result;
        if ('response' in flag && flag.response) last.response = flag.response;
        open.set(key, last);
        ended.delete(key);
        continue;
      }
      if (flag) {
        const record: RequestRecord = {
          nodeId,
          turn,
          ask: flag.ask,
          ...('options' in flag && flag.options ? { options: flag.options } : {}),
          ...('multiSelect' in flag && flag.multiSelect ? { multiSelect: true as const } : {}),
          requestedAt: flag.requestedAt,
          ...(flag.requestedBy ? { requestedBy: flag.requestedBy } : {}),
          ...('response' in flag && flag.response ? { response: flag.response } : {}),
          ...('draft' in flag && flag.draft ? { draft: true as const } : {}),
          ...('origin' in flag && flag.origin === 'human' ? { question: true as const } : {}),
          // A settle leaves a request on the node only when one was held behind the question.
          ...(turn === 'agent' && (outcome?.heldReleased || outcome?.settled) ? { released: true as const } : {}),
        };
        noteAnswer(record, flag);
        records.push(record);
        open.set(key, record);
      }
    }
  };

  for (const event of events) {
    switch (event.type) {
      case 'node_added':
        observe(event.payload.node.id, event.payload.node, event);
        break;
      case 'node_updated':
        observe(event.payload.nodeId, event.payload.node, event, event.payload);
        break;
      case 'drafts_sent':
        for (const node of event.payload.nodes) observe(node.id, node, event);
        break;
      case 'snapshot': {
        // A reset replaces the whole graph: requests on nodes it dropped end here.
        const { nodes } = event.payload.graph;
        const ids = new Set([...Object.keys(nodes), ...[...open.values()].map((r) => r.nodeId)]);
        for (const id of ids) observe(id, nodes[id], event);
        break;
      }
      default:
        break;
    }
  }
  return records;
}

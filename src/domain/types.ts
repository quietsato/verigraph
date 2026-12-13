import type { PrGateRecord } from './prGate.ts';
import type { ActorMeta } from './workspace.ts';

/**
 * Core domain model for the Hypothesis DAG.
 *
 * These types are deliberately UI-agnostic: React Flow / ELK representations
 * are derived from them in `src/graph` and `src/layout`, so later phases
 * (validators, agent layer, SSE streaming) can operate on the same model.
 */

export type NodeKind = 'objective' | 'symptom' | 'hypothesis' | 'evidence' | 'conclusion' | 'decision' | 'next_action';

export type HypothesisStatus =
  | 'pending'
  | 'investigating'
  | 'validated'
  | 'invalidated'
  | 'inconclusive';

export type EdgeRelation = 'suggests' | 'derives' | 'supports' | 'refutes' | 'concludes' | 'informs' | 'proposes';

export type Severity = 'low' | 'medium' | 'high' | 'critical';

/** Tone of a conclusion: a good outcome (fix confirmed) or a bad one (block merge, rollback). */
export type ConclusionPolarity = 'positive' | 'negative';

/** Execution lifecycle of a next action: pending (default) -> in_progress -> finished | obsolete. */
export type NextActionStatus = 'pending' | 'in_progress' | 'finished' | 'obsolete';

/** ISO-8601 timestamp string. */
export type Timestamp = string;

/**
 * A primary source backing a node: documentation, dashboard, PR, commit,
 * runbook, status page, issue tracker, ... Only `http:` / `https:` URLs are
 * accepted (see `validateReferences`).
 */
export interface NodeReference {
  title: string;
  url: string;
}

export interface BaseNode {
  id: string;
  kind: NodeKind;
  title: string;
  summary?: string;
  /**
   * Verification details as Markdown: queries and log excerpts in fenced
   * code blocks, tables, and `![alt](url)` screenshots or diagrams.
   */
  detail?: string;
  /** Primary sources a human can open to verify this node. */
  references?: readonly NodeReference[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
  /** Session that added the node, when the write was attributed. */
  createdBy?: ActorMeta;
  /** Session behind the latest change; absent when that change was unattributed. */
  updatedBy?: ActorMeta;
  /**
   * Set when an upstream premise changed after this node was written, so the
   * node needs re-verification. Absent while the node is fresh or reviewed.
   */
  stale?: NodeStaleInfo;
  /**
   * Set while the node cannot progress without a human (an on-device check,
   * a decision, an approval). Independent of `status`: a hypothesis stays
   * `investigating` while it waits. Absent when nobody is being waited on.
   */
  awaitingHuman?: AwaitingHumanInfo;
  /**
   * Set while a human waits on an agent: the user added or changed something
   * in the UI, or sent the node back, and asked an agent to act on it. The
   * agent clears it once it has. Independent of `status` and `awaitingHuman`.
   */
  awaitingAgent?: AwaitingAgentInfo;
  /**
   * Set while the node waits on another investigation, or a node in one, to
   * settle. The server swaps it for `awaitingAgent` once the target settles.
   * Independent of `status` and the other two flags.
   */
  awaitingNode?: AwaitingNodeInfo;
  /** The PR gate's latest decision for work that hangs from this node. */
  prGate?: PrGateRecord;
}

/** What a node waits on: an investigation, or one of its nodes when `nodeId` is set. */
export interface WaitTarget {
  projectId: string;
  investigationId: string;
  nodeId?: string;
}

/** A wait on another investigation's node (or the investigation itself). */
export interface AwaitingNodeInfo {
  target: WaitTarget;
  /** Why the node waits, as Markdown; repeated in the agent's ask once the wait ends. */
  reason: string;
  requestedAt: Timestamp;
  requestedBy?: ActorMeta;
}

/** What a human asked an agent to do about a node. */
export interface AwaitingAgentInfo {
  /** What the agent should do, as Markdown. */
  ask: string;
  /** When it was sent, or written while it is still a draft. */
  requestedAt: Timestamp;
  requestedBy?: ActorMeta;
  /** Written but not sent yet: agents do not see it until the user sends the drafts together. */
  draft?: true;
  /**
   * `human`: a question the user wrote in the request form. An agent answers it
   * (`answer`) and only the user settles it or sends it back. Absent for
   * requests the app made, which the agent clears itself.
   */
  origin?: 'human';
  /** The agent's latest answer; while set, the turn is the user's. */
  answer?: RequestAnswer;
  /**
   * Requests the app or an agent made on the node while the user's question was
   * on it, joined. Agents read it under an open question; it becomes the node's
   * request once the user settles or withdraws the question, and joins the ask
   * when they send the answer back.
   */
  held?: HeldRequest;
}

/** A request kept behind the user's question; `requestedAt` and `requestedBy` are those of the latest one. */
export interface HeldRequest {
  ask: string;
  requestedAt: Timestamp;
  requestedBy?: ActorMeta;
}

/** Joins asks under one another, as a send-back does. */
export const joinAsks = (...asks: string[]): string => asks.join('\n\n---\n\n');

/** What an agent reads for a sent request: its ask, with any request held behind it. */
export function requestAsk(request: AwaitingAgentInfo): string {
  return request.held ? joinAsks(request.ask, request.held.ask) : request.ask;
}

/** When the agent's turn on a sent request began and whom it goes back to: a held request counts once it is newer. */
export function agentTurnOf(node: GraphNode): { at: Timestamp; requestedBy?: ActorMeta } | undefined {
  const request = sentRequest(node);
  if (!request) return undefined;
  const latest = request.held && request.held.requestedAt > request.requestedAt ? request.held : request;
  return { at: latest.requestedAt, ...(latest.requestedBy ? { requestedBy: latest.requestedBy } : {}) };
}

/** An agent's answer to a question the user asked: the conclusion in a line or two and the nodes behind it. */
export interface RequestAnswer {
  summary: string;
  nodeIds: readonly string[];
  answeredAt: Timestamp;
  answeredBy?: ActorMeta;
  /** Sent in the same call as a graph write instead of a call of its own. */
  withWrite?: true;
}

/** What a node is waiting for a human to do. */
export interface AwaitingHumanInfo {
  /** What the human should do, as Markdown. */
  ask: string;
  /** Choices the asker offers; the human may still answer in free text. */
  options?: readonly string[];
  /** Set when the choices are not mutually exclusive: the human may pick several. Otherwise at most one. */
  multiSelect?: true;
  /** ISO-8601 timestamp when the request was made. */
  requestedAt: Timestamp;
  /** Session that asked, when the write was attributed. */
  requestedBy?: ActorMeta;
  /**
   * The human's answer. Present once they answered or declined: the turn is
   * then back with the agent, which records what it learned and clears the
   * flag with `resolveHuman`.
   */
  response?: HumanResponse;
}

/** `respond`: the human did or answered what was asked. `decline`: they will not. */
export type HumanResponseOutcome = 'respond' | 'decline';

export const HUMAN_RESPONSE_OUTCOMES: readonly HumanResponseOutcome[] = ['respond', 'decline'];

/** Why an agent answered for the user: the nodes of this investigation it relied on, and its reasoning. */
export interface ProxyBasis {
  basis: readonly string[];
  reason: string;
  /** Set once the user looked at the proxy answer and let it stand. */
  kept?: { at: Timestamp };
}

/** The choices an answer picked, however many: `option` holds one, `options` two or more. */
export function pickedOptions(answer: { option?: string | undefined; options?: readonly string[] | undefined }): readonly string[] {
  return answer.options ?? (answer.option === undefined ? [] : [answer.option]);
}

/** The answer fields for the picked choices, so a single pick keeps the `option` that readers of one choice compare. */
export function pickFields(picked: readonly string[]): { option?: string; options?: readonly string[] } {
  return picked.length === 0 ? {} : picked.length === 1 ? { option: picked[0]! } : { options: [...picked] };
}

export interface HumanResponse {
  outcome: HumanResponseOutcome;
  /** Free-text answer or reason, as Markdown. */
  text?: string;
  /** One of the request's `options`, when the human picked exactly one. */
  option?: string;
  /** Two or more of the request's `options`, when the human picked several; never set with `option`. */
  options?: readonly string[];
  respondedAt: Timestamp;
  respondedBy?: ActorMeta;
  /** Present when an agent answered in the user's place; `respondedBy` is that agent. */
  proxy?: ProxyBasis;
  /** On the user's answer: the proxy answer it replaced. */
  overturns?: HumanResponse;
  /** Set while the user has not sent the answer; agents do not see it until `sendDrafts`. */
  draft?: true;
}

/** Kind of upstream change that marked a node stale. */
export type StaleReason = 'node_updated' | 'status_changed' | 'evidence_added' | 'edge_added' | 'edge_removed' | 'action_evidence_changed';

export const STALE_REASONS: readonly StaleReason[] = ['node_updated', 'status_changed', 'evidence_added', 'edge_added', 'edge_removed', 'action_evidence_changed'];

export interface NodeStaleInfo {
  /** Upstream node id(s) whose change invalidated this node's premise. */
  fromNodeIds: readonly string[];
  /** Most recent triggering change kind. */
  reason: StaleReason;
  /** ISO-8601 timestamp when the node was marked stale. */
  markedAt: Timestamp;
}

/**
 * What the investigation is for: the goal a human wants met, with the
 * conditions that mark it done and the constraints every proposal must keep.
 * A root of the DAG like a symptom; design and selection investigations start
 * here instead of from a symptom. Leads to hypotheses via `suggests` edges.
 */
export interface ObjectiveNode extends BaseNode {
  kind: 'objective';
  /** When the objective counts as met, as Markdown. */
  doneWhen?: string;
  /** Conditions every proposal must keep, one per item. */
  constraints?: readonly string[];
}

export interface SymptomNode extends BaseNode {
  kind: 'symptom';
  severity?: Severity;
  source?: string;
}

export interface HypothesisNode extends BaseNode {
  kind: 'hypothesis';
  status: HypothesisStatus;
  /** When true, this hypothesis frames an adverse risk (displayed as `RISK`; turns red when `validated`). */
  risk?: boolean;
}

export interface EvidenceNode extends BaseNode {
  kind: 'evidence';
  source?: string;
  /** Withdrawn evidence stays in the graph for history but no longer supports or refutes anything. */
  retracted?: boolean;
  retractedReason?: string;
  /** ISO time the evidence was first retracted. */
  retractedAt?: string;
}

/**
 * Terminal synthesis of an investigation: the confirmed root cause and the
 * remediation, reached from one or more hypotheses via `concludes` edges.
 */
export interface ConclusionNode extends BaseNode {
  kind: 'conclusion';
  /** Defaults to `'positive'` (emerald) when omitted; `'negative'` renders in rose/red. */
  polarity?: ConclusionPolarity;
}

/**
 * A concrete remediation or follow-up task, proposed by a conclusion or a
 * hypothesis via `proposes` edges. Execution results can be attached as
 * `evidence --supports|refutes--> next_action`.
 */
export interface NextActionNode extends BaseNode {
  kind: 'next_action';
  /** Defaults to `'pending'` when omitted; `'finished'` renders a violet badge and `'obsolete'` grays the card out. */
  status?: NextActionStatus;
}

export interface DecisionBasis {
  id: string;
  title: string;
  summary?: string;
  updatedAt: Timestamp;
}

/** A choice already made. Recommendations stay on conclusions. Reconsideration creates a new node. */
export interface DecisionOption {
  /** Stable within a comparison and its revisions. */
  id: string;
  title: string;
  /** What this option does, distinct from the rationale for its disposition. */
  summary?: string;
  previewUrl?: string;
  references?: readonly NodeReference[];
  status: 'selected' | 'rejected' | 'deferred' | 'recommended' | 'considering';
  reason: string;
  revisit?: string;
  assessments: readonly { criterion: string; text: string; basis?: readonly string[] }[];
}

export interface DecisionComparison {
  phase: 'review' | 'decided';
  question: string;
  criteria: readonly string[];
  options: readonly DecisionOption[];
}

export interface DecisionNode extends BaseNode {
  comparison?: DecisionComparison;
  kind: 'decision';
  /** title is the chosen option, summary explains the choice. createdBy is the writer. */
  summary: string;
  decidedAt?: Timestamp;
  decider?: 'human' | 'ai' | 'unknown';
  deciderName?: string;
  delegation?: string;
  priority: string;
  tradeoff?: string;
  alternatives?: string;
  deferred?: string;
  revisit?: string;
  replaces?: string;
  basisVersion: number;
  basis: readonly DecisionBasis[];
}

export type GraphNode = DecisionNode | ObjectiveNode | SymptomNode | HypothesisNode | EvidenceNode | ConclusionNode | NextActionNode;

export interface GraphEdge {
  id: string;
  /** Upstream node id. */
  source: string;
  /** Downstream node id. */
  target: string;
  relation: EdgeRelation;
  label?: string;
  createdAt: Timestamp;
  /** Session that added the edge, when the write was attributed. */
  createdBy?: ActorMeta;
}

/**
 * A note the user wrote without picking a place for it. Not part of the DAG:
 * an agent reads it, turns it into nodes or node updates where it decides
 * they belong, and then resolves it. A resolved memo is archived next to the
 * nodes it went into, like a closed comment, instead of being deleted.
 */
export interface Memo {
  /** `M<seq>`: the seq of the `memo_added` event, so ids are never reused. */
  id: string;
  /** The note, as Markdown. */
  text: string;
  /** When it was sent, or written while it is still a draft. */
  createdAt: Timestamp;
  createdBy?: ActorMeta;
  /** Written but not sent yet: agents do not see it until the user sends the drafts together. */
  draft?: true;
  /** Set once an agent handled the memo; absent while it waits in the inbox. */
  resolution?: MemoResolutionInfo;
}

/** Where an archived memo went. */
export interface MemoResolutionInfo {
  /** Nodes the agent added or updated from the memo; may be empty. */
  nodeIds: readonly string[];
  /** What the agent did with it, or why it made no node. */
  note?: string;
  resolvedAt: Timestamp;
  resolvedBy?: ActorMeta;
}

/** True while a memo waits in the inbox for an agent. */
export function isPendingMemo(memo: Memo): boolean {
  return memo.resolution === undefined;
}

/** True for a memo that was sent and waits for an agent; a draft is not the agent's yet. */
export function isSentMemo(memo: Memo): boolean {
  return isPendingMemo(memo) && !memo.draft;
}

/** The request an agent should act on: a draft one is still the user's, and an answered one waits for the user. */
export function sentRequest(node: GraphNode): AwaitingAgentInfo | undefined {
  return node.awaitingAgent?.draft || node.awaitingAgent?.answer ? undefined : node.awaitingAgent;
}

/** A question an agent answered that waits for the user to settle it or send it back. */
export function answeredRequest(node: GraphNode): (AwaitingAgentInfo & { answer: RequestAnswer }) | undefined {
  const request = node.awaitingAgent;
  return request?.answer && !request.draft ? (request as AwaitingAgentInfo & { answer: RequestAnswer }) : undefined;
}

export type AnswerEvidenceWarning = 'none' | 'self' | 'old' | 'stale';

/**
 * Why an answer's evidence deserves a second look before the user settles it,
 * worst first: no evidence, only the asked node itself, evidence gone stale or
 * retracted, or nothing added or updated since the question.
 */
export function answerEvidenceWarning(
  nodes: Readonly<Record<string, GraphNode>>,
  nodeId: string,
  request: AwaitingAgentInfo & { answer: RequestAnswer },
): AnswerEvidenceWarning | null {
  const ids = request.answer.nodeIds;
  if (ids.length === 0) return 'none';
  if (ids.every((id) => id === nodeId)) return 'self';
  // The asked node is not independent evidence, so only the other cited nodes are checked.
  const cited = ids.filter((id) => id !== nodeId).map((id) => nodes[id]).filter((n): n is GraphNode => n !== undefined);
  if (cited.length === 0) return 'none';
  if (cited.some((n) => n.stale || (n.kind === 'evidence' && n.retracted))) return 'stale';
  if (cited.every((n) => n.updatedAt < request.requestedAt)) return 'old';
  return null;
}

/** The answer an agent should act on: a draft one is still the user's. */
export function sentResponse(node: GraphNode): HumanResponse | undefined {
  return node.awaitingHuman?.response?.draft ? undefined : node.awaitingHuman?.response;
}

/** True while some ask other than `exceptId` has no sent answer: the agents wait for it before their turn. */
export function stillAsking(graph: HypothesisGraph, exceptId?: string): boolean {
  return Object.values(graph.nodes).some((node) => node.id !== exceptId && node.awaitingHuman && !sentResponse(node));
}

/** Asks other than `exceptId` with no answer at all, not even a draft: while any is left, a new answer waits as a draft. */
export function unansweredAsks(graph: HypothesisGraph, exceptId?: string): number {
  return Object.values(graph.nodes).filter((node) => node.id !== exceptId && node.awaitingHuman && !node.awaitingHuman.response).length;
}

/** How many requests, answers and memos the user wrote but has not sent. */
export function countDrafts(graph: HypothesisGraph): number {
  let count = 0;
  for (const node of Object.values(graph.nodes)) {
    if (node.awaitingAgent?.draft) count++;
    if (node.awaitingHuman?.response?.draft) count++;
  }
  for (const memo of Object.values(graph.memos ?? {})) if (memo.draft && isPendingMemo(memo)) count++;
  return count;
}

export interface HypothesisGraph {
  nodes: Record<string, GraphNode>;
  edges: Record<string, GraphEdge>;
  /** Pending and archived memos, by id. `GraphStore` always sets it; older literals may omit it. */
  memos?: Record<string, Memo>;
  /** Monotonic version, bumped on every mutation. */
  version: number;
}

export const NODE_KINDS: readonly NodeKind[] = ['objective', 'symptom', 'hypothesis', 'evidence', 'conclusion', 'decision', 'next_action'];

export const SEVERITIES: readonly Severity[] = ['low', 'medium', 'high', 'critical'];

export const CONCLUSION_POLARITIES: readonly ConclusionPolarity[] = ['positive', 'negative'];

export const NEXT_ACTION_STATUSES: readonly NextActionStatus[] = ['pending', 'in_progress', 'finished', 'obsolete'];

export const HYPOTHESIS_STATUSES: readonly HypothesisStatus[] = [
  'pending',
  'investigating',
  'validated',
  'invalidated',
  'inconclusive',
];

export const EDGE_RELATIONS: readonly EdgeRelation[] = [
  'suggests',
  'derives',
  'supports',
  'refutes',
  'concludes',
  'informs',
  'proposes',
];

/**
 * Evidential relations are stored as `evidence -> hypothesis` but rendered
 * downstream of the hypothesis (see `src/graph/direction.ts`). `concludes`
 * is not evidential: it is forward flow `hypothesis -> conclusion`, and
 * likewise `proposes` flows `conclusion | hypothesis -> next_action`.
 */
export function isEvidentialRelation(relation: EdgeRelation): boolean {
  return relation === 'supports' || relation === 'refutes';
}

export function isHypothesis(node: GraphNode): node is HypothesisNode {
  return node.kind === 'hypothesis';
}

export function isObjective(node: GraphNode): node is ObjectiveNode {
  return node.kind === 'objective';
}

export function isSymptom(node: GraphNode): node is SymptomNode {
  return node.kind === 'symptom';
}

export function isEvidence(node: GraphNode): node is EvidenceNode {
  return node.kind === 'evidence';
}

export function isConclusion(node: GraphNode): node is ConclusionNode {
  return node.kind === 'conclusion';
}

/** True for a conclusion explicitly marked `polarity: 'negative'`. */
export function isNegativeConclusion(node: GraphNode | undefined): boolean {
  return node?.kind === 'conclusion' && node.polarity === 'negative';
}

/** True for a hypothesis framed as an adverse risk (`risk: true`). */
export function isRiskHypothesis(node: GraphNode | undefined): node is HypothesisNode {
  return node?.kind === 'hypothesis' && node.risk === true;
}

/** True for a risk hypothesis confirmed as `validated`, i.e. a real risk was found. */
export function isValidatedRisk(node: GraphNode | undefined): boolean {
  return isRiskHypothesis(node) && node.status === 'validated';
}

export function isNextAction(node: GraphNode): node is NextActionNode {
  return node.kind === 'next_action';
}

/** Effective status of a next action (`'pending'` when omitted). */
export function nextActionStatus(node: NextActionNode): NextActionStatus {
  return node.status ?? 'pending';
}

/** True for a next action marked `status: 'finished'`. */
export function isFinishedNextAction(node: GraphNode | undefined): boolean {
  return node?.kind === 'next_action' && node.status === 'finished';
}

/** True for a next action marked `status: 'obsolete'` (no longer needed after a premise/conclusion change). */
export function isObsoleteNextAction(node: GraphNode | undefined): boolean {
  return node?.kind === 'next_action' && node.status === 'obsolete';
}

/** True when an upstream premise change left the node awaiting re-verification. */
export function isNodeStale(node: GraphNode | undefined): boolean {
  return node?.stale !== undefined;
}

/** True while it is the human's turn: the node is flagged and nobody has answered yet. */
export function isAwaitingHuman(node: GraphNode | undefined): boolean {
  return node?.awaitingHuman !== undefined && node.awaitingHuman.response === undefined;
}

/** True while a human's request on the node waits for an agent; a draft does not until it is sent. */
export function isAwaitingAgent(node: GraphNode | undefined): boolean {
  return node !== undefined && sentRequest(node) !== undefined;
}

/** True while the node waits on another investigation. */
export function isAwaitingNode(node: GraphNode | undefined): boolean {
  return node?.awaitingNode !== undefined;
}

/** `project/investigation` or `project/investigation/node`. */
export function formatWaitTarget(target: WaitTarget): string {
  return [target.projectId, target.investigationId, target.nodeId].filter(Boolean).join('/');
}

/** True once the human answered and the agent has yet to pick the answer up. */
export function isHumanAnswered(node: GraphNode | undefined): boolean {
  return node !== undefined && sentResponse(node) !== undefined;
}

/** A hypothesis whose verdict is settled, i.e. no longer pending or investigating. */
export function isSettledStatus(status: HypothesisStatus): boolean {
  return status === 'validated' || status === 'invalidated' || status === 'inconclusive';
}

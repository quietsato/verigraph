import { createHash } from 'node:crypto';
import { z } from 'zod';
import type {
  AddConclusionInput,
  AddDecisionInput,
  AddEvidenceInput,
  AddHypothesisInput,
  AddNextActionInput,
  AddObjectiveInput,
  AddSymptomInput,
  InvestigationAgent,
  LinkNodesInput,
} from '../src/agent/investigationAgent.ts';
import { hasVerificationDetail } from '../src/domain/verificationDetail.ts';
import { CycleDetectedError, DagValidationError, VersionConflictError } from '../src/domain/dagValidator.ts';
import { isStaleMarkEvent, type GraphEvent } from '../src/domain/events.ts';
import { isDismissed, listRequestHistory, type RequestRecord } from '../src/domain/requestHistory.ts';
import type { GraphStore, MutationOptions, NodePatch } from '../src/domain/graphStore.ts';
import type {
  ConclusionPolarity,
  EdgeRelation,
  GraphEdge,
  GraphNode,
  HypothesisGraph,
  HypothesisStatus,
  NextActionStatus,
  NodeKind,
  NodeReference,
  AwaitingHumanInfo,
  HumanResponse,
  NodeStaleInfo,
  Severity,
} from '../src/domain/types.ts';
import {
  CONCLUSION_POLARITIES,
  EDGE_RELATIONS,
  HUMAN_RESPONSE_OUTCOMES,
  HYPOTHESIS_STATUSES,
  NEXT_ACTION_STATUSES,
  SEVERITIES,
  agentTurnOf, countDrafts, formatWaitTarget, isPendingMemo, requestAsk, sentRequest, sentResponse, type WaitTarget } from '../src/domain/types.ts';
import type { CrossMention } from '../src/domain/crossMentions.ts';
import { DEFAULT_PR_GATE_CHECKS, prGateProblems, type PrGateClaim, type PrGateConfig } from '../src/domain/prGate.ts';
import { isHumanActor, type ActorMeta, type SessionPresence } from '../src/domain/workspace.ts';
import { WorkspaceError } from './workspaceRegistry.ts';
import { AssetError } from './assetStore.ts';
import { HttpError } from './http.ts';
import {
  GraphInvariantError,
  parseEnforceCodes,
  validateGraphInvariants,
  type InvariantCode,
  type InvariantReport,
  type InvariantViolation,
  type InvariantsMode,
  type ValidationOptions,
} from './graphInvariants.ts';

/**
 * Domain-only operations exposed to external investigation agents through
 * both `/api/graph/*` and the MCP `tools/*` methods.
 *
 * Every operation goes through `InvestigationAgent`, so the resulting
 * `GraphStore` events reach the browser via the existing SSE broker. Nothing
 * here can touch SSE connections, playback or broadcasting.
 */

// ── Input schemas ────────────────────────────────────────────────────────

/** Tool and API input schemas are zod objects; `toJsonSchema` turns them into the JSON Schema MCP clients see. */
export type InputSchema = z.ZodType;

export class InvalidRequestError extends Error {
  readonly code = 'INVALID_REQUEST';
}

const typeOf = (value: unknown): string =>
  value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'number' && Number.isInteger(value) ? 'integer' : typeof value;

const valueAt = (root: unknown, path: readonly PropertyKey[]): unknown =>
  path.reduce<unknown>((value, key) => (value !== null && typeof value === 'object' ? (value as Record<PropertyKey, unknown>)[key] : undefined), root);

const pathText = (base: string, path: readonly PropertyKey[]): string =>
  base + path.map((key) => (typeof key === 'number' ? `[${key}]` : `.${String(key)}`)).join('');

/** The field schema at `path`, unwrapped from `.optional()`. */
function schemaAt(schema: z.ZodType, path: readonly PropertyKey[]): z.ZodType | undefined {
  const unwrap = (s: z.ZodType | undefined) => (s instanceof z.ZodOptional ? (s.unwrap() as z.ZodType) : s);
  let current = unwrap(schema);
  for (const key of path) {
    if (current instanceof z.ZodObject) current = unwrap(current.shape[key as string] as z.ZodType | undefined);
    else if (current instanceof z.ZodArray) current = unwrap(current.element as z.ZodType);
    else return undefined;
  }
  return current;
}

/** The JSON Schema type name a field expects, as the messages have always worded it. */
function expectedType(field: z.ZodType | undefined, fallback: string): string {
  if (field instanceof z.ZodEnum || field instanceof z.ZodString) return 'string';
  if (field instanceof z.ZodNumber) return field.format?.includes('int') ? 'integer' : 'number';
  return fallback === 'int' ? 'integer' : fallback;
}

/** One line per problem, worded the same as before zod so agents keep seeing familiar errors. */
function describeIssue(issue: z.core.$ZodIssue, schema: z.ZodType, root: unknown, base: string): string {
  const path = pathText(base, issue.path);
  const value = valueAt(root, issue.path);
  switch (issue.code) {
    case 'invalid_type':
    case 'invalid_value': {
      if (value === undefined) return `${path} is required`;
      // An enum handed a non-string is a type error first, as with a plain string field.
      if (issue.code === 'invalid_value' && typeof value === 'string') {
        return `${path} must be one of ${issue.values.join(', ')} (got ${JSON.stringify(value)})`;
      }
      const expected = expectedType(schemaAt(schema, issue.path), issue.code === 'invalid_type' ? issue.expected : 'string');
      return `${path} must be ${expected === 'array' || expected === 'object' ? 'an' : 'a'} ${expected} (got ${typeOf(value)})`;
    }
    case 'too_small':
      if (issue.origin === 'array') return `${path} needs at least ${String(issue.minimum)} item(s)`;
      if (issue.origin === 'string') return `${path} must not be empty`;
      return `${path} must be >= ${String(issue.minimum)}`;
    case 'too_big':
      if (issue.origin === 'string' && typeof value === 'string') {
        const base = `${path} has ${value.length} characters; the limit is ${String(issue.maximum)}`;
        // A limit given its own advice says how to get under it; zod's default message would only repeat the numbers.
        return issue.message.startsWith('Too big') ? base : `${base}. ${issue.message}`;
      }
      return `${path} must be <= ${String(issue.maximum)}`;
    case 'unrecognized_keys': {
      const target = schemaAt(schema, issue.path);
      const allowed = target instanceof z.ZodObject ? Object.keys(target.shape) : [];
      return `${path}.${issue.keys[0]} is not allowed (allowed: ${allowed.join(', ')})`;
    }
    default:
      return `${path} ${issue.message}`;
  }
}

/** Checks `value` against `schema` and throws `InvalidRequestError` describing the first problem. */
export function validateInput(schema: InputSchema, value: unknown, path = 'input'): void {
  const result = schema.safeParse(value);
  if (!result.success) throw new InvalidRequestError(describeIssue(result.error.issues[0]!, schema, value, path));
  // zod has no minProperties; it travels as metadata so the JSON Schema shows it too.
  const minProperties = schema.meta()?.minProperties;
  if (typeof minProperties === 'number' && Object.keys(value as object).length < minProperties) {
    throw new InvalidRequestError(`${path} needs at least ${minProperties} field(s)`);
  }
}

/** The JSON Schema MCP clients see for an input schema. */
export function toJsonSchema(schema: InputSchema): Record<string, unknown> {
  const { $schema: _dialect, ...json } = z.toJSONSchema(schema, {
    io: 'input',
    // z.int() adds the safe-integer bounds; they only cost tokens in tools/list.
    override: ({ jsonSchema }) => {
      if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum;
      if (jsonSchema.minimum === Number.MIN_SAFE_INTEGER) delete jsonSchema.minimum;
    },
  });
  return json;
}

// ── Shared schema fragments ──────────────────────────────────────────────

const GRAPH_VIEWS = ['outline', 'full'] as const;

const notBlank = (value: string) => value.trim().length > 0;

/**
 * The overview shows an open request in full, so a long ask buries the answer form. The limit lets the
 * longest seventh of past asks through only after a rewrite; the details belong in a node.
 */
export const ASK_MAX_LENGTH = 600;
const ASK_TOO_LONG =
  "Keep `ask` to the question itself (use `options` for button choices). Move findings, tables, and logs into a node's detail field and reference that node by ID (IDs auto-link with titles in the UI).";

/** A string field; `minLength` 1 also rejects whitespace-only values. */
export const str = (description: string, minLength?: number): z.ZodString =>
  (minLength ? z.string().min(minLength).refine(notBlank, 'must not be empty') : z.string()).describe(description);

const FIELDS = {
  title: str('Node title.', 1),
  summary: str('Node summary.'),
  detail: str('Markdown detail.'),
  severity: z.enum(SEVERITIES).describe('Impact.'),
  source: str('Origin (e.g. Grafana).'),
  doneWhen: str('When the objective is met (Markdown).'),
  constraints: z.array(str('Constraint.', 1)).describe('Conditions every proposal must keep.'),
  polarity: z.enum(CONCLUSION_POLARITIES).describe("Tone: 'positive' (default) or 'negative' (rose/red)."),
  status: z.enum(HYPOTHESIS_STATUSES).describe('pending -> investigating -> validated|invalidated|inconclusive.'),
  nextActionStatus: z.enum(NEXT_ACTION_STATUSES).describe('pending (default) -> in_progress -> finished|obsolete.'),
  risk: z.boolean().describe('Flag as adverse risk (red if validated).'),
  expectedVersion: z.int().min(0).describe('Expected version.'),
};

const REFERENCE_ITEM = z
  .strictObject({
    title: str('Title.', 1),
    url: str('Verified http(s) URL.', 1),
  })
  .describe('Source.');

const referencesField = (extra = '') => z.array(REFERENCE_ITEM).describe('Primary sources.' + extra);

// Shared by MCP, REST and the public response model. Only response arrays are read-only.
export function decisionComparisonSchema(io: 'input' | 'output') {
  const object = io === 'input' ? z.strictObject : z.object;
  const list = <T extends z.ZodType>(item: T, minimum = 0) => {
    const items = minimum ? z.array(item).min(minimum) : z.array(item);
    return io === 'input' ? items : items.readonly();
  };
  const text = z.string().min(1);
  const assessment = object({
    criterion: text, text,
    basis: list(text).optional().describe('Linked conclusion IDs supporting this assessment.'),
  });
  const option = object({
    id: text, title: text,
    summary: text.optional().describe('One or two sentences describing what the option does, separate from why it was chosen or rejected.'),
    references: list(object({ title: text, url: text })).optional().describe('Named links to material describing this option, such as a design or measurement.'),
    previewUrl: text.optional().describe('Verified http(s) link to the screen or prototype at the time of comparison.'),
    status: z.enum(['selected', 'deferred', 'rejected', 'recommended', 'considering']),
    reason: text, assessments: list(assessment), revisit: text.optional(),
  });
  return object({
    phase: z.enum(['review', 'decided']), question: text, criteria: list(text, 1),
    options: list(option, 1),
  });
}

const idField = (prefix: string) => str(`Node id (auto: ${prefix}1...).`, 1);

// ── Stale report ─────────────────────────────────────────────────────────

/** A node awaiting re-verification after an upstream premise change. */
export interface StaleNodeSummary {
  id: string;
  kind: NodeKind;
  title: string;
  stale: NodeStaleInfo;
}

export interface StaleReport {
  staleNodes: StaleNodeSummary[];
  guidance: string;
}

export const STALE_GUIDANCE =
  'Upstream premise changed. First read the staleNodes together with verigraph_get_nodes, then review each in order: ' +
  'update its content/status with verigraph_update_node or verigraph_update_hypothesis_status if its premise no longer holds, ' +
  'or call verigraph_clear_stale only after verifying it still holds unchanged.';

const compareById = (a: { id: string }, b: { id: string }): number => a.id.localeCompare(b.id, 'en', { numeric: true });

/**
 * Stale nodes to report back to an agent: those among `affectedIds` that are
 * still stale, in the given (BFS) order, or every stale node in the graph
 * sorted by id when `affectedIds` is omitted. Null when there are none.
 */
export function buildStaleReport(graph: HypothesisGraph, affectedIds?: readonly string[]): StaleReport | null {
  const nodes =
    affectedIds === undefined
      ? Object.values(graph.nodes).sort(compareById)
      : [...new Set(affectedIds)].flatMap((id) => (Object.hasOwn(graph.nodes, id) ? [graph.nodes[id]!] : []));
  const staleNodes = nodes.flatMap((node) =>
    node.stale ? [{ id: node.id, kind: node.kind, title: node.title, stale: node.stale }] : [],
  );
  return staleNodes.length > 0 ? { staleNodes, guidance: STALE_GUIDANCE } : null;
}

// ── Awaiting-human report ────────────────────────────────────────────────

/** A node that cannot progress until a human does what `ask` says. */
export interface AwaitingHumanNodeSummary {
  id: string;
  kind: NodeKind;
  title: string;
  ask: string;
  options?: readonly string[];
  requestedAt: string;
  /** The human's answer; present when it is the agent's turn to act on it. */
  response?: HumanResponse;
}

export const ANSWERED_GUIDANCE =
  'A question was answered (awaitingHumanNodes[].response). Act on each answer (e.g., record it as evidence or update the node), then call verigraph_resolve_human to clear the flag. If response.overturns is set, the user replaced an earlier proxy answer with their own: revisit any work based on that proxy answer. If response.proxy is set, the answer came from another agent deciding in the user\'s place, not the user: act on it the same way, and note that the user may overturn it later.';

/**
 * Every flagged node, sorted by id, with the human's answer when there is
 * one; null when there are none. Adds `guidance` when an answer is waiting
 * for the agent.
 */
export function buildAwaitingHumanReport(
  graph: HypothesisGraph,
): { awaitingHumanNodes: AwaitingHumanNodeSummary[]; answeredGuidance?: string } | null {
  const awaitingHumanNodes = Object.values(graph.nodes)
    .sort(compareById)
    .flatMap((node): AwaitingHumanNodeSummary[] => {
      const awaiting = node.awaitingHuman;
      if (!awaiting) return [];
      return [
        {
          id: node.id,
          kind: node.kind,
          title: node.title,
          ask: awaiting.ask,
          ...(awaiting.options ? { options: awaiting.options } : {}),
          requestedAt: awaiting.requestedAt,
          ...(awaiting.response ? { response: awaiting.response } : {}),
        },
      ];
    });
  if (awaitingHumanNodes.length === 0) return null;
  return awaitingHumanNodes.some((n) => n.response)
    ? { awaitingHumanNodes, answeredGuidance: ANSWERED_GUIDANCE }
    : { awaitingHumanNodes };
}

// ── Awaiting-agent report ────────────────────────────────────────────────

/** A node a human asked an agent to act on. */
export interface AwaitingAgentNodeSummary {
  id: string;
  kind: NodeKind;
  title: string;
  ask: string;
  requestedAt: string;
  /** The human asked a question: answer it in the note, with evidence in nodeIds. */
  question?: true;
}

export const NEXT_ACTION_GUIDANCE =
  'If this action needs a human check, decision or approval, call verigraph_request_human on it. For decisions, record the rationale first. Chat alone leaves the graph showing no wait.';

export const AWAITING_AGENT_GUIDANCE =
  'A human asked you to act on these nodes (awaitingAgentNodes[].ask), e.g. a new or changed objective, a node they added, or a verdict they sent back. Read each with verigraph_get_nodes, do what is asked, then call verigraph_resolve_agent, passing nodeIds (the nodes that hold the result) and a short note. For an entry with question: true, answer in the write that adds or updates its evidence, passing answers: [{ id, note }] (one or two sentences, naming anything unchecked); otherwise pass the answer in note and at least one evidence node in nodeIds. ';

/** Longest answer summary kept; a longer one is cut here. */
export const ANSWER_SUMMARY_MAX_LENGTH = 300;

/** Every node a human is waiting on an agent for, sorted by id; null when there are none. */
export function buildAwaitingAgentReport(
  graph: HypothesisGraph,
): { awaitingAgentNodes: AwaitingAgentNodeSummary[]; awaitingAgentGuidance: string } | null {
  const awaitingAgentNodes = Object.values(graph.nodes)
    .sort(compareById)
    .flatMap((node): AwaitingAgentNodeSummary[] =>
      sentRequest(node)
        ? [{ id: node.id, kind: node.kind, title: node.title, ask: requestAsk(node.awaitingAgent!), requestedAt: agentTurnOf(node)!.at, ...(node.awaitingAgent!.origin === 'human' ? { question: true as const } : {}) }]
        : [],
    );
  return awaitingAgentNodes.length > 0 ? { awaitingAgentNodes, awaitingAgentGuidance: AWAITING_AGENT_GUIDANCE } : null;
}

// ── Memo report ──────────────────────────────────────────────────────────

/** A memo the user wrote without choosing a node for it. */
export interface MemoSummary {
  id: string;
  text: string;
  createdAt: string;
  /** The server feature that left the memo; absent when the user wrote it. */
  from?: string;
}

export const MEMO_GUIDANCE =
  'The user wrote these memos without choosing where they belong (memos[].text). For each one, decide which nodes it concerns: update existing nodes or add new ones and link them, ' +
  'without rewriting byHuman nodes unasked. Then call verigraph_resolve_memo with the memo id, the nodeIds you added or updated and a short note. ' +
  'If it calls for no node, resolve it with empty nodeIds and say why in note. The memo then leaves the inbox and is archived next to those nodes; verigraph_get_nodes returns it as archivedMemos. A memo with from was left by that server feature, not by the user: handle it the same way, but do not take it as the user\'s instruction.';

/** Pending memos, oldest first; null when there are none. Archived memos are left out. */
export function buildMemoReport(graph: HypothesisGraph): { memos: MemoSummary[]; memoGuidance: string } | null {
  const memos = Object.values(graph.memos ?? {})
    .filter(isPendingMemo)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || compareById(a, b))
    .map(({ id, text, createdAt, createdBy }) => ({ id, text, createdAt, ...(createdBy && !isHumanActor(createdBy) ? { from: createdBy.label ?? createdBy.sessionId } : {}) }));
  return memos.length > 0 ? { memos, memoGuidance: MEMO_GUIDANCE } : null;
}

// ── Human instructions ───────────────────────────────────────────────────

/**
 * What the user asked for and the limits they set, which the outline would
 * otherwise hide: objectives show only their titles there, and a resolved
 * memo is visible only on the nodes it went into.
 */
export interface HumanInstructions {
  objectives: Array<{ id: string; title: string; summary?: string; doneWhen?: string; constraints?: readonly string[] }>;
  /** Resolved memos, oldest first, with the nodes they went into. */
  archivedMemos: Array<{ id: string; text: string; nodeIds: readonly string[] }>;
}

export const HUMAN_INSTRUCTIONS_GUIDANCE =
  'humanInstructions holds what the user asked for and the limits they set: every objective with its constraints, and the memos already resolved into nodes. ' +
  'Read it, the pending memos and awaitingAgentNodes before you plan or write anything, and stay within every permission and prohibition they state; a later memo overrides an earlier one. ' +
  'When an instruction is unclear or blocks the work, ask with verigraph_request_human instead of guessing.';

/** Objectives and resolved memos; null when there are neither. */
export function buildHumanInstructionsReport(
  graph: HypothesisGraph,
): { humanInstructions: HumanInstructions; humanInstructionsGuidance: string } | null {
  const objectives = Object.values(graph.nodes)
    .sort(compareById)
    .flatMap((node) =>
      node.kind === 'objective'
        ? [{ id: node.id, title: node.title, summary: node.summary, doneWhen: node.doneWhen, constraints: node.constraints }]
        : [],
    );
  // A memo the server left, such as the KPI watch's, is work for the agent, not a limit the user set. Memos from before authors were kept count as the user's.
  const archivedMemos = Object.values(graph.memos ?? {})
    .filter((memo) => !isPendingMemo(memo) && (!memo.createdBy || isHumanActor(memo.createdBy)))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || compareById(a, b))
    .map(({ id, text, resolution }) => ({ id, text, nodeIds: resolution!.nodeIds }));
  if (objectives.length === 0 && archivedMemos.length === 0) return null;
  return { humanInstructions: { objectives, archivedMemos }, humanInstructionsGuidance: HUMAN_INSTRUCTIONS_GUIDANCE };
}

export const UNCHANGED_INSTRUCTIONS_GUIDANCE =
  'humanInstructions is left out: it has not changed since the read that gave you this instructionsMark. Keep following the copy you have. ' +
  'If you no longer have that text, e.g. after your context was summarized, call verigraph_get_graph again without instructionsMark.';

/**
 * humanInstructions with a mark of its content, or only the mark when the
 * agent passed the same one back: the objectives are long and rarely change,
 * so repeating them on every read costs more than the rest of the outline.
 */
function instructionsFor(graph: HypothesisGraph, mark: unknown): Record<string, unknown> {
  const report = buildHumanInstructionsReport(graph);
  if (!report) return {};
  const instructionsMark = createHash('sha256').update(JSON.stringify(report.humanInstructions)).digest('base64url').slice(0, 12);
  if (mark === instructionsMark) return { instructionsMark, humanInstructionsGuidance: UNCHANGED_INSTRUCTIONS_GUIDANCE };
  return { ...report, instructionsMark };
}

/** Outlines returned per store, by seq, so a later read can send only what changed. */
const outlinesSent = new WeakMap<GraphStore, Map<number, { nodes: Map<string, string>; edges: Map<string, string> }>>();
const OUTLINES_KEPT = 8;

export const SINCE_SEQ_GUIDANCE =
  'nodes and edges list only those added or changed since your read at sinceSeq; each replaces the one with the same id entirely (a field now absent, e.g. stale, was cleared). ' +
  'Keep everything else from that read and drop removedNodeIds and removedEdgeIds. ' +
  'You should now hold nodeCount nodes and edgeCount edges; if not, or if you no longer have that read (e.g. your context was summarized), call verigraph_get_graph again without sinceSeq.';
export const FULL_OUTLINE_GUIDANCE = 'nodes and edges are the full outline, not changes: discard what you had and use these.';

/**
 * The outline's nodes and edges, or only those changed since `sinceSeq` when
 * the server still has what it returned then: the outline is the bulk of a
 * reply and mostly unchanged between an agent's reads. The full outline when
 * that is no larger.
 */
function outlineSince(store: GraphStore, nodes: OutlineNode[], edges: EdgeView[], sinceSeq: number | undefined): Record<string, unknown> {
  const now = { nodes: new Map(nodes.map((n) => [n.id, JSON.stringify(n)])), edges: new Map(edges.map((e) => [e.id, JSON.stringify(e)])) };
  let kept = outlinesSent.get(store);
  if (!kept) outlinesSent.set(store, (kept = new Map()));
  const before = sinceSeq === undefined ? undefined : kept.get(sinceSeq);
  kept.delete(store.seq);
  kept.set(store.seq, now);
  if (kept.size > OUTLINES_KEPT) kept.delete(kept.keys().next().value!);
  const full = { nodes, edges };
  if (sinceSeq === undefined) return full;
  // A seq from before a restart, or too old to be kept.
  if (!before) return { ...full, sinceSeqGuidance: FULL_OUTLINE_GUIDANCE };
  const changed = <T extends { id: string }>(list: T[], was: Map<string, string>, is: Map<string, string>) => list.filter((x) => was.get(x.id) !== is.get(x.id));
  const removed = (was: Map<string, string>, is: Map<string, string>) => [...was.keys()].filter((id) => !is.has(id));
  const removedNodeIds = removed(before.nodes, now.nodes);
  const removedEdgeIds = removed(before.edges, now.edges);
  const delta = {
    sinceSeq,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    nodes: changed(nodes, before.nodes, now.nodes),
    edges: changed(edges, before.edges, now.edges),
    ...(removedNodeIds.length > 0 ? { removedNodeIds } : {}),
    ...(removedEdgeIds.length > 0 ? { removedEdgeIds } : {}),
    sinceSeqGuidance: SINCE_SEQ_GUIDANCE,
  };
  const fullReply = { ...full, sinceSeqGuidance: FULL_OUTLINE_GUIDANCE };
  return JSON.stringify(delta).length < JSON.stringify(fullReply).length ? delta : fullReply;
}

// ── Drafts ───────────────────────────────────────────────────────────────

/**
 * The graph as agents see it: requests, answers and memos the user has not
 * sent yet are left out, so nothing reaches an agent before the user sends it.
 */
export function withoutDrafts(graph: HypothesisGraph): HypothesisGraph {
  if (countDrafts(graph) === 0) return graph;
  const nodes: Record<string, GraphNode> = {};
  for (const [id, node] of Object.entries(graph.nodes)) {
    let next: GraphNode = node;
    if (next.awaitingAgent?.draft) {
      const { awaitingAgent: _draft, ...rest } = next;
      next = rest as GraphNode;
    }
    if (next.awaitingHuman?.response?.draft) {
      const { response: _draft, ...awaitingHuman } = next.awaitingHuman;
      next = { ...next, awaitingHuman } as GraphNode;
    }
    nodes[id] = next;
  }
  const memos = Object.fromEntries(Object.entries(graph.memos ?? {}).filter(([, memo]) => !memo.draft));
  return { ...graph, nodes, memos };
}

// ── Outline & edge views ─────────────────────────────────────────────────

export interface OutlineNode {
  id: string;
  kind: NodeKind;
  title: string;
  severity?: Severity;
  source?: string;
  status?: HypothesisStatus | NextActionStatus;
  risk?: true;
  polarity?: ConclusionPolarity;
  decider?: 'human' | 'ai' | 'unknown';
  comparisonPhase?: 'review' | 'decided';
  replaces?: string;
  hasDetail?: true;
  refCount?: number;
  stale?: true;
  /** `asked`: the human's turn. `answered`: the agent's turn to act on the answer. */
  awaitingHuman?: 'asked' | 'answered';
  /** True while a human waits on an agent to act on this node. */
  awaitingAgent?: true;
  /** `project/investigation[/node]` this node waits on until it settles. */
  awaitingNode?: string;
  /** True when a human wrote the node in the UI. */
  byHuman?: true;
}

export interface EdgeView {
  id: string;
  source: string;
  relation: EdgeRelation;
  target: string;
  label?: string;
}

export function toOutlineNode(node: GraphNode): OutlineNode {
  const out: OutlineNode = { id: node.id, kind: node.kind, title: node.title };
  switch (node.kind) {
    case 'symptom':
      if (node.severity !== undefined) out.severity = node.severity;
      if (node.source) out.source = node.source;
      break;
    case 'hypothesis':
      out.status = node.status;
      if (node.risk === true) out.risk = true;
      break;
    case 'evidence':
      if (node.source) out.source = node.source;
      break;
    case 'conclusion':
      if (node.polarity !== undefined) out.polarity = node.polarity;
      break;
    case 'decision':
      if (node.decider) out.decider = node.decider;
      if (node.comparison) out.comparisonPhase = node.comparison.phase;
      if (node.replaces) out.replaces = node.replaces;
      break;
    case 'next_action':
      if (node.status !== undefined) out.status = node.status;
      break;
  }
  if (hasVerificationDetail(node)) out.hasDetail = true;
  if (node.references && node.references.length > 0) out.refCount = node.references.length;
  if (node.stale !== undefined) out.stale = true;
  // An answer or a request the user has not sent yet is still theirs: a node straight from the store may carry one.
  if (node.awaitingHuman !== undefined) out.awaitingHuman = sentResponse(node) ? 'answered' : 'asked';
  if (sentRequest(node) !== undefined) out.awaitingAgent = true;
  if (node.awaitingNode !== undefined) out.awaitingNode = formatWaitTarget(node.awaitingNode.target);
  if (isHumanActor(node.createdBy)) out.byHuman = true;
  return out;
}

export function toEdgeView(edge: GraphEdge): EdgeView {
  return {
    id: edge.id,
    source: edge.source,
    relation: edge.relation,
    target: edge.target,
    ...(edge.label ? { label: edge.label } : {}),
  };
}

// ── Operations ───────────────────────────────────────────────────────────

export interface InvariantCheckRecord {
  mode: 'warn' | 'enforce';
  by: 'agent' | 'human';
  outcome: 'ok' | 'warned' | 'blocked' | 'overridden';
  errorCount: number;
  warningCount: number;
  codes: readonly InvariantCode[];
  durationMs: number;
}

export interface GraphContext {
  agent: InvestigationAgent;
  store: GraphStore;
  /** Target investigation metadata, used by read-only formatters such as Markdown export. */
  projectId?: string;
  investigationId?: string;
  investigationTitle?: string;
  /** Pauses demo playback and aligns the clock before an external write. */
  beforeWrite: () => void;
  /** Session the operation is attributed to; writes stay unattributed without it. */
  actor?: ActorMeta;
  /** Records the actor's presence; called for every read and write. */
  recordActivity?: () => void;
  /** Throws when `nodeId` may not wait on `target` (missing, settled, itself, a loop). Waits are refused without it. */
  assertWaitable?: (nodeId: string, target: WaitTarget) => void;
  /** The project's PR gate; absent means the gate is off. */
  prGate?: () => PrGateConfig | undefined;
  /** The investigation's event log, oldest first; dismissed requests cannot be restored without it. */
  history?: () => Iterable<GraphEvent>;
  /** Mentions of this investigation in other investigations' nodes; get_nodes reports none without it. */
  mentionedBy?: () => readonly CrossMention[];
  /** Override mode for deterministic graph invariant checks; defaults to `'warn'`. */
  invariantsMode?: InvariantsMode;
  /** Error codes that block even in `warn` mode; defaults to `VERIGRAPH_INVARIANTS_ENFORCE_CODES`. */
  invariantEnforceCodes?: ReadonlySet<InvariantCode>;
  /** Human override options extracted from the request. */
  invariantValidation?: ValidationOptions;
  /** Logger for invariant warnings emitted in `warn` mode. */
  logInvariantWarning?: (message: string) => void;
  /** Telemetry hook for KPI recording of invariant checks. */
  recordInvariantCheck?: (record: InvariantCheckRecord) => void;
}

/**
 * The proxy answer on `nodeId` the user may keep or overturn: `ended` is its
 * request when the agent already cleared it, absent while it is still open.
 */
function proxyAnswered(ctx: GraphContext, nodeId: string): { ended?: AwaitingHumanInfo } {
  const open = ctx.store.getNode(nodeId)?.awaitingHuman;
  if (open?.response?.proxy) return {};
  const last = open ? undefined : listRequestHistory(ctx.history?.() ?? []).filter((r) => r.nodeId === nodeId && r.turn === 'human').at(-1);
  if (!last?.response?.proxy || last.replaced) {
    throw new DagValidationError('NO_PROXY_ANSWER', `${nodeId} has no proxy answer to keep or overturn`, { nodeId });
  }
  const { ask, options, requestedAt, requestedBy, response } = last;
  return { ended: { ask, ...(options ? { options } : {}), requestedAt, ...(requestedBy ? { requestedBy } : {}), response } };
}

/** The node's latest request to a human, when the human dismissed it. */
function dismissedRequest(ctx: GraphContext, nodeId: string): RequestRecord {
  if (ctx.store.getNode(nodeId)?.awaitingHuman) {
    throw new DagValidationError('ALREADY_AWAITING_HUMAN', `${nodeId} already waits on a human`, { nodeId });
  }
  const last = listRequestHistory(ctx.history?.() ?? []).filter((r) => r.nodeId === nodeId && r.turn === 'human').at(-1);
  if (!last || !isDismissed(last)) {
    throw new DagValidationError('NOT_DISMISSED', `${nodeId} has no dismissed request to restore`, { nodeId });
  }
  return last;
}

export interface GraphOperation {
  /** MCP tool name. */
  name: string;
  description: string;
  inputSchema: z.ZodObject;
  write: boolean;
  /** False keeps the operation off the MCP tool list (HTTP only). Defaults to true. */
  mcp?: boolean;
  /** Runs before `beforeWrite`, so a refused operation has no side effects. */
  precheck?: (ctx: GraphContext, input: Record<string, unknown>) => void;
  run: (ctx: GraphContext, input: Record<string, unknown>) => Record<string, unknown>;
}

/** `project/investigation[/node]` -> `WaitTarget`. */
function parseWaitTarget(value: string): WaitTarget {
  const match = /^([a-z0-9_-]+)\/([a-z0-9_-]+)(?:\/([^/\s]+))?$/.exec(value.trim());
  if (!match) throw new InvalidRequestError(`target ${JSON.stringify(value)}: expected project/investigation or project/investigation/nodeId`);
  return { projectId: match[1]!, investigationId: match[2]!, ...(match[3] ? { nodeId: match[3] } : {}) };
}

/** Agent whose writes are attributed to the context's actor. */
const agentOf = (ctx: GraphContext): InvestigationAgent => (ctx.actor ? ctx.agent.withActor(ctx.actor) : ctx.agent);

const versionGuard = (input: Record<string, unknown>): MutationOptions =>
  typeof input.expectedVersion === 'number' ? { expectedVersion: input.expectedVersion } : {};

/** A closed object: keys outside `properties` are rejected, and only `required` ones must be present. */
export const objectSchema = (
  properties: Record<string, z.ZodType>,
  required: readonly string[] = [],
  extra: { minProperties?: number } = {},
): z.ZodObject => {
  const shape = Object.fromEntries(Object.entries(properties).map(([key, field]) => [key, required.includes(key) ? field : field.optional()]));
  const schema = z.strictObject(shape);
  return extra.minProperties ? schema.meta({ minProperties: extra.minProperties }) : schema;
};

/** Answers to the user's questions, recorded along with the write that holds their evidence. */
const ANSWERS_FIELD = z
  .array(
    objectSchema(
      {
        id: str('Id of a node in awaitingAgentNodes with question: true.', 1),
        note: str(`The answer, one or two sentences naming anything unchecked, up to ${ANSWER_SUMMARY_MAX_LENGTH} characters.`, 1),
        nodeIds: z.array(str('Node id.', 1)).describe('More evidence nodes; the node this call writes is included.'),
      },
      ['id', 'note'],
    ),
  )
  .describe('Answer questions in this call instead of verigraph_resolve_agent. The node this call writes counts as evidence.');

/** Refuses answers that could not be recorded, before the write they ride on runs. */
function checkAnswers(ctx: GraphContext, answers: readonly { id: string; nodeIds?: readonly string[] }[], writtenId: unknown): void {
  const seen = new Set<string>();
  for (const answer of answers) {
    if (seen.has(answer.id)) throw new DagValidationError('INVALID_PATCH', `${answer.id} is answered twice in one call`, { nodeId: answer.id });
    seen.add(answer.id);
    const request = ctx.store.getNode(answer.id)?.awaitingAgent;
    if (request?.origin !== 'human' || request.draft) {
      throw new DagValidationError('INVALID_AWAITING_AGENT', `${answer.id} has no question from the user to answer`, { nodeId: answer.id });
    }
    for (const id of answer.nodeIds ?? []) {
      if (id !== writtenId && !ctx.store.getNode(id)) throw new DagValidationError('NODE_NOT_FOUND', `Evidence node ${id} for ${answer.id} does not exist`, { nodeId: id });
    }
  }
}

/** Records an answer to the user's question, cutting a long note; the warning says so. */
function answerQuestion(ctx: GraphContext, id: string, note: string, nodeIds: readonly string[], options: MutationOptions, withWrite = false): { node: GraphNode; warning?: string } {
  const cut = note.length > ANSWER_SUMMARY_MAX_LENGTH;
  const summary = cut ? `${note.slice(0, ANSWER_SUMMARY_MAX_LENGTH - 1)}…` : note;
  return {
    node: agentOf(ctx).answerAgent(id, summary, nodeIds, options, withWrite),
    ...(cut ? { warning: `The answer on ${id} was cut to ${ANSWER_SUMMARY_MAX_LENGTH} characters. Put the details in an evidence node.` } : {}),
  };
}

export const GRAPH_OPERATIONS = [
  {
    name: 'verigraph_get_graph',
    description:
      'Get the investigation title and its DAG outline by default ({ title, view, version, seq, humanInstructions, instructionsMark, nodes, edges } + staleNodes, awaitingHumanNodes, awaitingAgentNodes, memos) or full graph (view: "full"). Call first, and read humanInstructions before anything else; use verigraph_get_nodes for details or before updating. ' +
      'On later reads, pass the instructionsMark you got to leave out humanInstructions while it is unchanged, and the seq you got as sinceSeq to get only the nodes and edges changed since that read (the reply then carries sinceSeq, nodeCount, edgeCount, removedNodeIds, removedEdgeIds; without sinceSeq in the reply, nodes and edges are the full outline).',
    inputSchema: objectSchema({
      view: z.enum(GRAPH_VIEWS).describe('"outline" (default: ids, titles, status, clues, edges) or "full".'),
      instructionsMark: str('instructionsMark from your last read whose humanInstructions you still have; omit it to get them in full.', 1),
      sinceSeq: z.int().min(0).describe('seq from your last outline read of this same investigation, only if you still have its nodes and edges in context; omit it to get them all.'),
    }),
    write: false,
    run: ({ store }, input) => {
      const graph = withoutDrafts(store.getGraph());
      const stale = buildStaleReport(graph);
      const awaiting = buildAwaitingHumanReport(graph);
      const awaitingAgent = buildAwaitingAgentReport(graph);
      const memos = buildMemoReport(graph);
      // First after the version, so an agent meets the user's instructions before the nodes.
      const instructions = instructionsFor(graph, input.instructionsMark);
      if (input.view === 'full') {
        return {
          version: store.version,
          seq: store.seq,
          ...instructions,
          graph,
          ...stale,
          ...awaiting,
          ...awaitingAgent,
          ...memos,
        };
      }
      const nodes = Object.values(graph.nodes).sort(compareById).map(toOutlineNode);
      const edges = Object.values(graph.edges).sort(compareById).map(toEdgeView);
      return {
        view: 'outline',
        version: store.version,
        seq: store.seq,
        ...instructions,
        ...outlineSince(store, nodes, edges, input.sinceSeq as number | undefined),
        ...stale,
        ...awaiting,
        ...awaitingAgent,
        ...memos,
      };
    },
  },
  {
    name: 'verigraph_get_nodes',
    description:
      'Get full node fields and incident edges for given ids. Pass all needed ids together in one call. Returns { version, nodes, edges, archivedMemos?, mentionedBy?, missingIds? }; mentionedBy maps a node id to the project/investigation/nodeId of nodes in other investigations that mention it.',
    inputSchema: objectSchema(
      {
        ids: z.array(str('Node id.', 1)).min(1).describe('Node ids to read together.'),
      },
      ['ids'],
    ),
    write: false,
    run: ({ store, mentionedBy: listMentions }, input) => {
      const graph = withoutDrafts(store.getGraph());
      const seen = new Set<string>();
      const nodes: GraphNode[] = [];
      const missingIds: string[] = [];
      for (const id of input.ids as string[]) {
        if (seen.has(id)) continue;
        seen.add(id);
        if (Object.hasOwn(graph.nodes, id)) {
          nodes.push(graph.nodes[id]!);
        } else {
          missingIds.push(id);
        }
      }
      const foundIds = new Set(nodes.map((n) => n.id));
      const edges = Object.values(graph.edges)
        .filter((e) => foundIds.has(e.source) || foundIds.has(e.target))
        .sort(compareById)
        .map(toEdgeView);
      // Memos archived on these nodes, like closed comments; not part of the DAG. createdBy tells the user's from the server's.
      const archivedMemos = Object.values(graph.memos ?? {})
        .filter((m) => m.resolution?.nodeIds.some((id) => foundIds.has(id)))
        .sort(compareById);
      const mentionedBy: Record<string, string[]> = {};
      for (const m of listMentions?.() ?? []) {
        if (m.toNodeId && foundIds.has(m.toNodeId)) (mentionedBy[m.toNodeId] ??= []).push(m.from);
      }
      return {
        version: store.version,
        nodes,
        edges,
        ...(archivedMemos.length > 0 ? { archivedMemos } : {}),
        ...(Object.keys(mentionedBy).length > 0 ? { mentionedBy } : {}),
        ...(missingIds.length > 0 ? { missingIds } : {}),
      };
    },
  },
  {
    name: 'verigraph_add_objective',
    description:
      'Add a root objective: the goal of the investigation, with when it is done and the constraints to keep. Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: idField('O'),
        title: FIELDS.title.describe('The goal.'),
        doneWhen: FIELDS.doneWhen,
        constraints: FIELDS.constraints,
        summary: FIELDS.summary.describe('Background.'),
        detail: FIELDS.detail,
        references: referencesField(),
      },
      ['title'],
    ),
    write: true,
    run: (ctx, input) => {
      const node = agentOf(ctx).addObjective(input as unknown as AddObjectiveInput);
      return { node, version: ctx.store.version };
    },
  },
  {
    name: 'verigraph_add_symptom',
    description: 'Add a root symptom node. Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: idField('S'),
        title: FIELDS.title,
        severity: FIELDS.severity,
        source: FIELDS.source,
        summary: FIELDS.summary,
        detail: FIELDS.detail,
        references: referencesField(),
      },
      ['title'],
    ),
    write: true,
    run: (ctx, input) => {
      const node = agentOf(ctx).addSymptom(input as unknown as AddSymptomInput);
      return { node, version: ctx.store.version };
    },
  },
  {
    name: 'verigraph_add_hypothesis',
    description: 'Add a hypothesis with incoming suggests/derives links. Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: idField('H'),
        title: FIELDS.title,
        status: FIELDS.status.describe('Initial status (default pending).'),
        risk: FIELDS.risk,
        summary: FIELDS.summary,
        detail: FIELDS.detail,
        references: referencesField(),
        answers: ANSWERS_FIELD,
        links: z
          .array(
            objectSchema(
              {
                fromNodeId: str('Objective, symptom or parent hypothesis id.', 1),
                relation: z.enum(['suggests', 'derives']).describe('suggests: O|S->H; derives: H->H.'),
                label: str('Edge label.'),
              },
              ['fromNodeId', 'relation'],
            ),
          )
          .describe('Incoming links.'),
      },
      ['title'],
    ),
    write: true,
    run: (ctx, input) => {
      const node = agentOf(ctx).addHypothesis(input as unknown as AddHypothesisInput);
      return { node, version: ctx.store.version };
    },
  },
  {
    name: 'verigraph_add_evidence',
    description:
      'Add evidence with supports/refutes evaluations on hypotheses or actions. Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: idField('E'),
        title: FIELDS.title,
        source: FIELDS.source,
        summary: FIELDS.summary,
        detail: FIELDS.detail,
        references: referencesField(),
        answers: ANSWERS_FIELD,
        evaluations: z
          .array(
            objectSchema(
              {
                targetId: str('Hypothesis or next action id.', 1),
                relation: z.enum(['supports', 'refutes']).describe('Supports or refutes.'),
                label: str('Edge label.'),
              },
              ['targetId', 'relation'],
            ),
          )
          .describe('Evaluated targets.'),
      },
      ['title'],
    ),
    write: true,
    run: (ctx, input) => {
      const node = agentOf(ctx).addEvidence(input as unknown as AddEvidenceInput);
      return { node, version: ctx.store.version };
    },
  },
  {
    name: 'verigraph_add_conclusion',
    description:
      'Add a conclusion with incoming concludes links from hypotheses. For consequential choices, compare alternatives (including no change if viable) in detail. Name the deciding criterion, strongest drawback and what would change the recommendation. Returns { node, edges, version }.',
    inputSchema: objectSchema(
      {
        id: idField('C'),
        title: FIELDS.title.describe('Finding or recommendation.'),
        summary: str('Answer and why. Cite node IDs and distinguish observations from inference.'),
        detail: FIELDS.detail,
        references: referencesField(),
        answers: ANSWERS_FIELD,
        polarity: FIELDS.polarity,
        links: z
          .array(objectSchema({ fromNodeId: str('Hypothesis id.', 1), label: str('Edge label.') }, ['fromNodeId']))
          .describe('Concluded hypotheses.'),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['title'],
    ),
    write: true,
    run: (ctx, input) => {
      const { expectedVersion: _guard, ...conclusion } = input;
      const { node, edges } = agentOf(ctx).addConclusion(conclusion as unknown as AddConclusionInput, versionGuard(input));
      return { node, edges, version: ctx.store.version };
    },
  },
  {
    name: 'verigraph_add_decision',
    description: 'Link current conclusions to a decision (requires decider and tradeoff) or an open comparison. Use replaces only to revise the same choice. The writer may differ from the decider. Returns { node, edges, version }.',
    inputSchema: objectSchema({
      id: idField('D'), title: FIELDS.title, summary: str('Summarize the comparison in plain language. Explain what mattered most and why it outweighed the accepted cost. For an open review, explain the tradeoff and what remains uncertain without implying a choice.', 1),
      comparison: decisionComparisonSchema('input').describe(
        'review: considering and at most one recommended. Omit decider, deciderName, delegation, decidedAt, tradeoff, alternatives and deferred. decided: one selected, others rejected or deferred. Reuse option IDs across revisions.',
      ),
      detail: FIELDS.detail, references: referencesField(), answers: ANSWERS_FIELD,
      decider: z.enum(['human', 'ai', 'unknown']),
      deciderName: str('Person or agent that chose.', 1),
      decidedAt: z.iso.datetime({ offset: true }).describe('Actual time of the decision. Omit if unknown. The recording time is tracked separately.'),
      delegation: str('Required for AI. Delegator, policy version and scope.', 1),
      priority: str('Deciding criterion.', 1), tradeoff: str('Accepted cost or limitation.', 1),
      alternatives: str('Rejected options and reasons.', 1), deferred: str('Options left open.', 1),
      revisit: str('Conditions for reconsideration.', 1), replaces: str('Prior decision id.', 1),
      links: z.array(objectSchema({ fromNodeId: str('Conclusion id.', 1) }, ['fromNodeId'])).min(1),
      expectedVersion: FIELDS.expectedVersion,
    }, ['title', 'summary', 'priority', 'links']),
    write: true,
    run: (ctx, input) => {
      const result = agentOf(ctx).addDecision(input as unknown as AddDecisionInput, versionGuard(input));
      return { ...result, version: ctx.store.version };
    },
  },
  {
    name: 'verigraph_add_next_action',
    description:
      'Add a next action with incoming proposes links from decisions, conclusions or hypotheses. Open comparisons cannot authorize actions. Returns { node, edges, version }.',
    inputSchema: objectSchema(
      {
        id: idField('A'),
        title: FIELDS.title.describe('Imperative task title.'),
        summary: str('What to do and why.'),
        detail: FIELDS.detail,
        references: referencesField(),
        answers: ANSWERS_FIELD,
        status: FIELDS.nextActionStatus,
        links: z
          .array(objectSchema({ fromNodeId: str('Conclusion or hypothesis id.', 1), label: str('Edge label.') }, ['fromNodeId']))
          .describe('Proposing conclusions or hypotheses.'),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['title'],
    ),
    write: true,
    run: (ctx, input) => {
      const { expectedVersion: _guard, ...nextAction } = input;
      const { node, edges } = agentOf(ctx).addNextAction(nextAction as unknown as AddNextActionInput, versionGuard(input));
      return { node, edges, version: ctx.store.version, nextActionGuidance: NEXT_ACTION_GUIDANCE };
    },
  },
  {
    name: 'verigraph_update_hypothesis_status',
    description:
      'Set hypothesis status; detail/references replace existing (omit to keep; read with verigraph_get_nodes before modifying). Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: str('Hypothesis id.', 1),
        status: FIELDS.status,
        summary: str('Reasoning; omit to keep.'),
        detail: FIELDS.detail.describe('Markdown detail (replaces).'),
        references: referencesField(' Replaces list.'),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id', 'status'],
    ),
    write: true,
    run: (ctx, input) => {
      const node = agentOf(ctx).updateHypothesisStatus(
        input.id as string,
        input.status as HypothesisStatus,
        {
          summary: input.summary as string | undefined,
          detail: input.detail as string | undefined,
          references: input.references as NodeReference[] | undefined,
        },
        versionGuard(input),
      );
      return { node, version: ctx.store.version };
    },
  },
  {
    name: 'verigraph_update_node',
    description:
      'Edit node fields (except recorded decisions and hypothesis status). Read with verigraph_get_nodes before modifying existing detail/references (both replace; omit to keep; references: [] clears). All: title, summary, detail, references. By kind: doneWhen, constraints (objective); severity (symptom); source (symptom/evidence); retracted, retractedReason (evidence); polarity (conclusion); status (next_action); risk (hypothesis). Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: str('Node id.', 1),
        title: FIELDS.title,
        summary: FIELDS.summary,
        detail: FIELDS.detail.describe('Markdown detail (replaces).'),
        risk: FIELDS.risk.describe('Flag adverse risk (hypotheses; false clears).'),
        doneWhen: FIELDS.doneWhen.describe('Objectives only.'),
        constraints: FIELDS.constraints.describe('Objectives only. Replaces; [] clears.'),
        severity: FIELDS.severity.describe('Symptoms only.'),
        source: FIELDS.source.describe('Symptoms/evidence only.'),
        retracted: z
          .boolean()
          .describe('Evidence only: withdraw it so it no longer supports or refutes, keeping its history (false clears).'),
        retractedReason: str('Evidence only: why it was withdrawn.'),
        polarity: FIELDS.polarity.describe("Conclusions only: 'positive'|'negative' (rose/red)."),
        status: FIELDS.nextActionStatus.describe('Next actions only (hypotheses: update_hypothesis_status).'),
        references: referencesField(' Replaces; [] clears.'),
        answers: ANSWERS_FIELD,
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id'],
      { minProperties: 2 },
    ),
    write: true,
    run: (ctx, input) => {
      const { id, expectedVersion: _guard, ...patch } = input as unknown as { id: string; expectedVersion?: number } & NodePatch;
      const updated = agentOf(ctx).updateNode(id, patch, versionGuard(input));
      return { node: updated, version: ctx.store.version };
    },
  },
  {
    name: 'verigraph_link_nodes',
    description:
      'Add a DAG edge (cycles rejected with cyclePath). Allowed: objective|symptom --suggests--> hypothesis, hypothesis --derives--> hypothesis, evidence --supports|refutes--> hypothesis|next_action, hypothesis --concludes--> conclusion, decision|conclusion|hypothesis --proposes--> next_action. Decision inputs are fixed by verigraph_add_decision. Returns { edge, version }.',
    inputSchema: objectSchema(
      {
        source: str('Upstream node id.', 1),
        target: str('Downstream node id.', 1),
        relation: z.enum(EDGE_RELATIONS).describe('Relation for endpoint kinds.'),
        label: str('Edge label.'),
        id: str('Edge id (default "<source>-<relation>-<target>").', 1),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['source', 'target', 'relation'],
    ),
    write: true,
    run: (ctx, input) => {
      const { expectedVersion: _guard, ...link } = input;
      const edge = agentOf(ctx).linkNodes(link as unknown as LinkNodesInput, versionGuard(input));
      return { edge, version: ctx.store.version };
    },
  },
  {
    name: 'verigraph_unlink_nodes',
    description:
      'Remove an edge by id (take edgeId from verigraph_get_graph or verigraph_get_nodes edges). Returns { edgeId, version }.',
    inputSchema: objectSchema(
      { edgeId: str('Edge id from verigraph_get_graph or verigraph_get_nodes.', 1), expectedVersion: FIELDS.expectedVersion },
      ['edgeId'],
    ),
    write: true,
    run: (ctx, input) => {
      agentOf(ctx).unlinkNodes(input.edgeId as string, versionGuard(input));
      return { edgeId: input.edgeId, version: ctx.store.version };
    },
  },
  {
    name: 'verigraph_clear_stale',
    description:
      'Clear a stale flag after reading the node with verigraph_get_nodes and verifying it still holds (no downstream stale). Returns { node, version }.',
    inputSchema: objectSchema(
      { id: str('Stale node id.', 1), expectedVersion: FIELDS.expectedVersion },
      ['id'],
    ),
    write: true,
    run: (ctx, input) => ({
      node: agentOf(ctx).clearNodeStale(input.id as string, versionGuard(input)),
      version: ctx.store.version,
    }),
  },
  {
    name: 'verigraph_request_human',
    description:
      'Flag a node for a human check, decision or approval without changing status. Before asking for a decision, check what you can and cite the node weighing the alternatives. Ask only what remains. Replaces any earlier request and answer. Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: str('Node id.', 1),
        ask: str(
          `Question or request for the human (Markdown, max ${ASK_MAX_LENGTH} characters). Keep it brief; put supporting details in a node and reference it by ID (IDs auto-link with titles in the UI).`,
          1,
        ).max(ASK_MAX_LENGTH, ASK_TOO_LONG),
        options: z.array(str('Choice.', 1)).min(1).describe('Choices shown as radio buttons; the user picks one or answers in text alone. response.option holds the pick.'),
        multiSelect: z
          .boolean()
          .describe('Set true when the user may pick several choices. Then read both fields: response.option holds a single pick, response.options holds two or more. Requires options.'),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id', 'ask'],
    ),
    write: true,
    run: (ctx, input) => ({
      node: agentOf(ctx).requestHuman(
        input.id as string,
        input.ask as string,
        input.options as string[] | undefined,
        versionGuard(input),
        input.multiSelect === true,
      ),
      version: ctx.store.version,
    }),
  },
  {
    // The human's side of the exchange: reachable over HTTP from the UI, never offered to agents.
    name: 'verigraph_respond_human',
    description: 'Answer or decline an open request on a node. Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: str('Node id.', 1),
        outcome: z.enum(HUMAN_RESPONSE_OUTCOMES).describe('respond or decline.'),
        text: z.string().describe('Answer or reason (Markdown).'),
        option: str('One of the request options.', 1),
        options: z.array(str('One of the request options.', 1)).min(2).describe('Two or more request options, in place of option.'),
        draft: z.boolean().describe('Keep the answer from agents until the drafts are sent.'),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id', 'outcome'],
    ),
    write: true,
    mcp: false,
    run: (ctx, input) => ({
      node: agentOf(ctx).respondHuman(
        input.id as string,
        {
          outcome: input.outcome as HumanResponse['outcome'],
          ...(typeof input.text === 'string' ? { text: input.text } : {}),
          ...(typeof input.option === 'string' ? { option: input.option } : {}),
          ...(Array.isArray(input.options) ? { options: input.options as string[] } : {}),
        },
        versionGuard(input),
        input.draft === true,
      ),
      version: ctx.store.version,
    }),
  },
  {
    name: 'verigraph_proxy_answer',
    description:
      'Answer an open verigraph_request_human question in the user\'s place when the user has delegated decisions to you. Pass option, options or text, the node IDs the answer rests on (basis), and why (reason). Recorded as your answer, not the user\'s; the user can overturn it. Rejected if called by the asking session or if the question is already answered. Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: str('Node id.', 1),
        text: z.string().describe('Answer (Markdown).'),
        option: str('One of the request options.', 1),
        options: z
          .array(str('One of the request options.', 1))
          .min(2)
          .describe('Two or more request options, in place of option. Only for a multiSelect request.'),
        basis: z.array(str('Node id.', 1)).min(1).describe('Node IDs in this investigation that the answer rests on.'),
        reason: str('Why this answer, in a sentence or two.', 1),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id', 'basis', 'reason'],
    ),
    write: true,
    run: (ctx, input) => {
      if (typeof input.option !== 'string' && !Array.isArray(input.options) && !(typeof input.text === 'string' && input.text.trim())) {
        throw new InvalidRequestError('One of input.option, input.options or input.text is required');
      }
      return {
        node: agentOf(ctx).respondHuman(
          input.id as string,
          {
            outcome: 'respond',
            ...(typeof input.text === 'string' ? { text: input.text } : {}),
            ...(typeof input.option === 'string' ? { option: input.option } : {}),
            ...(Array.isArray(input.options) ? { options: input.options as string[] } : {}),
            proxy: { basis: input.basis as string[], reason: input.reason as string },
          },
          versionGuard(input),
        ),
        version: ctx.store.version,
      };
    },
  },
  {
    name: 'verigraph_pr_gate',
    description:
      'Report PR-gate checks for a commit before opening a pull request. Pass the commit hash and one claim per project check: "pass" with an evidence node ID, or "na" with a reason and changed files when an optional check does not apply. Returns { decision, missing, checks, node, version } (checks lists the project\'s checks): on "create", you may open the PR without asking the user; on "ask", call verigraph_request_human first. Report again after any new commit.',
    inputSchema: objectSchema(
      {
        id: str('Parent node ID for this work, e.g. the next-action node.', 1),
        commit: z.string().regex(/^[0-9a-f]{7,40}$/).describe('Commit hash the checks were run on.'),
        claims: z
          .array(
            z.object({
              check: str('Check ID.', 1),
              result: z.enum(['pass', 'na']).describe('"pass", or "na" when an optional check does not apply.'),
              evidence: str('ID of the node holding proof; required for "pass".', 1).optional(),
              reason: z.string().describe('Why the check does not apply; required for "na".').optional(),
              files: z.array(z.string()).describe('Changed file paths; required for "na".').optional(),
            }),
          )
          .describe('One claim per project check.'),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id', 'commit', 'claims'],
    ),
    write: true,
    run: (ctx, input) => {
      const gate = ctx.prGate?.();
      const checks = gate?.checks ?? DEFAULT_PR_GATE_CHECKS;
      const node = ctx.store.getNode(input.id as string);
      // With the gate off nothing is decided or recorded: the standing rule to ask still holds.
      if (!gate?.enabled) return { decision: 'ask', missing: ['The PR gate is off for this project; ask the user first'], checks, node, version: ctx.store.version };
      const claims = input.claims as PrGateClaim[];
      const missing = prGateProblems(checks, claims, ctx.store.getGraph().nodes);
      const recorded = agentOf(ctx).recordPrGate(
        input.id as string,
        { commit: input.commit as string, decision: missing.length ? 'stop' : 'pass', claims, ...(missing.length ? { missing } : {}) },
        versionGuard(input),
      );
      return { decision: missing.length ? 'ask' : 'create', missing, checks, node: recorded, version: ctx.store.version };
    },
  },
  {
    // The human's side: records what a passed PR gate let through and asks the agent to act on it. Never offered to agents.
    name: 'verigraph_flag_gate_miss',
    description: 'Record something the PR gate let through on a node whose gate passed. Returns { node, version }.',
    inputSchema: objectSchema({ id: str('Node id.', 1), text: z.string().min(1).max(2000).describe('What the checks missed (Markdown).'), expectedVersion: FIELDS.expectedVersion }, ['id', 'text']),
    write: true,
    mcp: false,
    run: (ctx, input) => ({ node: agentOf(ctx).flagPrGateMiss(input.id as string, input.text as string, versionGuard(input)), version: ctx.store.version }),
  },
  {
    // The human's side: takes back an answer that was not sent yet. Never offered to agents.
    name: 'verigraph_discard_response',
    description: 'Discard a draft answer on a node. Returns { node, version }.',
    inputSchema: objectSchema({ id: str('Node id.', 1), expectedVersion: FIELDS.expectedVersion }, ['id']),
    write: true,
    mcp: false,
    run: (ctx, input) => ({
      node: agentOf(ctx).discardResponse(input.id as string, versionGuard(input)),
      version: ctx.store.version,
    }),
  },
  {
    name: 'verigraph_resolve_human',
    description: 'Clear the awaitingHuman flag once the human has acted. Returns { node, version }.',
    inputSchema: objectSchema({ id: str('Node id.', 1), expectedVersion: FIELDS.expectedVersion }, ['id']),
    write: true,
    run: (ctx, input) => {
      // The agent sees a draft answer as no answer, so it cannot clear the flag over it.
      const node = ctx.store.getNode(input.id as string);
      if (node?.awaitingHuman?.response?.draft) return { node: withoutDrafts(ctx.store.getGraph()).nodes[node.id], version: ctx.store.version };
      return { node: agentOf(ctx).resolveHuman(input.id as string, versionGuard(input)), version: ctx.store.version };
    },
  },
  {
    // The human's side: puts back a request the human dismissed. Never offered to agents.
    name: 'verigraph_restore_human',
    description: 'Restore the request on a node that the human dismissed without answering. Returns { node, version }.',
    inputSchema: objectSchema({ id: str('Node id.', 1), expectedVersion: FIELDS.expectedVersion }, ['id']),
    write: true,
    mcp: false,
    precheck: (ctx, input) => {
      dismissedRequest(ctx, input.id as string);
    },
    run: (ctx, input) => {
      const { ask, options, requestedAt, requestedBy } = dismissedRequest(ctx, input.id as string);
      return {
        node: agentOf(ctx).restoreHuman(
          input.id as string,
          { ask, ...(options ? { options } : {}), requestedAt, ...(requestedBy ? { requestedBy } : {}) },
          versionGuard(input),
        ),
        version: ctx.store.version,
      };
    },
  },
  {
    // The human's side: lets a proxy answer stand. Never offered to agents.
    name: 'verigraph_keep_proxy',
    description: 'Mark the proxy answer on a node as seen and kept by the user. Returns { node, version }.',
    inputSchema: objectSchema({ id: str('Node id.', 1), expectedVersion: FIELDS.expectedVersion }, ['id']),
    write: true,
    mcp: false,
    precheck: (ctx, input) => {
      proxyAnswered(ctx, input.id as string);
    },
    run: (ctx, input) => ({
      node: agentOf(ctx).keepProxyAnswer(input.id as string, proxyAnswered(ctx, input.id as string).ended, versionGuard(input)),
      version: ctx.store.version,
    }),
  },
  {
    // The human's side: answers over a proxy answer, which hands the turn back to the agent. Never offered to agents.
    name: 'verigraph_overturn_proxy',
    description: 'Replace the proxy answer on a node with the user\'s own answer. Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: str('Node id.', 1),
        outcome: z.enum(HUMAN_RESPONSE_OUTCOMES).describe('respond or decline.'),
        text: z.string().describe('Answer or reason (Markdown).'),
        option: str('One of the request options.', 1),
        options: z.array(str('One of the request options.', 1)).min(2).describe('Two or more request options, in place of option.'),
        draft: z.boolean().describe('Keep the answer from agents until the drafts are sent.'),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id', 'outcome'],
    ),
    write: true,
    mcp: false,
    precheck: (ctx, input) => {
      proxyAnswered(ctx, input.id as string);
    },
    run: (ctx, input) => ({
      node: agentOf(ctx).overturnProxyAnswer(
        input.id as string,
        {
          outcome: input.outcome as HumanResponse['outcome'],
          ...(typeof input.text === 'string' ? { text: input.text } : {}),
          ...(typeof input.option === 'string' ? { option: input.option } : {}),
          ...(Array.isArray(input.options) ? { options: input.options as string[] } : {}),
        },
        proxyAnswered(ctx, input.id as string).ended,
        versionGuard(input),
        input.draft === true,
      ),
      version: ctx.store.version,
    }),
  },
  {
    // The human's side: the UI asks an agent to act on a node. Never offered to agents.
    name: 'verigraph_request_agent',
    description: 'Ask an agent to act on a node. Replaces any earlier request, and keeps the requests held behind a question. With draft, it waits for verigraph_send_drafts. Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: str('Node id.', 1),
        ask: str('What the agent should do (Markdown).', 1),
        draft: z.boolean().describe('Keep it from agents until the drafts are sent.'),
        origin: z.enum(['human']).describe('human: a question the user wrote; the agent answers it and the user settles it.'),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id', 'ask'],
    ),
    write: true,
    mcp: false,
    run: (ctx, input) => ({
      node: agentOf(ctx).requestAgent(input.id as string, input.ask as string, versionGuard(input), input.draft === true, input.origin === 'human' ? 'human' : undefined),
      version: ctx.store.version,
    }),
  },
  {
    name: 'verigraph_resolve_agent',
    description:
      "Clear a human's awaitingAgent request once you have acted on it. Pass nodeIds (the nodes that hold the result) and a short note. For an entry with question: true, pass the answer in note (one or two sentences, naming anything unchecked) and at least one evidence node in nodeIds; when you write its evidence, pass answers on that write instead. Returns { node, version, warning? }.",
    inputSchema: objectSchema(
      {
        id: str('Node id.', 1),
        nodeIds: z.array(str('Node id.', 1)).describe('IDs of nodes you added or updated for the request; [] if none. For a question, the evidence nodes behind the answer; at least one.'),
        note: str(`What you did, or why there is no node. For a question, the answer, up to ${ANSWER_SUMMARY_MAX_LENGTH} characters.`),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id'],
    ),
    write: true,
    run: (ctx, input) => {
      // A draft is the user's until they send it; agents cannot see it, so they cannot clear it either.
      const node = ctx.store.getNode(input.id as string);
      if (node?.awaitingAgent?.draft) return { node: withoutDrafts(ctx.store.getGraph()).nodes[node.id], version: ctx.store.version };
      const nodeIds = Array.isArray(input.nodeIds) ? (input.nodeIds as string[]) : [];
      const note = typeof input.note === 'string' ? input.note.trim() : '';
      if (node?.awaitingAgent?.origin === 'human' && !isHumanActor(ctx.actor)) {
        if (!note || nodeIds.length === 0) {
          throw new DagValidationError(
            'INVALID_PATCH',
            `${node.id} is a question from the user. Pass the answer in note and at least one evidence node in nodeIds; add the evidence node first if none exists.`,
            { nodeId: node.id },
          );
        }
        const answered = answerQuestion(ctx, node.id, note, nodeIds, versionGuard(input));
        return { ...answered, version: ctx.store.version };
      }
      const resolution = { nodeIds, ...(note ? { note } : {}) };
      return { node: agentOf(ctx).resolveAgent(input.id as string, versionGuard(input), resolution), version: ctx.store.version };
    },
  },
  {
    // The human's side: accepts an agent's answer and closes the question. Never offered to agents.
    name: 'verigraph_settle_request',
    description: 'Settle the answered question on a node. Returns { node, version }.',
    inputSchema: objectSchema(
      { id: str('Node id.', 1), answeredAt: str('answeredAt of the answer being settled.', 1), expectedVersion: FIELDS.expectedVersion },
      ['id', 'answeredAt'],
    ),
    write: true,
    mcp: false,
    run: (ctx, input) => ({ node: agentOf(ctx).settleRequest(input.id as string, input.answeredAt as string, versionGuard(input)), version: ctx.store.version }),
  },
  {
    // The human's side: rejects an agent's answer, giving the question back with a reason. Never offered to agents.
    name: 'verigraph_send_back_request',
    description: 'Send the answered question on a node back to the agent with a reason. Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: str('Node id.', 1),
        answeredAt: str('answeredAt of the answer being sent back.', 1),
        reason: str('What the answer lacks (Markdown).', 1),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id', 'answeredAt', 'reason'],
    ),
    write: true,
    mcp: false,
    run: (ctx, input) => ({
      node: agentOf(ctx).sendBackRequest(input.id as string, input.answeredAt as string, input.reason as string, versionGuard(input)),
      version: ctx.store.version,
    }),
  },
  {
    // The human's side: takes back a request, sent or still a draft. Never offered to agents.
    name: 'verigraph_withdraw_request',
    description: 'Withdraw the request on a node. Returns { node, version }.',
    inputSchema: objectSchema({ id: str('Node id.', 1), expectedVersion: FIELDS.expectedVersion }, ['id']),
    write: true,
    mcp: false,
    run: (ctx, input) => ({
      node: agentOf(ctx).resolveAgent(input.id as string, versionGuard(input)),
      version: ctx.store.version,
    }),
  },
  {
    // The human's side: sends every draft request and memo at once. Never offered to agents.
    name: 'verigraph_send_drafts',
    description: 'Send every draft request, answer and memo to the agents. Returns { sent, version }.',
    inputSchema: objectSchema({ expectedVersion: FIELDS.expectedVersion }),
    write: true,
    mcp: false,
    run: (ctx, input) => ({ sent: agentOf(ctx).sendDrafts(versionGuard(input)), version: ctx.store.version }),
  },
  {
    name: 'verigraph_wait_on',
    description:
      'Mark a node as waiting on another investigation (target "project/investigation") or a node in one ("project/investigation/nodeId"), e.g. when the user answers "wait for X". Replaces any earlier wait. Once the target settles (investigation resolved or archived, next action finished or obsolete, hypothesis verdict, other node with no open request) the server swaps the wait for an awaitingAgent request. Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: str('Waiting node id.', 1),
        target: str('project/investigation or project/investigation/nodeId.', 1),
        reason: str('Why the node waits (Markdown); repeated in the request when the wait ends.', 1),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id', 'target', 'reason'],
    ),
    write: true,
    precheck: (ctx, input) => {
      if (!ctx.assertWaitable) throw new InvalidRequestError('Waiting on other investigations is not available here');
      ctx.assertWaitable(input.id as string, parseWaitTarget(input.target as string));
    },
    run: (ctx, input) => ({
      node: agentOf(ctx).waitOn(input.id as string, parseWaitTarget(input.target as string), input.reason as string, versionGuard(input)),
      version: ctx.store.version,
    }),
  },
  {
    name: 'verigraph_cancel_wait',
    description: 'Drop a wait set with verigraph_wait_on when it is no longer needed. Returns { node, version }.',
    inputSchema: objectSchema({ id: str('Node id.', 1), expectedVersion: FIELDS.expectedVersion }, ['id']),
    write: true,
    run: (ctx, input) => ({
      node: agentOf(ctx).cancelWait(input.id as string, versionGuard(input)),
      version: ctx.store.version,
    }),
  },
  {
    // The human's side: the UI drops a memo in the inbox. Never offered to agents.
    name: 'verigraph_add_memo',
    description: 'Add a memo for an agent to turn into nodes. With draft, it waits for verigraph_send_drafts. Returns { memo, version }.',
    inputSchema: objectSchema(
      {
        text: str('The memo (Markdown).', 1),
        draft: z.boolean().describe('Keep it from agents until the drafts are sent.'),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['text'],
    ),
    write: true,
    mcp: false,
    run: (ctx, input) => ({
      memo: agentOf(ctx).addMemo(input.text as string, versionGuard(input), input.draft === true),
      version: ctx.store.version,
    }),
  },
  {
    // The human's side: takes back a memo no agent has handled yet. Never offered to agents.
    name: 'verigraph_withdraw_memo',
    description: 'Withdraw a pending memo. Returns { memo, version }.',
    inputSchema: objectSchema({ id: str('Memo id.', 1), expectedVersion: FIELDS.expectedVersion }, ['id']),
    write: true,
    mcp: false,
    run: (ctx, input) => ({
      memo: agentOf(ctx).resolveMemo(input.id as string, { withdrawn: true }, versionGuard(input)),
      version: ctx.store.version,
    }),
  },
  {
    name: 'verigraph_resolve_memo',
    description:
      "Archive a user's memo (memos in verigraph_get_graph) once you have turned it into nodes: add or update the nodes first, then pass their ids; the memo leaves the inbox and stays attached to them. With no nodes, explain why in note. Returns { memo, version }.",
    inputSchema: objectSchema(
      {
        id: str('Memo id (M...).', 1),
        nodeIds: z.array(str('Node id.', 1)).describe('Nodes you added or updated from the memo; [] if none.'),
        note: str('What you did with it, or why no node.'),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id', 'nodeIds'],
    ),
    write: true,
    precheck: (ctx, input) => {
      // Agents do not see drafts, so a draft memo is as good as missing to them.
      if (ctx.store.getGraph().memos?.[input.id as string]?.draft) {
        throw new DagValidationError('MEMO_NOT_FOUND', `Memo ${String(input.id)} does not exist`, { value: input.id });
      }
      const note = typeof input.note === 'string' ? input.note.trim() : '';
      if ((input.nodeIds as string[]).length === 0 && note.length === 0) {
        throw new InvalidRequestError('input.note is required when nodeIds is empty: say why the memo needs no node');
      }
    },
    run: (ctx, input) => ({
      memo: agentOf(ctx).resolveMemo(
        input.id as string,
        { nodeIds: input.nodeIds as string[], ...(typeof input.note === 'string' ? { note: input.note } : {}) },
        versionGuard(input),
      ),
      version: ctx.store.version,
    }),
  },
] as const satisfies readonly GraphOperation[];

export type GraphOperationName = (typeof GRAPH_OPERATIONS)[number]['name'];

const OPERATIONS_BY_NAME = new Map<string, GraphOperation>(GRAPH_OPERATIONS.map((op) => [op.name, op]));

export function findOperation(name: string): GraphOperation | undefined {
  return OPERATIONS_BY_NAME.get(name);
}

export interface CommitGraphMutationOptions {
  mode?: InvariantsMode;
  /** Error codes that block even in `warn`; defaults to `VERIGRAPH_INVARIANTS_ENFORCE_CODES`. */
  enforceCodes?: ReadonlySet<InvariantCode>;
  validation?: ValidationOptions;
  log?: (message: string) => void;
  recordCheck?: (record: InvariantCheckRecord) => void;
}

export interface CommitGraphMutationResult {
  graph: HypothesisGraph;
  report?: InvariantReport;
  invariantWarnings?: InvariantViolation[];
}

const STRUCTURAL_INVARIANT_CODES = new Set<InvariantCode>([
  'DANGLING_EDGE_ENDPOINT',
  'DAG_CYCLE_DETECTED',
  'EDGE_TYPE_MISMATCH',
]);

/**
 * The graph before a write: its errors by code and primary node, with every
 * node and edge they involved, and each node's status and polarity and every
 * edge id, to tell what the write itself created, moved or linked.
 */
interface InvariantBaseline {
  errors: ReadonlyMap<string, readonly { nodeIds: ReadonlySet<string>; edgeIds: ReadonlySet<string> }[]>;
  states: ReadonlyMap<string, string>;
  edgeIds: ReadonlySet<string>;
}

const baselineKey = (v: InvariantViolation) => `${v.code}\u0000${v.nodeIds[0] ?? ''}`;

function baselineOf(graph: HypothesisGraph): InvariantBaseline {
  const baseline = new Map<string, { nodeIds: ReadonlySet<string>; edgeIds: ReadonlySet<string> }[]>();
  for (const v of validateGraphInvariants(graph).errors) {
    const entry = { nodeIds: new Set(v.nodeIds), edgeIds: new Set(v.edgeIds) };
    const list = baseline.get(baselineKey(v));
    if (list) list.push(entry);
    else baseline.set(baselineKey(v), [entry]);
  }
  return {
    errors: baseline,
    states: new Map(Object.values(graph.nodes).map((n) => [n.id, stateOf(n)])),
    edgeIds: new Set(Object.keys(graph.edges)),
  };
}

/**
 * A violation existed before the write when the same rule already fired on
 * the same node over the same or more nodes and edges, so a write that
 * resolves part of it (one of two refutations, one of two stale ancestors)
 * is not treated as introducing a new one.
 */
function existedBefore(v: InvariantViolation, baseline: InvariantBaseline): boolean {
  return (baseline.errors.get(baselineKey(v)) ?? []).some(
    (before) => v.nodeIds.every((id) => before.nodeIds.has(id)) && v.edgeIds.every((id) => before.edgeIds.has(id)),
  );
}

const stateOf = (node: GraphNode) => `${'status' in node ? node.status : ''}\u0000${'polarity' in node ? node.polarity : ''}`;

/**
 * In `warn`, a code raised from the list blocks only the write that made the
 * flagged node so: created it, changed its status or polarity, or added an
 * edge anywhere, since the rules follow ancestors. Asking a human about a
 * hypothesis or invalidating it still goes through when a conclusion below it
 * already exists; that conclusion gets a warning.
 */
function touchedByWrite(nodeId: string | undefined, candidate: HypothesisGraph, baseline: InvariantBaseline): boolean {
  const node = nodeId === undefined ? undefined : candidate.nodes[nodeId];
  if (!node || baseline.states.get(node.id) !== stateOf(node)) return true;
  return Object.keys(candidate.edges).some((id) => !baseline.edgeIds.has(id));
}

/** The env list without its warnings, which the server prints once at startup. */
function envEnforceCodes(): ReadonlySet<InvariantCode> {
  return parseEnforceCodes(process.env.VERIGRAPH_INVARIANTS_ENFORCE_CODES, () => {});
}

function checkCandidateInvariants(
  candidate: HypothesisGraph,
  mode: InvariantsMode,
  validation: ValidationOptions | undefined,
  log: ((message: string) => void) | undefined,
  recordCheck: ((record: InvariantCheckRecord) => void) | undefined,
  enforceCodes: ReadonlySet<InvariantCode>,
  baseline?: InvariantBaseline,
): { report?: InvariantReport; invariantWarnings?: InvariantViolation[] } {
  if (mode === 'off') return {};
  const startedAt = performance.now();
  const report = validateGraphInvariants(candidate, validation);
  const durationMs = performance.now() - startedAt;
  const overridden = report.warnings.some((w) => w.overridden === true);

  // `enforce` blocks every error; `warn` blocks only the codes listed in
  // `enforceCodes`. Either way, pre-existing semantic violations (e.g. from a
  // prior human override or warn-mode history) must not deadlock unrelated or
  // corrective writes, so only structural or newly introduced errors block.
  const enforced = mode === 'enforce' ? report.errors : report.errors.filter((v) => enforceCodes.has(v.code));
  const blockingErrors = enforced.filter(
    (v) =>
      !baseline ||
      STRUCTURAL_INVARIANT_CODES.has(v.code) ||
      (!existedBefore(v, baseline) && (mode === 'enforce' || touchedByWrite(v.nodeIds[0], candidate, baseline))),
  );

  const by: 'agent' | 'human' = validation?.isHuman ? 'human' : 'agent';

  if (blockingErrors.length > 0) {
    const blockingReport: InvariantReport = {
      ok: false,
      errors: blockingErrors,
      warnings: [...report.warnings, ...report.errors.filter((v) => !blockingErrors.includes(v))],
    };
    recordCheck?.({
      mode,
      by,
      outcome: 'blocked',
      errorCount: blockingErrors.length,
      warningCount: blockingReport.warnings.length,
      codes: blockingErrors.map((v) => v.code),
      durationMs,
    });
    throw new GraphInvariantError(blockingReport);
  }
  if (mode === 'warn' && report.errors.length > 0) {
    const summary = report.errors.map((v) => `${v.code}: ${v.message}`).join('; ');
    log?.(`invariant warning: ${summary}`);
    recordCheck?.({
      mode,
      by,
      outcome: 'warned',
      errorCount: report.errors.length,
      warningCount: report.warnings.length,
      codes: report.errors.map((v) => v.code),
      durationMs,
    });
    return { report, invariantWarnings: [...report.errors, ...report.warnings] };
  }

  // Only `enforce` gets here with errors left, and those are all pre-existing.
  const surfacedWarnings = [...report.errors, ...report.warnings];
  recordCheck?.({
    mode,
    by,
    outcome: overridden ? 'overridden' : report.errors.length > 0 ? 'warned' : 'ok',
    errorCount: report.errors.length,
    warningCount: report.warnings.length,
    codes: surfacedWarnings.map((v) => v.code),
    durationMs,
  });
  return surfacedWarnings.length > 0 ? { report, invariantWarnings: surfacedWarnings } : { report };
}

/**
 * Pure transactional graph mutation helper: clones `current`, applies `mutate`,
 * validates invariants according to `mode`, and bumps `version` only on success.
 */
export function commitGraphMutation(
  current: HypothesisGraph,
  mutate: (candidate: HypothesisGraph) => void,
  options: CommitGraphMutationOptions = {},
): CommitGraphMutationResult {
  const mode = options.mode ?? 'warn';
  const enforceCodes = options.enforceCodes ?? envEnforceCodes();
  // Plain `enforce` here keeps blocking pre-existing errors as it always has;
  // the baseline only spares them for the codes raised in `warn`.
  const baseline =
    mode === 'warn' && enforceCodes.size > 0
      ? baselineOf(current)
      : undefined;
  const candidate = structuredClone(current);
  mutate(candidate);
  const { report, invariantWarnings } = checkCandidateInvariants(
    candidate,
    mode,
    options.validation,
    options.log,
    options.recordCheck,
    enforceCodes,
    baseline,
  );
  candidate.version = current.version + 1;
  return {
    graph: candidate,
    ...(report ? { report } : {}),
    ...(invariantWarnings ? { invariantWarnings } : {}),
  };
}

/**
 * Validates input, records the actor's presence, pauses playback for
 * writes and runs the operation. A write that marks downstream nodes stale
 * gets `staleNodes` and `guidance` added to its result. Every write runs
 * deterministic invariant validation before the store commits.
 */
export function runOperation(ctx: GraphContext, name: GraphOperationName, input: unknown): Record<string, unknown> {
  const op = OPERATIONS_BY_NAME.get(name)!;
  validateInput(op.inputSchema, input ?? {});
  const { answers: rawAnswers, ...args } = (input ?? {}) as Record<string, unknown>;
  const answers = (rawAnswers ?? []) as { id: string; note: string; nodeIds?: string[] }[];
  if (answers.length > 0) {
    if (isHumanActor(ctx.actor)) throw new DagValidationError('INVALID_PATCH', 'Only agents answer questions', {});
    checkAnswers(ctx, answers, args.id);
  }
  op.precheck?.(ctx, args);
  ctx.recordActivity?.();
  if (!op.write) return op.run(ctx, args);
  ctx.beforeWrite();
  const mode = ctx.invariantsMode ?? 'warn';
  const validation: ValidationOptions = {
    ...(isHumanActor(ctx.actor) ? { isHuman: true } : {}),
    ...ctx.invariantValidation,
  };
  const marked: string[] = [];
  const unsubscribe = ctx.store.subscribe((event) => {
    if (isStaleMarkEvent(event)) marked.push(event.payload.nodeId);
  });
  const enforceCodes = ctx.invariantEnforceCodes ?? envEnforceCodes();
  const baseline =
    mode === 'enforce' || (mode === 'warn' && enforceCodes.size > 0)
      ? baselineOf(ctx.store.getGraph())
      : undefined;
  const invariantWarnings: InvariantViolation[] = [];
  let result: Record<string, unknown>;
  try {
    result =
      mode === 'off'
        ? op.run(ctx, args)
        : ctx.store.runWithCommitValidator(
            (candidate) => {
              const checked = checkCandidateInvariants(
                candidate,
                mode,
                validation,
                ctx.logInvariantWarning,
                ctx.recordInvariantCheck,
                enforceCodes,
                baseline,
              );
              if (checked.invariantWarnings && checked.invariantWarnings.length > 0) {
                invariantWarnings.push(...checked.invariantWarnings);
              }
            },
            () => op.run(ctx, args),
          );
    // Outside the validator: an answer touches no invariant, so checking it again would only count the call twice.
    result = recordAnswers(ctx, result, answers);
  } finally {
    unsubscribe();
  }
  const report = marked.length > 0 ? buildStaleReport(ctx.store.getGraph(), marked) : null;
  return {
    ...result,
    ...(report ?? {}),
    ...(invariantWarnings.length > 0 ? { invariantWarnings } : {}),
  };
}

/** Records the answers that ride on a write, with the written node as evidence. */
function recordAnswers(ctx: GraphContext, result: Record<string, unknown>, answers: readonly { id: string; note: string; nodeIds?: string[] }[]): Record<string, unknown> {
  if (answers.length === 0) return result;
  const written = (result.node as GraphNode | undefined)?.id;
  const warnings: string[] = [];
  const answered = answers.map((a) => {
    const { node, warning } = answerQuestion(ctx, a.id, a.note.trim(), [...(a.nodeIds ?? []), ...(written ? [written] : [])], {}, true);
    if (warning) warnings.push(warning);
    return node;
  });
  return { ...result, answered, version: ctx.store.version, ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}) };
}

// ── Error mapping ────────────────────────────────────────────────────────

export interface GraphErrorBody {
  error: {
    code: string;
    message: string;
    cyclePath?: string[];
    details?: unknown;
    violations?: InvariantViolation[];
    warnings?: InvariantViolation[];
    expectedVersion?: number;
    currentVersion?: number;
    activeSessions?: readonly SessionPresence[];
  };
}

const WORKSPACE_ERROR_STATUS = { NOT_FOUND: 404, CONFLICT: 409, INVALID_INPUT: 400, TIMEOUT: 422 } as const;

/** Maps domain/validation errors to an HTTP status and body; null for unexpected errors. */
export function describeGraphError(error: unknown): { status: number; body: GraphErrorBody } | null {
  if (error instanceof GraphInvariantError) {
    return {
      status: 422,
      body: {
        error: {
          code: error.code,
          message: error.message,
          violations: error.report.errors,
          warnings: error.report.warnings,
        },
      },
    };
  }
  if (error instanceof CycleDetectedError) {
    return { status: 409, body: { error: { code: error.code, message: error.message, cyclePath: error.cyclePath } } };
  }
  if (error instanceof DagValidationError) {
    return { status: 400, body: { error: { code: error.code, message: error.message, details: error.details } } };
  }
  if (error instanceof InvalidRequestError) {
    return { status: 400, body: { error: { code: error.code, message: error.message } } };
  }
  if (error instanceof VersionConflictError) {
    return {
      status: 409,
      body: {
        error: {
          code: error.code,
          message: error.message,
          expectedVersion: error.expectedVersion,
          currentVersion: error.currentVersion,
        },
      },
    };
  }
  if (error instanceof WorkspaceError) {
    return { status: WORKSPACE_ERROR_STATUS[error.code], body: { error: { code: error.code, message: error.message } } };
  }
  return null;
}

/** The response for an error a REST handler lets through: the graph's own, or one of reading the request. Null means a bug, answered with 500. */
export function describeRequestError(error: unknown): { status: number; body: GraphErrorBody } | null {
  const fail = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } });
  if (error instanceof AssetError) return fail(error.status, error.code, error.message);
  if (error instanceof URIError) return fail(400, 'INVALID_REQUEST', 'Malformed path');
  if (error instanceof HttpError) return fail(error.status, error.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_REQUEST', error.message);
  return describeGraphError(error);
}

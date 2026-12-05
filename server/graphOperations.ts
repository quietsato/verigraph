import type {
  AddConclusionInput,
  AddEvidenceInput,
  AddHypothesisInput,
  AddNextActionInput,
  AddObjectiveInput,
  AddSymptomInput,
  InvestigationAgent,
  LinkNodesInput,
} from '../src/agent/investigationAgent.ts';
import { hasVerificationDetail } from '../src/components/verificationDetail.ts';
import { CycleDetectedError, DagValidationError, VersionConflictError } from '../src/domain/dagValidator.ts';
import { isStaleMarkEvent } from '../src/domain/events.ts';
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
  HumanResponse,
  NodeStaleInfo,
  Severity,
} from '../src/domain/types.ts';
import { HUMAN_RESPONSE_OUTCOMES, formatWaitTarget, isPendingMemo, type WaitTarget } from '../src/domain/types.ts';
import { isHumanActor, type ActorMeta, type SessionPresence } from '../src/domain/workspace.ts';
import { WorkspaceError } from './workspaceRegistry.ts';

/**
 * Domain-only operations exposed to external investigation agents through
 * both `/api/graph/*` and the MCP `tools/*` methods.
 *
 * Every operation goes through `InvestigationAgent`, so the resulting
 * `GraphStore` events reach the browser via the existing SSE broker. Nothing
 * here can touch SSE connections, playback or broadcasting.
 */

// ── Minimal JSON Schema subset ───────────────────────────────────────────

export interface JsonSchema {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean';
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: readonly string[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  minItems?: number;
  minProperties?: number;
}

export class InvalidRequestError extends Error {
  readonly code = 'INVALID_REQUEST';
}

/**
 * A reset was refused because other sessions are working on the same
 * investigation. Retrying with `force: true` overrides it; agents should
 * only do that with the user's consent.
 */
export class ActiveSessionsError extends Error {
  readonly code = 'ACTIVE_OTHER_SESSIONS';
  readonly activeSessions: readonly SessionPresence[];

  constructor(activeSessions: readonly SessionPresence[]) {
    const who = activeSessions.map((s) => (s.label ? `${s.label} (${s.sessionId})` : s.sessionId)).join(', ');
    super(
      `Refusing to reset: other sessions are active on this investigation (${who}). ` +
        'Ask the user before resetting, then retry with force: true.',
    );
    this.activeSessions = activeSessions;
  }
}

const typeOf = (value: unknown): string =>
  value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'number' && Number.isInteger(value) ? 'integer' : typeof value;

/** Validates `value` against the subset of JSON Schema used by the tool definitions. */
export function validateInput(schema: JsonSchema, value: unknown, path = 'input'): void {
  const actual = typeOf(value);
  if (schema.type) {
    const ok = schema.type === 'number' ? actual === 'number' || actual === 'integer' : actual === schema.type;
    if (!ok || (typeof value === 'number' && !Number.isFinite(value))) {
      throw new InvalidRequestError(`${path} must be ${schema.type === 'array' || schema.type === 'object' ? 'an' : 'a'} ${schema.type} (got ${actual})`);
    }
  }
  if (schema.enum && !schema.enum.includes(value as string)) {
    throw new InvalidRequestError(`${path} must be one of ${schema.enum.join(', ')} (got ${JSON.stringify(value)})`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) throw new InvalidRequestError(`${path} must be >= ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) throw new InvalidRequestError(`${path} must be <= ${schema.maximum}`);
  }
  if (typeof value === 'string' && schema.minLength !== undefined && value.trim().length < schema.minLength) {
    throw new InvalidRequestError(`${path} must not be empty`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      throw new InvalidRequestError(`${path} needs at least ${schema.minItems} item(s)`);
    }
    if (schema.items) {
      value.forEach((item, i) => validateInput(schema.items!, item, `${path}[${i}]`));
    }
  }
  if (actual === 'object') {
    const record = value as Record<string, unknown>;
    const props = schema.properties ?? {};
    for (const key of schema.required ?? []) {
      if (record[key] === undefined) throw new InvalidRequestError(`${path}.${key} is required`);
    }
    for (const [key, v] of Object.entries(record)) {
      const prop = Object.hasOwn(props, key) ? props[key] : undefined;
      if (!prop) {
        if (schema.additionalProperties === false) {
          throw new InvalidRequestError(`${path}.${key} is not allowed (allowed: ${Object.keys(props).join(', ')})`);
        }
        continue;
      }
      if (v !== undefined) validateInput(prop, v, `${path}.${key}`);
    }
    if (schema.minProperties !== undefined && Object.keys(record).length < schema.minProperties) {
      throw new InvalidRequestError(`${path} needs at least ${schema.minProperties} field(s)`);
    }
  }
}

// ── Shared schema fragments ──────────────────────────────────────────────

const STATUSES = ['pending', 'investigating', 'validated', 'invalidated', 'inconclusive'] as const;
const NEXT_ACTION_STATUSES = ['pending', 'in_progress', 'finished', 'obsolete'] as const;
const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
const CONCLUSION_POLARITIES = ['positive', 'negative'] as const;
const RELATIONS = ['suggests', 'derives', 'supports', 'refutes', 'concludes', 'proposes'] as const;
const GRAPH_VIEWS = ['outline', 'full'] as const;

const str = (description: string, minLength?: number): JsonSchema => ({
  type: 'string',
  description,
  ...(minLength ? { minLength } : {}),
});

const FIELDS = {
  title: str('Node title.', 1),
  summary: str('Node summary.'),
  detail: str('Markdown detail.'),
  severity: { type: 'string', enum: SEVERITIES, description: 'Impact.' } satisfies JsonSchema,
  source: str('Origin (e.g. Grafana).'),
  doneWhen: str('When the objective is met (Markdown).'),
  constraints: {
    type: 'array',
    description: 'Conditions every proposal must keep.',
    items: str('Constraint.', 1),
  } satisfies JsonSchema,
  polarity: {
    type: 'string',
    enum: CONCLUSION_POLARITIES,
    description: "Tone: 'positive' (default) or 'negative' (rose/red).",
  } satisfies JsonSchema,
  status: {
    type: 'string',
    enum: STATUSES,
    description: 'pending -> investigating -> validated|invalidated|inconclusive.',
  } satisfies JsonSchema,
  nextActionStatus: {
    type: 'string',
    enum: NEXT_ACTION_STATUSES,
    description: 'pending (default) -> in_progress -> finished|obsolete.',
  } satisfies JsonSchema,
  risk: {
    type: 'boolean',
    description: 'Flag as adverse risk (red if validated).',
  } satisfies JsonSchema,
  expectedVersion: {
    type: 'integer',
    minimum: 0,
    description: 'Expected version.',
  } satisfies JsonSchema,
};

const REFERENCE_ITEM: JsonSchema = {
  type: 'object',
  description: 'Source.',
  properties: {
    title: str('Title.', 1),
    url: str('Verified http(s) URL.', 1),
  },
  required: ['title', 'url'],
  additionalProperties: false,
};

const referencesField = (extra = ''): JsonSchema => ({
  type: 'array',
  description: 'Primary sources.' + extra,
  items: REFERENCE_ITEM,
});

const idField = (prefix: string): JsonSchema => str(`Node id (auto: ${prefix}1...).`, 1);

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
  'A human answered (awaitingHumanNodes[].response). Act on each answer, e.g. record it as evidence or update the node, then call verigraph_resolve_human to clear the flag.';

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
}

export const AWAITING_AGENT_GUIDANCE =
  'A human asked you to act on these nodes (awaitingAgentNodes[].ask), e.g. a new or changed objective, a node they added, or a verdict they sent back. Read each with verigraph_get_nodes, do what is asked, then call verigraph_resolve_agent to clear the request.';

/** Every node a human is waiting on an agent for, sorted by id; null when there are none. */
export function buildAwaitingAgentReport(
  graph: HypothesisGraph,
): { awaitingAgentNodes: AwaitingAgentNodeSummary[]; awaitingAgentGuidance: string } | null {
  const awaitingAgentNodes = Object.values(graph.nodes)
    .sort(compareById)
    .flatMap((node): AwaitingAgentNodeSummary[] =>
      node.awaitingAgent
        ? [{ id: node.id, kind: node.kind, title: node.title, ask: node.awaitingAgent.ask, requestedAt: node.awaitingAgent.requestedAt }]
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
}

export const MEMO_GUIDANCE =
  'The user wrote these memos without choosing where they belong (memos[].text). For each one, decide which nodes it concerns: update existing nodes or add new ones and link them, ' +
  'without rewriting byHuman nodes unasked. Then call verigraph_resolve_memo with the memo id, the nodeIds you added or updated and a short note. ' +
  'If it calls for no node, resolve it with empty nodeIds and say why in note. The memo then leaves the inbox and is archived next to those nodes; verigraph_get_nodes returns it as archivedMemos.';

/** Pending memos, oldest first; null when there are none. Archived memos are left out. */
export function buildMemoReport(graph: HypothesisGraph): { memos: MemoSummary[]; memoGuidance: string } | null {
  const memos = Object.values(graph.memos ?? {})
    .filter(isPendingMemo)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || compareById(a, b))
    .map(({ id, text, createdAt }) => ({ id, text, createdAt }));
  return memos.length > 0 ? { memos, memoGuidance: MEMO_GUIDANCE } : null;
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

function toOutlineNode(node: GraphNode): OutlineNode {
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
    case 'next_action':
      if (node.status !== undefined) out.status = node.status;
      break;
  }
  if (hasVerificationDetail(node)) out.hasDetail = true;
  if (node.references && node.references.length > 0) out.refCount = node.references.length;
  if (node.stale !== undefined) out.stale = true;
  if (node.awaitingHuman !== undefined) out.awaitingHuman = node.awaitingHuman.response ? 'answered' : 'asked';
  if (node.awaitingAgent !== undefined) out.awaitingAgent = true;
  if (node.awaitingNode !== undefined) out.awaitingNode = formatWaitTarget(node.awaitingNode.target);
  if (isHumanActor(node.createdBy)) out.byHuman = true;
  return out;
}

function toEdgeView(edge: GraphEdge): EdgeView {
  return {
    id: edge.id,
    source: edge.source,
    relation: edge.relation,
    target: edge.target,
    ...(edge.label ? { label: edge.label } : {}),
  };
}

// ── Operations ───────────────────────────────────────────────────────────

export interface GraphContext {
  agent: InvestigationAgent;
  store: GraphStore;
  /** Pauses demo playback and aligns the clock before an external write. */
  beforeWrite: () => void;
  /** Clears the graph (emits a `snapshot`). */
  resetGraph: (options?: MutationOptions) => void;
  /** Session the operation is attributed to; writes stay unattributed without it. */
  actor?: ActorMeta;
  /** Active sessions other than `actor`; a non-empty result blocks an unforced reset. */
  otherActiveSessions?: () => readonly SessionPresence[];
  /** Records the actor's presence; called for every read and write. */
  recordActivity?: () => void;
  /** Throws when `nodeId` may not wait on `target` (missing, settled, itself, a loop). Waits are refused without it. */
  assertWaitable?: (nodeId: string, target: WaitTarget) => void;
}

export interface GraphOperation {
  /** MCP tool name. */
  name: string;
  description: string;
  inputSchema: JsonSchema;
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

export const objectSchema = (properties: Record<string, JsonSchema>, required: string[] = [], extra: Partial<JsonSchema> = {}): JsonSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
  ...extra,
});

export const GRAPH_OPERATIONS = [
  {
    name: 'verigraph_get_graph',
    description:
      'Get DAG outline by default ({ view, version, seq, nodes, edges } + staleNodes, awaitingHumanNodes, awaitingAgentNodes, memos) or full graph (view: "full"). Call first for ids; use verigraph_get_nodes for details or before updating.',
    inputSchema: objectSchema({
      view: {
        type: 'string',
        enum: GRAPH_VIEWS,
        description: '"outline" (default: ids, titles, status, clues, edges) or "full".',
      },
    }),
    write: false,
    run: ({ store }, input) => {
      const graph = store.getGraph();
      const stale = buildStaleReport(graph);
      const awaiting = buildAwaitingHumanReport(graph);
      const awaitingAgent = buildAwaitingAgentReport(graph);
      const memos = buildMemoReport(graph);
      if (input.view === 'full') {
        return {
          graph,
          version: store.version,
          seq: store.seq,
          ...stale,
          ...awaiting,
          ...awaitingAgent,
          ...memos,
        };
      }
      return {
        view: 'outline',
        version: store.version,
        seq: store.seq,
        nodes: Object.values(graph.nodes).sort(compareById).map(toOutlineNode),
        edges: Object.values(graph.edges).sort(compareById).map(toEdgeView),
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
      'Get full node fields and incident edges for given ids. Pass all needed ids together in one call. Returns { version, nodes, edges, archivedMemos?, missingIds? }.',
    inputSchema: objectSchema(
      {
        ids: {
          type: 'array',
          description: 'Node ids to read together.',
          items: str('Node id.', 1),
          minItems: 1,
        },
      },
      ['ids'],
    ),
    write: false,
    run: ({ store }, input) => {
      const graph = store.getGraph();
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
      // The user's memos archived on these nodes, like closed comments; not part of the DAG.
      const archivedMemos = Object.values(graph.memos ?? {})
        .filter((m) => m.resolution?.nodeIds.some((id) => foundIds.has(id)))
        .sort(compareById);
      return {
        version: store.version,
        nodes,
        edges,
        ...(archivedMemos.length > 0 ? { archivedMemos } : {}),
        ...(missingIds.length > 0 ? { missingIds } : {}),
      };
    },
  },
  {
    name: 'verigraph_reset_graph',
    description:
      'Clear the graph. Refused with ACTIVE_OTHER_SESSIONS if other sessions exist; pass force: true only with user consent. Returns { graph, version }.',
    inputSchema: objectSchema({
      force: {
        type: 'boolean',
        description: 'Override ACTIVE_OTHER_SESSIONS (user consent only).',
      },
    }),
    write: true,
    precheck: (ctx, input) => {
      if (input.force === true) return;
      const others = ctx.otherActiveSessions?.() ?? [];
      if (others.length > 0) throw new ActiveSessionsError(others);
    },
    run: (ctx) => {
      ctx.resetGraph(ctx.actor ? { actor: ctx.actor } : {});
      return { graph: ctx.store.getGraph(), version: ctx.store.version };
    },
  },
  {
    name: 'verigraph_add_objective',
    description:
      'Add a root objective: the goal of the investigation, with when it is done and the constraints to keep. Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: idField('O'),
        title: { ...FIELDS.title, description: 'The goal.' },
        doneWhen: FIELDS.doneWhen,
        constraints: FIELDS.constraints,
        summary: { ...FIELDS.summary, description: 'Background.' },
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
        status: { ...FIELDS.status, description: 'Initial status (default pending).' },
        risk: FIELDS.risk,
        summary: FIELDS.summary,
        detail: FIELDS.detail,
        references: referencesField(),
        links: {
          type: 'array',
          description: 'Incoming links.',
          items: objectSchema(
            {
              fromNodeId: str('Objective, symptom or parent hypothesis id.', 1),
              relation: { type: 'string', enum: ['suggests', 'derives'], description: 'suggests: O|S->H; derives: H->H.' },
              label: str('Edge label.'),
            },
            ['fromNodeId', 'relation'],
          ),
        },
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
        evaluations: {
          type: 'array',
          description: 'Evaluated targets.',
          items: objectSchema(
            {
              targetId: str('Hypothesis or next action id.', 1),
              relation: {
                type: 'string',
                enum: ['supports', 'refutes'],
                description: 'Supports or refutes.',
              },
              label: str('Edge label.'),
            },
            ['targetId', 'relation'],
          ),
        },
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
      'Add a conclusion with incoming concludes links from hypotheses. Returns { node, edges, version }.',
    inputSchema: objectSchema(
      {
        id: idField('C'),
        title: { ...FIELDS.title, description: 'Root cause and fix title.' },
        summary: str('Causal chain and remediation.'),
        detail: FIELDS.detail,
        references: referencesField(),
        polarity: FIELDS.polarity,
        links: {
          type: 'array',
          description: 'Concluded hypotheses.',
          items: objectSchema(
            {
              fromNodeId: str('Hypothesis id.', 1),
              label: str('Edge label.'),
            },
            ['fromNodeId'],
          ),
        },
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
    name: 'verigraph_add_next_action',
    description:
      'Add a next action with incoming proposes links from conclusions or hypotheses. Returns { node, edges, version }.',
    inputSchema: objectSchema(
      {
        id: idField('A'),
        title: { ...FIELDS.title, description: 'Imperative task title.' },
        summary: str('What to do and why.'),
        detail: FIELDS.detail,
        references: referencesField(),
        status: FIELDS.nextActionStatus,
        links: {
          type: 'array',
          description: 'Proposing conclusions or hypotheses.',
          items: objectSchema(
            {
              fromNodeId: str('Conclusion or hypothesis id.', 1),
              label: str('Edge label.'),
            },
            ['fromNodeId'],
          ),
        },
        expectedVersion: FIELDS.expectedVersion,
      },
      ['title'],
    ),
    write: true,
    run: (ctx, input) => {
      const { expectedVersion: _guard, ...nextAction } = input;
      const { node, edges } = agentOf(ctx).addNextAction(nextAction as unknown as AddNextActionInput, versionGuard(input));
      return { node, edges, version: ctx.store.version };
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
        detail: { ...FIELDS.detail, description: 'Markdown detail (replaces).' },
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
      'Edit node fields (not hypothesis status). Read with verigraph_get_nodes before modifying existing detail/references (both replace; omit to keep; references: [] clears). All: title, summary, detail, references. By kind: doneWhen, constraints (objective); severity (symptom); source (symptom/evidence); polarity (conclusion); status (next_action); risk (hypothesis). Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: str('Node id.', 1),
        title: FIELDS.title,
        summary: FIELDS.summary,
        detail: { ...FIELDS.detail, description: 'Markdown detail (replaces).' },
        risk: { ...FIELDS.risk, description: 'Flag adverse risk (hypotheses; false clears).' },
        doneWhen: { ...FIELDS.doneWhen, description: 'Objectives only.' },
        constraints: { ...FIELDS.constraints, description: 'Objectives only. Replaces; [] clears.' },
        severity: { ...FIELDS.severity, description: 'Symptoms only.' },
        source: { ...FIELDS.source, description: 'Symptoms/evidence only.' },
        polarity: { ...FIELDS.polarity, description: "Conclusions only: 'positive'|'negative' (rose/red)." },
        status: {
          ...FIELDS.nextActionStatus,
          description: 'Next actions only (hypotheses: update_hypothesis_status).',
        },
        references: referencesField(' Replaces; [] clears.'),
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
      'Add a DAG edge (cycles rejected with cyclePath). Allowed: objective|symptom --suggests--> hypothesis, hypothesis --derives--> hypothesis, evidence --supports|refutes--> hypothesis|next_action, hypothesis --concludes--> conclusion, conclusion|hypothesis --proposes--> next_action. Returns { edge, version }.',
    inputSchema: objectSchema(
      {
        source: str('Upstream node id.', 1),
        target: str('Downstream node id.', 1),
        relation: {
          type: 'string',
          enum: RELATIONS,
          description: 'Relation for endpoint kinds.',
        },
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
      'Flag a node as blocked on a human (on-device check, decision, approval) without changing its status. ask says what the human should do; options offers choices (free text still allowed). Replaces any earlier request and answer. Returns { node, version }.',
    inputSchema: objectSchema(
      {
        id: str('Node id.', 1),
        ask: str('What the human should do (Markdown).', 1),
        options: { type: 'array', description: 'Choices shown as buttons.', items: str('Choice.', 1), minItems: 1 },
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
        outcome: { type: 'string', enum: HUMAN_RESPONSE_OUTCOMES, description: 'respond or decline.' },
        text: { type: 'string', description: 'Answer or reason (Markdown).' },
        option: str('One of the request options.', 1),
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
        },
        versionGuard(input),
      ),
      version: ctx.store.version,
    }),
  },
  {
    name: 'verigraph_resolve_human',
    description: 'Clear the awaitingHuman flag once the human has acted. Returns { node, version }.',
    inputSchema: objectSchema({ id: str('Node id.', 1), expectedVersion: FIELDS.expectedVersion }, ['id']),
    write: true,
    run: (ctx, input) => ({
      node: agentOf(ctx).resolveHuman(input.id as string, versionGuard(input)),
      version: ctx.store.version,
    }),
  },
  {
    // The human's side: the UI asks an agent to act on a node. Never offered to agents.
    name: 'verigraph_request_agent',
    description: 'Ask an agent to act on a node. Replaces any earlier request. Returns { node, version }.',
    inputSchema: objectSchema(
      { id: str('Node id.', 1), ask: str('What the agent should do (Markdown).', 1), expectedVersion: FIELDS.expectedVersion },
      ['id', 'ask'],
    ),
    write: true,
    mcp: false,
    run: (ctx, input) => ({
      node: agentOf(ctx).requestAgent(input.id as string, input.ask as string, versionGuard(input)),
      version: ctx.store.version,
    }),
  },
  {
    name: 'verigraph_resolve_agent',
    description: "Clear a human's awaitingAgent request once you have acted on it. Returns { node, version }.",
    inputSchema: objectSchema({ id: str('Node id.', 1), expectedVersion: FIELDS.expectedVersion }, ['id']),
    write: true,
    run: (ctx, input) => ({
      node: agentOf(ctx).resolveAgent(input.id as string, versionGuard(input)),
      version: ctx.store.version,
    }),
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
    description: 'Add a memo for an agent to turn into nodes. Returns { memo, version }.',
    inputSchema: objectSchema({ text: str('The memo (Markdown).', 1), expectedVersion: FIELDS.expectedVersion }, ['text']),
    write: true,
    mcp: false,
    run: (ctx, input) => ({
      memo: agentOf(ctx).addMemo(input.text as string, versionGuard(input)),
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
        nodeIds: { type: 'array', description: 'Nodes you added or updated from the memo; [] if none.', items: str('Node id.', 1) },
        note: str('What you did with it, or why no node.'),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id', 'nodeIds'],
    ),
    write: true,
    precheck: (_ctx, input) => {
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

/**
 * Validates input, records the actor's presence, pauses playback for
 * writes and runs the operation. A write that marks downstream nodes stale
 * gets `staleNodes` and `guidance` added to its result.
 */
export function runOperation(ctx: GraphContext, name: GraphOperationName, input: unknown): Record<string, unknown> {
  const op = OPERATIONS_BY_NAME.get(name)!;
  validateInput(op.inputSchema, input ?? {});
  const args = (input ?? {}) as Record<string, unknown>;
  op.precheck?.(ctx, args);
  ctx.recordActivity?.();
  if (!op.write) return op.run(ctx, args);
  ctx.beforeWrite();
  const marked: string[] = [];
  const unsubscribe = ctx.store.subscribe((event) => {
    if (isStaleMarkEvent(event)) marked.push(event.payload.nodeId);
  });
  let result: Record<string, unknown>;
  try {
    result = op.run(ctx, args);
  } finally {
    unsubscribe();
  }
  const report = marked.length > 0 ? buildStaleReport(ctx.store.getGraph(), marked) : null;
  return report ? { ...result, ...report } : result;
}

// ── Error mapping ────────────────────────────────────────────────────────

export interface GraphErrorBody {
  error: {
    code: string;
    message: string;
    cyclePath?: string[];
    details?: unknown;
    expectedVersion?: number;
    currentVersion?: number;
    activeSessions?: readonly SessionPresence[];
  };
}

const WORKSPACE_ERROR_STATUS = { NOT_FOUND: 404, CONFLICT: 409, INVALID_INPUT: 400 } as const;

/** Maps domain/validation errors to an HTTP status and body; null for unexpected errors. */
export function describeGraphError(error: unknown): { status: number; body: GraphErrorBody } | null {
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
  if (error instanceof ActiveSessionsError) {
    return { status: 409, body: { error: { code: error.code, message: error.message, activeSessions: error.activeSessions } } };
  }
  if (error instanceof WorkspaceError) {
    return { status: WORKSPACE_ERROR_STATUS[error.code], body: { error: { code: error.code, message: error.message } } };
  }
  return null;
}

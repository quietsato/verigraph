import type {
  AddConclusionInput,
  AddEvidenceInput,
  AddHypothesisInput,
  AddNextActionInput,
  AddSymptomInput,
  InvestigationAgent,
  LinkNodesInput,
} from '../src/agent/investigationAgent';
import { CycleDetectedError, DagValidationError, VersionConflictError } from '../src/domain/dagValidator';
import { isStaleMarkEvent } from '../src/domain/events';
import type { GraphStore, MutationOptions, NodePatch } from '../src/domain/graphStore';
import type { HypothesisGraph, HypothesisStatus, NodeKind, NodeReference, NodeStaleInfo } from '../src/domain/types';
import type { ActorMeta, SessionPresence } from '../src/domain/workspace';
import { WorkspaceError } from './workspaceRegistry';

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
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, i) => validateInput(schema.items!, item, `${path}[${i}]`));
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

const str = (description: string, minLength?: number): JsonSchema => ({
  type: 'string',
  description,
  ...(minLength ? { minLength } : {}),
});

const FIELDS = {
  title: str('Short human-readable title shown on the node.', 1),
  summary: str('One or two sentences explaining the node: what was observed, believed or concluded.'),
  detail: str(
    'Verification details as Markdown, shown in the node\'s "Verification details" section: the queries you ran and the output you saw in fenced code blocks ' +
      '(```promql / ```sql / ```log), tables, and images as ![alt](url). Upload screenshots and charts with verigraph_upload_image and paste its markdown here. ' +
      'Prefer this over the legacy query/snippet fields.',
  ),
  query: str('Legacy: query used to gather or verify this node. Prefer a fenced code block in detail.'),
  snippet: str('Legacy: raw output excerpt backing the node. Prefer a fenced code block in detail.'),
  severity: { type: 'string', enum: SEVERITIES, description: 'Impact of the symptom.' } satisfies JsonSchema,
  source: str('Where this came from, e.g. "Grafana: api-latency", "PagerDuty", "kubectl logs".'),
  polarity: {
    type: 'string',
    enum: CONCLUSION_POLARITIES,
    description:
      "Optional tone of the conclusion: 'positive' (default, emerald — e.g. fix confirmed / LGTM) or 'negative' (rose/red — e.g. block merge / critical issue / rollback required).",
  } satisfies JsonSchema,
  status: {
    type: 'string',
    enum: STATUSES,
    description:
      'Hypothesis lifecycle: pending (not yet examined) -> investigating -> validated | invalidated | inconclusive.',
  } satisfies JsonSchema,
  nextActionStatus: {
    type: 'string',
    enum: NEXT_ACTION_STATUSES,
    description:
      'Next action execution status: pending (not yet started, default) -> in_progress -> finished (done, purple badge) | obsolete (no longer needed after a premise/conclusion change, grayed out).',
  } satisfies JsonSchema,
  confidence: {
    type: 'number',
    minimum: 0,
    maximum: 100,
    description:
      'Optional legacy score 0..100. Leave it out: express the assessment through status, supporting/refuting evidence and the summary instead of inventing a percentage.',
  } satisfies JsonSchema,
  risk: {
    type: 'boolean',
    description:
      'When true, marks this hypothesis as an adverse risk concern (rendered as RISK and highlighted red when validated, e.g. for PR reviews or security audits).',
  } satisfies JsonSchema,
  expectedVersion: {
    type: 'integer',
    minimum: 0,
    description:
      'Optional optimistic-concurrency guard: the graph version you based this change on (from verigraph_get_graph). If the graph has changed since, the write is rejected with VERSION_CONFLICT; re-read and retry. Recommended when other sessions edit the same investigation.',
  } satisfies JsonSchema,
};

const REFERENCE_ITEM: JsonSchema = {
  type: 'object',
  description: 'One primary source a human can open to verify this node.',
  properties: {
    title: str(
      'Descriptive link title naming the source and what it shows, e.g. "PostgreSQL docs: pg_stat_activity", "PR #1234: retry payment capture", "Grafana: checkout p99 (09:00-09:30 UTC)".',
      1,
    ),
    url: str('Absolute http(s) URL of the source. Other schemes (javascript:, data:, file:) are rejected.', 1),
    faviconUrl: str('Optional http(s) favicon URL. Omit it; the UI derives one from the URL host.', 1),
  },
  required: ['title', 'url'],
  additionalProperties: false,
};

const referencesField = (extra = ''): JsonSchema => ({
  type: 'array',
  description:
    'Primary sources backing this node: official docs, dashboards, PRs, commits, runbooks, status pages, issue tracker tickets. ' +
    'Attach every source you actually opened and verified, with a descriptive title, so a human can check the claim in one click. ' +
    'Prefer specific deep links (a doc section, a dashboard panel with a time range, a commit hash) over home pages. Never invent URLs.' +
    extra,
  items: REFERENCE_ITEM,
});

const idField = (prefix: string): JsonSchema =>
  str(
    `Optional explicit node id. Generated as ${prefix}1, ${prefix}2, ... when omitted. Omit it when other sessions share the investigation so ids never collide.`,
    1,
  );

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
  'Upstream premise changed. Review each node in staleNodes in order: update its content/status with ' +
  'verigraph_update_node or verigraph_update_hypothesis_status if its premise no longer holds, or call ' +
  'verigraph_clear_stale if you verified it still holds unchanged.';

/**
 * Stale nodes to report back to an agent: those among `affectedIds` that are
 * still stale, in the given (BFS) order, or every stale node in the graph
 * sorted by id when `affectedIds` is omitted. Null when there are none.
 */
export function buildStaleReport(graph: HypothesisGraph, affectedIds?: readonly string[]): StaleReport | null {
  const nodes =
    affectedIds === undefined
      ? Object.values(graph.nodes).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }))
      : [...new Set(affectedIds)].flatMap((id) => (Object.hasOwn(graph.nodes, id) ? [graph.nodes[id]!] : []));
  const staleNodes = nodes.flatMap((node) =>
    node.stale ? [{ id: node.id, kind: node.kind, title: node.title, stale: node.stale }] : [],
  );
  return staleNodes.length > 0 ? { staleNodes, guidance: STALE_GUIDANCE } : null;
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
}

export interface GraphOperation {
  /** MCP tool name. */
  name: string;
  description: string;
  inputSchema: JsonSchema;
  write: boolean;
  /** Runs before `beforeWrite`, so a refused operation has no side effects. */
  precheck?: (ctx: GraphContext, input: Record<string, unknown>) => void;
  run: (ctx: GraphContext, input: Record<string, unknown>) => Record<string, unknown>;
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
      'Inspect the current hypothesis DAG. Returns { graph: { nodes, edges, version }, version, seq }. Call this first to see existing node ids before linking. ' +
      'When nodes await re-verification after an upstream premise change, the result also lists them in staleNodes with guidance.',
    inputSchema: objectSchema({}),
    write: false,
    run: ({ store }) => ({
      graph: store.getGraph(),
      version: store.version,
      seq: store.seq,
      ...buildStaleReport(store.getGraph()),
    }),
  },
  {
    name: 'verigraph_reset_graph',
    description:
      'Clear the whole graph of the current investigation. Open Verigraph browser tabs update live. ' +
      'Refused with ACTIVE_OTHER_SESSIONS while other sessions are working on the same investigation; only pass force: true after the user agreed to wipe their work.',
    inputSchema: objectSchema({
      force: {
        type: 'boolean',
        description: 'Reset even though other sessions are active on this investigation. Requires the user\'s consent.',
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
      return { graph: ctx.store.getGraph() };
    },
  },
  {
    name: 'verigraph_add_symptom',
    description:
      'Add a symptom node: an observed problem (alert, error spike, user report). Symptoms are roots of the DAG and point to hypotheses via "suggests". Cite the alert, dashboard or ticket in references.',
    inputSchema: objectSchema(
      {
        id: idField('S'),
        title: FIELDS.title,
        severity: FIELDS.severity,
        source: FIELDS.source,
        summary: FIELDS.summary,
        detail: FIELDS.detail,
        query: FIELDS.query,
        snippet: FIELDS.snippet,
        references: referencesField(),
      },
      ['title'],
    ),
    write: true,
    run: (ctx, input) => ({ node: agentOf(ctx).addSymptom(input as unknown as AddSymptomInput) }),
  },
  {
    name: 'verigraph_add_hypothesis',
    description:
      'Add a hypothesis node (a candidate cause) together with its incoming links in one atomic step. Several links make causes converge: e.g. two symptoms that both "suggests" the same hypothesis, or a sub-hypothesis that "derives" from two parent hypotheses.',
    inputSchema: objectSchema(
      {
        id: idField('H'),
        title: FIELDS.title,
        status: { ...FIELDS.status, description: `${FIELDS.status.description} Defaults to pending.` },
        confidence: { ...FIELDS.confidence, description: `${FIELDS.confidence.description} Stored as 50 when omitted.` },
        risk: FIELDS.risk,
        summary: FIELDS.summary,
        detail: FIELDS.detail,
        query: FIELDS.query,
        snippet: FIELDS.snippet,
        references: referencesField(),
        links: {
          type: 'array',
          description: 'Upstream nodes this hypothesis comes from.',
          items: objectSchema(
            {
              fromNodeId: str('Existing symptom id (relation "suggests") or parent hypothesis id (relation "derives").', 1),
              relation: { type: 'string', enum: ['suggests', 'derives'], description: 'suggests: symptom -> hypothesis; derives: hypothesis -> hypothesis.' },
              label: str('Optional edge label.'),
            },
            ['fromNodeId', 'relation'],
          ),
        },
      },
      ['title'],
    ),
    write: true,
    run: (ctx, input) => ({ node: agentOf(ctx).addHypothesis(input as unknown as AddHypothesisInput) }),
  },
  {
    name: 'verigraph_add_evidence',
    description:
      'Add an evidence node (a query result, log excerpt, experiment, or execution proof of a next action) and its evaluations in one atomic step. One evidence can simultaneously support/refute hypotheses or document execution results of next actions. Cite the dashboard, doc, commit or PR you verified in references.',
    inputSchema: objectSchema(
      {
        id: idField('E'),
        title: FIELDS.title,
        source: FIELDS.source,
        summary: FIELDS.summary,
        detail: FIELDS.detail,
        query: FIELDS.query,
        snippet: FIELDS.snippet,
        references: referencesField(),
        evaluations: {
          type: 'array',
          description: 'Hypotheses or next actions this evidence bears on. Provide targetId (or legacy hypothesisId) and relation.',
          items: objectSchema(
            {
              targetId: str('Existing hypothesis or next action id, e.g. "H1" or "A1".', 1),
              hypothesisId: str('Alias for targetId (existing hypothesis or next action id).', 1),
              relation: {
                type: 'string',
                enum: ['supports', 'refutes'],
                description: 'Whether the evidence supports (or confirms execution of) or refutes the target.',
              },
              label: str('Optional edge label.'),
            },
            ['relation'],
          ),
        },
      },
      ['title'],
    ),
    write: true,
    run: (ctx, input) => {
      const evals = input.evaluations as Array<{ targetId?: string; hypothesisId?: string }> | undefined;
      if (evals) {
        evals.forEach((e, i) => {
          if (!e.targetId && !e.hypothesisId) {
            throw new InvalidRequestError(`input.evaluations[${i}] requires targetId or hypothesisId`);
          }
        });
      }
      return { node: agentOf(ctx).addEvidence(input as unknown as AddEvidenceInput) };
    },
  },
  {
    name: 'verigraph_add_conclusion',
    description:
      'Add a conclusion node (the confirmed root cause and the fix or remediation) together with its incoming "concludes" links from hypotheses in one atomic step. ' +
      'Conclusions are the terminal end of the DAG: link the validated root-cause hypothesis and the failure-mechanism hypothesis so they converge on it. ' +
      'An investigation may have several conclusions (C1, C2, ...). Returns { node, edges, version }.',
    inputSchema: objectSchema(
      {
        id: idField('C'),
        title: { ...FIELDS.title, description: 'Short, actionable conclusion: the root cause and what to do about it.' },
        summary: str('One to three sentences synthesizing the causal chain (cite hypothesis ids such as H5, H1) and the remediation.'),
        detail: FIELDS.detail,
        references: referencesField(' Cite the sources that settled the root cause and back the remediation.'),
        polarity: FIELDS.polarity,
        links: {
          type: 'array',
          description: 'Hypotheses this conclusion is drawn from; each becomes a hypothesis --concludes--> conclusion edge.',
          items: objectSchema(
            {
              fromNodeId: str('Existing hypothesis id, usually a validated one.', 1),
              label: str('Optional edge label, e.g. "root cause" or "mechanism".'),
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
      'Add a next action node (a concrete remediation or follow-up task, such as a fix PR, a config change or a check to run) together with its incoming "proposes" links from conclusions or hypotheses in one atomic step. ' +
      'Next actions sit downstream of what proposes them; several conclusions or hypotheses may propose the same action, and one may propose several actions (A1, A2, ...). Returns { node, edges, version }.',
    inputSchema: objectSchema(
      {
        id: idField('A'),
        title: { ...FIELDS.title, description: 'Short, imperative task, e.g. "Ship fix PR: move capture retry outside the transaction".' },
        summary: str('One to three sentences: what to do and why, citing the proposing node ids such as C1 or H3.'),
        detail: FIELDS.detail,
        references: referencesField(' Cite the docs or code the action relies on.'),
        status: FIELDS.nextActionStatus,
        links: {
          type: 'array',
          description: 'Conclusions or hypotheses proposing this action; each becomes a conclusion|hypothesis --proposes--> next_action edge.',
          items: objectSchema(
            {
              fromNodeId: str('Existing conclusion or hypothesis id, e.g. "C1" or "H3".', 1),
              label: str('Optional edge label, e.g. "fix PR" or "follow-up check".'),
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
      'Transition a hypothesis status (pending | investigating | validated | invalidated | inconclusive), optionally revising its summary, verification detail and references in the same event.',
    inputSchema: objectSchema(
      {
        id: str('Hypothesis id, e.g. "H1".', 1),
        status: FIELDS.status,
        confidence: FIELDS.confidence,
        summary: str('Conclusion or current reasoning for this status. Omit to keep the current summary.'),
        detail: { ...FIELDS.detail, description: `${FIELDS.detail.description} Replaces the current details; omit to keep them.` },
        references: referencesField(
          ' Replaces the existing list; omit to keep it. When validating or invalidating, cite the sources that settled the verdict.',
        ),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id', 'status'],
    ),
    write: true,
    run: (ctx, input) => ({
      node: agentOf(ctx).updateHypothesisStatus(
        input.id as string,
        input.status as HypothesisStatus,
        {
          confidence: input.confidence as number | undefined,
          summary: input.summary as string | undefined,
          detail: input.detail as string | undefined,
          references: input.references as NodeReference[] | undefined,
        },
        versionGuard(input),
      ),
    }),
  },
  {
    name: 'verigraph_update_node',
    description:
      'Edit content fields of an existing node without changing hypothesis status: title, summary, detail (Markdown verification details), references, legacy query/snippet (every kind, including conclusions and next actions); severity (symptoms only); source (symptoms and evidence); polarity (conclusions only); status (next actions only: pending | in_progress | finished | obsolete); risk and optional legacy confidence (hypotheses only).',
    inputSchema: objectSchema(
      {
        id: str('Node id, e.g. "H1", "S2", "E3", "C1", "A1".', 1),
        title: FIELDS.title,
        summary: FIELDS.summary,
        detail: FIELDS.detail,
        query: FIELDS.query,
        snippet: FIELDS.snippet,
        confidence: { ...FIELDS.confidence, description: `${FIELDS.confidence.description} Hypotheses only.` },
        risk: { ...FIELDS.risk, description: `${FIELDS.risk.description} Hypotheses only; false clears the risk framing.` },
        severity: { ...FIELDS.severity, description: 'Symptoms only.' },
        source: { ...FIELDS.source, description: `${FIELDS.source.description} Symptoms and evidence only.` },
        polarity: { ...FIELDS.polarity, description: `${FIELDS.polarity.description} Conclusions only.` },
        status: {
          ...FIELDS.nextActionStatus,
          description: `${FIELDS.nextActionStatus.description} Next actions only (use verigraph_update_hypothesis_status for hypotheses).`,
        },
        references: referencesField(' Replaces the existing list (send the full list, including sources to keep); [] clears it.'),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['id'],
      { minProperties: 2 },
    ),
    write: true,
    run: (ctx, input) => {
      const { id, expectedVersion: _guard, ...patch } = input as unknown as { id: string; expectedVersion?: number } & NodePatch;
      const agent = agentOf(ctx);
      const options = versionGuard(input);
      const node = ctx.store.getNode(id);
      const assessmentOnly = Object.keys(patch).every((k) =>
        ['confidence', 'summary', 'detail', 'query', 'snippet', 'references'].includes(k),
      );
      if (node?.kind === 'hypothesis' && patch.confidence !== undefined && assessmentOnly) {
        return { node: agent.updateHypothesisAssessment(id, patch, options) };
      }
      return { node: agent.updateNode(id, patch, options) };
    },
  },
  {
    name: 'verigraph_link_nodes',
    description:
      'Add one directed DAG edge between existing nodes. Allowed: symptom --suggests--> hypothesis, hypothesis --derives--> hypothesis, evidence --supports|refutes--> hypothesis | next_action, hypothesis --concludes--> conclusion, conclusion|hypothesis --proposes--> next_action. Edges that would create a cycle are rejected with the offending cyclePath.',
    inputSchema: objectSchema(
      {
        source: str('Upstream node id.', 1),
        target: str('Downstream node id: a hypothesis, a conclusion for "concludes", or a next action for "proposes" / "supports" / "refutes".', 1),
        relation: {
          type: 'string',
          enum: RELATIONS,
          description:
            'Edge relation; must match the endpoint kinds. concludes: hypothesis -> conclusion. proposes: conclusion | hypothesis -> next_action.',
        },
        label: str('Optional edge label.'),
        id: str('Optional explicit edge id. Generated as "<source>-<relation>-<target>" when omitted.', 1),
        expectedVersion: FIELDS.expectedVersion,
      },
      ['source', 'target', 'relation'],
    ),
    write: true,
    run: (ctx, input) => {
      const { expectedVersion: _guard, ...link } = input;
      return { edge: agentOf(ctx).linkNodes(link as unknown as LinkNodesInput, versionGuard(input)) };
    },
  },
  {
    name: 'verigraph_unlink_nodes',
    description: 'Remove one edge by id (see verigraph_get_graph for edge ids).',
    inputSchema: objectSchema({ edgeId: str('Edge id to remove.', 1), expectedVersion: FIELDS.expectedVersion }, ['edgeId']),
    write: true,
    run: (ctx, input) => {
      agentOf(ctx).unlinkNodes(input.edgeId as string, versionGuard(input));
      return { edgeId: input.edgeId };
    },
  },
  {
    name: 'verigraph_clear_stale',
    description:
      'Acknowledge that a stale node has been reviewed after an upstream premise change and its content still holds unchanged. ' +
      'Clears its stale flag without marking downstream nodes stale. Returns { node, version }.',
    inputSchema: objectSchema(
      { id: str('Id of the stale node you reviewed, e.g. "H5" or "C1".', 1), expectedVersion: FIELDS.expectedVersion },
      ['id'],
    ),
    write: true,
    run: (ctx, input) => ({
      node: agentOf(ctx).clearNodeStale(input.id as string, versionGuard(input)),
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

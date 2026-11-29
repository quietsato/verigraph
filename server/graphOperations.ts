import type {
  AddEvidenceInput,
  AddHypothesisInput,
  AddSymptomInput,
  InvestigationAgent,
  LinkNodesInput,
} from '../src/agent/investigationAgent';
import { CycleDetectedError, DagValidationError } from '../src/domain/dagValidator';
import type { GraphStore, NodePatch } from '../src/domain/graphStore';
import type { HypothesisStatus, NodeReference } from '../src/domain/types';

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
const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
const RELATIONS = ['suggests', 'derives', 'supports', 'refutes'] as const;

const str = (description: string, minLength?: number): JsonSchema => ({
  type: 'string',
  description,
  ...(minLength ? { minLength } : {}),
});

const FIELDS = {
  title: str('Short human-readable title shown on the node.', 1),
  summary: str('One or two sentences explaining the node: what was observed, believed or concluded.'),
  query: str('Query used to gather or verify this node (PromQL, SQL, LogQL, shell command, ...). Multi-line is fine.'),
  snippet: str('Raw output excerpt backing the node (log lines, metric samples, stack trace, ...). Multi-line is fine.'),
  severity: { type: 'string', enum: SEVERITIES, description: 'Impact of the symptom.' } satisfies JsonSchema,
  source: str('Where this came from, e.g. "Grafana: api-latency", "PagerDuty", "kubectl logs".'),
  status: {
    type: 'string',
    enum: STATUSES,
    description:
      'Hypothesis lifecycle: pending (not yet examined) -> investigating -> validated | invalidated | inconclusive.',
  } satisfies JsonSchema,
  confidence: {
    type: 'number',
    minimum: 0,
    maximum: 100,
    description: 'Confidence that the hypothesis is the cause, 0..100 (50 = neutral prior).',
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
  str(`Optional explicit node id. Generated as ${prefix}1, ${prefix}2, ... when omitted.`, 1);

// ── Operations ───────────────────────────────────────────────────────────

export interface GraphContext {
  agent: InvestigationAgent;
  store: GraphStore;
  /** Pauses demo playback and aligns the clock before an external write. */
  beforeWrite: () => void;
  /** Clears the graph (emits a `snapshot`). */
  resetGraph: () => void;
}

export interface GraphOperation {
  /** MCP tool name. */
  name: string;
  description: string;
  inputSchema: JsonSchema;
  write: boolean;
  run: (ctx: GraphContext, input: Record<string, unknown>) => Record<string, unknown>;
}

const objectSchema = (properties: Record<string, JsonSchema>, required: string[] = [], extra: Partial<JsonSchema> = {}): JsonSchema => ({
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
      'Inspect the current hypothesis DAG. Returns { graph: { nodes, edges, version }, version, seq }. Call this first to see existing node ids before linking.',
    inputSchema: objectSchema({}),
    write: false,
    run: ({ store }) => ({ graph: store.getGraph(), version: store.version, seq: store.seq }),
  },
  {
    name: 'verigraph_reset_graph',
    description: 'Clear the whole graph to start a new investigation. Open Verigraph browser tabs update live.',
    inputSchema: objectSchema({}),
    write: true,
    run: (ctx) => {
      ctx.resetGraph();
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
        query: FIELDS.query,
        snippet: FIELDS.snippet,
        references: referencesField(),
      },
      ['title'],
    ),
    write: true,
    run: ({ agent }, input) => ({ node: agent.addSymptom(input as unknown as AddSymptomInput) }),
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
        confidence: { ...FIELDS.confidence, description: `${FIELDS.confidence.description} Defaults to 50.` },
        summary: FIELDS.summary,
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
    run: ({ agent }, input) => ({ node: agent.addHypothesis(input as unknown as AddHypothesisInput) }),
  },
  {
    name: 'verigraph_add_evidence',
    description:
      'Add an evidence node (a query result, log excerpt, experiment) and its evaluations in one atomic step. One evidence can simultaneously support some hypotheses and refute others. Cite the dashboard, doc, commit or PR you verified in references.',
    inputSchema: objectSchema(
      {
        id: idField('E'),
        title: FIELDS.title,
        source: FIELDS.source,
        summary: FIELDS.summary,
        query: FIELDS.query,
        snippet: FIELDS.snippet,
        references: referencesField(),
        evaluations: {
          type: 'array',
          description: 'Hypotheses this evidence bears on.',
          items: objectSchema(
            {
              hypothesisId: str('Existing hypothesis id.', 1),
              relation: { type: 'string', enum: ['supports', 'refutes'], description: 'Whether the evidence supports or refutes the hypothesis.' },
              label: str('Optional edge label.'),
            },
            ['hypothesisId', 'relation'],
          ),
        },
      },
      ['title'],
    ),
    write: true,
    run: ({ agent }, input) => ({ node: agent.addEvidence(input as unknown as AddEvidenceInput) }),
  },
  {
    name: 'verigraph_update_hypothesis_status',
    description:
      'Transition a hypothesis status (pending | investigating | validated | invalidated | inconclusive), optionally revising confidence and summary in the same event.',
    inputSchema: objectSchema(
      {
        id: str('Hypothesis id, e.g. "H1".', 1),
        status: FIELDS.status,
        confidence: FIELDS.confidence,
        summary: str('Conclusion or current reasoning for this status. Omit to keep the current summary.'),
        references: referencesField(
          ' Replaces the existing list; omit to keep it. When validating or invalidating, cite the sources that settled the verdict.',
        ),
      },
      ['id', 'status'],
    ),
    write: true,
    run: ({ agent }, input) => ({
      node: agent.updateHypothesisStatus(input.id as string, input.status as HypothesisStatus, {
        confidence: input.confidence as number | undefined,
        summary: input.summary as string | undefined,
        references: input.references as NodeReference[] | undefined,
      }),
    }),
  },
  {
    name: 'verigraph_update_node',
    description:
      'Edit content fields of an existing node without changing hypothesis status: title, summary, query, snippet, references; confidence (hypotheses only); severity (symptoms only); source (symptoms and evidence).',
    inputSchema: objectSchema(
      {
        id: str('Node id, e.g. "H1", "S2", "E3".', 1),
        title: FIELDS.title,
        summary: FIELDS.summary,
        query: FIELDS.query,
        snippet: FIELDS.snippet,
        confidence: { ...FIELDS.confidence, description: `${FIELDS.confidence.description} Hypotheses only.` },
        severity: { ...FIELDS.severity, description: 'Symptoms only.' },
        source: { ...FIELDS.source, description: `${FIELDS.source.description} Symptoms and evidence only.` },
        references: referencesField(' Replaces the existing list (send the full list, including sources to keep); [] clears it.'),
      },
      ['id'],
      { minProperties: 2 },
    ),
    write: true,
    run: ({ agent, store }, input) => {
      const { id, ...patch } = input as unknown as { id: string } & NodePatch;
      const node = store.getNode(id);
      const assessmentOnly = Object.keys(patch).every((k) =>
        ['confidence', 'summary', 'query', 'snippet', 'references'].includes(k),
      );
      if (node?.kind === 'hypothesis' && patch.confidence !== undefined && assessmentOnly) {
        return { node: agent.updateHypothesisAssessment(id, patch) };
      }
      return { node: agent.updateNode(id, patch) };
    },
  },
  {
    name: 'verigraph_link_nodes',
    description:
      'Add one directed DAG edge between existing nodes. Allowed: symptom --suggests--> hypothesis, hypothesis --derives--> hypothesis, evidence --supports|refutes--> hypothesis. Edges that would create a cycle are rejected with the offending cyclePath.',
    inputSchema: objectSchema(
      {
        source: str('Upstream node id.', 1),
        target: str('Downstream node id (always a hypothesis).', 1),
        relation: { type: 'string', enum: RELATIONS, description: 'Edge relation; must match the endpoint kinds.' },
        label: str('Optional edge label.'),
        id: str('Optional explicit edge id. Generated as "<source>-<relation>-<target>" when omitted.', 1),
      },
      ['source', 'target', 'relation'],
    ),
    write: true,
    run: ({ agent }, input) => ({ edge: agent.linkNodes(input as unknown as LinkNodesInput) }),
  },
  {
    name: 'verigraph_unlink_nodes',
    description: 'Remove one edge by id (see verigraph_get_graph for edge ids).',
    inputSchema: objectSchema({ edgeId: str('Edge id to remove.', 1) }, ['edgeId']),
    write: true,
    run: ({ agent }, input) => {
      agent.unlinkNodes(input.edgeId as string);
      return { edgeId: input.edgeId };
    },
  },
] as const satisfies readonly GraphOperation[];

export type GraphOperationName = (typeof GRAPH_OPERATIONS)[number]['name'];

const OPERATIONS_BY_NAME = new Map<string, GraphOperation>(GRAPH_OPERATIONS.map((op) => [op.name, op]));

export function findOperation(name: string): GraphOperation | undefined {
  return OPERATIONS_BY_NAME.get(name);
}

/** Validates input, pauses playback for writes and runs the operation. */
export function runOperation(ctx: GraphContext, name: GraphOperationName, input: unknown): Record<string, unknown> {
  const op = OPERATIONS_BY_NAME.get(name)!;
  validateInput(op.inputSchema, input ?? {});
  if (op.write) ctx.beforeWrite();
  return op.run(ctx, (input ?? {}) as Record<string, unknown>);
}

// ── Error mapping ────────────────────────────────────────────────────────

export interface GraphErrorBody {
  error: { code: string; message: string; cyclePath?: string[]; details?: unknown };
}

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
  return null;
}

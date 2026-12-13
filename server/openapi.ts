import { writeFileSync } from 'node:fs';
import { z } from 'zod';
import { createDocument } from 'zod-openapi';
import {
  CONCLUSION_POLARITIES,
  EDGE_RELATIONS,
  HUMAN_RESPONSE_OUTCOMES,
  HYPOTHESIS_STATUSES,
  NEXT_ACTION_STATUSES,
  SEVERITIES,
  STALE_REASONS,
} from '../src/domain/types.ts';
import { INVESTIGATION_STATUSES, RESUME_CLIENTS } from '../src/domain/workspace.ts';
import { API_VERSION } from '../src/sse/protocol.ts';
import { decisionComparisonSchema, findOperation, type GraphOperationName } from './graphOperations.ts';

/**
 * The stable HTTP API for clients outside this repository, as OpenAPI 3.1.
 *
 * These schemas describe what clients may rely on, not everything the server
 * sends: responses may carry more fields, which clients must ignore. The
 * domain types must stay assignable to them; `openapi.test.ts` checks that
 * and that `openapi.json` matches this file.
 *
 * Regenerate with `npm run openapi`. CI runs `scripts/check-api-breaking.sh`, which
 * requires a minor bump in 0.x or a major bump thereafter for breaking changes.
 */

const timestamp = z.string().meta({ description: 'ISO 8601 time in UTC with milliseconds.', format: 'date-time' });

const ClientResume = z
  .object({ client: z.enum(RESUME_CLIENTS), sessionId: z.string(), cwd: z.string().optional() })
  .meta({ id: 'ClientResume' });

export const ActorMeta = z
  .object({
    sessionId: z.string(),
    label: z.string().optional(),
    kind: z.literal('human').optional().meta({ description: 'Set when a person wrote from the UI.' }),
    resume: ClientResume.optional(),
  })
  .meta({ id: 'ActorMeta', description: 'The agent session or human behind a change.' });

const NodeReference = z.object({ title: z.string(), url: z.string() }).meta({ id: 'NodeReference' });

const answerFields = {
  outcome: z.enum(HUMAN_RESPONSE_OUTCOMES),
  text: z.string().optional(),
  option: z.string().optional(),
  options: z.array(z.string()).readonly().optional(),
  respondedAt: timestamp,
  respondedBy: ActorMeta.optional(),
  proxy: z
    .object({ basis: z.array(z.string()).readonly(), reason: z.string(), kept: z.object({ at: timestamp }).optional() })
    .optional(),
  draft: z.literal(true).optional(),
};

const HumanResponse = z
  .object({ ...answerFields, overturns: z.object(answerFields).optional() })
  .meta({ id: 'HumanResponse' });

const baseNode = {
  id: z.string(),
  title: z.string(),
  summary: z.string().optional(),
  detail: z.string().optional().meta({ description: 'Markdown.' }),
  references: z.array(NodeReference).readonly().optional(),
  createdAt: timestamp,
  updatedAt: timestamp,
  createdBy: ActorMeta.optional(),
  updatedBy: ActorMeta.optional(),
  stale: z
    .object({ fromNodeIds: z.array(z.string()).readonly(), reason: z.enum(STALE_REASONS), markedAt: timestamp })
    .optional()
    .meta({ description: 'Set when an upstream premise changed and the node needs re-verification.' }),
  awaitingHuman: z
    .object({
      ask: z.string(),
      options: z.array(z.string()).readonly().optional(),
      requestedAt: timestamp,
      requestedBy: ActorMeta.optional(),
      response: HumanResponse.optional(),
    })
    .optional()
    .meta({ description: 'Set while the node waits on a human; `response` is their answer.' }),
  awaitingAgent: z
    .object({
      ask: z.string(),
      requestedAt: timestamp,
      requestedBy: ActorMeta.optional(),
      draft: z.literal(true).optional(),
      origin: z.literal('human').optional().meta({ description: 'A question the user asked: an agent answers it and only the user settles it.' }),
      answer: z
        .object({ summary: z.string(), nodeIds: z.array(z.string()).readonly(), answeredAt: timestamp, answeredBy: ActorMeta.optional(), withWrite: z.literal(true).optional() })
        .optional()
        .meta({ description: "The agent's latest answer; while set, the question waits for the user to settle it or send it back." }),
      held: z
        .object({ ask: z.string(), requestedAt: timestamp, requestedBy: ActorMeta.optional() })
        .optional()
        .meta({ description: "Requests the app or an agent made while the user's question was on the node. Agents read it under an open question; it becomes the request once the user settles or withdraws the question." }),
    })
    .optional()
    .meta({ description: 'Set while a human waits on an agent to act on the node.' }),
  awaitingNode: z
    .object({
      target: z.object({ projectId: z.string(), investigationId: z.string(), nodeId: z.string().optional() }),
      reason: z.string(),
      requestedAt: timestamp,
      requestedBy: ActorMeta.optional(),
    })
    .optional()
    .meta({ description: 'Set while the node waits on another investigation or a node in one.' }),
  prGate: z
    .object({
      commit: z.string(),
      decision: z.enum(['pass', 'stop']),
      claims: z
        .array(
          z.object({
            check: z.string(),
            result: z.enum(['pass', 'na']),
            evidence: z.string().optional(),
            reason: z.string().optional(),
            files: z.array(z.string()).readonly().optional(),
          }),
        )
        .readonly(),
      missing: z.array(z.string()).readonly().optional(),
      misses: z.array(z.object({ text: z.string(), at: timestamp })).readonly().optional(),
      at: timestamp,
      by: ActorMeta.optional(),
    })
    .optional()
    .meta({ description: 'The PR gate\'s latest decision for work that hangs from the node.' }),
};

export const GraphNode = z
  .discriminatedUnion('kind', [
    z
      .object({
        ...baseNode,
        kind: z.literal('objective'),
        doneWhen: z.string().optional(),
        constraints: z.array(z.string()).readonly().optional(),
      })
      .meta({ id: 'ObjectiveNode' }),
    z
      .object({ ...baseNode, kind: z.literal('symptom'), severity: z.enum(SEVERITIES).optional(), source: z.string().optional() })
      .meta({ id: 'SymptomNode' }),
    z
      .object({ ...baseNode, kind: z.literal('hypothesis'), status: z.enum(HYPOTHESIS_STATUSES), risk: z.boolean().optional() })
      .meta({ id: 'HypothesisNode' }),
    z.object({ ...baseNode, kind: z.literal('evidence'), source: z.string().optional() }).meta({ id: 'EvidenceNode' }),
    z
      .object({ ...baseNode, kind: z.literal('conclusion'), polarity: z.enum(CONCLUSION_POLARITIES).optional() })
      .meta({ id: 'ConclusionNode' }),
    z.object({
      ...baseNode, kind: z.literal('decision'), summary: z.string(), decider: z.enum(['human', 'ai', 'unknown']).optional(),
      comparison: decisionComparisonSchema('output').optional(),
      deciderName: z.string().optional(), decidedAt: z.string().optional(), delegation: z.string().optional(),
      priority: z.string(), tradeoff: z.string().optional(), alternatives: z.string().optional(), deferred: z.string().optional(),
      revisit: z.string().optional(), replaces: z.string().optional(), basisVersion: z.int(),
      basis: z.array(z.object({ id: z.string(), title: z.string(), summary: z.string().optional(), updatedAt: z.string() })).readonly(),
    }).meta({ id: 'DecisionNode' }),
    z
      .object({ ...baseNode, kind: z.literal('next_action'), status: z.enum(NEXT_ACTION_STATUSES).optional() })
      .meta({ id: 'NextActionNode' }),
  ])
  .meta({ id: 'GraphNode' });

export const GraphEdge = z
  .object({
    id: z.string(),
    source: z.string(),
    target: z.string(),
    relation: z.enum(EDGE_RELATIONS),
    label: z.string().optional(),
    createdAt: timestamp,
    createdBy: ActorMeta.optional(),
  })
  .meta({ id: 'GraphEdge' });

export const Memo = z
  .object({
    id: z.string(),
    text: z.string(),
    createdAt: timestamp,
    createdBy: ActorMeta.optional(),
    draft: z.literal(true).optional(),
    resolution: z
      .object({
        nodeIds: z.array(z.string()).readonly(),
        note: z.string().optional(),
        resolvedAt: timestamp,
        resolvedBy: ActorMeta.optional(),
      })
      .optional(),
  })
  .meta({ id: 'Memo' });

export const HypothesisGraph = z
  .object({
    nodes: z.record(z.string(), GraphNode),
    edges: z.record(z.string(), GraphEdge),
    memos: z.record(z.string(), Memo).optional(),
    version: z.number().int(),
  })
  .meta({ id: 'HypothesisGraph' });

const PrGateConfig = z
  .object({
    enabled: z.boolean(),
    checks: z.array(
      z.object({ id: z.string(), title: z.string(), when: z.string().optional(), optional: z.literal(true).optional(), needsImage: z.literal(true).optional() }),
    ),
  })
  .meta({ id: 'PrGateConfig', description: 'The checks that let an agent open a PR without asking.' });

export const ProjectMeta = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string().optional(),
    archived: z.literal(true).optional(),
    prGate: PrGateConfig.optional(),
    kpiWatchInvestigation: z.string().optional(),
    kpiWatchLaunch: z.string().optional(),
    structureDiff: z.literal(true).optional(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .meta({ id: 'ProjectMeta' });

export const InvestigationSummary = z
  .object({
    id: z.string(),
    projectId: z.string(),
    title: z.string(),
    status: z.enum(INVESTIGATION_STATUSES),
    createdAt: timestamp,
    updatedAt: timestamp,
    nodeCount: z.number().int(),
    edgeCount: z.number().int(),
    graphVersion: z.number().int(),
    awaitingHumanCount: z.number().int().optional(),
    labels: z.array(z.string()).readonly().optional(),
  })
  .meta({ id: 'InvestigationSummary' });

export const InvestigationList = z.object({ project: ProjectMeta, investigations: z.array(InvestigationSummary).readonly() });
const ProjectDetail = InvestigationList.extend({ canEdit: z.boolean() }).meta({ id: 'ProjectDetail' });

export const ProjectList = z.object({
  projects: z.array(ProjectMeta.extend({ investigations: z.array(InvestigationSummary).readonly() }).meta({ id: 'ProjectSummary' })).readonly(),
});

export const ServerInfo = z
  .object({
    apiVersion: z.string().meta({ description: 'The version of this document. Clients should check the major and minor versions in 0.x and the major version from 1.0.0 onward.' }),
    version: z.string().optional().meta({ description: 'The code the server runs, such as a git commit.' }),
    startedAt: timestamp,
  })
  .meta({ id: 'ServerInfo' });

export const GraphResponse = z.object({
  version: z.number().int(),
  seq: z.number().int(),
  graph: HypothesisGraph,
});

const event = <T extends string, P extends z.ZodType>(type: T, payload: P) =>
  z
    .object({
      id: z.string(),
      seq: z.number().int(),
      type: z.literal(type),
      timestamp,
      version: z.number().int(),
      actor: ActorMeta.optional(),
      payload,
    })
    .meta({ id: `${type.replace(/(^|_)(\w)/g, (_, __, c: string) => c.toUpperCase())}Event` });

export const GraphEvent = z
  .discriminatedUnion('type', [
    event('snapshot', z.object({ graph: HypothesisGraph })),
    event('node_added', z.object({ node: GraphNode })),
    event(
      'node_updated',
      z.object({
        nodeId: z.string(),
        patch: z.record(z.string(), z.unknown()).meta({ description: 'Fields that changed.' }),
        node: GraphNode,
        resolution: z
          .object({ nodeIds: z.array(z.string()).readonly(), note: z.string().optional() })
          .optional()
          .meta({ description: 'Set when the update cleared a request to an agent: the nodes that hold what came of it, and a note.' }),
      }),
    ),
    event(
      'status_changed',
      z.object({
        hypothesisId: z.string(),
        previousStatus: z.enum(HYPOTHESIS_STATUSES),
        status: z.enum(HYPOTHESIS_STATUSES),
        summary: z.string().optional(),
        detail: z.string().optional(),
        references: z.array(NodeReference).readonly().optional(),
        updatedAt: timestamp,
        updatedBy: ActorMeta.optional(),
      }),
    ),
    event('edge_added', z.object({ edge: GraphEdge })),
    event('edge_removed', z.object({ edgeId: z.string() })),
    event('memo_added', z.object({ memo: Memo })),
    event(
      'memo_resolved',
      z.object({
        memoId: z.string(),
        memo: Memo,
        nodeIds: z.array(z.string()).readonly(),
        note: z.string().optional(),
        withdrawn: z.literal(true).optional(),
      }),
    ),
    event('drafts_sent', z.object({ nodes: z.array(GraphNode).readonly(), memos: z.array(Memo).readonly() })),
  ])
  .meta({ id: 'GraphEvent', description: 'The JSON in the `data` field of each event on an investigation stream.' });

export const ErrorBody = z
  .object({
    error: z.object({
      code: z.string(),
      message: z.string(),
      currentVersion: z.number().int().optional().meta({ description: 'With VERSION_CONFLICT: the graph version to retry with.' }),
      cyclePath: z.array(z.string()).readonly().optional().meta({ description: 'With CYCLE_DETECTED: the node ids of the cycle.' }),
    }),
  })
  .meta({ id: 'ApiError' });

const version = z.number().int().meta({ description: 'The graph version after the change; pass it as expectedVersion next time.' });
export const NodeResult = z.object({ node: GraphNode, version }).meta({ id: 'NodeResult' });
export const PrGateResult = z
  .object({
    decision: z.enum(['create', 'ask']),
    missing: z.array(z.string()),
    checks: PrGateConfig.shape.checks,
    node: GraphNode.optional(),
    version,
  })
  .meta({ id: 'PrGateResult', description: '`create`: open the PR without asking. `ask`: ask the user first.' });
export const MemoResult = z.object({ memo: Memo, version }).meta({ id: 'MemoResult' });
export const EdgeResult = z.object({ edge: GraphEdge, version }).meta({ id: 'EdgeResult' });
export const EdgeRemoved = z.object({ edgeId: z.string(), version }).meta({ id: 'EdgeRemoved' });
export const DraftsSent = z.object({ sent: z.number().int(), version }).meta({ id: 'DraftsSent' });

const json = (description: string, schema: z.ZodType) => ({ description, content: { 'application/json': { schema } } });
const notFound = json('The project or investigation does not exist.', ErrorBody);
const scope = { path: z.object({ projectId: z.string(), investigationId: z.string() }) };
const GRAPH = '/api/projects/{projectId}/investigations/{investigationId}/graph';

/** A write route: its body is the operation's input without the id taken from the path. */
const write = (
  operationId: string,
  operation: GraphOperationName,
  status: 200 | 201,
  result: z.ZodType,
  pathParam?: { name: 'id' | 'edgeId'; target: string },
) => {
  const { inputSchema } = findOperation(operation)!;
  const path = pathParam ? scope.path.extend({ [pathParam.name]: z.string() }) : scope.path;
  const body = pathParam ? inputSchema.omit({ [pathParam.name]: true } as Record<string, true>) : inputSchema;
  return {
    operationId,
    // DELETE takes expectedVersion from the query, as it has no body.
    ...(operation === 'verigraph_unlink_nodes'
      ? { requestParams: { path, query: z.object({ expectedVersion: z.number().int().optional() }) } }
      : { requestParams: { path }, requestBody: { content: { 'application/json': { schema: body } } } }),
    responses: {
      [status]: json('The change was made.', result),
      '400': json('The input is invalid.', ErrorBody),
      '404': json(`The project, investigation${pathParam ? ` or ${pathParam.target}` : ''} does not exist.`, ErrorBody),
      '409': json('The graph changed after expectedVersion, or the edge would make a cycle.', ErrorBody),
    },
  };
};
const node = { name: 'id', target: 'node' } as const;

export function buildOpenApiDocument() {
  return createDocument({
    openapi: '3.1.0',
    info: {
      title: 'Verigraph API',
      version: API_VERSION,
      description:
        'The routes a client outside this repository may rely on. The server accepts them from loopback and from the trusted networks set in Settings, without credentials, so use it only within such a network. Responses may include fields not listed here; ignore them.',
    },
    paths: {
      '/api/server': {
        get: { operationId: 'getServerInfo', responses: { '200': json('The server and the API version it speaks.', ServerInfo) } },
      },
      '/api/projects': {
        get: { operationId: 'listProjects', responses: { '200': json('Every project with its investigations.', ProjectList) } },
      },
      '/api/projects/{projectId}': {
        get: {
          operationId: 'getProject',
          requestParams: { path: z.object({ projectId: z.string() }) },
          responses: { '200': json('The project, its investigations, and whether this browser may change its settings.', ProjectDetail), '404': notFound },
        },
      },
      '/api/projects/{projectId}/investigations': {
        get: {
          operationId: 'listInvestigations',
          requestParams: { path: z.object({ projectId: z.string() }) },
          responses: { '200': json('The project and its investigations.', InvestigationList), '404': notFound },
        },
      },
      '/api/projects/{projectId}/investigations/{investigationId}/graph': {
        get: {
          operationId: 'getGraph',
          requestParams: scope,
          responses: { '200': json('The whole graph.', GraphResponse), '404': notFound },
        },
      },
      '/api/projects/{projectId}/investigations/{investigationId}/graph/markdown': {
        get: {
          operationId: 'getGraphMarkdown',
          description:
            'Deterministic Markdown export of the investigation DAG (objectives/symptoms, conclusions & next actions, open items, spanning-forest hypotheses, deduplicated shared evidence, optional Mermaid skeleton).',
          requestParams: {
            ...scope,
            query: z.object({
              detail: z.enum(['summary', 'full']).optional().meta({ description: 'Omit or include node verification details (default summary).' }),
              mermaid: z.enum(['0', '1', 'false', 'true']).optional().meta({ description: 'Include the Mermaid flowchart skeleton (default 1).' }),
              reply: z.enum(['0', '1', 'false', 'true']).optional().meta({ description: 'End with a Request section and instructions for a chat-only agent to reply in a JSON block (default 0).' }),
              since: z.string().regex(/^\d{1,15}$/).optional().meta({ description: 'Export only what changed after this graph version: added, updated and retracted nodes, changed edges, and the open items. Mermaid is left out.' }),
            }),
          },
          responses: {
            '200': {
              description: 'The investigation formatted as Markdown. X-Verigraph-Version is the graph version exported; with since, X-Verigraph-Delta-Changes counts the changed nodes and edges and X-Verigraph-Full-Chars is the length of the full export.',
              content: { 'text/markdown': { schema: z.string() } },
            },
            '400': json('The query parameters are invalid.', ErrorBody),
            '404': notFound,
            '409': json('The history no longer reaches the since version; export the full Markdown instead.', ErrorBody),
          },
        },
      },
      '/api/projects/{projectId}/investigations/{investigationId}/graph/reply': {
        post: {
          operationId: 'importReply',
          description:
            'Check, and with apply write, a reply pasted from a chat-only agent: the last JSON block with an operations array. Operations run on a copy first; the graph changes only when all of them pass.',
          requestParams: scope,
          requestBody: {
            content: {
              'application/json': {
                schema: z.object({
                  text: z.string().meta({ description: 'The whole reply, prose and JSON block.' }),
                  apply: z.boolean().optional().meta({ description: 'Write the operations when all pass (default false).' }),
                  agent: z.string().optional().meta({ description: 'Name of the agent that wrote the reply, for attribution.' }),
                }),
              },
            },
          },
          responses: {
            '200': json('{ ok: true, applied, changes, version, previousVersion } or { ok: false, problems, fixRequest }.', z.record(z.string(), z.unknown())),
            '400': json('The body is invalid.', ErrorBody),
            '404': notFound,
          },
        },
      },
      '/api/projects/{projectId}/investigations/{investigationId}/events': {
        get: {
          operationId: 'streamEvents',
          description:
            'Server-sent events. The first event is a `snapshot` of the whole graph; each later one is a change. Each `data` field holds a `GraphEvent` as JSON, and `event` repeats its `type`.',
          requestParams: scope,
          responses: {
            '200': {
              description: 'The event stream.',
              content: { 'text/event-stream': { schema: z.string().meta({ format: 'binary' }) } },
            },
            '404': notFound,
          },
        },
      },
      [`${GRAPH}/objectives`]: { post: write('addObjective', 'verigraph_add_objective', 201, NodeResult) },
      [`${GRAPH}/symptoms`]: { post: write('addSymptom', 'verigraph_add_symptom', 201, NodeResult) },
      [`${GRAPH}/hypotheses`]: { post: write('addHypothesis', 'verigraph_add_hypothesis', 201, NodeResult) },
      [`${GRAPH}/evidence`]: { post: write('addEvidence', 'verigraph_add_evidence', 201, NodeResult) },
      [`${GRAPH}/conclusions`]: { post: write('addConclusion', 'verigraph_add_conclusion', 201, NodeResult) },
      [`${GRAPH}/decisions`]: { post: write('addDecision', 'verigraph_add_decision', 201, NodeResult) },
      [`${GRAPH}/next-actions`]: { post: write('addNextAction', 'verigraph_add_next_action', 201, NodeResult) },
      [`${GRAPH}/hypotheses/{id}/status`]: {
        patch: write('updateHypothesisStatus', 'verigraph_update_hypothesis_status', 200, NodeResult, node),
      },
      [`${GRAPH}/nodes/{id}`]: { patch: write('updateNode', 'verigraph_update_node', 200, NodeResult, node) },
      [`${GRAPH}/nodes/{id}/respond-human`]: { post: write('respondHuman', 'verigraph_respond_human', 200, NodeResult, node) },
      [`${GRAPH}/nodes/{id}/pr-gate`]: { post: write('prGate', 'verigraph_pr_gate', 200, PrGateResult, node) },
      [`${GRAPH}/nodes/{id}/flag-gate-miss`]: { post: write('flagGateMiss', 'verigraph_flag_gate_miss', 200, NodeResult, node) },
      [`${GRAPH}/nodes/{id}/proxy-answer`]: { post: write('proxyAnswer', 'verigraph_proxy_answer', 200, NodeResult, node) },
      [`${GRAPH}/nodes/{id}/withdraw-request`]: {
        post: write('withdrawRequest', 'verigraph_withdraw_request', 200, NodeResult, node),
      },
      [`${GRAPH}/nodes/{id}/settle-request`]: {
        post: write('settleRequest', 'verigraph_settle_request', 200, NodeResult, node),
      },
      [`${GRAPH}/nodes/{id}/send-back-request`]: {
        post: write('sendBackRequest', 'verigraph_send_back_request', 200, NodeResult, node),
      },
      [`${GRAPH}/nodes/{id}/discard-response`]: {
        post: write('discardResponse', 'verigraph_discard_response', 200, NodeResult, node),
      },
      [`${GRAPH}/nodes/{id}/keep-proxy`]: { post: write('keepProxy', 'verigraph_keep_proxy', 200, NodeResult, node) },
      [`${GRAPH}/nodes/{id}/overturn-proxy`]: { post: write('overturnProxy', 'verigraph_overturn_proxy', 200, NodeResult, node) },
      [`${GRAPH}/nodes/{id}/restore-human`]: {
        post: write('restoreHuman', 'verigraph_restore_human', 200, NodeResult, node),
      },
      [`${GRAPH}/nodes/{id}/request-agent`]: { post: write('requestAgent', 'verigraph_request_agent', 200, NodeResult, node) },
      [`${GRAPH}/drafts/send`]: { post: write('sendDrafts', 'verigraph_send_drafts', 200, DraftsSent) },
      [`${GRAPH}/memos`]: { post: write('addMemo', 'verigraph_add_memo', 201, MemoResult) },
      [`${GRAPH}/memos/{id}/withdraw`]: {
        post: write('withdrawMemo', 'verigraph_withdraw_memo', 200, MemoResult, { name: 'id', target: 'memo' }),
      },
      [`${GRAPH}/edges`]: { post: write('linkNodes', 'verigraph_link_nodes', 201, EdgeResult) },
      [`${GRAPH}/edges/{edgeId}`]: {
        delete: write('unlinkNodes', 'verigraph_unlink_nodes', 200, EdgeRemoved, { name: 'edgeId', target: 'edge' }),
      },
    },
    components: { schemas: { GraphEvent } },
  }, {
    override: ({ jsonSchema, io }) => {
      // Responses may grow fields, so their objects stay open; request bodies stay closed as the server checks them.
      if (io === 'output' && jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties;
      if (jsonSchema.type === 'integer' && jsonSchema.maximum === Number.MAX_SAFE_INTEGER) {
        delete jsonSchema.minimum;
        delete jsonSchema.maximum;
      }
    },
  });
}

export const OPENAPI_JSON_PATH = new URL('../openapi.json', import.meta.url);

export const renderOpenApi = (): string => `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`;

if (import.meta.main) writeFileSync(OPENAPI_JSON_PATH, renderOpenApi());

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

/**
 * The stable HTTP API for clients outside this repository, as OpenAPI 3.1.
 *
 * These schemas describe what clients may rely on, not everything the server
 * sends: responses may carry more fields, which clients must ignore. The
 * domain types must stay assignable to them; `openapi.test.ts` checks that
 * and that `openapi.json` matches this file.
 *
 * Regenerate with `npm run openapi`. CI runs `scripts/check-api-breaking.sh`, which
 * rejects a change that breaks clients unless `API_VERSION` gets a new major part.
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

const HumanResponse = z
  .object({
    outcome: z.enum(HUMAN_RESPONSE_OUTCOMES),
    text: z.string().optional(),
    option: z.string().optional(),
    respondedAt: timestamp,
    respondedBy: ActorMeta.optional(),
    draft: z.literal(true).optional(),
  })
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
    .object({ ask: z.string(), requestedAt: timestamp, requestedBy: ActorMeta.optional(), draft: z.literal(true).optional() })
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

export const ProjectMeta = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string().optional(),
    archived: z.literal(true).optional(),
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
  })
  .meta({ id: 'InvestigationSummary' });

export const InvestigationList = z.object({ project: ProjectMeta, investigations: z.array(InvestigationSummary).readonly() });

export const ProjectList = z.object({
  projects: z.array(ProjectMeta.extend({ investigations: z.array(InvestigationSummary).readonly() }).meta({ id: 'ProjectSummary' })).readonly(),
});

export const ServerInfo = z
  .object({
    apiVersion: z.string().meta({ description: 'The version of this document. A client should refuse a major version it does not know.' }),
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

const ErrorBody = z
  .object({ error: z.object({ code: z.string(), message: z.string() }) })
  .meta({ id: 'ApiError' });

const json = (description: string, schema: z.ZodType) => ({ description, content: { 'application/json': { schema } } });
const notFound = json('The project or investigation does not exist.', ErrorBody);
const scope = { path: z.object({ projectId: z.string(), investigationId: z.string() }) };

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
          responses: { '200': json('The project and its investigations.', InvestigationList), '404': notFound },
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
    },
    components: { schemas: { GraphEvent } },
  }, {
    override: ({ jsonSchema }) => {
      // Responses may grow fields, so objects stay open.
      if (jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties;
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

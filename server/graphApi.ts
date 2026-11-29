import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  describeGraphError,
  runOperation,
  type GraphContext,
  type GraphOperationName,
} from './graphOperations';
import { HttpError, isLocalOrigin, readJsonObject, sendJson } from './http';

/**
 * Local Graph Mutation API under `/api/graph`.
 *
 * Thin REST mapping onto `GRAPH_OPERATIONS`; validation, playback pausing and
 * all graph changes happen there (and in `InvestigationAgent` / `GraphStore`).
 */

export const GRAPH_API_PREFIX = '/api/graph';
const MAX_BODY_BYTES = 1024 * 1024;

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

interface Route {
  method: Method;
  pattern: RegExp;
  operation: GraphOperationName;
  status: number;
  /** Builds the operation input from path params and the JSON body. */
  input: (params: string[], body: Record<string, unknown>) => Record<string, unknown>;
}

const bodyOnly = (_: string[], body: Record<string, unknown>) => body;
const empty = () => ({});

const ROUTES: Route[] = [
  { method: 'GET', pattern: /^$/, operation: 'verigraph_get_graph', status: 200, input: empty },
  { method: 'POST', pattern: /^\/reset$/, operation: 'verigraph_reset_graph', status: 200, input: empty },
  { method: 'POST', pattern: /^\/symptoms$/, operation: 'verigraph_add_symptom', status: 201, input: bodyOnly },
  { method: 'POST', pattern: /^\/hypotheses$/, operation: 'verigraph_add_hypothesis', status: 201, input: bodyOnly },
  { method: 'POST', pattern: /^\/evidence$/, operation: 'verigraph_add_evidence', status: 201, input: bodyOnly },
  {
    method: 'PATCH',
    pattern: /^\/hypotheses\/([^/]+)\/status$/,
    operation: 'verigraph_update_hypothesis_status',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
  },
  {
    method: 'PATCH',
    pattern: /^\/nodes\/([^/]+)$/,
    operation: 'verigraph_update_node',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
  },
  { method: 'POST', pattern: /^\/edges$/, operation: 'verigraph_link_nodes', status: 201, input: bodyOnly },
  {
    method: 'DELETE',
    pattern: /^\/edges\/([^/]+)$/,
    operation: 'verigraph_unlink_nodes',
    status: 200,
    input: ([edgeId]) => ({ edgeId }),
  },
];

const sendError = (res: ServerResponse, status: number, code: string, message: string) =>
  sendJson(res, status, { error: { code, message } });

export function isGraphApiPath(pathname: string): boolean {
  return pathname === GRAPH_API_PREFIX || pathname.startsWith(`${GRAPH_API_PREFIX}/`);
}

export function createGraphApi(ctx: GraphContext, log: (message: string) => void = () => {}) {
  return async function handleGraphApi(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
    if (!isLocalOrigin(req)) {
      sendError(res, 403, 'FORBIDDEN_ORIGIN', 'Cross-origin requests are not allowed');
      return;
    }
    const rest = pathname.slice(GRAPH_API_PREFIX.length).replace(/\/$/, '');
    const matching = ROUTES.map((route) => ({ route, match: route.pattern.exec(rest) })).filter((m) => m.match);
    if (matching.length === 0) {
      sendError(res, 404, 'NOT_FOUND', `No graph API route for ${pathname}`);
      return;
    }
    const hit = matching.find((m) => m.route.method === req.method);
    if (!hit) {
      res.setHeader('Allow', matching.map((m) => m.route.method).join(', '));
      sendError(res, 405, 'METHOD_NOT_ALLOWED', `Method ${req.method ?? '?'} not allowed on ${pathname}`);
      return;
    }

    try {
      const body = hit.route.method === 'GET' || hit.route.method === 'DELETE' ? {} : await readJsonObject(req, MAX_BODY_BYTES);
      const params = hit.match!.slice(1).map((p) => decodeURIComponent(p!));
      const result = runOperation(ctx, hit.route.operation, hit.route.input(params, body));
      sendJson(res, hit.route.status, result);
    } catch (error) {
      const mapped = describeGraphError(error);
      if (mapped) {
        sendJson(res, mapped.status, mapped.body);
      } else if (error instanceof URIError) {
        sendError(res, 400, 'INVALID_REQUEST', `Malformed path: ${pathname}`);
      } else if (error instanceof HttpError) {
        sendError(res, error.status, error.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_REQUEST', error.message);
      } else {
        const message = error instanceof Error ? error.message : String(error);
        log(`${req.method} ${pathname} failed: ${message}`);
        sendError(res, 500, 'INTERNAL_ERROR', message);
      }
    }
  };
}

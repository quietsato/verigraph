import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  describeGraphError,
  runOperation,
  type GraphContext,
  type GraphOperationName,
} from './graphOperations.ts';
import { HttpError, isLocalOrigin, readJsonObject, readQuery, sendJson } from './http.ts';

/**
 * Local Graph Mutation API, mounted at `/api/graph` (default investigation)
 * and at `/api/projects/:pid/investigations/:iid/graph` (scoped).
 *
 * Thin REST mapping onto `GRAPH_OPERATIONS`; validation, playback pausing and
 * all graph changes happen there (and in `InvestigationAgent` / `GraphStore`).
 * The target investigation and the acting session are resolved per request
 * by the caller-supplied resolver.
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
  /** Answer 404 instead of 400 when the node named in the path does not exist. */
  nodeInPath?: boolean;
  /** Answer 404 instead of 400 when the memo named in the path does not exist. */
  memoInPath?: boolean;
}

const bodyOnly = (_: string[], body: Record<string, unknown>) => body;
const fullGraph = () => ({ view: 'full' });

const ROUTES: Route[] = [
  { method: 'GET', pattern: /^$/, operation: 'verigraph_get_graph', status: 200, input: fullGraph },
  { method: 'POST', pattern: /^\/reset$/, operation: 'verigraph_reset_graph', status: 200, input: bodyOnly },
  { method: 'POST', pattern: /^\/objectives$/, operation: 'verigraph_add_objective', status: 201, input: bodyOnly },
  { method: 'POST', pattern: /^\/symptoms$/, operation: 'verigraph_add_symptom', status: 201, input: bodyOnly },
  { method: 'POST', pattern: /^\/hypotheses$/, operation: 'verigraph_add_hypothesis', status: 201, input: bodyOnly },
  { method: 'POST', pattern: /^\/evidence$/, operation: 'verigraph_add_evidence', status: 201, input: bodyOnly },
  { method: 'POST', pattern: /^\/conclusions$/, operation: 'verigraph_add_conclusion', status: 201, input: bodyOnly },
  { method: 'POST', pattern: /^\/next-actions$/, operation: 'verigraph_add_next_action', status: 201, input: bodyOnly },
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
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/clear-stale$/,
    operation: 'verigraph_clear_stale',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    nodeInPath: true,
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/request-human$/,
    operation: 'verigraph_request_human',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    nodeInPath: true,
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/respond-human$/,
    operation: 'verigraph_respond_human',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    nodeInPath: true,
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/resolve-human$/,
    operation: 'verigraph_resolve_human',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    nodeInPath: true,
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/request-agent$/,
    operation: 'verigraph_request_agent',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    nodeInPath: true,
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/resolve-agent$/,
    operation: 'verigraph_resolve_agent',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    nodeInPath: true,
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/wait-on$/,
    operation: 'verigraph_wait_on',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    nodeInPath: true,
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/cancel-wait$/,
    operation: 'verigraph_cancel_wait',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    nodeInPath: true,
  },
  { method: 'POST', pattern: /^\/memos$/, operation: 'verigraph_add_memo', status: 201, input: bodyOnly },
  {
    method: 'POST',
    pattern: /^\/memos\/([^/]+)\/withdraw$/,
    operation: 'verigraph_withdraw_memo',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    memoInPath: true,
  },
  {
    method: 'POST',
    pattern: /^\/memos\/([^/]+)\/resolve$/,
    operation: 'verigraph_resolve_memo',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    memoInPath: true,
  },
  { method: 'POST', pattern: /^\/edges$/, operation: 'verigraph_link_nodes', status: 201, input: bodyOnly },
  {
    method: 'DELETE',
    pattern: /^\/edges\/([^/]+)$/,
    operation: 'verigraph_unlink_nodes',
    status: 200,
    input: ([edgeId], body) => ({ ...body, edgeId }),
  },
];

const sendError = (res: ServerResponse, status: number, code: string, message: string) =>
  sendJson(res, status, { error: { code, message } });

export function isGraphApiPath(pathname: string): boolean {
  return pathname === GRAPH_API_PREFIX || pathname.startsWith(`${GRAPH_API_PREFIX}/`);
}

/** Resolves the investigation (and actor) a request targets; may throw `WorkspaceError`. */
export type GraphContextResolver = (req: IncomingMessage) => GraphContext;

export function createGraphApi(resolve: GraphContext | GraphContextResolver, log: (message: string) => void = () => {}) {
  const resolveContext: GraphContextResolver = typeof resolve === 'function' ? resolve : () => resolve;
  /** `subPath` is the part after the graph prefix; defaults to `pathname` minus `/api/graph`. */
  return async function handleGraphApi(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
    subPath: string = pathname.slice(GRAPH_API_PREFIX.length),
  ): Promise<void> {
    if (!isLocalOrigin(req)) {
      sendError(res, 403, 'FORBIDDEN_ORIGIN', 'Cross-origin requests are not allowed');
      return;
    }
    const rest = subPath.replace(/\/$/, '');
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
      const body = hit.route.method === 'GET' ? {} : await readJsonObject(req, MAX_BODY_BYTES);
      if (hit.route.method === 'DELETE') {
        // DELETE bodies are unusual; also accept the version guard as a query parameter.
        const guard = readQuery(req, 'expectedVersion');
        if (guard !== undefined) body.expectedVersion = /^\d+$/.test(guard) ? Number(guard) : guard;
      }
      const params = hit.match!.slice(1).map((p) => decodeURIComponent(p!));
      const result = runOperation(resolveContext(req), hit.route.operation, hit.route.input(params, body));
      sendJson(res, hit.route.status, result);
    } catch (error) {
      const mapped = describeGraphError(error);
      if (mapped) {
        const { code } = mapped.body.error;
        const missingNode =
          (hit.route.nodeInPath && code === 'NODE_NOT_FOUND') || (hit.route.memoInPath && code === 'MEMO_NOT_FOUND');
        sendJson(res, missingNode ? 404 : mapped.status, mapped.body);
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

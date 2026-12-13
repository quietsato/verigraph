import type { IncomingMessage, ServerResponse } from 'node:http';
import { exportGraphDeltaToMarkdown, exportGraphToMarkdown, type MarkdownDetailLevel, type MarkdownExportResult } from '../src/domain/exportMarkdown.ts';
import { graphAtVersion } from '../src/domain/graphReducer.ts';
import {
  describeRequestError,
  runOperation,
  type GraphContext,
  type GraphOperationName,
} from './graphOperations.ts';
import { readJsonObject, readQuery, readValidationOptions, sendJson } from './http.ts';
import { errorMessage } from './errorMessage.ts';
import { importReply } from './replyImport.ts';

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
  /** The error code that means the node, memo or edge named in the path does not exist: answered with 404, not 400. */
  inPath?: 'NODE_NOT_FOUND' | 'MEMO_NOT_FOUND' | 'EDGE_NOT_FOUND';
}

const bodyOnly = (_: string[], body: Record<string, unknown>) => body;
const fullGraph = () => ({ view: 'full' });

const ROUTES: Route[] = [
  { method: 'GET', pattern: /^$/, operation: 'verigraph_get_graph', status: 200, input: fullGraph },
  { method: 'POST', pattern: /^\/objectives$/, operation: 'verigraph_add_objective', status: 201, input: bodyOnly },
  { method: 'POST', pattern: /^\/symptoms$/, operation: 'verigraph_add_symptom', status: 201, input: bodyOnly },
  { method: 'POST', pattern: /^\/hypotheses$/, operation: 'verigraph_add_hypothesis', status: 201, input: bodyOnly },
  { method: 'POST', pattern: /^\/evidence$/, operation: 'verigraph_add_evidence', status: 201, input: bodyOnly },
  { method: 'POST', pattern: /^\/conclusions$/, operation: 'verigraph_add_conclusion', status: 201, input: bodyOnly },
  { method: 'POST', pattern: /^\/decisions$/, operation: 'verigraph_add_decision', status: 201, input: bodyOnly },
  { method: 'POST', pattern: /^\/next-actions$/, operation: 'verigraph_add_next_action', status: 201, input: bodyOnly },
  {
    method: 'PATCH',
    pattern: /^\/hypotheses\/([^/]+)\/status$/,
    operation: 'verigraph_update_hypothesis_status',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'PATCH',
    pattern: /^\/nodes\/([^/]+)$/,
    operation: 'verigraph_update_node',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/clear-stale$/,
    operation: 'verigraph_clear_stale',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/request-human$/,
    operation: 'verigraph_request_human',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/respond-human$/,
    operation: 'verigraph_respond_human',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/pr-gate$/,
    operation: 'verigraph_pr_gate',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/flag-gate-miss$/,
    operation: 'verigraph_flag_gate_miss',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/proxy-answer$/,
    operation: 'verigraph_proxy_answer',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/resolve-human$/,
    operation: 'verigraph_resolve_human',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/keep-proxy$/,
    operation: 'verigraph_keep_proxy',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/overturn-proxy$/,
    operation: 'verigraph_overturn_proxy',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/restore-human$/,
    operation: 'verigraph_restore_human',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/request-agent$/,
    operation: 'verigraph_request_agent',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/resolve-agent$/,
    operation: 'verigraph_resolve_agent',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/settle-request$/,
    operation: 'verigraph_settle_request',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/send-back-request$/,
    operation: 'verigraph_send_back_request',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/withdraw-request$/,
    operation: 'verigraph_withdraw_request',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/discard-response$/,
    operation: 'verigraph_discard_response',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  { method: 'POST', pattern: /^\/drafts\/send$/, operation: 'verigraph_send_drafts', status: 200, input: bodyOnly },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/wait-on$/,
    operation: 'verigraph_wait_on',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/nodes\/([^/]+)\/cancel-wait$/,
    operation: 'verigraph_cancel_wait',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'NODE_NOT_FOUND',
  },
  { method: 'POST', pattern: /^\/memos$/, operation: 'verigraph_add_memo', status: 201, input: bodyOnly },
  {
    method: 'POST',
    pattern: /^\/memos\/([^/]+)\/withdraw$/,
    operation: 'verigraph_withdraw_memo',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'MEMO_NOT_FOUND',
  },
  {
    method: 'POST',
    pattern: /^\/memos\/([^/]+)\/resolve$/,
    operation: 'verigraph_resolve_memo',
    status: 200,
    input: ([id], body) => ({ ...body, id }),
    inPath: 'MEMO_NOT_FOUND',
  },
  { method: 'POST', pattern: /^\/edges$/, operation: 'verigraph_link_nodes', status: 201, input: bodyOnly },
  {
    method: 'DELETE',
    pattern: /^\/edges\/([^/]+)$/,
    operation: 'verigraph_unlink_nodes',
    status: 200,
    input: ([edgeId], body) => ({ ...body, edgeId }),
    inPath: 'EDGE_NOT_FOUND',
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
    const rest = subPath.replace(/\/$/, '');
    if (rest === '/markdown') {
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        sendError(res, 405, 'METHOD_NOT_ALLOWED', `Method ${req.method ?? '?'} not allowed on ${pathname}`);
        return;
      }
      const rawDetail = readQuery(req, 'detail');
      if (rawDetail !== undefined && rawDetail !== 'summary' && rawDetail !== 'full') {
        sendError(res, 400, 'INVALID_INPUT', 'detail must be "summary" or "full"');
        return;
      }
      const rawMermaid = readQuery(req, 'mermaid');
      if (rawMermaid !== undefined && rawMermaid !== '0' && rawMermaid !== '1' && rawMermaid !== 'false' && rawMermaid !== 'true') {
        sendError(res, 400, 'INVALID_INPUT', 'mermaid must be "0", "1", "false", or "true"');
        return;
      }
      const rawReply = readQuery(req, 'reply');
      if (rawReply !== undefined && rawReply !== '0' && rawReply !== '1' && rawReply !== 'false' && rawReply !== 'true') {
        sendError(res, 400, 'INVALID_INPUT', 'reply must be "0", "1", "false", or "true"');
        return;
      }
      const rawSince = readQuery(req, 'since');
      if (rawSince !== undefined && !/^\d{1,15}$/.test(rawSince)) {
        sendError(res, 400, 'INVALID_INPUT', 'since must be a graph version (a whole number)');
        return;
      }
      try {
        const ctx = resolveContext(req);
        const detailLevel: MarkdownDetailLevel = rawDetail ?? 'summary';
        const includeMermaid = rawMermaid !== '0' && rawMermaid !== 'false';
        const graph = ctx.store.getGraph();
        const options = {
          title: ctx.investigationTitle,
          projectId: ctx.projectId,
          investigationId: ctx.investigationId,
          detailLevel,
          includeMermaid,
          replyGuide: rawReply === '1' || rawReply === 'true',
        };
        let result: MarkdownExportResult;
        if (rawSince === undefined) {
          result = exportGraphToMarkdown(graph, options);
        } else {
          const since = Number(rawSince);
          const before = since <= graph.version ? graphAtVersion([...(ctx.history?.() ?? [])], since) : undefined;
          if (!before) {
            sendError(res, 409, 'SINCE_UNAVAILABLE', `Cannot build a diff from version ${since}: the history does not reach it (current version ${graph.version}). Export the full Markdown instead.`);
            return;
          }
          const delta = exportGraphDeltaToMarkdown(before, graph, options);
          result = delta;
          res.setHeader('X-Verigraph-Delta-Changes', String(delta.nodeCount + delta.edgeCount + (delta.openChanged ? 1 : 0)));
          res.setHeader('X-Verigraph-Full-Chars', String(exportGraphToMarkdown(graph, options).charCount));
        }
        res.setHeader('X-Verigraph-Version', String(graph.version));
        const safeName = (ctx.investigationId ?? '').replace(/[^A-Za-z0-9._-]/g, '_') || 'investigation';
        res.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Disposition': `inline; filename="${safeName}.md"`,
        });
        res.end(result.markdown);
      } catch (error) {
        const mapped = describeRequestError(error);
        if (mapped) {
          sendJson(res, mapped.status, mapped.body);
        } else {
          const message = errorMessage(error);
          log(`GET ${pathname} failed: ${message}`);
          sendError(res, 500, 'INTERNAL_ERROR', message);
        }
      }
      return;
    }
    if (rest === '/reply') {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        sendError(res, 405, 'METHOD_NOT_ALLOWED', `Method ${req.method ?? '?'} not allowed on ${pathname}`);
        return;
      }
      try {
        const body = await readJsonObject(req, MAX_BODY_BYTES);
        if (typeof body.text !== 'string' || (body.agent !== undefined && typeof body.agent !== 'string')) {
          sendError(res, 400, 'INVALID_INPUT', 'text must be a string, agent an optional string');
          return;
        }
        const agent = typeof body.agent === 'string' ? body.agent.trim().slice(0, 60) : '';
        const result = importReply(resolveContext(req), body.text, {
          apply: body.apply === true,
          actor: { sessionId: 'pasted-reply', label: agent ? `${agent} (pasted)` : 'Pasted reply' },
        });
        sendJson(res, 200, result);
      } catch (error) {
        const mapped = describeRequestError(error);
        if (mapped) sendJson(res, mapped.status, mapped.body);
        else {
          const message = errorMessage(error);
          log(`POST ${pathname} failed: ${message}`);
          sendError(res, 500, 'INTERNAL_ERROR', message);
        }
      }
      return;
    }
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
      const rawBody = hit.route.method === 'GET' ? {} : await readJsonObject(req, MAX_BODY_BYTES);
      const { body, validation } =
        hit.route.method === 'GET' ? { body: rawBody, validation: undefined } : readValidationOptions(req, rawBody);
      if (hit.route.method === 'DELETE') {
        // DELETE bodies are unusual; also accept the version guard as a query parameter.
        const guard = readQuery(req, 'expectedVersion');
        if (guard !== undefined) body.expectedVersion = /^\d+$/.test(guard) ? Number(guard) : guard;
      }
      const params = hit.match!.slice(1).map((p) => decodeURIComponent(p!));
      const baseCtx = resolveContext(req);
      const ctx = validation
        ? { ...baseCtx, invariantValidation: { ...baseCtx.invariantValidation, ...validation } }
        : baseCtx;
      const result = runOperation(ctx, hit.route.operation, hit.route.input(params, body));
      sendJson(res, hit.route.status, result);
    } catch (error) {
      const mapped = describeRequestError(error);
      if (mapped) {
        sendJson(res, mapped.body.error.code === hit.route.inPath ? 404 : mapped.status, mapped.body);
      } else {
        const message = errorMessage(error);
        log(`${req.method} ${pathname} failed: ${message}`);
        sendError(res, 500, 'INTERNAL_ERROR', message);
      }
    }
  };
}

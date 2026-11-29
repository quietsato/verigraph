import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  GRAPH_OPERATIONS,
  describeGraphError,
  findOperation,
  runOperation,
  type GraphContext,
  type GraphOperationName,
} from './graphOperations';
import { HttpError, isLocalOrigin, readBodyText, sendJson } from './http';

/**
 * MCP Streamable HTTP endpoint (`POST /mcp`), stateless and JSON-only.
 *
 * Exposes exactly the domain operations in `GRAPH_OPERATIONS` as tools.
 * Streaming, SSE clients and playback are deliberately not reachable here.
 */

export const MCP_PATH = '/mcp';
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const SERVER_INFO = { name: 'verigraph', version: '0.1.0' } as const;

const MAX_BODY_BYTES = 1024 * 1024;

const INSTRUCTIONS =
  'Verigraph records a root-cause investigation as a hypothesis DAG that a human watches live in the browser. ' +
  'Add symptoms, then hypotheses linked from them, then evidence that supports or refutes hypotheses, and move hypothesis status/confidence as you learn. ' +
  'Call verigraph_get_graph to see existing ids.';

export const JSON_RPC_ERRORS = {
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internalError: -32603,
} as const;

type JsonRpcId = string | number | null;

interface JsonRpcMessage {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: JsonRpcId; result: unknown }
  | { jsonrpc: '2.0'; id: JsonRpcId; error: { code: number; message: string; data?: unknown } };

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

export const MCP_TOOLS = GRAPH_OPERATIONS.map((op) => ({
  name: op.name,
  description: op.description,
  inputSchema: op.inputSchema,
  annotations: { readOnlyHint: !op.write, destructiveHint: op.name === 'verigraph_reset_graph' || op.name === 'verigraph_unlink_nodes' },
}));

function toolResult(payload: Record<string, unknown>, isError = false) {
  const text = JSON.stringify(payload, null, 2);
  return isError ? { isError: true, content: [{ type: 'text', text }] } : { content: [{ type: 'text', text }], structuredContent: payload };
}

function callTool(ctx: GraphContext, params: unknown): unknown {
  const { name, arguments: args } = (params ?? {}) as { name?: unknown; arguments?: unknown };
  if (typeof name !== 'string' || !findOperation(name)) {
    throw new RpcError(JSON_RPC_ERRORS.invalidParams, `Unknown tool: ${String(name)}`);
  }
  try {
    return toolResult(runOperation(ctx, name as GraphOperationName, args ?? {}));
  } catch (error) {
    const mapped = describeGraphError(error);
    if (mapped) return toolResult(mapped.body as unknown as Record<string, unknown>, true);
    throw error;
  }
}

function dispatch(ctx: GraphContext, method: string, params: unknown): unknown {
  switch (method) {
    case 'initialize': {
      const requested = (params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested as never)
        ? (requested as string)
        : SUPPORTED_PROTOCOL_VERSIONS[0];
      return {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      };
    }
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: MCP_TOOLS };
    case 'tools/call':
      return callTool(ctx, params);
    default:
      throw new RpcError(JSON_RPC_ERRORS.methodNotFound, `Method not found: ${method}`);
  }
}

const isValidId = (id: unknown): id is string | number => typeof id === 'string' || typeof id === 'number';

/** Handles one JSON-RPC message; returns null for notifications and client responses. */
export function handleJsonRpcMessage(ctx: GraphContext, message: unknown, log: (m: string) => void = () => {}): JsonRpcResponse | null {
  const msg = (typeof message === 'object' && message !== null && !Array.isArray(message) ? message : {}) as JsonRpcMessage;
  const hasId = Object.hasOwn(msg, 'id');
  const id: JsonRpcId = isValidId(msg.id) ? msg.id : null;

  if (msg.jsonrpc !== '2.0' || (hasId && !isValidId(msg.id))) {
    return { jsonrpc: '2.0', id, error: { code: JSON_RPC_ERRORS.invalidRequest, message: 'Invalid JSON-RPC 2.0 message' } };
  }
  if (typeof msg.method !== 'string') {
    // A response from the client (to a server request we never send): ignore.
    if (hasId && (Object.hasOwn(msg, 'result') || Object.hasOwn(msg, 'error'))) return null;
    return { jsonrpc: '2.0', id, error: { code: JSON_RPC_ERRORS.invalidRequest, message: 'Missing method' } };
  }
  if (!hasId) return null; // Notification (e.g. notifications/initialized): nothing to reply.

  try {
    return { jsonrpc: '2.0', id, result: dispatch(ctx, msg.method, msg.params) };
  } catch (error) {
    if (error instanceof RpcError) {
      return { jsonrpc: '2.0', id, error: { code: error.code, message: error.message, ...(error.data ? { data: error.data } : {}) } };
    }
    const message = error instanceof Error ? error.message : String(error);
    log(`MCP ${msg.method} failed: ${message}`);
    return { jsonrpc: '2.0', id, error: { code: JSON_RPC_ERRORS.internalError, message } };
  }
}

export function createMcpHandler(ctx: GraphContext, log: (message: string) => void = () => {}) {
  return async function handleMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!isLocalOrigin(req)) {
      sendJson(res, 403, { jsonrpc: '2.0', id: null, error: { code: JSON_RPC_ERRORS.invalidRequest, message: 'Forbidden origin' } });
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { Allow: 'POST, OPTIONS' }).end();
      return;
    }
    if (req.method !== 'POST') {
      // No server-initiated stream: this server never sends requests or notifications.
      res.writeHead(405, { Allow: 'POST, OPTIONS', 'Content-Type': 'text/plain; charset=utf-8' }).end('Use POST for MCP JSON-RPC requests\n');
      return;
    }

    let parsed: unknown;
    try {
      const text = await readBodyText(req, MAX_BODY_BYTES);
      parsed = JSON.parse(text);
    } catch (error) {
      const tooLarge = error instanceof HttpError && error.status === 413;
      sendJson(res, tooLarge ? 413 : 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: tooLarge ? JSON_RPC_ERRORS.invalidRequest : JSON_RPC_ERRORS.parseError, message: tooLarge ? 'Request body too large' : 'Parse error' },
      });
      return;
    }

    const batch = Array.isArray(parsed);
    const messages = batch ? (parsed as unknown[]) : [parsed];
    if (messages.length === 0) {
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: JSON_RPC_ERRORS.invalidRequest, message: 'Empty batch' } });
      return;
    }
    const responses = messages.map((m) => handleJsonRpcMessage(ctx, m, log)).filter((r): r is JsonRpcResponse => r !== null);
    if (responses.length === 0) {
      res.writeHead(202).end();
      return;
    }
    sendJson(res, 200, batch ? responses : responses[0]);
  };
}

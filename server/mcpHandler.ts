import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ActorMeta, ClientResume } from '../src/domain/workspace.ts';
import { z } from 'zod';
import { createClaudeToolUses, resumeFromMeta, type ClaudeToolUses } from './clientResume.ts';
import {
  ASSET_MIME_TYPE_LIST,
  AssetError,
  MAX_ASSET_BYTES,
  MemoryAssetStore,
  decodeBase64Image,
  describeUpload,
  type AssetStore,
} from './assetStore.ts';
import {
  GRAPH_OPERATIONS,
  InvalidRequestError,
  describeGraphError,
  findOperation,
  objectSchema,
  runOperation,
  validateInput,
  type GraphContext,
  type GraphOperation,
  type GraphOperationName,
  str,
  toJsonSchema,
} from './graphOperations.ts';
import { HttpError, decodeHeaderText, readBodyText, readHeader, readQuery, sendJson } from './http.ts';
import { WorkspaceError, type InvestigationRuntime, type WorkspaceRegistry } from './workspaceRegistry.ts';

/**
 * MCP Streamable HTTP endpoint (`POST /mcp`), JSON-only.
 *
 * Exposes the domain operations in `GRAPH_OPERATIONS`, three workspace
 * tools for discovering and joining investigations, and
 * `verigraph_upload_image` for attaching images to verification details. Streaming, SSE clients
 * and playback are deliberately not reachable here.
 *
 * `initialize` hands out an `Mcp-Session-Id`. The session remembers the
 * client name and the investigation chosen with `verigraph_open_investigation`,
 * so later tool calls on the same session land there without repeating ids.
 *
 * Target resolution for graph tools, highest priority first:
 * 1. `projectId` / `investigationId` tool arguments,
 * 2. `X-Verigraph-Project` / `X-Verigraph-Investigation` headers (or
 *    `?project=` / `?investigation=`),
 * 3. the investigation bound to the MCP session,
 * 4. the registry's default investigation.
 */

export const MCP_PATH = '/mcp';
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const SERVER_INFO = { name: 'verigraph', version: '0.1.0' } as const;
/** Actor session id used when a request carries no session identity at all. */
export const FALLBACK_MCP_SESSION_ID = 'mcp-client';

/** Room for one base64-encoded image at the asset size cap plus the JSON-RPC envelope. */
const MAX_BODY_BYTES = Math.ceil((MAX_ASSET_BYTES * 4) / 3) + 256 * 1024;
const DEFAULT_MAX_SESSIONS = 1000;
/** MCP session ids must be visible ASCII. */
const SESSION_ID_PATTERN = /^[\x21-\x7E]{1,128}$/;

const INSTRUCTIONS =
  'Verigraph records root-cause investigations as a live hypothesis DAG. ' +
  'Select a target first with verigraph_open_investigation (use verigraph_list_projects to discover); ' +
  'later calls on this session go there unless overridden for one call via projectId/investigationId. ' +
  'Call verigraph_get_graph for the outline (ids, edges, staleNodes, awaitingHumanNodes, awaitingAgentNodes, memos); use verigraph_get_nodes for details. ' +
  'When work cannot continue without the user (an on-device check, a decision, an approval), call verigraph_request_human with an ask (and options for choices); keep the status as is. When awaitingHumanNodes carries a response, act on the answer, then clear it with verigraph_resolve_human. ' +
  'The user also writes in the UI: nodes marked byHuman are theirs, so do not rewrite or delete them without asking. When awaitingAgentNodes lists a node, the user asked you to act on it (a new or changed objective, a node they added, a verdict they sent back): do what its ask says, then clear it with verigraph_resolve_agent. ' +
  'When memos lists a memo, the user wrote it without choosing a node: decide which nodes it concerns, update them or add and link new ones, then archive it on those nodes with verigraph_resolve_memo (nodeIds you touched, a short note; nodeIds: [] with the reason in note when it needs no node). ' +
  'Build the DAG from symptoms -> hypotheses -> evidence -> conclusions -> next actions, updating hypothesis status as you learn. ' +
  'Objectives are roots like symptoms: they state the goal, doneWhen and constraints, often written by the user. Read every objective with verigraph_get_nodes before planning, keep its constraints, link hypotheses to it with suggests, and judge completion by doneWhen. ' +
  'Converge rather than duplicate: link multiple objectives, symptoms or parent hypotheses to one hypothesis, root-cause and mechanism hypotheses to a conclusion (multiple conclusions allowed), and multiple conclusions or hypotheses to one next action. ' +
  'Markdown detail: put queries, log excerpts, tables, and images (![alt](url)) in detail; upload images with verigraph_upload_image and embed its returned markdown. ' +
  'References: cite primary sources (docs, dashboards, PRs, commits, runbooks, tickets) with descriptive titles and specific deep links; only include URLs you actually opened and verified, never invent URLs (non-http(s) URLs are rejected). ' +
  'Updates: on verigraph_update_node and verigraph_update_hypothesis_status, detail and references replace existing values (omit to keep; read via verigraph_get_nodes first). ' +
  'Collaboration: omit id on add_* tools to auto-generate and avoid collisions, pass expectedVersion from the latest read/write for optimistic concurrency (re-read and retry on VERSION_CONFLICT), and never call verigraph_reset_graph with force: true without user consent.';

/** The 403 for a cross-origin request, as a JSON-RPC error. The server's entry point sends it. */
export function sendMcpForbidden(res: ServerResponse): void {
  sendJson(res, 403, { jsonrpc: '2.0', id: null, error: { code: JSON_RPC_ERRORS.invalidRequest, message: 'Forbidden origin' } });
}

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
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

// ── Tool definitions ─────────────────────────────────────────────────────

const idText = (description: string) => str(description, 1);

const TARGET_PROPERTIES = {
  projectId: idText('Target project.'),
  investigationId: idText('Target investigation.'),
};

/** Adds the per-call target to a graph operation's schema; `extend` drops metadata, so it is copied over. */
const withTarget = (schema: z.ZodObject): z.ZodObject => {
  const extended = schema.extend({ projectId: TARGET_PROPERTIES.projectId.optional(), investigationId: TARGET_PROPERTIES.investigationId.optional() });
  const meta = schema.meta();
  return meta ? extended.meta(meta) : extended;
};

const GRAPH_TOOLS = GRAPH_OPERATIONS.filter((op: GraphOperation) => op.mcp !== false).map((op) => ({
  name: op.name,
  description: op.description,
  schema: withTarget(op.inputSchema),
  annotations: { readOnlyHint: !op.write, destructiveHint: op.name === 'verigraph_reset_graph' || op.name === 'verigraph_unlink_nodes' },
}));

const WORKSPACE_TOOLS = [
  {
    name: 'verigraph_list_projects',
    description: 'List all projects, their investigations, and the default target.',
    schema: objectSchema({}),
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'verigraph_list_investigations',
    description: 'List investigations in one project, or all if projectId omitted.',
    schema: objectSchema({ projectId: idText('Project id; omit for all.') }),
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'verigraph_open_investigation',
    description:
      'Select or create the session target investigation (by investigationId or title). Returns investigation, graphVersion, activeSessions.',
    schema: objectSchema(
      {
        projectId: idText('Project id ([a-z0-9_-], max 64).'),
        investigationId: idText('Investigation id; omit to match by title.'),
        title: idText('Title to create or match.'),
        projectName: idText('Project display name.'),
        createIfMissing: z.boolean().describe('Create if missing (default true).'),
      },
      ['projectId'],
    ),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'verigraph_upload_image',
    description:
      `Upload PNG/JPEG/WebP/GIF (max ${MAX_ASSET_BYTES / (1024 * 1024)} MB; no SVG). Returns { url, markdown } for detail.`,
    schema: objectSchema(
      {
        dataBase64: idText('Base64 image (data: URI ok).'),
        mimeType: z.enum(ASSET_MIME_TYPE_LIST as [string, ...string[]]).describe('MIME type.'),
        alt: z.string().describe('Alt text.'),
      },
      ['dataBase64', 'mimeType'],
    ),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
] as const;

type WorkspaceToolName = (typeof WORKSPACE_TOOLS)[number]['name'];

/** What `tools/list` returns: each schema as the JSON Schema clients read. */
export const MCP_TOOLS = [...GRAPH_TOOLS, ...WORKSPACE_TOOLS].map(({ name, description, schema, annotations }) => ({
  name,
  description,
  inputSchema: toJsonSchema(schema),
  annotations,
}));

const WORKSPACE_TOOLS_BY_NAME = new Map<string, (typeof WORKSPACE_TOOLS)[number]>(WORKSPACE_TOOLS.map((t) => [t.name, t]));

function toolResult(payload: Record<string, unknown>, isError = false) {
  const text = JSON.stringify(payload);
  return isError ? { isError: true, content: [{ type: 'text', text }] } : { content: [{ type: 'text', text }], structuredContent: payload };
}

// ── Sessions & request scope ─────────────────────────────────────────────

export interface McpSession {
  sessionId: string;
  /** `clientInfo.name` from `initialize`. */
  label?: string;
  projectId?: string;
  investigationId?: string;
}

interface TargetSelector {
  projectId?: string;
  investigationId?: string;
}

/** What one HTTP request tells us about who is calling and where. */
interface RequestScope {
  /** `Mcp-Session-Id` sent by the client, or the one `initialize` just issued. */
  mcpSessionId?: string;
  /** Set when `initialize` issued or confirmed a session in this request. */
  issuedSessionId?: string;
  /** `X-Verigraph-Session` / `?session=`. */
  explicitSessionId?: string;
  /** `X-Verigraph-Actor` / `?actor=`. */
  actorLabel?: string;
  /** `X-Verigraph-Project` / `X-Verigraph-Investigation` (or query). */
  target: TargetSelector;
}

function readScope(req: IncomingMessage): RequestScope {
  const mcpSessionId = readHeader(req, 'mcp-session-id');
  const explicitSessionId = readHeader(req, 'x-verigraph-session') ?? readQuery(req, 'session');
  const actorHeader = readHeader(req, 'x-verigraph-actor');
  const actorLabel = actorHeader !== undefined ? decodeHeaderText(actorHeader) : readQuery(req, 'actor');
  const projectId = readHeader(req, 'x-verigraph-project') ?? readQuery(req, 'project');
  const investigationId = readHeader(req, 'x-verigraph-investigation') ?? readQuery(req, 'investigation');
  return {
    ...(mcpSessionId && SESSION_ID_PATTERN.test(mcpSessionId) ? { mcpSessionId } : {}),
    ...(explicitSessionId ? { explicitSessionId } : {}),
    ...(actorLabel ? { actorLabel } : {}),
    target: { ...(projectId ? { projectId } : {}), ...(investigationId ? { investigationId } : {}) },
  };
}

export interface McpHandlerOptions {
  registry: WorkspaceRegistry;
  /** Builds the graph context for one tool call on `runtime` by `actor`. */
  contextFor: (runtime: InvestigationRuntime, actor: ActorMeta | undefined) => GraphContext;
  /** Image storage for `verigraph_upload_image`. Defaults to in-memory. */
  assets?: AssetStore;
  log?: (message: string) => void;
  /** Sessions remembered before the least recently used one is forgotten. */
  maxSessions?: number;
  /** Claude Code tool uses registered by its hook. Defaults to an empty, private registry. */
  claudeToolUses?: ClaudeToolUses;
}

export interface McpHandler {
  (req: IncomingMessage, res: ServerResponse): Promise<void>;
  /** Detached copy of a session's state (for tests and diagnostics). */
  getSession: (sessionId: string) => McpSession | undefined;
}

const isValidId = (id: unknown): id is string | number => typeof id === 'string' || typeof id === 'number';

export function createMcpHandler(options: McpHandlerOptions): McpHandler {
  const { registry, contextFor } = options;
  const assets = options.assets ?? new MemoryAssetStore();
  const log = options.log ?? (() => {});
  const maxSessions = options.maxSessions ?? DEFAULT_MAX_SESSIONS;
  const claudeToolUses = options.claudeToolUses ?? createClaudeToolUses();
  /** Insertion order doubles as LRU order. */
  const sessions = new Map<string, McpSession>();

  const upsertSession = (sessionId: string, patch: Partial<McpSession> = {}): McpSession => {
    const next: McpSession = { ...(sessions.get(sessionId) ?? { sessionId }), ...patch, sessionId };
    sessions.delete(sessionId);
    sessions.set(sessionId, next);
    while (sessions.size > maxSessions) sessions.delete(sessions.keys().next().value!);
    return next;
  };

  /** Session that holds the binding: the MCP session, else the explicit Verigraph session. */
  const bindingKey = (scope: RequestScope): string | undefined => scope.mcpSessionId ?? scope.explicitSessionId;

  const resolveActor = (scope: RequestScope, resume?: ClientResume): ActorMeta => {
    const key = bindingKey(scope);
    const label = scope.actorLabel ?? (key ? sessions.get(key)?.label : undefined);
    return {
      sessionId: scope.explicitSessionId ?? scope.mcpSessionId ?? FALLBACK_MCP_SESSION_ID,
      ...(label !== undefined ? { label } : {}),
      ...(resume !== undefined ? { resume } : {}),
    };
  };

  const resolveTarget = (scope: RequestScope, explicit: TargetSelector): InvestigationRuntime => {
    const key = bindingKey(scope);
    const bound = key ? sessions.get(key) : undefined;
    const levels: TargetSelector[] = [explicit, scope.target, bound ?? {}];
    const level = levels.findIndex((l) => l.investigationId);
    if (level < 0) {
      const fallback = registry.getDefaultInvestigation();
      const projectId = levels.find((l) => l.projectId)?.projectId;
      if (projectId && projectId !== fallback.meta.projectId) {
        throw new WorkspaceError(
          'INVALID_INPUT',
          `No investigation selected in project ${projectId}: pass investigationId or call verigraph_open_investigation first`,
        );
      }
      return fallback;
    }
    const investigationId = levels[level]!.investigationId!;
    const projectId =
      levels.slice(0, level + 1).find((l) => l.projectId)?.projectId ??
      levels.slice(level + 1).find((l) => l.projectId)?.projectId ??
      registry.getDefaultInvestigation().meta.projectId;
    const runtime = registry.getInvestigation(projectId, investigationId);
    if (!runtime) {
      throw new WorkspaceError(
        'NOT_FOUND',
        `Investigation ${projectId}/${investigationId} does not exist (use verigraph_list_projects or verigraph_open_investigation)`,
      );
    }
    return runtime;
  };

  const runWorkspaceTool = (scope: RequestScope, name: WorkspaceToolName, args: Record<string, unknown>): Record<string, unknown> => {
    switch (name) {
      case 'verigraph_list_projects':
        return { ...registry.listProjects() };
      case 'verigraph_list_investigations': {
        const projectId = args.projectId as string | undefined;
        if (projectId === undefined) return { projects: registry.listProjects().projects };
        const investigations = registry.listInvestigations(projectId);
        return { project: registry.getProject(projectId), investigations };
      }
      case 'verigraph_open_investigation': {
        const actor = resolveActor(scope);
        const { runtime, created } = registry.openInvestigation({
          projectId: args.projectId as string,
          ...(args.investigationId !== undefined ? { investigationId: args.investigationId as string } : {}),
          ...(args.title !== undefined ? { title: args.title as string } : {}),
          ...(args.projectName !== undefined ? { projectName: args.projectName as string } : {}),
          ...(args.createIfMissing !== undefined ? { createIfMissing: args.createIfMissing as boolean } : {}),
          actor,
        });
        const { projectId, id: investigationId } = runtime.meta;
        const key = bindingKey(scope);
        if (key) upsertSession(key, { projectId, investigationId });
        return {
          projectId,
          investigationId,
          created,
          bound: key !== undefined,
          investigation: registry.getInvestigationSummary(projectId, investigationId),
          graphVersion: runtime.store.version,
          activeSessions: registry.getActiveSessions(runtime),
        };
      }
      case 'verigraph_upload_image': {
        const { data, mimeType } = decodeBase64Image(args.dataBase64 as string, args.mimeType as string);
        return { ...describeUpload(assets.save(data, mimeType), args.alt) };
      }
    }
  };

  const callTool = (scope: RequestScope, params: unknown): unknown => {
    const { name, arguments: rawArgs, _meta: meta } = (params ?? {}) as { name?: unknown; arguments?: unknown; _meta?: unknown };
    const workspaceTool = typeof name === 'string' ? WORKSPACE_TOOLS_BY_NAME.get(name) : undefined;
    const found = typeof name === 'string' ? findOperation(name) : undefined;
    const graphOperation = found?.mcp === false ? undefined : found;
    if (!workspaceTool && !graphOperation) {
      throw new RpcError(JSON_RPC_ERRORS.invalidParams, `Unknown tool: ${String(name)}`);
    }
    const args = rawArgs ?? {};
    try {
      if (workspaceTool) {
        validateInput(workspaceTool.schema, args);
        return toolResult(runWorkspaceTool(scope, workspaceTool.name, args as Record<string, unknown>));
      }
      validateInput(withTarget(graphOperation!.inputSchema), args);
      const { projectId, investigationId, ...input } = args as Record<string, unknown>;
      const runtime = resolveTarget(scope, {
        ...(typeof projectId === 'string' ? { projectId } : {}),
        ...(typeof investigationId === 'string' ? { investigationId } : {}),
      });
      const actor = resolveActor(scope, resumeFromMeta(meta, claudeToolUses));
      return toolResult(runOperation(contextFor(runtime, actor), name as GraphOperationName, input));
    } catch (error) {
      if (error instanceof AssetError) return toolResult({ error: { code: error.code, message: error.message } }, true);
      const mapped = describeGraphError(error);
      if (mapped) return toolResult(mapped.body as unknown as Record<string, unknown>, true);
      throw error;
    }
  };

  const initialize = (scope: RequestScope, params: unknown) => {
    const { protocolVersion: requested, clientInfo } = (params ?? {}) as { protocolVersion?: unknown; clientInfo?: { name?: unknown } };
    const sessionId = scope.mcpSessionId ?? randomUUID();
    const clientName = typeof clientInfo?.name === 'string' && clientInfo.name.trim() ? clientInfo.name.trim() : undefined;
    upsertSession(sessionId, clientName ? { label: clientName } : {});
    scope.mcpSessionId = sessionId;
    scope.issuedSessionId = sessionId;
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested as never)
      ? (requested as string)
      : SUPPORTED_PROTOCOL_VERSIONS[0];
    return {
      protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: SERVER_INFO,
      instructions: INSTRUCTIONS,
    };
  };

  const dispatch = (scope: RequestScope, method: string, params: unknown): unknown => {
    switch (method) {
      case 'initialize':
        return initialize(scope, params);
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: MCP_TOOLS };
      case 'tools/call':
        return callTool(scope, params);
      default:
        throw new RpcError(JSON_RPC_ERRORS.methodNotFound, `Method not found: ${method}`);
    }
  };

  /** Handles one JSON-RPC message; returns null for notifications and client responses. */
  const handleMessage = (scope: RequestScope, message: unknown): JsonRpcResponse | null => {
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
      return { jsonrpc: '2.0', id, result: dispatch(scope, msg.method, msg.params) };
    } catch (error) {
      if (error instanceof RpcError) {
        return { jsonrpc: '2.0', id, error: { code: error.code, message: error.message, ...(error.data ? { data: error.data } : {}) } };
      }
      if (error instanceof InvalidRequestError) {
        return { jsonrpc: '2.0', id, error: { code: JSON_RPC_ERRORS.invalidParams, message: error.message } };
      }
      const message = error instanceof Error ? error.message : String(error);
      log(`MCP ${msg.method} failed: ${message}`);
      return { jsonrpc: '2.0', id, error: { code: JSON_RPC_ERRORS.internalError, message } };
    }
  };

  const handleMcp = async function handleMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { Allow: 'POST, DELETE, OPTIONS' }).end();
      return;
    }
    if (req.method === 'DELETE') {
      // Explicit session termination by the client.
      const sessionId = readScope(req).mcpSessionId;
      if (sessionId) sessions.delete(sessionId);
      res.writeHead(sessionId ? 204 : 400).end();
      return;
    }
    if (req.method !== 'POST') {
      // No server-initiated stream: this server never sends requests or notifications.
      res.writeHead(405, { Allow: 'POST, DELETE, OPTIONS', 'Content-Type': 'text/plain; charset=utf-8' }).end('Use POST for MCP JSON-RPC requests\n');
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
    const scope = readScope(req);
    // A session id the server forgot (e.g. after a restart) is adopted rather than rejected.
    if (scope.mcpSessionId) upsertSession(scope.mcpSessionId);
    const responses = messages.map((m) => handleMessage(scope, m)).filter((r): r is JsonRpcResponse => r !== null);
    const headers: Record<string, string> = scope.issuedSessionId ? { 'Mcp-Session-Id': scope.issuedSessionId } : {};
    if (responses.length === 0) {
      res.writeHead(202, headers).end();
      return;
    }
    sendJson(res, 200, batch ? responses : responses[0], headers);
  };

  return Object.assign(handleMcp, {
    getSession: (sessionId: string) => {
      const session = sessions.get(sessionId);
      return session ? { ...session } : undefined;
    },
  });
}

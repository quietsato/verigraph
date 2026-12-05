import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PRESETS_GUIDANCE } from '../src/domain/presets.ts';
import type { ActorMeta, ClientResume } from '../src/domain/workspace.ts';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { ProtocolError, ProtocolErrorCode, Server, isInitializeRequest, type CallToolResult, type Tool } from '@modelcontextprotocol/server';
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
import { HttpError, decodeHeaderText, readBodyText, readHeader, sendJson } from './http.ts';
import { WorkspaceError, type InvestigationRuntime, type WorkspaceRegistry } from './workspaceRegistry.ts';

/**
 * MCP Streamable HTTP endpoint (`POST /mcp`), JSON-only.
 *
 * Exposes the domain operations in `GRAPH_OPERATIONS`, three workspace
 * tools for discovering and joining investigations, and
 * `verigraph_upload_image` for attaching images to verification details. Streaming, SSE clients
 * and playback are deliberately not reachable here.
 *
 * The MCP SDK speaks the protocol (initialize, version negotiation, JSON-RPC,
 * batches); this module supplies the tools. `initialize` hands out an
 * `Mcp-Session-Id`. The session remembers the client name and the
 * investigation chosen with `verigraph_open_investigation`, so later tool
 * calls on the same session land there without repeating ids. A session id
 * the server does not know (it restarted, or the session was evicted) gets
 * 404, which tells the client to initialize again. A request without a
 * session id is served on its own, for one-off scripts.
 *
 * Target resolution for graph tools, highest priority first:
 * 1. `projectId` / `investigationId` tool arguments,
 * 2. `X-Verigraph-Project` / `X-Verigraph-Investigation` headers (or
 *    `?project=` / `?investigation=`),
 * 3. the investigation bound to the MCP session,
 * 4. the registry's default investigation.
 */

export const MCP_PATH = '/mcp';
export const SERVER_INFO = { name: 'verigraph', version: '0.1.0' } as const;
/** Actor session id used when a request carries no session identity at all. */
export const FALLBACK_MCP_SESSION_ID = 'mcp-client';

/** Room for one base64-encoded image at the asset size cap plus the JSON-RPC envelope. */
const MAX_BODY_BYTES = Math.ceil((MAX_ASSET_BYTES * 4) / 3) + 256 * 1024;
const DEFAULT_MAX_SESSIONS = 1000;

const INSTRUCTIONS =
  'Verigraph records root-cause investigations as a live hypothesis DAG. ' +
  'Select a target first with verigraph_open_investigation (use verigraph_list_projects to discover); ' +
  'later calls on this session go there unless overridden for one call via projectId/investigationId. ' +
  'Call verigraph_get_graph for the outline (ids, edges, staleNodes, awaitingHumanNodes, awaitingAgentNodes, memos); use verigraph_get_nodes for details. ' +
  'When work cannot continue without the user (an on-device check, a decision, an approval), call verigraph_request_human with an ask (and options for choices); keep the status as is. When awaitingHumanNodes carries a response, act on the answer, then clear it with verigraph_resolve_human. ' +
  'The user also writes in the UI: nodes marked byHuman are theirs, so do not rewrite or delete them without asking. When awaitingAgentNodes lists a node, the user asked you to act on it (a new or changed objective, a node they added, a verdict they sent back): do what its ask says, then clear it with verigraph_resolve_agent. ' +
  'When memos lists a memo, the user wrote it without choosing a node: decide which nodes it concerns, update them or add and link new ones, then archive it on those nodes with verigraph_resolve_memo (nodeIds you touched, a short note; nodeIds: [] with the reason in note when it needs no node). ' +
  'Build the DAG from symptoms -> hypotheses -> evidence -> conclusions -> next actions, updating hypothesis status as you learn. ' +
  'verigraph_open_investigation returns presets: the user\'s standing preferences for this project; follow each whenever its when applies, and expect an updated list from verigraph_get_graph after the user edits them. ' +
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

/** JSON-RPC error code for an unknown `Mcp-Session-Id`, as the SDK clients expect. */
const SESSION_NOT_FOUND = -32001;

export const JSON_RPC_ERRORS = {
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internalError: -32603,
} as const;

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
  // zod emits `type: 'object'` for these object schemas; its JSON Schema type just does not say so.
  inputSchema: toJsonSchema(schema) as Tool['inputSchema'],
  annotations,
}));

const WORKSPACE_TOOLS_BY_NAME = new Map<string, (typeof WORKSPACE_TOOLS)[number]>(WORKSPACE_TOOLS.map((t) => [t.name, t]));

function toolResult(payload: Record<string, unknown>, isError = false): CallToolResult {
  const content = [{ type: 'text' as const, text: JSON.stringify(payload) }];
  return isError ? { isError: true, content } : { content, structuredContent: payload };
}

// ── Sessions & request scope ─────────────────────────────────────────────

export interface McpSession {
  sessionId: string;
  /** `clientInfo.name` from `initialize`. */
  label?: string;
  projectId?: string;
  investigationId?: string;
  /** JSON of the presets last handed to this session, to resend them only after they change. */
  presetsSent?: string;
}

interface TargetSelector {
  projectId?: string;
  investigationId?: string;
}

/** What one request tells us about who is calling and where. */
interface RequestScope {
  /** `Mcp-Session-Id` of the request's MCP session. */
  mcpSessionId?: string;
  /** `X-Verigraph-Session` / `?session=`. */
  explicitSessionId?: string;
  /** `X-Verigraph-Actor` / `?actor=`. */
  actorLabel?: string;
  /** `X-Verigraph-Project` / `X-Verigraph-Investigation` (or query). */
  target: TargetSelector;
}

function readScope(req: Request | undefined, mcpSessionId: string | undefined): RequestScope {
  const header = (name: string) => req?.headers.get(name)?.trim() || undefined;
  const url = req ? new URL(req.url) : undefined;
  const query = (name: string) => url?.searchParams.get(name)?.trim() || undefined;
  const explicitSessionId = header('x-verigraph-session') ?? query('session');
  const actorHeader = header('x-verigraph-actor');
  const actorLabel = actorHeader !== undefined ? decodeHeaderText(actorHeader) : query('actor');
  const projectId = header('x-verigraph-project') ?? query('project');
  const investigationId = header('x-verigraph-investigation') ?? query('investigation');
  return {
    ...(mcpSessionId ? { mcpSessionId } : {}),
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

export function createMcpHandler(options: McpHandlerOptions): McpHandler {
  const { registry, contextFor } = options;
  const assets = options.assets ?? new MemoryAssetStore();
  const log = options.log ?? (() => {});
  const maxSessions = options.maxSessions ?? DEFAULT_MAX_SESSIONS;
  const claudeToolUses = options.claudeToolUses ?? createClaudeToolUses();
  /** Insertion order doubles as LRU order. */
  const sessions = new Map<string, McpSession>();
  /** SDK transports of initialized MCP sessions, by `Mcp-Session-Id`. */
  const transports = new Map<string, NodeStreamableHTTPServerTransport>();

  const forgetSession = (sessionId: string) => {
    sessions.delete(sessionId);
    const transport = transports.get(sessionId);
    transports.delete(sessionId);
    void transport?.close();
  };

  const upsertSession = (sessionId: string, patch: Partial<McpSession> = {}): McpSession => {
    const next: McpSession = { ...(sessions.get(sessionId) ?? { sessionId }), ...patch, sessionId };
    sessions.delete(sessionId);
    sessions.set(sessionId, next);
    while (sessions.size > maxSessions) forgetSession(sessions.keys().next().value!);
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

  /**
   * The user's presets for `projectId`, when this session has not yet been
   * given that exact list: `always` on open_investigation, else only after a
   * change, so a routine get_graph does not repeat them.
   */
  const presetsDelta = (key: string | undefined, projectId: string, always: boolean): Record<string, unknown> => {
    const presets = registry.presetsFor(projectId);
    const json = JSON.stringify(presets);
    const sent = key ? (sessions.get(key)?.presetsSent ?? '[]') : undefined;
    if (!always && (sent === undefined || sent === json)) return {};
    if (key) upsertSession(key, { presetsSent: json });
    if (presets.length === 0 && always) return {};
    return { presets, presetsGuidance: PRESETS_GUIDANCE };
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
          ...presetsDelta(key, projectId, true),
        };
      }
      case 'verigraph_upload_image': {
        const { data, mimeType } = decodeBase64Image(args.dataBase64 as string, args.mimeType as string);
        return { ...describeUpload(assets.save(data, mimeType), args.alt) };
      }
    }
  };

  const callTool = (scope: RequestScope, params: unknown): CallToolResult => {
    const { name, arguments: rawArgs, _meta: meta } = (params ?? {}) as { name?: unknown; arguments?: unknown; _meta?: unknown };
    const workspaceTool = typeof name === 'string' ? WORKSPACE_TOOLS_BY_NAME.get(name) : undefined;
    const found = typeof name === 'string' ? findOperation(name) : undefined;
    const graphOperation = found?.mcp === false ? undefined : found;
    if (!workspaceTool && !graphOperation) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Unknown tool: ${String(name)}`);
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
      const result = runOperation(contextFor(runtime, actor), name as GraphOperationName, input);
      if (name === 'verigraph_get_graph') Object.assign(result, presetsDelta(bindingKey(scope), runtime.meta.projectId, false));
      return toolResult(result);
    } catch (error) {
      if (error instanceof AssetError) return toolResult({ error: { code: error.code, message: error.message } }, true);
      const mapped = describeGraphError(error);
      if (mapped) return toolResult(mapped.body as unknown as Record<string, unknown>, true);
      throw error;
    }
  };

  /** An SDK server with the tools. The SDK binds each server to one transport, so every session gets its own. */
  const createServer = (): Server => {
    const server = new Server(SERVER_INFO, { capabilities: { tools: { listChanged: false } }, instructions: INSTRUCTIONS });
    server.setRequestHandler('tools/list', () => ({ tools: MCP_TOOLS }));
    server.setRequestHandler('tools/call', (request, ctx) => {
      try {
        return callTool(readScope(ctx.http?.req, ctx.sessionId), request.params);
      } catch (error) {
        if (!(error instanceof ProtocolError)) log(`MCP tools/call ${request.params.name} failed: ${error instanceof Error ? error.message : String(error)}`);
        throw error;
      }
    });
    return server;
  };

  const openSession = async (clientName: string | undefined): Promise<NodeStreamableHTTPServerTransport> => {
    const transport: NodeStreamableHTTPServerTransport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: randomUUID,
      enableJsonResponse: true,
      onsessioninitialized: (sessionId) => {
        transports.set(sessionId, transport);
        upsertSession(sessionId, clientName ? { label: clientName } : {});
      },
      onsessionclosed: (sessionId) => forgetSession(sessionId),
    });
    await createServer().connect(transport);
    return transport;
  };

  const handleMcp = async function handleMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { Allow: 'POST, DELETE, OPTIONS' }).end();
      return;
    }
    // The SDK insists on `Accept: application/json, text/event-stream`. This server only ever
    // answers with JSON, so a client that asks for JSON alone (curl, older scripts) is fine too.
    const accept = req.headers.accept ?? '';
    if (!accept.includes('text/event-stream')) req.headers.accept = `${accept ? `${accept}, ` : ''}application/json, text/event-stream`;
    const sessionId = readHeader(req, 'mcp-session-id');
    const transport = sessionId ? transports.get(sessionId) : undefined;
    if (sessionId && !transport) {
      // Forgotten by a restart or evicted: 404 tells the client to initialize a new session.
      sendJson(res, 404, { jsonrpc: '2.0', id: null, error: { code: SESSION_NOT_FOUND, message: 'Session not found' } });
      return;
    }
    if (req.method === 'DELETE') {
      if (transport) await transport.handleRequest(req, res);
      else res.writeHead(400).end();
      return;
    }
    if (req.method !== 'POST') {
      // No server-initiated stream: this server never sends requests or notifications.
      res.writeHead(405, { Allow: 'POST, DELETE, OPTIONS', 'Content-Type': 'text/plain; charset=utf-8' }).end('Use POST for MCP JSON-RPC requests\n');
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(await readBodyText(req, MAX_BODY_BYTES));
    } catch (error) {
      const tooLarge = error instanceof HttpError && error.status === 413;
      sendJson(res, tooLarge ? 413 : 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: tooLarge ? JSON_RPC_ERRORS.invalidRequest : JSON_RPC_ERRORS.parseError, message: tooLarge ? 'Request body too large' : 'Parse error' },
      });
      return;
    }

    if (transport) {
      upsertSession(sessionId!); // Keeps it recently used.
      await transport.handleRequest(req, res, parsed);
      return;
    }
    if (isInitializeRequest(parsed)) {
      const clientName = parsed.params.clientInfo.name.trim();
      await (await openSession(clientName || undefined)).handleRequest(req, res, parsed);
      return;
    }
    // No session (one-off scripts, hooks): a stateless transport serves just this request.
    const server = createServer();
    const oneOff = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => void server.close());
    await server.connect(oneOff);
    await oneOff.handleRequest(req, res, parsed);
  };

  return Object.assign(handleMcp, {
    getSession: (sessionId: string) => {
      const session = sessions.get(sessionId);
      return session ? { ...session } : undefined;
    },
  });
}

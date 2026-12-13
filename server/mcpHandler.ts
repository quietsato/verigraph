import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PRESETS_GUIDANCE, SUGGEST_PRESET_GUIDANCE } from '../src/domain/presets.ts';
import type { ActorMeta, ClientResume } from '../src/domain/workspace.ts';
import type { PresetsHandover } from './answerDrafter.ts';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { ProtocolError, ProtocolErrorCode, Server, isInitializeRequest, type CallToolResult, type Tool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { createClaudeToolUses, createHookPresets, resumeFromMeta, type ClaudeToolUses, type HookPresets } from './clientResume.ts';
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
  toEdgeView,
  toJsonSchema,
  toOutlineNode,
} from './graphOperations.ts';
import { SEARCH_DEFAULT_LIMIT, SEARCH_MAX_LIMIT, SEARCH_MODES, type SearchHit, type SearchMode } from '../src/graph/search.ts';
import { HttpError, decodeHeaderText, readBodyText, readHeader, sendJson } from './http.ts';
import { WorkspaceError, type InvestigationRuntime, type WorkspaceRegistry } from './workspaceRegistry.ts';
import { errorMessage } from './errorMessage.ts';
import { INSPECT_METRICS } from '../src/sse/protocol.ts';
import { JOURNEYS_GUIDANCE, JOURNEY_BODY_MAX, JOURNEY_METRICS_MAX, JOURNEY_METRIC_NAME_MAX, JOURNEY_TITLE_MAX, journeyTitles } from '../src/domain/journeys.ts';

/**
 * MCP Streamable HTTP endpoint (`POST /mcp`), JSON-only.
 *
 * Exposes the domain operations in `GRAPH_OPERATIONS`, three workspace
 * tools for discovering, finding, and creating investigations, and
 * `verigraph_upload_image` for attaching images to verification details. Streaming, SSE clients
 * and playback are deliberately not reachable here.
 *
 * The MCP SDK speaks the protocol (initialize, version negotiation, JSON-RPC,
 * batches); this module supplies the tools. `initialize` hands out an
 * `Mcp-Session-Id`; the session only remembers the client name. A session id
 * the server does not know (it restarted, or the session was evicted) gets
 * 404, which tells the client to initialize again. A request without a
 * session id is served on its own, for one-off scripts.
 *
 * Every graph tool names its investigation with `projectId` and
 * `investigationId`. The server keeps no selection across calls, as the
 * 2026-07-28 MCP spec asks of state that spans requests, so a restart cannot
 * send a write elsewhere. `X-Verigraph-Project` / `X-Verigraph-Investigation`
 * headers (or `?project=` / `?investigation=`) fill in whichever the call
 * leaves out.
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
  'Every graph tool (read or write) requires projectId and investigationId — the server remembers no selection and has no default. ' +
  'Discover ids with verigraph_list_projects or find/create with verigraph_open_investigation, then pass both on every graph call. ' +
  'Call verigraph_get_graph for the outline (ids, edges, staleNodes, awaitingHumanNodes, awaitingAgentNodes, memos); use verigraph_get_nodes for details. ' +
  'When work cannot continue without the user (an on-device check, a decision, an approval), call verigraph_request_human with an ask (and options for choices); keep the status as is. When awaitingHumanNodes carries a response, act on the answer, then clear it with verigraph_resolve_human. When the user has delegated decisions to you, answer another agent\'s question with verigraph_proxy_answer (passing basis nodes and a reason) instead of answering that agent in chat. ' +
  'The user also writes in the UI: nodes marked byHuman are theirs, so do not rewrite or delete them without asking. When awaitingAgentNodes lists a node, the user asked you to act on it (a new or changed objective, a node they added, a verdict they sent back): do what its ask says, then clear it with verigraph_resolve_agent (passing nodeIds for the result nodes and a short note). For an entry with question: true, pass answers: [{ id, note }] on the write that adds or updates its evidence (note: one or two sentences, naming anything unchecked); otherwise pass the answer in note and at least one evidence node in nodeIds. ' +
  'When a node cannot move until another investigation (or a node in one) settles, e.g. the user answered "wait for X", call verigraph_wait_on instead of leaving it answered; the server turns the wait into an awaitingAgentNodes entry once the target settles. ' +
  'To mention another investigation in text, write project/investigation or project/investigation/nodeId (a bare nodeId always means this investigation); the UI turns it into a link. ' +
  'When memos lists a memo, the user wrote it without choosing a node: decide which nodes it concerns, update them or add and link new ones, then archive it on those nodes with verigraph_resolve_memo (nodeIds you touched, a short note; nodeIds: [] with the reason in note when it needs no node). ' +
  'Use verigraph_add_decision for an open comparison or a choice. For comparison.phase "review", summarize the tradeoff and what remains uncertain. A recommendation is not a decision. For a choice, explain in summary why the benefit outweighed the cost compared with the alternatives. Record the actual human or AI decider separately from the writer and the authority for an AI choice. ' +
  'Build the DAG from symptoms -> hypotheses -> evidence -> conclusions -> next actions, updating hypothesis status as you learn. ' +
  'verigraph_open_investigation returns presets: the user\'s standing preferences for this project; follow each whenever its when applies, and expect an updated list from verigraph_get_graph after the user edits them. ' +
  SUGGEST_PRESET_GUIDANCE +
  ' ' +
  'verigraph_open_investigation also returns journeys: the project\'s critical user journeys by id and title; name the one a product change serves in its objective or a hypothesis, read their steps with verigraph_list_journeys, and add or correct one with verigraph_save_journey. ' +
  'Objectives are roots like symptoms: they state the goal, doneWhen and constraints, often written by the user. Read every objective with verigraph_get_nodes before planning, keep its constraints, link hypotheses to it with suggests, and judge completion by doneWhen. ' +
  'Converge rather than duplicate: link multiple objectives, symptoms or parent hypotheses to one hypothesis, root-cause and mechanism hypotheses to a conclusion (multiple conclusions allowed), and multiple conclusions or hypotheses to one next action. ' +
  'Markdown detail: put queries, log excerpts, tables, and images (![alt](url)) in detail; upload images with verigraph_upload_image and embed its returned markdown. ' +
  'References: cite primary sources (docs, dashboards, PRs, commits, runbooks, tickets) with descriptive titles and specific deep links; only include URLs you actually opened and verified, never invent URLs (non-http(s) URLs are rejected). ' +
  'Updates: on verigraph_update_node and verigraph_update_hypothesis_status, detail and references replace existing values (omit to keep; read via verigraph_get_nodes first). ' +
  'Collaboration: omit id on add_* tools to auto-generate and avoid collisions, pass expectedVersion from the latest read/write for optimistic concurrency (re-read and retry on VERSION_CONFLICT).';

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
  projectId: idText('Required project id (no default).'),
  investigationId: idText('Required investigation id (no default).'),
};

/** Adds the required per-call target to a graph operation's schema; `extend` drops metadata, so it is copied over. */
const withTarget = (schema: z.ZodObject): z.ZodObject => {
  const extended = schema.extend(TARGET_PROPERTIES);
  const meta = schema.meta();
  return meta ? extended.meta(meta) : extended;
};

const GRAPH_TOOLS = GRAPH_OPERATIONS.filter((op: GraphOperation) => op.mcp !== false).map((op) => ({
  name: op.name,
  description: op.description,
  schema: withTarget(op.inputSchema),
  annotations: { readOnlyHint: !op.write, destructiveHint: op.name === 'verigraph_unlink_nodes' },
}));

const WORKSPACE_TOOLS = [
  {
    name: 'verigraph_list_projects',
    description: 'List all projects and investigations (use their projectId and investigationId on graph tools).',
    schema: objectSchema({}),
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'verigraph_list_investigations',
    description:
      'List investigations (all, or one via projectId). With query, search their titles, nodes, and memos and return ' +
      'matches with snippets (all words must match; "..." matches a phrase). mode "fuzzy" tolerates typos in 5+ character words; ' +
      '"regex" treats query as one case-insensitive JS regex (max 200 chars).',
    schema: objectSchema({
      projectId: idText('Project id; omit for all.'),
      query: idText('Search terms (e.g. error text); use before starting a new investigation.'),
      limit: z.number().int().min(1).max(SEARCH_MAX_LIMIT).describe(`Max results when query is set (default ${SEARCH_DEFAULT_LIMIT}).`),
      mode: z.enum(SEARCH_MODES).describe('Match mode (default: exact).'),
    }),
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'verigraph_open_investigation',
    description:
      'Find or create an investigation (by investigationId or title). Does not select a default: pass the returned projectId and investigationId on every graph tool call. Returns { projectId, investigationId, created, investigation, graphVersion, activeSessions }.',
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
  {
    name: 'verigraph_suggest_preset',
    description:
      'Propose a standing preference of the user as a preset candidate for this project. It reaches no agent until the user adopts it in the UI. ' +
      'Refused (CONFLICT) when the same text is already a preset, waiting, or was rejected. Returns { suggestion }.',
    schema: objectSchema(
      {
        ...TARGET_PROPERTIES,
        text: idText('The instruction, written as the preset itself.'),
        when: z.string().describe('When it applies, in plain words; omit for always.'),
        rationale: z.string().describe('What the user said or did that shows this preference.'),
        nodeIds: z.array(idText('Node id.')).describe('Nodes where the user said it, if any.'),
      },
      ['projectId', 'investigationId', 'text', 'rationale'],
    ),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'verigraph_list_journeys',
    description:
      "List a project's critical user journeys, most important first: who does what, step by step, and what success looks like. Returns { journeys, metrics }: each journey has id, title, body, archived, metrics, and last editor; top-level metrics lists the valid metric names a journey can be measured by.",
    schema: objectSchema({ projectId: idText('Project id.') }, ['projectId']),
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'verigraph_save_journey',
    description:
      "Add a critical user journey (omit id) or update an existing one (pass id, with the whole title and body). Write body in Markdown: who and when, numbered steps, and what success looks like. Journeys are never deleted: set archived: true to retire one or archived: false to restore it. metrics lists the metric names that measure the journey (from verigraph_list_journeys); pass [] to clear. Omitting archived or metrics keeps the current value. Returns { journey }.",
    schema: objectSchema(
      {
        projectId: idText('Project id.'),
        id: idText('Journey id (J1, ...) to change; omit to add one.'),
        title: z.string().trim().min(1).max(JOURNEY_TITLE_MAX).describe('What the user gets done, in a few words.'),
        body: z.string().max(JOURNEY_BODY_MAX).describe('Markdown: who and when, the steps, what success looks like.'),
        archived: z.boolean().describe('True retires the journey; false brings it back.'),
        metrics: z.array(z.string().trim().min(1).max(JOURNEY_METRIC_NAME_MAX)).max(JOURNEY_METRICS_MAX).describe('Names of the metrics that measure it; [] clears.'),
      },
      ['projectId', 'title', 'body'],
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
  /** Presets the SessionStart hook already gave Claude Code conversations. Defaults to an empty, private registry. */
  hookPresets?: HookPresets;
  /** Hears each read or write of a project's journeys by an agent. */
  onJourney?: (projectId: string, action: 'read' | 'write') => void;
  /** Hears each graph tool an agent called, with the size of its reply in bytes. */
  onToolCall?: (call: { projectId: string; investigationId: string; at: string; tool: string; bytes: number; error?: true; presets?: PresetsHandover }) => void;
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
  const onJourney = options.onJourney ?? (() => {});
  const maxSessions = options.maxSessions ?? DEFAULT_MAX_SESSIONS;
  const claudeToolUses = options.claudeToolUses ?? createClaudeToolUses();
  const hookPresets = options.hookPresets ?? createHookPresets();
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

  const resolveActor = (scope: RequestScope, resume?: ClientResume): ActorMeta => {
    const label = scope.actorLabel ?? (scope.mcpSessionId ? sessions.get(scope.mcpSessionId)?.label : undefined);
    return {
      sessionId: scope.explicitSessionId ?? scope.mcpSessionId ?? FALLBACK_MCP_SESSION_ID,
      ...(label !== undefined ? { label } : {}),
      ...(resume !== undefined ? { resume } : {}),
    };
  };

  const sessionKey = (scope: RequestScope): string | undefined => scope.mcpSessionId ?? scope.explicitSessionId;

  /**
   * The user's presets for `projectId`, when this session has not yet been
   * given that exact list: `always` on open_investigation, else only after a
   * change, so a routine get_graph does not repeat them.
   */
  /** The project's journeys in use, by id and title, with what to do with them; nothing when it has none. */
  const journeysOf = (projectId: string): Record<string, unknown> => {
    const journeys = journeyTitles(registry.listJourneys(projectId).items);
    return journeys.length > 0 ? { journeys, journeysGuidance: JOURNEYS_GUIDANCE } : {};
  };

  const presetsDelta = (
    key: string | undefined,
    projectId: string,
    always: boolean,
    resume?: ClientResume,
  ): { fields: Record<string, unknown>; handover?: PresetsHandover } => {
    const presets = registry.presetsFor(projectId);
    const json = JSON.stringify(presets);
    // The SessionStart hook already put this exact list into the conversation: count it as sent.
    const known = key ? sessions.get(key)?.presetsSent : undefined;
    if (key && known === undefined && resume?.client === 'claude-code' && hookPresets.get(resume.sessionId, projectId) === json) {
      if (key) upsertSession(key, { presetsSent: json });
      return { fields: {}, ...(presets.length > 0 ? { handover: 'hook' as const } : {}) };
    }
    const sent = key ? (known ?? '[]') : undefined;
    if (!always && (sent === undefined || sent === json)) return { fields: {} };
    if (key) upsertSession(key, { presetsSent: json });
    if (presets.length === 0 && always) return { fields: {} };
    return { fields: { presets, presetsGuidance: PRESETS_GUIDANCE }, handover: 'sent' };
  };

  const resolveTarget = ({ projectId, investigationId }: Required<TargetSelector>): InvestigationRuntime => {
    try {
      return registry.requireInvestigation(projectId, investigationId);
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
      throw new WorkspaceError(
        error.code,
        `${error.message} (list ids with verigraph_list_projects or create it with verigraph_open_investigation, then retry with both ids)`,
      );
    }
  };

  const runWorkspaceTool = async (scope: RequestScope, name: WorkspaceToolName, args: Record<string, unknown>, resume?: ClientResume): Promise<Record<string, unknown>> => {
    switch (name) {
      case 'verigraph_list_projects': {
        // Leftover processes and usage go only to the gated header: command lines can carry secrets, and usage changes every minute.
        const { leftovers: _, processes: __, ...projects } = registry.listProjects();
        return projects;
      }
      case 'verigraph_list_investigations': {
        const projectId = args.projectId as string | undefined;
        if (args.query !== undefined) {
          const result = await registry.search(args.query as string, {
            ...(projectId !== undefined ? { projectId } : {}),
            ...(args.limit !== undefined ? { limit: args.limit as number } : {}),
            ...(args.mode !== undefined ? { mode: args.mode as SearchMode } : {}),
          });
          // Highlight ranges are for the search dialog; an agent reads the snippets.
          const investigations = result.investigations.map((inv) => ({
            ...inv,
            hits: inv.hits.map(({ titleMarks: _t, snippetMarks: _s, ...hit }: SearchHit & { titleMarks?: unknown; snippetMarks?: unknown }) => hit),
          }));
          return { ...result, investigations };
        }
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
        const delta = presetsDelta(sessionKey(scope), projectId, true, resume);
        const result = {
          projectId,
          investigationId,
          created,
          investigation: registry.getInvestigationSummary(projectId, investigationId),
          graphVersion: runtime.store.version,
          activeSessions: registry.getActiveSessions(runtime),
          ...delta.fields,
          ...journeysOf(projectId),
        };
        // Recorded only when presets were handed over or skipped, for the KPI that compares the two.
        if (delta.handover) {
          options.onToolCall?.({ projectId, investigationId, at: new Date().toISOString(), tool: name, bytes: Buffer.byteLength(JSON.stringify(result)), presets: delta.handover });
        }
        return result;
      }
      case 'verigraph_list_journeys': {
        const projectId = args.projectId as string;
        const journeys = registry.listJourneys(projectId).items;
        onJourney(projectId, 'read');
        return { journeys, metrics: INSPECT_METRICS };
      }
      case 'verigraph_save_journey': {
        const projectId = args.projectId as string;
        const id = args.id as string | undefined;
        const { items } = registry.saveJourney(
          projectId,
          { ...(id !== undefined ? { id } : {}), title: args.title as string, body: args.body as string, ...(args.archived !== undefined ? { archived: args.archived as boolean } : {}), ...(args.metrics !== undefined ? { metrics: args.metrics as string[] } : {}) },
          resolveActor(scope)?.label ?? 'agent',
        );
        onJourney(projectId, 'write');
        return { journey: id !== undefined ? items.find((j) => j.id === id) : items.at(-1) };
      }
      case 'verigraph_suggest_preset': {
        const { projectId, id: investigationId } = resolveTarget(args as Required<TargetSelector>).meta;
        const suggestion = registry.suggestPreset({
          projectId,
          investigationId,
          text: args.text as string,
          ...(args.when !== undefined ? { when: args.when as string } : {}),
          rationale: args.rationale as string,
          ...(args.nodeIds !== undefined ? { nodeIds: args.nodeIds as string[] } : {}),
        });
        return { suggestion };
      }
      case 'verigraph_upload_image': {
        const { data, mimeType } = decodeBase64Image(args.dataBase64 as string, args.mimeType as string);
        return { ...describeUpload(assets.save(data, mimeType), args.alt) };
      }
    }
  };

  const callTool = async (scope: RequestScope, params: unknown): Promise<CallToolResult> => {
    const { name, arguments: rawArgs, _meta: meta } = (params ?? {}) as { name?: unknown; arguments?: unknown; _meta?: unknown };
    const workspaceTool = typeof name === 'string' ? WORKSPACE_TOOLS_BY_NAME.get(name) : undefined;
    const found = typeof name === 'string' ? findOperation(name) : undefined;
    const graphOperation = found?.mcp === false ? undefined : found;
    if (!workspaceTool && !graphOperation) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Unknown tool: ${String(name)}`);
    }
    const args = rawArgs ?? {};
    // Taken once: Claude Code's registration of the tool use is forgotten when read.
    const resume = resumeFromMeta(meta, claudeToolUses);
    try {
      if (workspaceTool) {
        validateInput(workspaceTool.schema, args);
        return toolResult(await runWorkspaceTool(scope, workspaceTool.name, args as Record<string, unknown>, resume));
      }
      // Headers only fill in a target the call left out, so a bridge configured for one investigation still works.
      const targeted = { ...scope.target, ...(args as Record<string, unknown>) };
      validateInput(withTarget(graphOperation!.inputSchema), targeted);
      const { projectId, investigationId, ...input } = targeted as Record<string, unknown>;
      const runtime = resolveTarget({ projectId: projectId as string, investigationId: investigationId as string });
      const actor = resolveActor(scope, resume);
      // Stamped before the call, so the call that answers or clears a request falls inside the request's window.
      const at = new Date().toISOString();
      let presets: PresetsHandover | undefined;
      let outline: 'changes' | 'full' | undefined;
      const note = (reply: CallToolResult): CallToolResult => {
        options.onToolCall?.({ projectId: runtime.meta.projectId, investigationId: runtime.meta.id, at, tool: name as string, bytes: Buffer.byteLength((reply.content[0] as { text: string }).text), ...(reply.isError ? { error: true as const } : {}), ...(presets ? { presets } : {}), ...(outline ? { outline } : {}) });
        return reply;
      };
      let result: Record<string, unknown>;
      try {
        result = runOperation(contextFor(runtime, actor), name as GraphOperationName, input);
      } catch (error) {
        // A write the graph refused is still a call the agent spent, often followed by a retry.
        const mapped = describeGraphError(error);
        if (mapped) return note(toolResult(mapped.body as unknown as Record<string, unknown>, true));
        throw error;
      }
      // The title often states the goal when no objective node does, so the outline carries it.
      if (name === 'verigraph_get_graph') {
        const delta = presetsDelta(sessionKey(scope), runtime.meta.projectId, false, resume);
        presets = delta.handover;
        if (input.sinceSeq !== undefined && input.view !== 'full') outline = result.sinceSeq !== undefined ? 'changes' : 'full';
        Object.assign(result, { title: runtime.meta.title }, delta.fields);
      }
      return note(toolResult(name === 'verigraph_get_graph' || name === 'verigraph_get_nodes' ? result : withoutNodeText(result)));
    } catch (error) {
      if (error instanceof AssetError) return toolResult({ error: { code: error.code, message: error.message } }, true);
      // Maps GraphInvariantError (violations + suggestion), DagValidationError, CycleDetectedError, etc.
      const mapped = describeGraphError(error);
      if (mapped) return toolResult(mapped.body as unknown as Record<string, unknown>, true);
      throw error;
    }
  };

  /**
   * The reply to a write, naming the node and edges it touched rather than repeating them. The agent has just sent the
   * text, and an agent re-reads every reply on each later request, so echoing a detail costs its size many times over.
   * verigraph_get_nodes returns the full node; the HTTP API and the CLI still reply with it.
   */
  const withoutNodeText = (result: Record<string, unknown>): Record<string, unknown> => ({
    ...result,
    ...(typeof result.node === 'object' && result.node !== null ? { node: toOutlineNode(result.node as Parameters<typeof toOutlineNode>[0]) } : {}),
    ...(Array.isArray(result.edges) ? { edges: (result.edges as Parameters<typeof toEdgeView>[0][]).map(toEdgeView) } : {}),
    ...(typeof result.edge === 'object' && result.edge !== null ? { edge: toEdgeView(result.edge as Parameters<typeof toEdgeView>[0]) } : {}),
  });

  /** An SDK server with the tools. The SDK binds each server to one transport, so every session gets its own. */
  const createServer = (): Server => {
    const server = new Server(SERVER_INFO, { capabilities: { tools: { listChanged: false } }, instructions: INSTRUCTIONS });
    server.setRequestHandler('tools/list', () => ({ tools: MCP_TOOLS }));
    server.setRequestHandler('tools/call', async (request, ctx) => {
      try {
        return await callTool(readScope(ctx.http?.req, ctx.sessionId), request.params);
      } catch (error) {
        if (!(error instanceof ProtocolError)) log(`MCP tools/call ${request.params.name} failed: ${errorMessage(error)}`);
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

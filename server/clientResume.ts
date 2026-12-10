import type { IncomingMessage, ServerResponse } from 'node:http';
import { validateActor } from '../src/domain/dagValidator.ts';
import type { ClientResume } from '../src/domain/workspace.ts';
import { HttpError, readJsonObject, sendJson } from './http.ts';

/**
 * Derives which client conversation made an MCP tool call, so the UI can
 * offer a command that reopens it. Neither key used here is specified by MCP
 * or documented by its client; both were observed on the wire. When a key is
 * missing or malformed the write simply carries no resume info.
 *
 * - Antigravity CLI puts `antigravity.google/conversation_id` in `tools/call`
 *   `params._meta`.
 * - Claude Code only puts `claudecode/toolUseId` there. Its PreToolUse hook
 *   (`scripts/verigraph-claude-hook.mjs`) receives the same id together with
 *   `session_id` and `cwd`, and registers them at `CLAUDE_TOOL_USE_PATH`
 *   before the tool call is sent.
 */

export const CLAUDE_TOOL_USE_PATH = '/api/claude-code/tool-uses';
/** The SessionStart hook posts here the presets it put into a conversation, after writing them out. */
export const CLAUDE_PRESETS_PATH = '/api/claude-code/presets';

const ANTIGRAVITY_CONVERSATION_KEY = 'antigravity.google/conversation_id';
const CLAUDE_TOOL_USE_KEY = 'claudecode/toolUseId';
const DEFAULT_MAX_PENDING = 1000;

export interface ClaudeToolUses {
  register: (toolUseId: string, resume: ClientResume) => void;
  /** Returns and forgets the registration: each tool use is called once. */
  take: (toolUseId: string) => ClientResume | undefined;
}

export function createClaudeToolUses(maxPending = DEFAULT_MAX_PENDING): ClaudeToolUses {
  // Insertion order doubles as age: registrations never claimed by a call are dropped oldest first.
  const pending = new Map<string, ClientResume>();
  return {
    register: (toolUseId, resume) => {
      pending.delete(toolUseId);
      pending.set(toolUseId, resume);
      while (pending.size > maxPending) pending.delete(pending.keys().next().value!);
    },
    take: (toolUseId) => {
      const resume = pending.get(toolUseId);
      pending.delete(toolUseId);
      return resume;
    },
  };
}

const isValid = (resume: ClientResume): boolean => validateActor({ sessionId: 'resume', resume }) === null;

/** Resume info for one `tools/call`, from its `params._meta`. */
export function resumeFromMeta(meta: unknown, claude: ClaudeToolUses): ClientResume | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined;
  const record = meta as Record<string, unknown>;
  const conversationId = record[ANTIGRAVITY_CONVERSATION_KEY];
  if (typeof conversationId === 'string') {
    const resume: ClientResume = { client: 'antigravity', sessionId: conversationId };
    return isValid(resume) ? resume : undefined;
  }
  const toolUseId = record[CLAUDE_TOOL_USE_KEY];
  return typeof toolUseId === 'string' ? claude.take(toolUseId) : undefined;
}

/** Reads the JSON body of a hook's POST, or answers the error itself and returns undefined. */
async function readHookPost(req: IncomingMessage, res: ServerResponse, maxBytes: number): Promise<Record<string, unknown> | undefined> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST' } });
    return undefined;
  }
  try {
    return await readJsonObject(req, maxBytes);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    sendJson(res, error.status, { error: { code: 'INVALID_INPUT', message: error.message } });
    return undefined;
  }
}

/** `POST CLAUDE_TOOL_USE_PATH` with `{ toolUseId, sessionId, cwd }` from the Claude Code hook. */
export function createClaudeToolUseHandler(claude: ClaudeToolUses) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const body = await readHookPost(req, res, 16 * 1024);
    if (!body) return;
    const { toolUseId, sessionId, cwd } = body;
    const resume = { client: 'claude-code', sessionId, cwd } as ClientResume;
    if (typeof toolUseId !== 'string' || toolUseId.length === 0 || toolUseId.length > 256 || typeof cwd !== 'string' || !isValid(resume)) {
      return sendJson(res, 400, { error: { code: 'INVALID_INPUT', message: 'Expected { toolUseId, sessionId, cwd } strings' } });
    }
    claude.register(toolUseId, resume);
    res.writeHead(204).end();
  };
}

/**
 * Presets the SessionStart hook put into a Claude Code conversation, by session and project, so the first
 * open_investigation or get_graph of that conversation does not hand them over again.
 */
export interface HookPresets {
  note: (sessionId: string, projectId: string, json: string) => void;
  get: (sessionId: string, projectId: string) => string | undefined;
}

export function createHookPresets(max = DEFAULT_MAX_PENDING): HookPresets {
  // Insertion order doubles as age: the oldest sessions are dropped first.
  const given = new Map<string, string>();
  const key = (sessionId: string, projectId: string) => `${sessionId}\0${projectId}`;
  return {
    note: (sessionId, projectId, json) => {
      given.delete(key(sessionId, projectId));
      given.set(key(sessionId, projectId), json);
      while (given.size > max) given.delete(given.keys().next().value!);
    },
    get: (sessionId, projectId) => given.get(key(sessionId, projectId)),
  };
}

/** `POST CLAUDE_PRESETS_PATH` with `{ sessionId, projectId, presets }` from the SessionStart hook. */
export function createHookPresetsHandler(hookPresets: HookPresets) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // Japanese presets near the hook's 10,000-character limit take about 30 KB of UTF-8.
    const body = await readHookPost(req, res, 64 * 1024);
    if (!body) return;
    const { sessionId, projectId, presets } = body;
    if (typeof projectId !== 'string' || projectId.length === 0 || !Array.isArray(presets) || !isValid({ client: 'claude-code', sessionId, cwd: '/' } as ClientResume)) {
      return sendJson(res, 400, { error: { code: 'INVALID_INPUT', message: 'Expected { sessionId, projectId, presets }' } });
    }
    hookPresets.note(sessionId as string, projectId, JSON.stringify(presets));
    res.writeHead(204).end();
  };
}

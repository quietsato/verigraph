import type { IncomingMessage, ServerResponse } from 'node:http';
import { validateActor } from '../src/domain/dagValidator.ts';
import type { ClientResume } from '../src/domain/workspace.ts';
import { HttpError, isLocalOrigin, readJsonObject, sendJson } from './http.ts';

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

/** `POST CLAUDE_TOOL_USE_PATH` with `{ toolUseId, sessionId, cwd }` from the Claude Code hook. */
export function createClaudeToolUseHandler(claude: ClaudeToolUses) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!isLocalOrigin(req)) return sendJson(res, 403, { error: { code: 'FORBIDDEN_ORIGIN', message: 'Cross-origin requests are not allowed' } });
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST' } });
    }
    let body: Record<string, unknown>;
    try {
      body = await readJsonObject(req, 16 * 1024);
    } catch (error) {
      if (error instanceof HttpError) return sendJson(res, error.status, { error: { code: 'INVALID_INPUT', message: error.message } });
      throw error;
    }
    const { toolUseId, sessionId, cwd } = body;
    const resume = { client: 'claude-code', sessionId, cwd } as ClientResume;
    if (typeof toolUseId !== 'string' || toolUseId.length === 0 || toolUseId.length > 256 || typeof cwd !== 'string' || !isValid(resume)) {
      return sendJson(res, 400, { error: { code: 'INVALID_INPUT', message: 'Expected { toolUseId, sessionId, cwd } strings' } });
    }
    claude.register(toolUseId, resume);
    res.writeHead(204).end();
  };
}

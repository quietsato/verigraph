import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { AgentUsage } from '../src/domain/workspace.ts';
import type { UsageInfo, UsageWindow } from '../src/sse/protocol.ts';

/**
 * The usage limits Claude Code's status line writes, one file per session,
 * into `dir`. The directory exists only while the user has the display on:
 * the status line script writes there only when it finds the directory, so
 * turning the display off stops the writing too. Only numbers are written,
 * never conversation content.
 */
export function usageEnabled(dir: string): boolean {
  return existsSync(dir);
}

export function setUsageEnabled(dir: string, enabled: boolean): void {
  if (enabled) mkdirSync(dir, { recursive: true });
  else rmSync(dir, { recursive: true, force: true });
}

/** The newest session file that carries usage limits; a session on an API key or before its first answer has none. */
export function readUsageLimits(dir: string): Pick<UsageInfo, 'at' | 'fiveHour' | 'sevenDay'> {
  let files: { file: string; mtime: number }[];
  try {
    files = readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        const file = path.join(dir, name);
        return { file, mtime: statSync(file).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch {
    return {};
  }
  for (const { file } of files) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as { at?: unknown; rate_limits?: Record<string, unknown> | null };
      const fiveHour = toWindow(raw.rate_limits?.five_hour);
      const sevenDay = toWindow(raw.rate_limits?.seven_day);
      if (typeof raw.at !== 'number' || (!fiveHour && !sevenDay)) continue;
      return { at: raw.at * 1000, ...(fiveHour ? { fiveHour } : {}), ...(sevenDay ? { sevenDay } : {}) };
    } catch {
      // A file the status line is still writing; an older one will do.
    }
  }
  return {};
}

function toWindow(value: unknown): UsageWindow | undefined {
  const w = value as { used_percentage?: unknown; resets_at?: unknown } | null | undefined;
  if (typeof w?.used_percentage !== 'number' || typeof w.resets_at !== 'number') return undefined;
  return { usedPercentage: w.used_percentage, resetsAt: w.resets_at * 1000 };
}

interface SessionTally {
  file: string;
  offset: number;
  tokens: number;
  /** The model of the latest answer, which follows a `/model` switch from the next answer on. */
  model?: string;
  /** A last line the session is still writing. */
  rest: string;
  /** One answer is written as several lines that repeat its usage, so each message counts once. */
  seen: Set<string>;
}

/**
 * Reads one session's context from the status line's file in `usageDir` and
 * its tokens from its record under `projectsDir`
 * (`~/.claude/projects/<dir>/<session id>.jsonl`). Only the numbers in each
 * answer's `usage` and its model id are read, never the conversation. A record is read from
 * where the last call stopped, so a long session costs only its new lines.
 */
export function createAgentUsageReader(usageDir: string, projectsDir: string): (sessionId: string) => AgentUsage | undefined {
  const tallies = new Map<string, SessionTally>();
  // Sessions whose record was not found, such as agents on another machine, and when: looked for again only after a while.
  const missing = new Map<string, number>();

  const find = (sessionId: string): string | undefined => {
    try {
      for (const dir of readdirSync(projectsDir)) {
        const file = path.join(projectsDir, dir, `${sessionId}.jsonl`);
        if (existsSync(file)) return file;
      }
    } catch {
      // No ~/.claude/projects.
    }
    return undefined;
  };

  const tally = (sessionId: string): SessionTally | undefined => {
    let tally = tallies.get(sessionId);
    if (!tally) {
      if (Date.now() - (missing.get(sessionId) ?? -Infinity) < MISS_RETRY_MS) return undefined;
      const file = find(sessionId);
      if (!file) {
        missing.set(sessionId, Date.now());
        return undefined;
      }
      missing.delete(sessionId);
      tally = { file, offset: 0, tokens: 0, rest: '', seen: new Set() };
      tallies.set(sessionId, tally);
    }
    let fd: number;
    try {
      fd = openSync(tally.file, 'r');
    } catch {
      tallies.delete(sessionId);
      return undefined;
    }
    try {
      const size = fstatSync(fd).size;
      if (size > tally.offset) {
        const buffer = Buffer.alloc(size - tally.offset);
        readSync(fd, buffer, 0, buffer.length, tally.offset);
        tally.offset = size;
        const lines = (tally.rest + buffer.toString('utf8')).split('\n');
        tally.rest = lines.pop() ?? '';
        for (const line of lines) readAnswer(line, tally);
      }
    } finally {
      closeSync(fd);
    }
    return tally;
  };

  return (sessionId) => {
    if (!/^[\w-]+$/.test(sessionId)) return undefined;
    let contextPercent: number | undefined;
    try {
      const raw = JSON.parse(readFileSync(path.join(usageDir, `${sessionId}.json`), 'utf8')) as { context?: { used_percentage?: unknown } };
      if (typeof raw.context?.used_percentage === 'number') contextPercent = raw.context.used_percentage;
    } catch {
      // The session has not answered since the display was turned on.
    }
    const session = tally(sessionId);
    if (contextPercent === undefined && !session) return undefined;
    return {
      ...(contextPercent !== undefined ? { contextPercent } : {}),
      ...(session ? { tokens: session.tokens } : {}),
      ...(session?.model ? { model: session.model } : {}),
    };
  };
}

const MISS_RETRY_MS = 60_000;
const USAGE_FIELDS = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'] as const;

/** The tokens of an answer line not counted yet; 0 for any other line. */
function readAnswer(line: string, tally: SessionTally): void {
  // Most lines are tool output or text: skip them without parsing.
  if (!line.includes('"usage"')) return;
  try {
    const entry = JSON.parse(line) as { type?: unknown; message?: { id?: unknown; model?: unknown; usage?: Record<string, unknown> } };
    const usage = entry.message?.usage;
    if (entry.type !== 'assistant' || !usage) return;
    const model = entry.message?.model;
    // Claude Code writes its own notices, such as an API error, as answers of the model "<synthetic>".
    if (typeof model === 'string' && /^[\w.-]+$/.test(model)) tally.model = model;
    const id = typeof entry.message?.id === 'string' ? entry.message.id : undefined;
    if (id) {
      if (tally.seen.has(id)) return;
      tally.seen.add(id);
    }
    tally.tokens += USAGE_FIELDS.reduce((sum, key) => sum + (typeof usage[key] === 'number' ? usage[key] : 0), 0);
  } catch {
    // A broken line.
  }
}

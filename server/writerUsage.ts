import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { isStaleMarkEvent, type GraphEvent } from '../src/domain/events.ts';
import { isHumanActor } from '../src/domain/workspace.ts';
import type { WriterUsage } from '../src/sse/protocol.ts';

/**
 * What the Claude Code sessions that write investigations spent: tokens and
 * an estimate in US dollars at list prices. The writes already carry the
 * session id (see clientResume.ts), so the session's record under
 * `~/.claude/projects` is read, its subagents' records included. Only the
 * numbers in each answer's `usage`, its model id and its time are read, never
 * the conversation.
 */

export interface Call {
  at: number;
  model: string;
  input: number;
  output: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
}

/** US dollars per million tokens: input, output, cache read. Cache writes are 1.25x input for 5 minutes and 2x for an hour. */
const PRICES: Record<string, readonly [number, number, number]> = {
  'claude-fable-5-2': [8, 40, 0.2],
  'claude-mythos-5-2': [8, 40, 0.2],
  'claude-fable-5-1': [10, 50, 0.25],
  'claude-mythos-5-1': [10, 50, 0.25],
  'claude-fable-5': [10, 50, 1],
  'claude-mythos-5': [10, 50, 1],
  'claude-opus-5-5': [4, 20, 0.2],
  'claude-opus-5': [5, 25, 0.5],
  'claude-opus-4-8': [5, 25, 0.5],
  'claude-opus-4-7': [5, 25, 0.5],
  'claude-opus-4-6': [5, 25, 0.5],
  'claude-sonnet-5-5': [2, 10, 0.1],
  'claude-sonnet-5': [2, 10, 0.2],
  'claude-sonnet-4-6': [3, 15, 0.3],
  // ponytail: Haiku 5.5 doubles its price past 100K input tokens; every call is priced at the lower rate.
  'claude-haiku-5-5': [0.1, 0.5, 0.01],
  'claude-haiku-4-5': [1, 5, 0.1],
};

export const callTokens = (c: Call) => c.input + c.output + c.cacheWrite5m + c.cacheWrite1h + c.cacheRead;

/** The list price of a call, or undefined for a model missing from the table. */
export function callCost(c: Call): number | undefined {
  const price = PRICES[c.model.replace(/-\d{8}$/, '')];
  if (!price) return undefined;
  const [input, output, read] = price;
  return (c.input * input + c.output * output + c.cacheWrite5m * input * 1.25 + c.cacheWrite1h * input * 2 + c.cacheRead * read) / 1e6;
}

/** The call an answer line records, or undefined for any other line; `seen` keeps the message ids already counted, and `onCwd` hears the directory the answer was written in. */
export function parseCall(line: string, seen: Set<string>, onCwd?: (cwd: string) => void): Call | undefined {
  // Most lines are tool output or text: skip them without parsing.
  if (!line.includes('"usage"')) return undefined;
  try {
    const entry = JSON.parse(line) as { type?: unknown; timestamp?: unknown; cwd?: unknown; message?: { id?: unknown; model?: unknown; usage?: Record<string, unknown> } };
    const usage = entry.message?.usage;
    const model = entry.message?.model;
    // Claude Code writes its own notices, such as an API error, as answers of the model "<synthetic>".
    if (entry.type !== 'assistant' || !usage || typeof model !== 'string' || !/^[\w.-]+$/.test(model)) return undefined;
    const at = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : Number.NaN;
    if (Number.isNaN(at)) return undefined;
    // One answer is written as several lines that repeat its usage, so each message counts once.
    const id = entry.message?.id;
    if (typeof id === 'string') {
      if (seen.has(id)) return undefined;
      seen.add(id);
    }
    if (onCwd && typeof entry.cwd === 'string') onCwd(entry.cwd);
    const n = (value: unknown) => (typeof value === 'number' ? value : 0);
    const written = n(usage.cache_creation_input_tokens);
    const hour = Math.min(written, n((usage.cache_creation as Record<string, unknown> | undefined)?.ephemeral_1h_input_tokens));
    // Fast mode costs more than the table says, so its calls count as unpriced.
    return { at, model: usage.speed === 'fast' ? `${model} fast` : model, input: n(usage.input_tokens), output: n(usage.output_tokens), cacheWrite5m: written - hour, cacheWrite1h: hour, cacheRead: n(usage.cache_read_input_tokens) };
  } catch {
    return undefined; // A broken line.
  }
}

export interface FileTally {
  offset: number;
  /** A last line the session is still writing. */
  rest: string;
}

const MISS_RETRY_MS = 60_000;
/** A call further than this from every write of its session is not counted, so a session that wrote once and then did other work is not charged to the investigation. */
const NEAR_WRITE_MS = 2 * 60 * 60 * 1000;
const CHUNK_BYTES = 8 * 1024 * 1024;

export type ReadSessionCalls = (sessionId: string) => readonly Call[] | undefined;

/** Every call of a session and its subagents, read from where the last read stopped; undefined when its record is not on this machine. */
// ponytail: reads synchronously like tokenHealth.ts, so the first KPI request after a start takes seconds for a week of sessions; later ones read only what was appended.
export function createSessionCallsReader(projectsDir: string): ReadSessionCalls {
  const sessions = new Map<string, { dir: string; files: Map<string, FileTally>; seen: Set<string>; calls: Call[] }>();
  const missing = new Map<string, number>();

  const find = (sessionId: string): string | undefined => {
    try {
      for (const dir of readdirSync(projectsDir)) {
        if (existsSync(path.join(projectsDir, dir, `${sessionId}.jsonl`))) return path.join(projectsDir, dir);
      }
    } catch {
      // No ~/.claude/projects.
    }
    return undefined;
  };

  return (sessionId) => {
    if (!/^[\w-]+$/.test(sessionId)) return undefined;
    let session = sessions.get(sessionId);
    if (!session) {
      if (Date.now() - (missing.get(sessionId) ?? -Infinity) < MISS_RETRY_MS) return undefined;
      const dir = find(sessionId);
      if (!dir) {
        missing.set(sessionId, Date.now());
        return undefined;
      }
      missing.delete(sessionId);
      sessions.set(sessionId, (session = { dir, files: new Map(), seen: new Set(), calls: [] }));
    }
    const subagents = path.join(session.dir, sessionId, 'subagents');
    let names: string[] = [];
    try {
      names = readdirSync(subagents).filter((name) => name.endsWith('.jsonl'));
    } catch {
      // A session that started no subagent.
    }
    for (const file of [path.join(session.dir, `${sessionId}.jsonl`), ...names.map((name) => path.join(subagents, name))]) {
      let tally = session.files.get(file);
      if (!tally) session.files.set(file, (tally = { offset: 0, rest: '' }));
      readNew(file, tally, (line) => {
        const call = parseCall(line, session.seen);
        if (call) session.calls.push(call);
      });
    }
    return session.calls;
  };
}

/** Hands each line appended to `file` since the last read to `onLine`; false when the file cannot be opened. */
export function readNew(file: string, tally: FileTally, onLine: (line: string) => void): boolean {
  let fd: number;
  try {
    fd = openSync(file, 'r');
  } catch {
    return false;
  }
  try {
    const size = fstatSync(fd).size;
    // A record can be hundreds of megabytes, so it is read a piece at a time; a character cut at a piece's end waits in the decoder.
    const buffer = Buffer.alloc(Math.min(CHUNK_BYTES, Math.max(size - tally.offset, 0)));
    const decoder = new StringDecoder('utf8');
    while (tally.offset < size) {
      const read = readSync(fd, buffer, 0, Math.min(buffer.length, size - tally.offset), tally.offset);
      if (read === 0) break;
      tally.offset += read;
      const lines = (tally.rest + decoder.write(buffer.subarray(0, read))).split('\n');
      tally.rest = lines.pop() ?? '';
      for (const line of lines) onLine(line);
    }
  } finally {
    closeSync(fd);
  }
  return true;
}

export interface ProjectHistory {
  projectId: string;
  investigationId: string;
  events: readonly GraphEvent[];
}

/**
 * The writers' usage for `projectId` from `from` on, with the list-price cost per day.
 * A call goes to the project its session last wrote to at or before it, and
 * calls before a session's first write to the project of that write; so the
 * histories of every project are needed, not only this one's. Within the
 * project a call goes to the investigation of that same write. Calls far from
 * every write of their session are left out.
 */
export function computeWriterUsage(histories: readonly ProjectHistory[], projectId: string, from: string, readCalls: ReadSessionCalls): { usage: WriterUsage; daily: Map<string, number> } {
  const usage: WriterUsage = { tokens: 0, costUsd: 0, unpricedTokens: 0, sessions: 0, agentWrites: 0, measuredWrites: 0, byInvestigation: [] };
  const daily = new Map<string, number>();
  const byInvestigation = new Map<string, WriterUsage['byInvestigation'][number]>();
  const writes = new Map<string, { at: number; projectId: string; investigationId: string }[]>();
  const ownWrites = new Map<string, number>();
  for (const history of histories) {
    for (const event of history.events) {
      if (!event.actor || isHumanActor(event.actor) || isStaleMarkEvent(event)) continue;
      const resume = event.actor.resume;
      const session = resume?.client === 'claude-code' ? resume.sessionId : undefined;
      if (session) {
        let list = writes.get(session);
        if (!list) writes.set(session, (list = []));
        list.push({ at: Date.parse(event.timestamp), projectId: history.projectId, investigationId: history.investigationId });
      }
      if (history.projectId !== projectId || event.timestamp < from) continue;
      usage.agentWrites += 1;
      if (session) ownWrites.set(session, (ownWrites.get(session) ?? 0) + 1);
    }
  }
  const start = Date.parse(from);
  for (const [session, list] of writes) {
    if (!list.some((w) => w.projectId === projectId)) continue;
    list.sort((a, b) => a.at - b.at);
    if (list.at(-1)!.at < start - NEAR_WRITE_MS) continue;
    const calls = readCalls(session);
    if (!calls) continue;
    usage.measuredWrites += ownWrites.get(session) ?? 0;
    let counted = false;
    let i = 0;
    for (const call of [...calls].sort((a, b) => a.at - b.at)) {
      while (i + 1 < list.length && list[i + 1]!.at <= call.at) i += 1;
      const next = list[i + 1];
      const near = Math.abs(call.at - list[i]!.at) <= NEAR_WRITE_MS || (next !== undefined && next.at - call.at <= NEAR_WRITE_MS);
      if (list[i]!.projectId !== projectId || call.at < start || !near) continue;
      counted = true;
      const tokens = callTokens(call);
      const cost = callCost(call);
      const id = list[i]!.investigationId;
      let row = byInvestigation.get(id);
      if (!row) byInvestigation.set(id, (row = { investigationId: id, tokens: 0, costUsd: 0, unpricedTokens: 0 }));
      for (const tally of [usage, row]) {
        tally.tokens += tokens;
        if (cost === undefined) tally.unpricedTokens += tokens;
        else tally.costUsd += cost;
      }
      const day = new Date(call.at).toISOString().slice(0, 10);
      daily.set(day, (daily.get(day) ?? 0) + (cost ?? 0));
    }
    if (counted) usage.sessions += 1;
  }
  usage.byInvestigation = [...byInvestigation.values()].sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens);
  return { usage, daily };
}

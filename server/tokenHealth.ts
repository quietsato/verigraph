import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { TokenHealth, TokenHealthRow, TokenHealthSession, UsageWindow } from '../src/sse/protocol.ts';
import { callTokens, parseCall, readNew, type FileTally as ReadPosition } from './writerUsage.ts';

/**
 * How large Claude Code's requests were on this machine, per model, over the
 * last day and week: read from every session record under `projectsDir`
 * (`~/.claude/projects/<dir>/<session id>.jsonl`). A request re-reads the
 * whole conversation, so tokens are requests times context: a model whose
 * context is left to grow shows up here as a high average and a high share of
 * requests over 200K. Only the numbers in each answer's `usage`, its model id
 * and its time are read, never the conversation. Subagent records, which live
 * one directory deeper, are not counted.
 */

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
export const LARGE_CONTEXT = 200_000;

interface Call {
  at: number;
  model: string;
  context: number;
  tokens: number;
}

interface FileTally extends ReadPosition {
  /** One answer is written as several lines that repeat its usage, so each message counts once. */
  seen: Set<string>;
  calls: Call[];
  /** The directory the session ran in, as its last answer recorded it. */
  cwd?: string;
}

export type ReadTokenHealth = (now: number, sevenDay?: UsageWindow) => TokenHealth;

export function createTokenHealthReader(projectsDir: string): ReadTokenHealth {
  const tallies = new Map<string, FileTally>();

  // ponytail: reads synchronously, so the first call after a start holds the server for as long as a week of records
  // takes to read (about 4 s for 1.5 GB); later calls read only what was appended. Move to a worker if it shows.
  const refresh = (since: number): void => {
    let dirs: string[];
    try {
      dirs = readdirSync(projectsDir);
    } catch {
      return;
    }
    const live = new Set<string>();
    for (const dir of dirs) {
      let names: string[];
      try {
        names = readdirSync(path.join(projectsDir, dir));
      } catch {
        continue;
      }
      for (const name of names) {
        if (!name.endsWith('.jsonl')) continue;
        const file = path.join(projectsDir, dir, name);
        try {
          if (statSync(file).mtimeMs < since) continue;
        } catch {
          continue;
        }
        live.add(file);
        readFile(file, tallies);
      }
    }
    // A record nothing was written to for a week holds no request of the week.
    for (const file of tallies.keys()) if (!live.has(file)) tallies.delete(file);
  };

  return (now, sevenDay) => {
    refresh(now - WEEK_MS);
    const day = new Map<string, TokenHealthRow>();
    const week = new Map<string, TokenHealthRow>();
    const sessions: TokenHealthSession[] = [];
    for (const [file, tally] of tallies) {
      const byModel = new Map<string, TokenHealthRow>();
      let lastAt = 0;
      for (const call of tally.calls) {
        if (call.at > now || call.at < now - WEEK_MS) continue;
        add(week, call);
        if (call.at < now - DAY_MS) continue;
        add(day, call);
        add(byModel, call);
        lastAt = Math.max(lastAt, call.at);
      }
      const models = rows(byModel);
      if (!models[0]) continue;
      const calls = models.reduce((sum, row) => sum + row.calls, 0);
      sessions.push({
        sessionId: path.basename(file, '.jsonl'),
        place: tally.cwd ? path.basename(tally.cwd) : path.basename(path.dirname(file)),
        model: models[0].model,
        calls,
        context: Math.round(models.reduce((sum, row) => sum + row.context * row.calls, 0) / calls),
        tokens: models.reduce((sum, row) => sum + row.tokens, 0),
        lastAt,
      });
    }
    const total = sessions.reduce((sum, s) => sum + s.tokens, 0);
    const heavy = sessions.filter((s) => s.context > LARGE_CONTEXT).reduce((sum, s) => sum + s.tokens, 0);
    const pace = sevenDay && weekPace(sevenDay, now);
    return { day: rows(day), week: rows(week), sessions: sessions.sort((a, b) => b.tokens - a.tokens).slice(0, 3), heavy: { tokens: heavy, total }, ...(pace ? { pace } : {}) };
  };
}

function add(into: Map<string, TokenHealthRow>, call: Call): void {
  let row = into.get(call.model);
  if (!row) into.set(call.model, (row = { model: call.model, calls: 0, context: 0, large: 0, tokens: 0 }));
  row.calls += 1;
  row.context += call.context;
  row.tokens += call.tokens;
  if (call.context > LARGE_CONTEXT) row.large += 1;
}

/** The models by tokens, largest first, with `context` turned from a sum into the average per request. */
const rows = (byModel: Map<string, TokenHealthRow>): TokenHealthRow[] =>
  [...byModel.values()].map((row) => ({ ...row, context: Math.round(row.context / row.calls) })).sort((a, b) => b.tokens - a.tokens);

/**
 * Where the weekly limit ends up if the rest of the week goes like the part
 * so far: a straight line through what is used now. The weights of models and
 * of cached tokens in the limit are not public, so nothing finer is honest.
 */
export function weekPace(sevenDay: UsageWindow, now: number): TokenHealth['pace'] {
  const elapsed = (now - (sevenDay.resetsAt - WEEK_MS)) / WEEK_MS;
  // Past the reset the numbers are those of a week that is over; in its first hours a line through them means little.
  if (!(elapsed > 0.02 && elapsed <= 1)) return undefined;
  return { used: sevenDay.usedPercentage, elapsed: Math.round(elapsed * 100), projected: Math.round(sevenDay.usedPercentage / elapsed), resetsAt: sevenDay.resetsAt };
}

function readFile(file: string, tallies: Map<string, FileTally>): void {
  const tally = tallies.get(file) ?? { offset: 0, rest: '', seen: new Set<string>(), calls: [] };
  tallies.set(file, tally);
  const opened = readNew(file, tally, (line) => {
    let cwd: string | undefined;
    const call = parseCall(line, tally.seen, (dir) => (cwd = dir));
    if (!call) return;
    const context = call.input + call.cacheWrite5m + call.cacheWrite1h + call.cacheRead;
    if (context === 0) return;
    if (cwd) tally.cwd = cwd;
    // Fast mode is priced apart in the writer cost, but here it is the same model with the same context.
    tally.calls.push({ at: call.at, model: call.model.replace(/ fast$/, ''), context, tokens: callTokens(call) });
  });
  if (!opened) tallies.delete(file);
}

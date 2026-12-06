import { execFile } from 'node:child_process';
import { HERDR_AGENT_STATUSES, type HerdrAgent, type HerdrAgentStatus, type HerdrTarget } from '../src/domain/workspace.ts';

/**
 * Reads the agents running in herdr panes (https://herdr.dev) so the sidebar
 * can show which agent works on an investigation and whether it is busy.
 *
 * herdr's integrations report each agent's conversation id as
 * `agent_session.value`; for Claude Code that is the session id the
 * PreToolUse hook records as `actor.resume.sessionId`, which is the key.
 * Only `herdr agent list` is run, and only for the herdr servers the user
 * chose to watch: nothing is ever sent to an agent.
 */

export type AgentsListener = (agents: ReadonlyMap<string, HerdrAgent>) => void;

export interface HerdrWatcher {
  /** Polls until `stop()`. Calling it again while running does nothing. */
  start: () => void;
  stop: () => void;
}

/** Runs `herdr` with `args` and resolves with its stdout; `timeoutMs` is for commands that wait, such as starting an agent. */
export type RunHerdr = (args: string[], timeoutMs?: number) => Promise<string>;

export interface HerdrWatcherOptions {
  onAgents: AgentsListener;
  /** `HerdrTarget` ids to read agents from, asked before every poll. */
  watched: () => readonly string[];
  intervalMs?: number;
  run?: RunHerdr;
  log?: (message: string) => void;
}

const DEFAULT_INTERVAL_MS = 3000;
const TIMEOUT_MS = 5000;

export const runHerdr: RunHerdr = (args, timeoutMs = TIMEOUT_MS) =>
  new Promise((resolve, reject) => {
    execFile('herdr', args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) =>
      // ENOENT stays on the error: it means herdr is not installed.
      error ? reject(Object.assign(new Error(stderr.trim() || error.message), { code: error.code })) : resolve(stdout),
    );
  });

/** A `HerdrTarget` id: `session:<name>` or `machine:<name>`. */
export const HERDR_TARGET = /^(session|machine):(.+)$/;

/** The global option that points a herdr command at `target`, a `HerdrTarget` id. */
export function targetArgs(target: string): string[] {
  const [, kind, name] = HERDR_TARGET.exec(target) ?? [];
  if (!kind || !name) throw new Error(`Not a herdr target: ${target}`);
  return [`--${kind}`, name];
}

/**
 * The local sessions and saved SSH machines, from `herdr session list --json`
 * and `herdr machine list --json`. Empty when herdr is not installed; a
 * command that fails only drops its own half.
 */
export async function listHerdrTargets(run: RunHerdr = runHerdr): Promise<HerdrTarget[]> {
  const [sessions, machines] = await Promise.all([
    run(['session', 'list', '--json']).then((out) => (JSON.parse(out) as { sessions?: unknown }).sessions, () => undefined),
    run(['machine', 'list', '--json']).then((out) => JSON.parse(out) as unknown, () => undefined),
  ]);
  const rows = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []);
  return [
    ...rows(sessions).flatMap((s) => {
      const name = text(s.name);
      return name ? [{ id: `session:${name}`, kind: 'session' as const, label: name, available: s.running === true }] : [];
    }),
    ...rows(machines).flatMap((m) => {
      const id = text(m.id);
      return id ? [{ id: `machine:${id}`, kind: 'machine' as const, label: text(m.label) ?? id, available: m.enabled === true }] : [];
    }),
  ];
}

const isStatus = (value: unknown): value is HerdrAgentStatus => HERDR_AGENT_STATUSES.includes(value as HerdrAgentStatus);
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/** Agents of a `herdr agent list` response from `target`, keyed by conversation id; entries without one are skipped. */
export function parseAgentList(stdout: string, target: string): Map<string, HerdrAgent> {
  const agents = new Map<string, HerdrAgent>();
  const list = (JSON.parse(stdout) as { result?: { agents?: unknown } }).result?.agents;
  if (!Array.isArray(list)) return agents;
  for (const entry of list as Record<string, unknown>[]) {
    const sessionId = text((entry.agent_session as Record<string, unknown> | undefined)?.value);
    const paneId = text(entry.pane_id);
    if (!sessionId || !paneId) continue;
    const name = text(entry.name);
    const title = text(entry.terminal_title_stripped);
    const workspaceId = text(entry.workspace_id);
    agents.set(sessionId, {
      target,
      paneId,
      ...(workspaceId ? { workspaceId } : {}),
      status: isStatus(entry.agent_status) ? entry.agent_status : 'unknown',
      ...(name ? { name } : {}),
      ...(title ? { title } : {}),
    });
  }
  return agents;
}

export function createHerdrWatcher({ onAgents, watched, intervalMs = DEFAULT_INTERVAL_MS, run = runHerdr, log = () => {} }: HerdrWatcherOptions): HerdrWatcher {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  // Bumped by every start and stop, so a poll still in flight from an earlier run does not schedule another loop.
  let generation = 0;
  // herdr is not installed: stop for good rather than spawn a failing process every few seconds.
  let missing = false;
  // Per target, the last failure logged, so each new reason is logged once rather than every poll.
  const lastErrors = new Map<string, string>();

  const poll = async (from: number): Promise<void> => {
    const agents = new Map<string, HerdrAgent>();
    const targets = watched();
    const results = await Promise.allSettled(targets.map((target) => run([...targetArgs(target), 'agent', 'list'])));
    for (const [i, result] of results.entries()) {
      const target = targets[i]!;
      try {
        if (result.status === 'rejected') throw result.reason;
        for (const [id, agent] of parseAgentList(result.value, target)) agents.set(id, agent);
        lastErrors.delete(target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          missing = true;
          running = false;
          return;
        }
        // Usually that herdr server is not running: its agents drop out, the others stay.
        const message = error instanceof Error ? error.message : String(error);
        if (message !== lastErrors.get(target)) log(`herdr agent list on ${target} failed: ${message}`);
        lastErrors.set(target, message);
      }
    }
    if (from !== generation) return;
    onAgents(agents);
    if (running) timer = setTimeout(() => void poll(from), intervalMs);
  };

  return {
    start: () => {
      if (running || missing) return;
      running = true;
      void poll(++generation);
    },
    stop: () => {
      running = false;
      generation++;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

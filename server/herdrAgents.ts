import { execFile } from 'node:child_process';
import { HERDR_AGENT_STATUSES, type HerdrAgent, type HerdrAgentStatus } from '../src/domain/workspace.ts';

/**
 * Reads the agents running in herdr panes (https://herdr.dev) so the sidebar
 * can show which agent works on an investigation and whether it is busy.
 *
 * herdr's integrations report each agent's conversation id as
 * `agent_session.value`; for Claude Code that is the session id the
 * PreToolUse hook records as `actor.resume.sessionId`, which is the key.
 * Only `herdr agent list` is run: nothing is ever sent to an agent.
 */

export type AgentsListener = (agents: ReadonlyMap<string, HerdrAgent>) => void;

export interface HerdrWatcher {
  /** Polls until `stop()`. Calling it again while running does nothing. */
  start: () => void;
  stop: () => void;
}

/** Runs `herdr agent list` and resolves with its stdout. */
export type RunAgentList = () => Promise<string>;

export interface HerdrWatcherOptions {
  onAgents: AgentsListener;
  intervalMs?: number;
  run?: RunAgentList;
  log?: (message: string) => void;
}

const DEFAULT_INTERVAL_MS = 3000;
const TIMEOUT_MS = 5000;

const runHerdr: RunAgentList = () =>
  new Promise((resolve, reject) => {
    execFile('herdr', ['agent', 'list'], { timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
  });

const isStatus = (value: unknown): value is HerdrAgentStatus => HERDR_AGENT_STATUSES.includes(value as HerdrAgentStatus);
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/** Agents of a `herdr agent list` response keyed by conversation id; entries without one are skipped. */
export function parseAgentList(stdout: string): Map<string, HerdrAgent> {
  const agents = new Map<string, HerdrAgent>();
  const list = (JSON.parse(stdout) as { result?: { agents?: unknown } }).result?.agents;
  if (!Array.isArray(list)) return agents;
  for (const entry of list as Record<string, unknown>[]) {
    const sessionId = text((entry.agent_session as Record<string, unknown> | undefined)?.value);
    const paneId = text(entry.pane_id);
    if (!sessionId || !paneId) continue;
    const name = text(entry.name);
    const title = text(entry.terminal_title_stripped);
    agents.set(sessionId, {
      paneId,
      status: isStatus(entry.agent_status) ? entry.agent_status : 'unknown',
      ...(name ? { name } : {}),
      ...(title ? { title } : {}),
    });
  }
  return agents;
}

export function createHerdrWatcher({ onAgents, intervalMs = DEFAULT_INTERVAL_MS, run = runHerdr, log = () => {} }: HerdrWatcherOptions): HerdrWatcher {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  // Bumped by every start and stop, so a poll still in flight from an earlier run does not schedule another loop.
  let generation = 0;
  // herdr is not installed: stop for good rather than spawn a failing process every few seconds.
  let missing = false;
  let lastError = '';

  const poll = async (from: number): Promise<void> => {
    try {
      onAgents(parseAgentList(await run()));
      lastError = '';
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        missing = true;
        running = false;
        return;
      }
      // Usually the herdr server is not running. Log each new reason once, not every poll.
      const message = error instanceof Error ? error.message : String(error);
      if (message !== lastError) log(`herdr agent list failed: ${message}`);
      lastError = message;
      onAgents(new Map());
    }
    if (running && from === generation) timer = setTimeout(() => void poll(from), intervalMs);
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

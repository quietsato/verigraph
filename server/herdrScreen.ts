import { execFile } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Reads what a herdr agent's terminal shows, with `herdr agent read`, for the
 * screen panel. The terminal holds whatever the agent printed, files and
 * secrets included, so the route is behind a password the user sets with
 * `VERIGRAPH_AGENT_VIEW_PASSWORD`. The server may listen on the LAN, so wrong
 * passwords are limited per minute across all clients: a guesser can lock the
 * user out for a minute, but cannot try more than a few thousand a day.
 */

/** Runs `herdr agent read <pane>` and resolves with the terminal text. */
export type RunRead = (paneId: string) => Promise<string>;

export interface AgentScreenOptions {
  password: string;
  run?: RunRead;
  now?: () => number;
}

export type PasswordCheck = { ok: true } | { ok: false; retryAfterSec?: number };

export interface AgentScreen {
  /** Whether `presented` matches; refuses every try while too many wrong ones were sent this minute. */
  check: (presented: string | undefined) => PasswordCheck;
  read: RunRead;
}

const TIMEOUT_MS = 5000;
export const SCREEN_LINES = 200;
export const MAX_FAILURES_PER_WINDOW = 10;
export const FAILURE_WINDOW_MS = 60_000;

const runHerdr: RunRead = (paneId) =>
  new Promise((resolve, reject) => {
    execFile(
      'herdr',
      ['agent', 'read', paneId, '--source', 'recent-unwrapped', '--lines', String(SCREEN_LINES), '--format', 'text'],
      { timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
      // herdr prints its error as JSON on stdout.
      (error, stdout, stderr) => (error ? reject(new Error(stderr.trim() || stdout.trim() || error.message)) : resolve(stdout)),
    );
  });

const digest = (text: string): Buffer => createHash('sha256').update(text).digest();

export function createAgentScreen({ password, run = runHerdr, now = Date.now }: AgentScreenOptions): AgentScreen {
  const expected = digest(password);
  let failures: number[] = [];
  return {
    check: (presented) => {
      const at = now();
      failures = failures.filter((t) => at - t < FAILURE_WINDOW_MS);
      if (failures.length >= MAX_FAILURES_PER_WINDOW) {
        return { ok: false, retryAfterSec: Math.ceil((failures[0]! + FAILURE_WINDOW_MS - at) / 1000) };
      }
      // Equal-length digests, so the comparison takes the same time whatever was sent.
      if (presented !== undefined && timingSafeEqual(digest(presented), expected)) return { ok: true };
      // A missing header is the panel asking whether it needs one, not a guess.
      if (presented !== undefined) failures.push(at);
      return { ok: false };
    },
    read: run,
  };
}

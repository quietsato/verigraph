import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { runHerdr, targetArgs } from './herdrAgents.ts';

/**
 * Reads what a herdr agent's terminal shows, with `herdr agent read`, for the
 * screen panel. The terminal holds whatever the agent printed, files and
 * secrets included, so the route is behind a password the user sets with
 * `VERIGRAPH_AGENT_VIEW_PASSWORD`. The server may listen on the LAN, so wrong
 * passwords are limited per minute across all clients: a guesser can lock the
 * user out for a minute, but cannot try more than a few thousand a day.
 *
 * A right password buys a login token for LOGIN_TTL_MS, kept by the browser as
 * a cookie: its expiry signed with the password, so the server keeps no state,
 * a restart keeps every login, and a new password ends them all.
 */

/** Runs `herdr agent read <pane> --source <source>` on the herdr server `target` and resolves with the terminal text. */
export type RunRead = (target: string, paneId: string, source: ScreenSource) => Promise<string>;

/** `recent-unwrapped` keeps SCREEN_LINES of history; `visible` is only what fits on the screen now. */
export type ScreenSource = 'recent-unwrapped' | 'visible';

export interface ScreenRead {
  text: string;
  source: ScreenSource;
}

export interface AgentScreenOptions {
  password: string;
  run?: RunRead;
  now?: () => number;
}

export type PasswordCheck = { ok: true } | { ok: false; retryAfterSec?: number };

export interface AgentScreen {
  /** Whether `presented` matches; refuses every try while too many wrong ones were sent this minute. */
  check: (presented: string | undefined) => PasswordCheck;
  /** A token proving a login until LOGIN_TTL_MS from now. */
  issue: () => string;
  /** Whether `token` came from `issue` with this password and has not expired. */
  verify: (token: string | undefined) => boolean;
  /** Reads with history, or only the visible screen while herdr refuses history because the agent is working. */
  read: (target: string, paneId: string) => Promise<ScreenRead>;
}

export const SCREEN_LINES = 200;
export const MAX_FAILURES_PER_WINDOW = 10;
export const FAILURE_WINDOW_MS = 60_000;
export const LOGIN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const runRead: RunRead = (target, paneId, source) =>
  runHerdr([
    ...targetArgs(target),
    'agent',
    'read',
    paneId,
    '--source',
    source,
    ...(source === 'visible' ? [] : ['--lines', String(SCREEN_LINES)]),
    '--format',
    'text',
  ]);

/**
 * herdr can capture an alternate-screen app's history only by scrolling it,
 * so it refuses while the agent works, with code `agent_not_idle`.
 */
const isNotIdle = (error: unknown): boolean => error instanceof Error && error.message.includes('"agent_not_idle"');

async function readScreen(run: RunRead, target: string, paneId: string): Promise<ScreenRead> {
  try {
    return { text: await run(target, paneId, 'recent-unwrapped'), source: 'recent-unwrapped' };
  } catch (error) {
    if (!isNotIdle(error)) throw error;
    return { text: await run(target, paneId, 'visible'), source: 'visible' };
  }
}

const digest = (text: string): Buffer => createHash('sha256').update(text).digest();

export function createAgentScreen({ password, run = runRead, now = Date.now }: AgentScreenOptions): AgentScreen {
  const expected = digest(password);
  let failures: number[] = [];
  const sign = (expiresAt: string): Buffer => createHmac('sha256', password).update(`verigraph-agent-login:${expiresAt}`).digest();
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
    issue: () => {
      const expiresAt = String(now() + LOGIN_TTL_MS);
      return `${expiresAt}.${sign(expiresAt).toString('base64url')}`;
    },
    verify: (token) => {
      const [expiresAt = '', mac = ''] = token?.split('.') ?? [];
      if (!/^\d+$/.test(expiresAt) || Number(expiresAt) <= now()) return false;
      const presented = Buffer.from(mac, 'base64url');
      const expectedMac = sign(expiresAt);
      return presented.length === expectedMac.length && timingSafeEqual(presented, expectedMac);
    },
    read: (target, paneId) => readScreen(run, target, paneId),
  };
}

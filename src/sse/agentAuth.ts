import { postJson, sendJson } from './http.ts';
import { AGENT_LOGIN_API_PATH } from './protocol.ts';

/**
 * Logging in with the agent view password, which another machine needs to read an agent's screen, start one
 * or tell agents. The server keeps the login in an HttpOnly cookie for 30 days, so the page never holds the password.
 */
export const logIn = (password: string): Promise<unknown> => postJson(AGENT_LOGIN_API_PATH, { password });

export const logOut = (): Promise<unknown> => sendJson('DELETE', AGENT_LOGIN_API_PATH);

export type AgentAuthRefusal = { kind: 'password' } | { kind: 'locked'; retryAfterSec: number } | { kind: 'disabled' };

/** Why the server refused this page a request that needs a login, from a requestJson error; undefined for any other error. */
export function agentAuthRefusal(error: unknown): AgentAuthRefusal | undefined {
  const { code, retryAfterSec } = (error ?? {}) as { code?: string; retryAfterSec?: number };
  switch (code) {
    case 'PASSWORD_REQUIRED':
      return { kind: 'password' };
    case 'TOO_MANY_ATTEMPTS':
      return { kind: 'locked', retryAfterSec: retryAfterSec ?? 60 };
    case 'AGENT_SCREEN_DISABLED':
      return { kind: 'disabled' };
    default:
      return undefined;
  }
}

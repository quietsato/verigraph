/** The agent view password, which another machine sends to read an agent's screen, start one or tell agents. */

/** Kept for the tab's life only: closing the tab forgets it. */
const PASSWORD_KEY = 'verigraph.agentViewPassword';

export const storedPassword = (): string | undefined => sessionStorage.getItem(PASSWORD_KEY) ?? undefined;

/** Kept once the server accepted it. */
export const rememberPassword = (password: string | undefined): void => {
  if (password !== undefined) sessionStorage.setItem(PASSWORD_KEY, password);
};

/** Dropped once the server refused it, e.g. after it restarted with another. */
export const forgetPassword = (): void => sessionStorage.removeItem(PASSWORD_KEY);

export type AgentAuthRefusal = { kind: 'password' } | { kind: 'locked'; retryAfterSec: number } | { kind: 'disabled' };

/** Why the server refused this page a request that needs the password, from a requestJson error; undefined for any other error. */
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

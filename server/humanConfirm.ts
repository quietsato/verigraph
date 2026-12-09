import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { FAILURE_WINDOW_MS, MAX_FAILURES_PER_WINDOW, type PasswordCheck } from './herdrScreen.ts';

/**
 * Confirms that a change which loosens a control, such as turning on the PR
 * gate, comes from the user: they type a password only they know, and the
 * browser keeps a short-lived cookie in return.
 *
 * Agents run as the same OS user and can send any HTTP request, so a mark the
 * UI adds to its requests proves nothing. A password is something an agent
 * does not have. This is a wall against shortcuts, not against an attacker:
 * the file holding the hash sits where agents can write, so tampering is
 * possible, only never by accident.
 */

/** How long one confirmation lasts: long enough to adjust settings, short enough not to linger. */
export const CONFIRM_TTL_MS = 30 * 60 * 1000;
export const MIN_PASSWORD_LENGTH = 8;

interface Saved {
  salt: string;
  hash: string;
}

export interface HumanConfirmOptions {
  /** Where the salted hash is kept; absent keeps it in memory, for tests. */
  file?: string;
  now?: () => number;
}

export type SetPasswordResult = { ok: true } | { ok: false; reason: 'weak' | 'wrong'; retryAfterSec?: number };

export interface HumanConfirm {
  /** Whether the user has chosen a password yet. */
  isSet: () => boolean;
  /** Chooses the password, or replaces it when `current` matches the one in place. */
  setPassword: (next: string, current?: string) => SetPasswordResult;
  /** Whether `presented` is the password; refuses every try while too many wrong ones were sent this minute. */
  check: (presented: string | undefined) => PasswordCheck;
  /** A token proving a confirmation until CONFIRM_TTL_MS from now. */
  issue: () => string;
  /** Whether `token` came from `issue` under the current password and has not expired. */
  verify: (token: string | undefined) => boolean;
  /**
   * A mark over `text` that only this password yields, or undefined before one is chosen. Kept beside a
   * setting the user confirmed, it shows later whether the setting is still the one they confirmed.
   */
  seal: (text: string) => string | undefined;
}

const hashOf = (password: string, salt: string): Buffer => scryptSync(password, Buffer.from(salt, 'base64url'), 32);

export function createHumanConfirm({ file, now = Date.now }: HumanConfirmOptions = {}): HumanConfirm {
  let saved: Saved | undefined;
  if (file) {
    try {
      saved = JSON.parse(readFileSync(file, 'utf8')) as Saved;
    } catch {
      // No password chosen yet.
    }
  }
  let failures: number[] = [];
  const matches = (presented: string): boolean => saved !== undefined && timingSafeEqual(hashOf(presented, saved.salt), Buffer.from(saved.hash, 'base64url'));
  const check = (presented: string | undefined): PasswordCheck => {
    const at = now();
    failures = failures.filter((t) => at - t < FAILURE_WINDOW_MS);
    if (failures.length >= MAX_FAILURES_PER_WINDOW) return { ok: false, retryAfterSec: Math.ceil((failures[0]! + FAILURE_WINDOW_MS - at) / 1000) };
    if (presented !== undefined && matches(presented)) return { ok: true };
    if (presented !== undefined) failures.push(at);
    return { ok: false };
  };
  // Signed with the hash, so a new password ends every confirmation.
  const sign = (expiresAt: string): Buffer => createHmac('sha256', saved?.hash ?? '').update(`verigraph-human-confirm:${expiresAt}`).digest();
  return {
    isSet: () => saved !== undefined,
    setPassword: (next, current) => {
      if (saved) {
        const checked = check(current);
        if (!checked.ok) return { ok: false, reason: 'wrong', ...(checked.retryAfterSec !== undefined ? { retryAfterSec: checked.retryAfterSec } : {}) };
      }
      if (next.length < MIN_PASSWORD_LENGTH) return { ok: false, reason: 'weak' };
      const salt = randomBytes(16).toString('base64url');
      saved = { salt, hash: hashOf(next, salt).toString('base64url') };
      if (file) writeFileSync(file, `${JSON.stringify(saved)}\n`, { mode: 0o600 });
      return { ok: true };
    },
    check,
    issue: () => {
      const expiresAt = String(now() + CONFIRM_TTL_MS);
      return `${expiresAt}.${sign(expiresAt).toString('base64url')}`;
    },
    seal: (text) => (saved ? createHmac('sha256', saved.hash).update(`verigraph-seal:${text}`).digest('base64url') : undefined),
    verify: (token) => {
      if (!saved) return false;
      const [expiresAt = '', mac = ''] = token?.split('.') ?? [];
      if (!/^\d+$/.test(expiresAt) || Number(expiresAt) <= now()) return false;
      const presented = Buffer.from(mac, 'base64url');
      const expected = sign(expiresAt);
      return presented.length === expected.length && timingSafeEqual(presented, expected);
    },
  };
}

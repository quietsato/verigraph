import type { UsageWindow } from '../sse/protocol.ts';

export const FIVE_HOURS_MS = 5 * 3_600_000;
export const SEVEN_DAYS_MS = 7 * 86_400_000;
/** Values older than this are shown as stale: no Claude Code session has run since. */
export const STALE_AFTER_MS = 10 * 60_000;

/**
 * When the window reaches 100% if use goes on at its average rate since the
 * window opened, or null when it lasts until the reset. `at` is when
 * `usedPercentage` was measured.
 */
export function projectFullAt(window: UsageWindow, lengthMs: number, at: number): number | null {
  const start = window.resetsAt - lengthMs;
  const elapsed = at - start;
  if (window.usedPercentage <= 0 || elapsed <= 0) return null;
  const fullAt = start + (elapsed * 100) / window.usedPercentage;
  return fullAt < window.resetsAt ? fullAt : null;
}

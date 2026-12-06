import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { UsageInfo, UsageWindow } from '../src/sse/protocol.ts';

/**
 * The usage limits Claude Code's status line writes, one file per session,
 * into `dir`. The directory exists only while the user has the display on:
 * the status line script writes there only when it finds the directory, so
 * turning the display off stops the writing too. Only numbers are written,
 * never conversation content.
 */
export function usageEnabled(dir: string): boolean {
  return existsSync(dir);
}

export function setUsageEnabled(dir: string, enabled: boolean): void {
  if (enabled) mkdirSync(dir, { recursive: true });
  else rmSync(dir, { recursive: true, force: true });
}

/** The newest session file that carries usage limits; a session on an API key or before its first answer has none. */
export function readUsageLimits(dir: string): Pick<UsageInfo, 'at' | 'fiveHour' | 'sevenDay'> {
  let files: { file: string; mtime: number }[];
  try {
    files = readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        const file = path.join(dir, name);
        return { file, mtime: statSync(file).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch {
    return {};
  }
  for (const { file } of files) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as { at?: unknown; rate_limits?: Record<string, unknown> | null };
      const fiveHour = toWindow(raw.rate_limits?.five_hour);
      const sevenDay = toWindow(raw.rate_limits?.seven_day);
      if (typeof raw.at !== 'number' || (!fiveHour && !sevenDay)) continue;
      return { at: raw.at * 1000, ...(fiveHour ? { fiveHour } : {}), ...(sevenDay ? { sevenDay } : {}) };
    } catch {
      // A file the status line is still writing; an older one will do.
    }
  }
  return {};
}

function toWindow(value: unknown): UsageWindow | undefined {
  const w = value as { used_percentage?: unknown; resets_at?: unknown } | null | undefined;
  if (typeof w?.used_percentage !== 'number' || typeof w.resets_at !== 'number') return undefined;
  return { usedPercentage: w.used_percentage, resetsAt: w.resets_at * 1000 };
}

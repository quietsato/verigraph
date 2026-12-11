import { parsePs, summarize, type PsRow } from '../scripts/processUsage.mjs';
import { runCommand } from './runCommand.ts';
import type { LeftoverTree } from '../src/domain/workspace.ts';

const INTERVAL_MS = 60_000;

// Only this user's processes: another user's are not ours to notice.
const readPs = (): Promise<string> =>
  runCommand('ps', ['-x', '-U', String(process.getuid?.() ?? ''), '-o', 'pid=,ppid=,rss=,%cpu=,args='], { timeoutMs: 10_000, maxBuffer: 16 * 1024 * 1024 });

/**
 * The program, the paths and the plain words such as `start` from a command line: the snapshot reaches other
 * machines, and options, their values, URLs and other words can carry tokens.
 */
export const commandOf = (args: string): string =>
  args
    .split(/\s+/)
    .filter((w, i, words) => i === 0 || (!words[i - 1]!.startsWith('-') && (w.includes('/') ? !/^-|[=@]|:\/\//.test(w) : /^[a-z][a-z-]{0,19}$/.test(w))))
    .join(' ');

/**
 * Trees whose parent exited and that still hold Verigraph, vite or vitest, minus the tree this server runs in:
 * a server started with nohup or launchd has no parent either, and would always list itself.
 */
export function leftoversOf(rows: PsRow[], selfPid: number): LeftoverTree[] {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const mine = new Set<number>();
  for (let p = byPid.get(selfPid); p && !mine.has(p.pid); p = byPid.get(p.ppid)) mine.add(p.pid);
  return summarize(rows)
    .leftBehind.filter((t) => !mine.has(t.pid))
    .map(({ pid, args, count, rssKb }) => ({ pid, args: commandOf(args), count, rssKb }));
}

export interface LeftoverWatcher {
  start: () => void;
  stop: () => void;
}

/** Reads `ps` once a minute while started; never stops a process. */
export function createLeftoverWatcher({
  onTrees,
  intervalMs = INTERVAL_MS,
  read = readPs,
  selfPid = process.pid,
  log = () => {},
}: {
  onTrees: (trees: LeftoverTree[]) => void;
  intervalMs?: number;
  read?: () => Promise<string>;
  selfPid?: number;
  log?: (message: string) => void;
}): LeftoverWatcher {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  // Bumped by every start and stop, so a read still in flight from an earlier run does not schedule another loop.
  let generation = 0;
  // A browser that reconnects again and again would otherwise run `ps` on every connect.
  let lastRead = -Infinity;
  const poll = async (from: number): Promise<void> => {
    lastRead = Date.now();
    try {
      const trees = leftoversOf(parsePs(await read()), selfPid);
      if (from === generation) onTrees(trees);
    } catch (error) {
      log(`ps failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (from === generation) timer = setTimeout(() => void poll(from), intervalMs);
  };
  return {
    start: () => {
      if (running) return;
      running = true;
      const from = ++generation;
      timer = setTimeout(() => void poll(from), Math.max(0, lastRead + intervalMs - Date.now()));
    },
    stop: () => {
      running = false;
      generation++;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

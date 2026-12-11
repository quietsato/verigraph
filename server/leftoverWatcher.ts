import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';
import { kindOf, parsePs, summarize, type PsRow, type Summary } from '../scripts/processUsage.mjs';
import { runCommand } from './runCommand.ts';
import type { LeftoverTree } from '../src/domain/workspace.ts';

const INTERVAL_MS = 60_000;

// Only this user's processes: another user's are not ours to notice.
const readPs = (): Promise<string> =>
  runCommand('ps', ['-x', '-U', String(process.getuid?.() ?? ''), '-o', 'pid=,ppid=,rss=,%cpu=,args='], { timeoutMs: 10_000, maxBuffer: 16 * 1024 * 1024 });

/** stdout even when the command exits non-zero: lsof does so when one of the processes is gone or not readable. */
const stdoutOf = (bin: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> =>
  new Promise((resolve) => execFile(bin, args, { timeout: 10_000, maxBuffer: 4 * 1024 * 1024, ...(env ? { env } : {}) }, (_, stdout) => resolve(stdout ?? '')));

/**
 * Start time and working directory of each process, from one `ps` and one `lsof`. `ps` runs in the C locale, as it
 * writes the start time in the user's language otherwise; without PATH it still finds `ps` in /bin.
 */
export type Describe = (pids: number[]) => Promise<Map<number, { startedAt?: number; cwd?: string }>>;

const describeProcesses: Describe = async (pids) => {
  const out = new Map<number, { startedAt?: number; cwd?: string }>();
  if (pids.length === 0) return out;
  const list = pids.join(',');
  const [ps, lsof] = await Promise.all([stdoutOf('ps', ['-o', 'pid=,lstart=', '-p', list], { LC_ALL: 'C' }), stdoutOf('lsof', ['-a', '-d', 'cwd', '-Fpn', '-p', list])]);
  for (const line of ps.split('\n')) {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    const at = m ? Date.parse(m[2]!) : NaN;
    if (m && !Number.isNaN(at)) out.set(+m[1]!, { startedAt: at });
  }
  let pid = 0;
  for (const line of lsof.split('\n')) {
    if (line.startsWith('p')) pid = +line.slice(1);
    else if (line.startsWith('n') && pid) out.set(pid, { ...out.get(pid), cwd: line.slice(1) });
  }
  return out;
};

/** Whether `path` exists; a directory that cannot be read, or sits on an unmounted volume, still counts as existing. */
const exists = (path: string): boolean => {
  try {
    statSync(path);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
};

/** A working directory moved to the Trash or removed: what is left of a deleted worktree. */
export const isDeletedDir = (cwd: string, existsAt: (path: string) => boolean = exists): boolean => cwd.includes(`${sep}.Trash${sep}`) || !existsAt(cwd);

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
export function leftoversOf(rows: PsRow[], selfPid: number, summary: Summary = summarize(rows)): LeftoverTree[] {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const mine = new Set<number>();
  for (let p = byPid.get(selfPid); p && !mine.has(p.pid); p = byPid.get(p.ppid)) mine.add(p.pid);
  return summary.leftBehind.filter((t) => !mine.has(t.pid))
    .map(({ pid, args, count, rssKb }) => ({ pid, args: commandOf(args), count, rssKb }));
}

/** Adds each tree's start time, the name of its working directory and whether that directory was deleted. */
export async function describeTrees(trees: LeftoverTree[], describe: Describe, exists?: (path: string) => boolean): Promise<LeftoverTree[]> {
  const info = await describe(trees.map((t) => t.pid));
  return trees.map((t) => {
    const { startedAt, cwd } = info.get(t.pid) ?? {};
    return { ...t, ...(startedAt ? { startedAt } : {}), ...(cwd ? { dir: basename(cwd), deleted: isDeletedDir(cwd, exists) } : {}) };
  });
}

const KEEP = new Set(['claude', 'antigravity', 'herdr']);

/**
 * Every process in the tree under `root`, children first so a parent does not restart one it supervises. Null when
 * the tree holds an agent or herdr, as a tmux server or an editor would: those are not counted in the list, and
 * stopping the root would end them too.
 */
export function treePids(rows: PsRow[], root: number): number[] | null {
  const children = new Map<number, PsRow[]>();
  for (const r of rows) children.set(r.ppid, [...(children.get(r.ppid) ?? []), r]);
  const out: number[] = [];
  let kept = false;
  const walk = (pid: number, depth: number): void => {
    if (depth > 64) return;
    for (const c of children.get(pid) ?? []) {
      if (KEEP.has(kindOf(c.args))) kept = true;
      else walk(c.pid, depth + 1);
    }
    out.push(pid);
  };
  walk(root, 0);
  return kept ? null : out;
}

const sigterm = (pid: number): void => void process.kill(pid, 'SIGTERM');

/** Sends SIGTERM to each tree under `roots`, skipping one that holds an agent, herdr or this server. Returns how many it signalled. */
function signalTrees(rows: PsRow[], roots: number[], selfPid: number, signal: (pid: number) => void, log: (message: string) => void): number {
  let stopped = 0;
  for (const root of roots) {
    const pids = treePids(rows, root);
    if (!pids || pids.includes(selfPid)) continue;
    for (const pid of pids) {
      try {
        signal(pid);
      } catch (error) {
        log(`kill ${pid} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    stopped++;
  }
  return stopped;
}

/** Stops the leftover trees whose working directory is `dir` or lies inside it, as `kill` would. Returns how many. */
export async function stopLeftoversIn(
  dir: string,
  { read = readPs, describe = describeProcesses, signal = sigterm, selfPid = process.pid, log = () => {} }: { read?: () => Promise<string>; describe?: Describe; signal?: (pid: number) => void; selfPid?: number; log?: (message: string) => void } = {},
): Promise<number> {
  const root = resolve(dir);
  const rows = parsePs(await read());
  const roots = leftoversOf(rows, selfPid).map((t) => t.pid);
  const info = await describe(roots);
  const inside = roots.filter((pid) => {
    const cwd = info.get(pid)?.cwd;
    return cwd !== undefined && (cwd === root || cwd.startsWith(root + sep));
  });
  return signalTrees(rows, inside, selfPid, signal, log);
}

export interface LeftoverWatcher {
  start: () => void;
  stop: () => void;
  /**
   * Sends SIGTERM to every process of the trees named by root PID and start time, after reading `ps` again: a tree
   * whose root ended, whose PID now belongs to another process, or that holds an agent, herdr or this server is
   * skipped. Returns how many trees it sent the signal to.
   */
  kill: (targets: readonly { pid: number; startedAt: number }[]) => Promise<number>;
}

/** Reads `ps` once a minute while started; stops a process only when `kill` is called. */
export function createLeftoverWatcher({
  onTrees,
  intervalMs = INTERVAL_MS,
  read = readPs,
  describe = describeProcesses,
  signal = sigterm,
  selfPid = process.pid,
  log = () => {},
}: {
  /** `usage` is what the same read found per agent and per kind. */
  onTrees: (trees: LeftoverTree[], usage: Pick<Summary, 'agents' | 'kinds'>) => void;
  intervalMs?: number;
  read?: () => Promise<string>;
  describe?: Describe;
  signal?: (pid: number) => void;
  selfPid?: number;
  log?: (message: string) => void;
}): LeftoverWatcher {
  const readTrees = async (): Promise<{ rows: PsRow[]; trees: LeftoverTree[]; summary: Summary }> => {
    const rows = parsePs(await read());
    const summary = summarize(rows);
    return { rows, trees: await describeTrees(leftoversOf(rows, selfPid, summary), describe), summary };
  };
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  // Bumped by every start and stop, so a read still in flight from an earlier run does not schedule another loop.
  let generation = 0;
  // A browser that reconnects again and again would otherwise run `ps` on every connect.
  let lastRead = -Infinity;
  const poll = async (from: number): Promise<void> => {
    lastRead = Date.now();
    try {
      const { trees, summary } = await readTrees();
      if (from === generation) onTrees(trees, summary);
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
    kill: async (targets) => {
      const { rows, trees } = await readTrees();
      const roots = trees.filter((tree) => tree.startedAt && targets.some((t) => t.pid === tree.pid && t.startedAt === tree.startedAt)).map((t) => t.pid);
      const stopped = signalTrees(rows, roots, selfPid, signal, log);
      if (running) {
        // Shows the result soon instead of at the next minute; a new generation drops a read still in flight.
        const from = ++generation;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void poll(from), 1000);
      }
      return stopped;
    },
  };
}

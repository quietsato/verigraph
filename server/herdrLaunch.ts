import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute } from 'node:path';
import { runHerdr, targetArgs, type RunHerdr } from './herdrAgents.ts';

/**
 * Starts a new Claude Code in a herdr pane to take charge of an investigation:
 * optionally in a fresh git worktree, with `VERIGRAPH_PROJECT` set so the
 * SessionStart hook brings the presets, and with a conversation id chosen
 * here so the server can save it as the assignee before herdr lists it.
 *
 * The first prompt is fixed and carries only ids the registry validated, as
 * with the poke: the agent reads the objectives itself through its Verigraph
 * tools, so nothing anyone wrote into the graph is typed into the terminal.
 */

export interface LaunchInput {
  projectId: string;
  investigationId: string;
  /** A `HerdrTarget` id sending is turned on for. */
  target: string;
  /** Absolute path of the repository, on the machine of `target`. */
  cwd: string;
  /** Branch of a new worktree from origin/main; absent starts in `cwd` itself. */
  branch?: string;
  /** Live agent names on `target`, which the new one must not repeat. */
  takenNames: readonly string[];
}

export interface LaunchResult {
  conversationId: string;
  name: string;
  paneId: string;
  /** herdr saw the agent wait in a dialog, such as trusting the folder, before it was ready. */
  blocked: boolean;
}

export type LaunchAgent = (input: LaunchInput) => Promise<LaunchResult>;

/** Runs `git` with `args` and resolves with its trimmed stdout. */
export type RunGit = (args: string[]) => Promise<string>;

// Starting waits for the agent to be ready, which herdr caps at 30 seconds by default.
const START_TIMEOUT_MS = 45_000;
const GIT_TIMEOUT_MS = 30_000;

const runGit: RunGit = (args) =>
  new Promise((resolve, reject) => {
    execFile('git', args, { timeout: GIT_TIMEOUT_MS }, (error, stdout, stderr) =>
      error ? reject(new Error(stderr.trim() || error.message)) : resolve(stdout.trim()),
    );
  });

/** A git branch name the user may type; a leading `-` would read as an option. */
export const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;

export const launchText = (projectId: string, investigationId: string): string =>
  `You are in charge of the Verigraph investigation ${projectId}/${investigationId}. ` +
  `Pass projectId '${projectId}' and investigationId '${investigationId}' to every Verigraph tool. ` +
  'Start with verigraph_get_graph, read the objectives with verigraph_get_nodes, and work toward them, recording what you find in the graph.';

/** A herdr agent name, `[a-z][a-z0-9_-]{0,31}`, from the investigation id and unlike any in `taken`. */
export function agentName(investigationId: string, taken: readonly string[]): string {
  const base = /^[a-z]/.test(investigationId) ? investigationId.slice(0, 28) : `vg-${investigationId}`.slice(0, 28);
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}-${n}`;
    if (!taken.includes(name)) return name;
  }
}

const rootPane = (stdout: string): string => {
  const paneId = (JSON.parse(stdout) as { result?: { root_pane?: { pane_id?: unknown } } }).result?.root_pane?.pane_id;
  if (typeof paneId !== 'string' || !paneId) throw new Error('herdr returned no pane for the new agent');
  return paneId;
};

export function createLaunchAgent({ run = runHerdr, git = runGit, log = () => {} }: { run?: RunHerdr; git?: RunGit; log?: (message: string) => void } = {}): LaunchAgent {
  return async ({ projectId, investigationId, target, cwd, branch, takenNames }) => {
    if (!isAbsolute(cwd) || /[\n\r]/.test(cwd)) throw new Error('The directory must be an absolute path');
    if (branch !== undefined && !BRANCH_PATTERN.test(branch)) throw new Error(`Not a branch name: ${branch}`);
    const on = targetArgs(target);
    const name = agentName(investigationId, takenNames);
    let paneId: string;
    if (branch !== undefined) {
      // ponytail: fetches only for a local session; on an SSH machine the worktree starts from its last fetch.
      if (target.startsWith('session:')) await git(['-C', cwd, 'fetch', 'origin']).catch((error: Error) => log(`git fetch in ${cwd} failed: ${error.message}`));
      paneId = rootPane(
        await run([...on, 'worktree', 'create', '--cwd', cwd, '--branch', branch, '--base', 'origin/main', '--label', name, '--no-focus'], START_TIMEOUT_MS),
      );
      // The pane's shell is what claude inherits; the project id is validated, so it needs no quoting.
      await run([...on, 'pane', 'run', paneId, `export VERIGRAPH_PROJECT=${projectId}`]);
    } else {
      paneId = rootPane(
        await run([...on, 'tab', 'create', '--cwd', cwd, '--label', name, '--env', `VERIGRAPH_PROJECT=${projectId}`, '--no-focus'], START_TIMEOUT_MS),
      );
    }
    const conversationId = randomUUID();
    let blocked = false;
    try {
      // The prompt goes in as claude's argument, so it still runs once a startup dialog is answered.
      await run(
        [...on, 'agent', 'start', name, '--kind', 'claude', '--pane', paneId, '--', '--session-id', conversationId, launchText(projectId, investigationId)],
        START_TIMEOUT_MS,
      );
    } catch (error) {
      if (!/agent_not_ready/.test(error instanceof Error ? error.message : String(error))) throw error;
      blocked = true;
    }
    return { conversationId, name, paneId, blocked };
  };
}

/**
 * The repository behind `cwd`, which may be one of its worktrees, for
 * guessing where a project's agents work. `cwd` itself when git cannot tell.
 */
export async function repositoryOf(cwd: string, git: RunGit = runGit): Promise<string> {
  try {
    return dirname(await git(['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir']));
  } catch {
    return cwd;
  }
}

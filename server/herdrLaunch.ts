import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute } from 'node:path';
import { runHerdr, targetArgs, type RunHerdr } from './herdrAgents.ts';
import { runCommand } from './runCommand.ts';
import type { LaunchChoice } from '../src/sse/protocol.ts';
import { errorMessage } from './errorMessage.ts';

/**
 * Starts a new Claude Code in a herdr pane to take charge of an investigation:
 * optionally in a fresh git worktree that herdr names and branches from the
 * repository's HEAD, with `VERIGRAPH_PROJECT` and `VERIGRAPH_INVESTIGATION`
 * set so the SessionStart hook brings the presets and the user's instructions, and with a conversation id chosen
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
  /** Start in a new worktree; false starts in `cwd` itself. */
  worktree: boolean;
  /** Live agent names on `target`, which the new one must not repeat. */
  takenNames: readonly string[];
  /** claude's `--model`, or `antigravity` to start agy on its default model; absent keeps claude's default. */
  model?: LaunchChoice;
  /** A Claude Code session to resume in `cwd` rather than starting a new one; no worktree is made. */
  resume?: string;
}

export interface LaunchResult {
  /** Absent for agy, whose conversation id herdr reports only once it has taken up the prompt. */
  conversationId?: string;
  name: string;
  paneId: string;
  /** herdr saw the agent wait in a dialog, such as trusting the folder, before it was ready. */
  blocked: boolean;
}

export type LaunchAgent = (input: LaunchInput) => Promise<LaunchResult>;

/** Runs `git` with `args` and resolves with its trimmed stdout. */
export type RunGit = (args: string[]) => Promise<string>;

// Creating a worktree runs git, which can take a while on a large repository.
export const START_TIMEOUT_MS = 45_000;
// herdr's shortest wait for an agent to be ready. Given its first prompt, claude starts
// working at once and is never ready for input, so herdr always waits this long.
const READY_TIMEOUT_MS = 5000;
const GIT_TIMEOUT_MS = 30_000;
const PANE_BUSY_WAIT_MS = 10_000;
const PANE_BUSY_RETRY_MS = 250;

// Run in the new worktree's shell, so it works on another machine too. A file already there is left alone.
export const REMOTE_CONTROL_OFF =
  "[ -e .claude/settings.local.json ] || { mkdir -p .claude && echo '{\"remoteControlAtStartup\":false}' > .claude/settings.local.json; }";

const runGit: RunGit = async (args) => (await runCommand('git', args, { timeoutMs: GIT_TIMEOUT_MS })).trim();

export const launchText = (projectId: string, investigationId: string): string =>
  `You are in charge of the Verigraph investigation ${projectId}/${investigationId}. ` +
  `Pass projectId '${projectId}' and investigationId '${investigationId}' to every Verigraph tool. ` +
  'Start with verigraph_get_graph. Before planning, read its humanInstructions, memos and awaitingAgentNodes: they hold what the user asked for and what they allow or forbid. ' +
  'Then read the objectives with verigraph_get_nodes and work toward them within those limits, recording what you find in the graph.';

/** A herdr agent name, `[a-z][a-z0-9_-]{0,31}`, from the investigation id and unlike any in `taken`. */
export function agentName(investigationId: string, taken: readonly string[]): string {
  const base = /^[a-z]/.test(investigationId) ? investigationId.slice(0, 28) : `vg-${investigationId}`.slice(0, 28);
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}-${n}`;
    if (!taken.includes(name)) return name;
  }
}

export const rootPane = (stdout: string): string => {
  const paneId = (JSON.parse(stdout) as { result?: { root_pane?: { pane_id?: unknown } } }).result?.root_pane?.pane_id;
  if (typeof paneId !== 'string' || !paneId) throw new Error('herdr returned no pane for the new agent');
  return paneId;
};

/**
 * Runs claude, or the agent of `kind`, with `args` in `paneId` as the agent `name`, and resolves with
 * whether herdr saw it wait in a dialog before it was ready.
 */
export async function startClaude(run: RunHerdr, on: string[], name: string, paneId: string, args: string[], kind = 'claude'): Promise<boolean> {
  for (let waited = 0; ; waited += PANE_BUSY_RETRY_MS) {
    try {
      // The prompt goes in as the agent's argument, so it still runs once a startup dialog is answered.
      await run(
        [...on, 'agent', 'start', name, '--kind', kind, '--pane', paneId, '--timeout', String(READY_TIMEOUT_MS), '--', ...args],
        READY_TIMEOUT_MS + 10_000,
      );
    } catch (error) {
      const message = errorMessage(error);
      // A timeout means claude runs and has taken up the prompt.
      if (/"code":"agent_not_ready"/.test(message)) return true;
      // `pane run` returns before the shell is back at its prompt, so a new pane can still be busy with it.
      if (/"code":"agent_pane_busy"/.test(message) && waited < PANE_BUSY_WAIT_MS) {
        await new Promise((resolve) => setTimeout(resolve, PANE_BUSY_RETRY_MS));
        continue;
      }
      if (!/"code":"timeout"/.test(message)) throw error;
    }
    return false;
  }
}

export function createLaunchAgent({ run = runHerdr }: { run?: RunHerdr } = {}): LaunchAgent {
  return async ({ projectId, investigationId, target, cwd, worktree, takenNames, model, resume }) => {
    if (!isAbsolute(cwd) || /[\n\r]/.test(cwd)) throw new Error('The directory must be an absolute path');
    const on = targetArgs(target);
    const name = agentName(investigationId, takenNames);
    let paneId: string;
    if (worktree && !resume) {
      paneId = rootPane(await run([...on, 'worktree', 'create', '--cwd', cwd, '--label', name, '--no-focus'], START_TIMEOUT_MS));
      // The pane's shell is what claude inherits; the ids are validated, so they need no quoting.
      // The setting keeps the child out of Remote Control even when the user turns it on for every session,
      // and, unlike a flag, survives herdr restarting claude with only `--resume`.
      await run([...on, 'pane', 'run', paneId, `export VERIGRAPH_PROJECT=${projectId} VERIGRAPH_INVESTIGATION=${investigationId}; ${REMOTE_CONTROL_OFF}`]);
    } else {
      paneId = rootPane(
        await run([...on, 'tab', 'create', '--cwd', cwd, '--label', name, '--env', `VERIGRAPH_PROJECT=${projectId}`, '--env', `VERIGRAPH_INVESTIGATION=${investigationId}`, '--no-focus'], START_TIMEOUT_MS),
      );
    }
    if (model === 'antigravity' && !resume) {
      // agy asks before every tool call it has no allow rule for, which stalls an agent nobody watches.
      const blocked = await startClaude(run, on, name, paneId, ['--dangerously-skip-permissions', '-i', launchText(projectId, investigationId)], 'agy');
      return { name, paneId, blocked };
    }
    // A resumed session keeps its id, so it stays the one the graph already knows.
    const conversationId = resume ?? randomUUID();
    const blocked = await startClaude(run, on, name, paneId, [
      ...(model && model !== 'antigravity' ? ['--model', model] : []), resume ? '--resume' : '--session-id', conversationId, launchText(projectId, investigationId),
    ]);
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

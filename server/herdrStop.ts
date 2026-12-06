import { isArchived, RESUME_SESSION_ID_PATTERN, type HerdrAgent, type PokeResult, type TerminatedAgent } from '../src/domain/workspace.ts';
import { runHerdr, targetArgs, type RunHerdr } from './herdrAgents.ts';
import { agentName, rootPane, START_TIMEOUT_MS, startClaude } from './herdrLaunch.ts';
import { pokeText } from './herdrPoke.ts';
import type { StopAllCandidate, StopAllRequest } from '../src/sse/protocol.ts';
import type { WorkspaceRegistry } from './workspaceRegistry.ts';

/**
 * Emergency stop of an investigation's herdr agents. Stopping presses Esc in
 * every pane whose agent has the turn or is in charge, which ends claude's
 * turn but keeps the session, and marks the investigation so that nothing the
 * server sends on its own wakes them. Terminating also closes the assignee's
 * pane, only when it runs in a herdr worktree other than the server's own:
 * the checkout and the conversation stay, so resuming opens the worktree
 * again and runs `claude --resume` there. A pane in a repository's main
 * checkout, where the Verigraph server and the session that delegates the
 * work run, is never closed.
 */

export interface HerdrStopperOptions {
  registry: WorkspaceRegistry;
  run?: RunHerdr;
  /** The herdr workspace this server runs in, `HERDR_WORKSPACE_ID`; never closed. */
  ownWorkspace?: string;
  now?: () => string;
}

export interface HerdrStopper {
  stop: (projectId: string, investigationId: string) => Promise<PokeResult>;
  terminate: (projectId: string, investigationId: string) => Promise<PokeResult>;
  /** Clears the stop; a terminated assignee is started again. Returns whether it was. */
  resume: (projectId: string, investigationId: string) => Promise<{ restarted: boolean }>;
  /** What stopping everything would stop, for the user to confirm. */
  preview: () => Promise<StopAllCandidate[]>;
  stopAll: (request: StopAllRequest) => Promise<PokeResult>;
}

export const resumeText = (projectId: string, investigationId: string): string =>
  `The user resumed you after an emergency stop. ${pokeText(projectId, investigationId)}`;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createHerdrStopper({ registry, run = runHerdr, ownWorkspace, now = () => new Date().toISOString() }: HerdrStopperOptions): HerdrStopper {
  const involved = (projectId: string, investigationId: string): HerdrAgent[] => {
    const agents = [registry.assigneeAgent(projectId, investigationId), ...registry.agentTurns(projectId, investigationId).map((t) => t.agent)];
    const byPane = new Map<string, HerdrAgent>();
    // Agents on a herdr server without sending are not ours to type into.
    for (const agent of agents) if (agent?.send) byPane.set(`${agent.target} ${agent.paneId}`, agent);
    return [...byPane.values()];
  };

  const stop = async (projectId: string, investigationId: string): Promise<PokeResult> => {
    // Marked first, so a poll during the key presses sends nothing.
    registry.setStopped(projectId, investigationId, { at: now() });
    const result: PokeResult = { sent: [], skipped: [] };
    for (const agent of involved(projectId, investigationId)) {
      try {
        await run([...targetArgs(agent.target), 'agent', 'send-keys', agent.paneId, 'esc']);
        result.sent.push(agent.paneId);
      } catch (error) {
        result.skipped.push({ paneId: agent.paneId, reason: message(error) });
      }
    }
    return result;
  };

  /** Where the agent's pane runs, when it is a herdr worktree this server may close; otherwise why not. */
  const worktreeOf = async (agent: HerdrAgent): Promise<{ cwd: string; repoRoot: string } | string> => {
    const on = targetArgs(agent.target);
    const pane = JSON.parse(await run([...on, 'pane', 'get', agent.paneId])) as { result?: { pane?: { workspace_id?: unknown } } };
    const workspaceId = pane.result?.pane?.workspace_id;
    if (typeof workspaceId !== 'string') return 'herdr returned no workspace for the pane';
    if (workspaceId === ownWorkspace) return 'it runs in the workspace of the Verigraph server';
    const workspace = JSON.parse(await run([...on, 'workspace', 'get', workspaceId])) as {
      result?: { workspace?: { worktree?: { is_linked_worktree?: unknown; checkout_path?: unknown; repo_root?: unknown } } };
    };
    const tree = workspace.result?.workspace?.worktree;
    if (tree?.is_linked_worktree !== true || typeof tree.checkout_path !== 'string' || typeof tree.repo_root !== 'string') {
      return 'it does not run in a git worktree';
    }
    return { cwd: tree.checkout_path, repoRoot: tree.repo_root };
  };

  return {
    stop,
    preview: async () => {
      const candidates: StopAllCandidate[] = [];
      for (const project of registry.listProjects().projects) {
        for (const investigation of project.investigations) {
          if (isArchived(project, investigation) || investigation.stopped) continue;
          const agents = involved(project.id, investigation.id);
          if (agents.length === 0) continue;
          let outside = false;
          for (const agent of agents) {
            // One herdr could not place is kept out too: stopping the session that delegates the work is worse than missing a child.
            outside ||= await worktreeOf(agent).then((tree) => typeof tree === 'string', () => true);
          }
          candidates.push({
            projectId: project.id,
            investigationId: investigation.id,
            agents: agents.map((a) => a.name ?? a.paneId),
            ...(outside ? { outsideWorktree: true as const } : {}),
          });
        }
      }
      return candidates;
    },
    stopAll: async ({ investigations }) => {
      const result: PokeResult = { sent: [], skipped: [] };
      for (const { projectId, investigationId } of investigations) {
        const one = await stop(projectId, investigationId);
        result.sent.push(...one.sent);
        result.skipped.push(...one.skipped);
      }
      return result;
    },
    terminate: async (projectId, investigationId) => {
      const result = await stop(projectId, investigationId);
      const conversationId = registry.getInvestigation(projectId, investigationId)?.meta.assignee?.conversationId;
      const agent = registry.assigneeAgent(projectId, investigationId);
      if (!conversationId || !agent?.send) return result;
      try {
        const tree = await worktreeOf(agent);
        if (typeof tree === 'string') {
          result.skipped.push({ paneId: agent.paneId, reason: `Not ended: ${tree}` });
          return result;
        }
        await run([...targetArgs(agent.target), 'pane', 'close', agent.paneId]);
        const terminated: TerminatedAgent = { conversationId, target: agent.target, ...tree };
        registry.setStopped(projectId, investigationId, { at: now(), terminated });
      } catch (error) {
        result.skipped.push({ paneId: agent.paneId, reason: message(error) });
      }
      return result;
    },
    resume: async (projectId, investigationId) => {
      const terminated = registry.getInvestigation(projectId, investigationId)?.meta.stopped?.terminated;
      if (terminated) await restart(projectId, investigationId, terminated);
      registry.setStopped(projectId, investigationId, undefined);
      return { restarted: terminated !== undefined };
    },
  };

  async function restart(projectId: string, investigationId: string, { conversationId, target, cwd, repoRoot }: TerminatedAgent): Promise<void> {
    // herdr reported the id; it goes to claude as an argument, so it must not read as an option.
    if (!RESUME_SESSION_ID_PATTERN.test(conversationId)) throw new Error('The conversation id cannot be resumed');
    const on = targetArgs(target);
    const name = agentName(investigationId, registry.herdrAgentNames(target));
    const opened = JSON.parse(await run([...on, 'worktree', 'open', '--cwd', repoRoot, '--path', cwd, '--label', name, '--no-focus'], START_TIMEOUT_MS)) as {
      result?: { already_open?: unknown; workspace?: { workspace_id?: unknown } };
    };
    // An open workspace answers with its existing pane, which may run something else: the agent gets a tab of its own.
    const workspaceId = opened.result?.workspace?.workspace_id;
    const paneId =
      opened.result?.already_open === true && typeof workspaceId === 'string'
        ? rootPane(await run([...on, 'tab', 'create', '--workspace', workspaceId, '--cwd', cwd, '--label', name, '--no-focus']))
        : rootPane(JSON.stringify(opened));
    // The ids are validated, so they need no quoting.
    await run([...on, 'pane', 'run', paneId, `export VERIGRAPH_PROJECT=${projectId} VERIGRAPH_INVESTIGATION=${investigationId}`]);
    await startClaude(run, on, name, paneId, ['--resume', conversationId, resumeText(projectId, investigationId)]);
    registry.assignLaunched(projectId, investigationId, conversationId);
  }
}

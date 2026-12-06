import { waitingOn } from '../src/domain/waiting.ts';
import { canPoke, canSend, isArchived, type HerdrAgent, type PokeResult } from '../src/domain/workspace.ts';
import { runHerdr, targetArgs } from './herdrAgents.ts';
import type { WorkspaceRegistry } from './workspaceRegistry.ts';
import { errorMessage } from './errorMessage.ts';

/**
 * Tells an idle agent in a herdr pane that a Verigraph investigation waits on
 * it, with `herdr agent prompt`. The text is fixed and carries only ids that
 * the registry validated: never an answer, an ask or a memo, which anyone who
 * can write to Verigraph could fill with instructions. The agent reads those
 * itself through its Verigraph tools.
 *
 * A human sends it from the sidebar; with `autoAfterMs` the server also sends
 * it once per turn when the agent has not called Verigraph since the turn
 * came and is still idle after that delay. With `nextStepAfterMs` it also
 * asks the agent in charge of an investigation that needs a next step what
 * the user must decide, once until the user takes a turn. Either way only to
 * agents on a herdr server the user turned sending on for.
 *
 * With `removeWorktree` it also closes the assignee of an archived
 * investigation once it waits for input: `herdr worktree remove` deletes its
 * checkout and its workspace, and keeps the branch. herdr refuses a checkout
 * with uncommitted changes and a workspace that is not a worktree, such as
 * the main checkout the parent agent runs in; both stay open. A checkout
 * with uncommitted changes gets a next action on the investigation asking
 * the user whether to keep it or discard the changes; only that answer makes
 * the server remove it with `--force`.
 */

/** Runs `herdr <target> agent prompt <pane> <text>`; rejects when herdr refuses, e.g. `agent_blocked`. */
export type RunPrompt = (target: string, paneId: string, text: string) => Promise<void>;

/** Runs `herdr <target> worktree remove --workspace <id>`, with `--force` only when the user chose to discard the changes; rejects when herdr refuses. */
export type RemoveWorktree = (target: string, workspaceId: string, force?: boolean) => Promise<void>;

export const removeHerdrWorktree: RemoveWorktree = async (target, workspaceId, force = false) => {
  await runHerdr([...targetArgs(target), 'worktree', 'remove', '--workspace', workspaceId, ...(force ? ['--force'] : [])]);
};

export const KEEP_WORKSPACE = 'Keep the workspace';
export const DISCARD_AND_CLOSE = 'Close it and discard the changes';

/** The title marks the next action as the server's question about this workspace, so a restart finds it instead of asking again. */
export const closeAskTitle = (workspaceId: string): string => `Decide what to do with the workspace ${workspaceId}`;

const closeAskText = (workspaceId: string): string =>
  `The workspace ${workspaceId} could not be closed after archiving: its worktree has uncommitted changes. ` +
  'Close it anyway, discarding the changes, or keep it?';

export interface HerdrPokerOptions {
  registry: WorkspaceRegistry;
  run?: RunPrompt;
  /** Send without a human after the turn has waited this long. Absent: only the button sends. */
  autoAfterMs?: number;
  /** Ask the assignee once what the user must decide after the investigation has needed a next step this long. Absent: only the button asks. */
  nextStepAfterMs?: number;
  /** Close the assignee of an archived investigation with this. Absent: archiving closes nothing. */
  removeWorktree?: RemoveWorktree;
  now?: () => number;
  log?: (message: string) => void;
}

export interface HerdrPoker {
  /** Sends to every idle agent whose turn it is on the investigation; when it is nobody's turn, to the assignee. */
  poke: (projectId: string, investigationId: string) => Promise<PokeResult>;
  /** Sends where `autoAfterMs` or `nextStepAfterMs` has passed, and closes the assignees of archived investigations with `removeWorktree`. Call after each herdr poll. */
  auto: () => Promise<void>;
}

const runPrompt: RunPrompt = async (target, paneId, text) => {
  await runHerdr([...targetArgs(target), 'agent', 'prompt', paneId, text]);
};

export const pokeText = (projectId: string, investigationId: string): string =>
  `The Verigraph investigation ${projectId}/${investigationId} is waiting on you. ` +
  `Call verigraph_get_graph with projectId '${projectId}' and investigationId '${investigationId}', ` +
  'read humanInstructions first, then the responses in awaitingHumanNodes, the asks in awaitingAgentNodes and the memos, and act on them within the limits the user set.';

/**
 * For an agent that stopped with next actions open: reporting and waiting is
 * what left it there, so it must put what the user has to decide in front of
 * them, or carry on.
 */
export const nextStepText = (projectId: string, investigationId: string): string =>
  `The Verigraph investigation ${projectId}/${investigationId} has been idle with open next actions. ` +
  `Call verigraph_get_graph with projectId '${projectId}' and investigationId '${investigationId}', ` +
  "read each objective's doneWhen and the open next actions, and decide what the user must decide or do for the investigation to finish. " +
  'Put that on the most relevant node with verigraph_request_human (a short ask, with options when it is a choice). ' +
  'If nothing needs the user, continue the work instead. Do not just report the status and wait.';

export function createHerdrPoker({
  registry,
  run = runPrompt,
  autoAfterMs,
  nextStepAfterMs,
  removeWorktree,
  now = Date.now,
  log = () => {},
}: HerdrPokerOptions): HerdrPoker {
  // Turns already tried automatically, as `conversation@since`, sent or not: one try each.
  // In memory only: a restart may send one more.
  const autoSent = new Set<string>();
  // Investigations already asked what the user must decide, as `project/investigation` to the assignee's conversation.
  // Cleared when the user's or an agent's turn comes, so the next stop is asked about once again. In memory only, like `autoSent`.
  const nextStepAsked = new Map<string, string>();
  // Workspaces already tried, as `target/workspace`: a refused one is not retried every poll.
  // ponytail: in memory only, so after committing or stashing the changes a restart retries; retry on a git status change if that is too slow.
  const removeTried = new Set<string>();
  // A slow herdr can outlast a poll; overlapping runs would send twice.
  let autoRunning = false;

  const send = async (agents: HerdrAgent[], text: string): Promise<PokeResult> => {
    const result: PokeResult = { sent: [], skipped: [] };
    // Agents on a herdr server without sending are not ours to type into, so they are not even reported.
    for (const agent of agents.filter((a) => a.send)) {
      if (!canPoke(agent)) {
        result.skipped.push({ paneId: agent.paneId, reason: agent.status });
        continue;
      }
      try {
        await run(agent.target, agent.paneId, text);
        result.sent.push(agent.paneId);
      } catch (error) {
        result.skipped.push({
          paneId: agent.paneId,
          reason: errorMessage(error),
        });
      }
    }
    return result;
  };

  return {
    poke: (projectId, investigationId) => {
      const turns = registry.agentTurns(projectId, investigationId);
      if (turns.length > 0) return send(turns.map((turn) => turn.agent), pokeText(projectId, investigationId));
      const assignee = registry.assigneeAgent(projectId, investigationId);
      return send(assignee ? [assignee] : [], nextStepText(projectId, investigationId));
    },
    auto: async () => {
      if ((autoAfterMs === undefined && nextStepAfterMs === undefined && removeWorktree === undefined) || autoRunning) return;
      autoRunning = true;
      try {
        if (autoAfterMs !== undefined) await autoOnce(autoAfterMs);
        if (nextStepAfterMs !== undefined) await askNextStep(nextStepAfterMs);
        if (removeWorktree !== undefined) await closeArchived(removeWorktree);
      } finally {
        autoRunning = false;
      }
    },
  };

  async function autoOnce(afterMs: number): Promise<void> {
    for (const project of registry.listProjects().projects) {
      if (project.archived) continue;
      for (const { id } of project.investigations) {
        const due = registry.agentTurns(project.id, id).filter((turn) => {
          const key = `${turn.conversationId}@${turn.since}`;
          // Seen since the turn came: the agent has read the graph and needs no nudge.
          if (autoSent.has(key) || (turn.seenAt && turn.seenAt > turn.since)) return false;
          return canSend(turn.agent) && now() - Date.parse(turn.since) >= afterMs;
        });
        if (due.length === 0) continue;
        for (const turn of due) autoSent.add(`${turn.conversationId}@${turn.since}`);
        const result = await send(due.map((turn) => turn.agent), pokeText(project.id, id));
        if (result.sent.length > 0) log(`told ${result.sent.join(', ')} that ${project.id}/${id} waits on it`);
        for (const { paneId, reason } of result.skipped) log(`could not tell ${paneId} about ${project.id}/${id}: ${reason}`);
      }
    }
  }

  async function askNextStep(afterMs: number): Promise<void> {
    const at = now();
    for (const project of registry.listProjects().projects) {
      if (project.archived) continue;
      for (const inv of project.investigations) {
        const key = `${project.id}/${inv.id}`;
        const waiting = waitingOn(inv, at);
        if (waiting?.kind === 'human' || waiting?.kind === 'agent') nextStepAsked.delete(key);
        if (waiting?.kind !== 'next' || at - Date.parse(waiting.since) < afterMs) continue;
        const assignee = inv.assignee && registry.assigneeAgent(project.id, inv.id);
        if (!assignee || !canSend(assignee) || nextStepAsked.get(key) === inv.assignee!.conversationId) continue;
        nextStepAsked.set(key, inv.assignee!.conversationId);
        const result = await send([assignee], nextStepText(project.id, inv.id));
        if (result.sent.length > 0) log(`asked ${result.sent.join(', ')} what ${key} needs from the user`);
        for (const { paneId, reason } of result.skipped) log(`could not ask ${paneId} about ${key}: ${reason}`);
      }
    }
  }

  async function closeArchived(remove: RemoveWorktree): Promise<void> {
    const investigations = registry.listProjects().projects.flatMap((project) => project.investigations.map((inv) => ({ ...inv, projectId: project.id, archived: isArchived(project, inv) })));
    // An agent still in charge of an open investigation keeps working there.
    const busy = new Set(investigations.flatMap((inv) => (!inv.archived && inv.assignee ? [inv.assignee.conversationId] : [])));
    for (const inv of investigations) {
      if (!inv.archived || !inv.assignee || busy.has(inv.assignee.conversationId)) continue;
      const agent = registry.assigneeAgent(inv.projectId, inv.id);
      if (!agent?.workspaceId) continue;
      // Closing the workspace ends every agent in it: each must wait for input and be in charge of nothing open.
      // A working or blocked one is closed once it waits.
      const sharing = [...registry.herdrAgents()].filter(([, other]) => other.target === agent.target && other.workspaceId === agent.workspaceId);
      if (sharing.some(([id, other]) => !canSend(other) || busy.has(id))) continue;
      const what = `${agent.workspaceId}, in charge of the archived ${inv.projectId}/${inv.id}`;
      const runtime = registry.requireInvestigation(inv.projectId, inv.id);
      const title = closeAskTitle(agent.workspaceId);
      const asked = Object.values(runtime.store.getGraph().nodes).find((node) => node.kind === 'next_action' && node.title === title);
      if (asked) {
        // Unanswered, the question stays; answered, it is settled for good, closed or kept.
        const response = asked.awaitingHuman?.response;
        if (!response) continue;
        let closed = false;
        if (response.outcome === 'respond' && response.option === DISCARD_AND_CLOSE) {
          try {
            await remove(agent.target, agent.workspaceId, true);
            closed = true;
            log(`closed ${what}, discarding its changes`);
          } catch (error) {
            log(`could not close ${what}: ${errorMessage(error)}`);
          }
        } else {
          log(`kept ${what}, as the user chose`);
        }
        runtime.agent.resolveHuman(asked.id);
        runtime.agent.updateNode(asked.id, { status: closed ? 'finished' : 'obsolete' });
        continue;
      }
      const key = `${agent.target}/${agent.workspaceId}`;
      if (removeTried.has(key)) continue;
      removeTried.add(key);
      try {
        await remove(agent.target, agent.workspaceId);
        log(`closed ${what}`);
      } catch (error) {
        const message = errorMessage(error);
        log(`left ${what} open: ${message}`);
        if (!message.includes('dirty_worktree_requires_force')) continue;
        const { node } = runtime.agent.addNextAction({ title, summary: closeAskText(agent.workspaceId) });
        runtime.agent.requestHuman(node.id, closeAskText(agent.workspaceId), [KEEP_WORKSPACE, DISCARD_AND_CLOSE]);
      }
    }
  }
}

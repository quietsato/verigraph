import { realpathSync } from 'node:fs';
import { sentResponse, type NextActionNode } from '../src/domain/types.ts';
import { waitingOn } from '../src/domain/waiting.ts';
import { canPoke, canSend, isArchived, type CleanUpOutcome, type HerdrAgent, type InvestigationSummary, type PokeResult } from '../src/domain/workspace.ts';
import type { DraftStore } from './answerDrafter.ts';
import { runHerdr, targetArgs, type RunHerdr } from './herdrAgents.ts';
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
 * agents on a herdr server the user turned sending on for, and never to an
 * investigation stopped in an emergency.
 *
 * With `removeWorktree` it also closes the assignee of an archived
 * investigation once it waits for input: `herdr worktree remove` deletes a
 * worktree's checkout and its workspace, and keeps the branch; a workspace
 * that is no worktree is closed with `herdr workspace close`. The main
 * checkout, where the parent agent runs, and the server's own workspace stay
 * open. herdr refuses a checkout with uncommitted changes, which gets a next
 * action on the investigation asking the user whether to keep it or discard
 * the changes; only that answer makes the server remove it with `--force`.
 *
 * A resolved investigation may still need its agent for review fixes, so its
 * assignee is closed the same way only when the user asks with `cleanUp`.
 */

/** Runs `herdr <target> agent prompt <pane> <text>`; rejects when herdr refuses, e.g. `agent_blocked`. */
export type RunPrompt = (target: string, paneId: string, text: string) => Promise<void>;

/**
 * Removes the herdr workspace `workspaceId`: a worktree with `herdr worktree remove`, with `--force` only when the
 * user chose to discard the changes, and any other workspace with `herdr workspace close`. Rejects when herdr
 * refuses, and with `protected_workspace` for the main checkout and the workspace of the Verigraph server.
 */
export type RemoveWorktree = (target: string, workspaceId: string, force?: boolean) => Promise<void>;

export const PROTECTED_WORKSPACE = 'protected_workspace';

const realPath = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

export const createRemoveHerdrWorkspace =
  ({
    run = runHerdr,
    ownWorkspace,
    afterRemove,
  }: {
    run?: RunHerdr;
    ownWorkspace?: string;
    /** Called with the checkout's real path once herdr removed a worktree on this machine, not over SSH. */
    afterRemove?: (checkoutPath: string) => void;
  } = {}): RemoveWorktree =>
  async (target, workspaceId, force = false) => {
    const on = targetArgs(target);
    if (workspaceId === ownWorkspace) throw new Error(`${PROTECTED_WORKSPACE}: workspace ${workspaceId} runs the Verigraph server`);
    const got = JSON.parse(await run([...on, 'workspace', 'get', workspaceId])) as {
      result?: { workspace?: { worktree?: { is_linked_worktree?: unknown; checkout_path?: unknown } } };
    };
    const tree = got.result?.workspace?.worktree;
    if (!tree) {
      await run([...on, 'workspace', 'close', workspaceId]);
      return;
    }
    if (tree.is_linked_worktree !== true) throw new Error(`${PROTECTED_WORKSPACE}: workspace ${workspaceId} is the main checkout of a repository`);
    // Resolved before the removal: lsof reports a deleted directory by its real path, e.g. /private/tmp for /tmp.
    const local = target.startsWith('session:') && typeof tree.checkout_path === 'string' && tree.checkout_path ? realPath(tree.checkout_path) : undefined;
    await run([...on, 'worktree', 'remove', '--workspace', workspaceId, ...(force ? ['--force'] : [])]);
    if (local) afterRemove?.(local);
  };

export const KEEP_WORKSPACE = 'Keep the workspace';
export const DISCARD_AND_CLOSE = 'Close it and discard the changes';

/** The title marks the next action as the server's question about this workspace, so a restart finds it instead of asking again. */
export const closeAskTitle = (workspaceId: string): string => `Decide what to do with the workspace ${workspaceId}`;

const closeAskText = (workspaceId: string): string =>
  `The workspace ${workspaceId} could not be closed: its worktree has uncommitted changes. ` +
  'Close it anyway, discarding the changes, or keep it?';

export interface HerdrPokerOptions {
  registry: WorkspaceRegistry;
  run?: RunPrompt;
  /** Send without a human after the turn has waited this long, read on every pass. Absent or undefined: only the button sends. */
  autoAfterMs?: number | (() => number | undefined);
  /** Ask the assignee once what the user must decide after the investigation has needed a next step this long, read on every pass. Absent or undefined: only the button asks. */
  nextStepAfterMs?: number | (() => number | undefined);
  /** Close the assignee of an archived investigation with this. Absent: archiving closes nothing. */
  removeWorktree?: RemoveWorktree;
  /** Where the next-step asks are kept across restarts. Absent: in memory only, so a restart may ask again. */
  store?: DraftStore;
  now?: () => number;
  log?: (message: string) => void;
}

export interface HerdrPoker {
  /** Sends to every idle agent whose turn it is on the investigation; when it is nobody's turn, to the assignee. */
  poke: (projectId: string, investigationId: string) => Promise<PokeResult>;
  /** Sends where `autoAfterMs` or `nextStepAfterMs` has passed, and closes the assignees of archived investigations with `removeWorktree`. Call after each herdr poll. */
  auto: () => Promise<void>;
  /**
   * Closes the workspace of a resolved or archived investigation's assignee with `removeWorktree`.
   * If the agent is still working, it closes once the agent waits for input; for a resolved
   * investigation, this pending request is cleared if the investigation is reopened or the server restarts.
   */
  cleanUp: (projectId: string, investigationId: string) => Promise<CleanUpOutcome>;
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
  store,
  now = Date.now,
  log = () => {},
}: HerdrPokerOptions): HerdrPoker {
  // Turns already tried automatically, as `conversation@since`, sent or not: one try each.
  // In memory only: a restart may send one more.
  const autoSent = new Set<string>();
  // Investigations already asked what the user must decide, as `project/investigation` to the assignee's conversation.
  // Cleared when the user's or an agent's turn comes, so the next stop is asked about once again. Kept in `store`, so a restart does not ask again.
  const nextStepAsked = new Map<string, string>();
  for (const line of store?.read() ?? []) {
    if (line.type !== 'next-step-ask') continue;
    const key = `${line.projectId}/${line.investigationId}`;
    if (line.conversationId === null) nextStepAsked.delete(key);
    else nextStepAsked.set(key, line.conversationId);
  }
  const noteAsk = (projectId: string, investigationId: string, at: number, conversationId: string | null) =>
    store?.append({ type: 'next-step-ask', projectId, investigationId, at: new Date(at).toISOString(), conversationId });
  // Workspaces already tried, as `target/workspace`: a refused one is not retried every poll.
  // ponytail: in memory only, so after committing or stashing the changes a restart retries; retry on a git status change if that is too slow.
  const removeTried = new Set<string>();
  // Resolved investigations the user asked to clean up, as `project/investigation`.
  // ponytail: in memory only, so a restart forgets one whose agent was still working; persist it if that bites.
  const cleanUpAsked = new Set<string>();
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
    poke: async (projectId, investigationId) => {
      // Stopped in an emergency: only resuming types into its agents again.
      if (registry.getInvestigation(projectId, investigationId)?.meta.stopped) return { sent: [], skipped: [] };
      const turns = registry.agentTurns(projectId, investigationId);
      if (turns.length > 0) return send(turns.map((turn) => turn.agent), pokeText(projectId, investigationId));
      const assignee = registry.assigneeAgent(projectId, investigationId);
      return send(assignee ? [assignee] : [], nextStepText(projectId, investigationId));
    },
    cleanUp: async (projectId, investigationId) => {
      if (!removeWorktree) throw new Error('Closing workspaces through herdr is not enabled');
      cleanUpAsked.add(`${projectId}/${investigationId}`);
      const { investigations, busy } = closable();
      const inv = investigations.find((i) => i.projectId === projectId && i.id === investigationId);
      // A second press tries herdr again: the user may have committed the changes it refused for.
      return inv?.closable ? closeAssignee(removeWorktree, inv, busy, true) : 'in_use';
    },
    auto: async () => {
      const autoMs = typeof autoAfterMs === 'function' ? autoAfterMs() : autoAfterMs;
      const nextStepMs = typeof nextStepAfterMs === 'function' ? nextStepAfterMs() : nextStepAfterMs;
      if (autoRunning) return;
      autoRunning = true;
      try {
        if (autoMs !== undefined) await autoOnce(autoMs);
        await askNextStep(nextStepMs);
        if (removeWorktree !== undefined) await closeArchived(removeWorktree);
      } finally {
        autoRunning = false;
      }
    },
  };

  async function autoOnce(afterMs: number): Promise<void> {
    for (const project of registry.listProjects().projects) {
      if (project.archived) continue;
      for (const { id, stopped } of project.investigations) {
        if (stopped) continue;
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

  /** Clears the record on a turn of the user's or an agent's, even where nothing is asked, so a stored record does not outlive it; asks only with `afterMs`. */
  async function askNextStep(afterMs: number | undefined): Promise<void> {
    const at = now();
    for (const project of registry.listProjects().projects) {
      if (project.archived) continue;
      for (const inv of project.investigations) {
        const key = `${project.id}/${inv.id}`;
        const waiting = waitingOn(inv, at);
        if ((waiting?.kind === 'human' || waiting?.kind === 'agent') && nextStepAsked.delete(key)) noteAsk(project.id, inv.id, at, null);
        if (afterMs === undefined || inv.stopped || inv.stewardOptOut) continue;
        if (waiting?.kind !== 'next' || at - Date.parse(waiting.since) < afterMs) continue;
        const assignee = inv.assignee && registry.assigneeAgent(project.id, inv.id);
        if (!assignee || !canSend(assignee) || nextStepAsked.get(key) === inv.assignee!.conversationId) continue;
        // Not retried every poll; kept across a restart only once sent, so a failed send gets one more try after it.
        nextStepAsked.set(key, inv.assignee!.conversationId);
        const result = await send([assignee], nextStepText(project.id, inv.id));
        if (result.sent.length > 0) {
          noteAsk(project.id, inv.id, at, inv.assignee!.conversationId);
          log(`asked ${result.sent.join(', ')} what ${key} needs from the user`);
        }
        for (const { paneId, reason } of result.skipped) log(`could not ask ${paneId} about ${key}: ${reason}`);
      }
    }
  }

  async function closeArchived(remove: RemoveWorktree): Promise<void> {
    const { investigations, busy } = closable();
    for (const inv of investigations) {
      // Taken out of the steward's scope: only the user's own clean-up closes it.
      if (inv.closable && !inv.stewardOptOut) await closeAssignee(remove, inv, busy, false);
    }
  }

  /** Every investigation, closable when archived or when the user asked to clean up a resolved one, and the agents still in charge of an open one. */
  function closable() {
    const investigations = registry.listProjects().projects.flatMap((project) =>
      project.investigations.map((inv) => {
        const archived = isArchived(project, inv);
        // Reopening takes the request back.
        if (inv.status !== 'resolved') cleanUpAsked.delete(`${project.id}/${inv.id}`);
        return { ...inv, projectId: project.id, closable: archived || (inv.status === 'resolved' && cleanUpAsked.has(`${project.id}/${inv.id}`)) };
      }),
    );
    // An agent still in charge of an open investigation keeps working there.
    const busy = new Set(investigations.flatMap((inv) => (!inv.closable && inv.assignee ? [inv.assignee.conversationId] : [])));
    return { investigations, busy };
  }

  async function closeAssignee(
    remove: RemoveWorktree,
    inv: InvestigationSummary & { projectId: string },
    busy: ReadonlySet<string>,
    retry: boolean,
  ): Promise<CleanUpOutcome> {
    if (!inv.assignee) return 'no_workspace';
    if (busy.has(inv.assignee.conversationId)) return 'in_use';
    const agent = registry.assigneeAgent(inv.projectId, inv.id);
    if (!agent?.workspaceId) return 'no_workspace';
    // Closing the workspace ends every agent in it: each must wait for input and be in charge of nothing open.
    // A working or blocked one is closed once it waits.
    const sharing = [...registry.herdrAgents()].filter(([, other]) => other.target === agent.target && other.workspaceId === agent.workspaceId);
    if (sharing.some(([id]) => busy.has(id))) return 'in_use';
    if (sharing.some(([, other]) => !canSend(other))) return 'later';
    const what = `${agent.workspaceId}, in charge of the ${inv.status} ${inv.projectId}/${inv.id}`;
    const runtime = registry.requireInvestigation(inv.projectId, inv.id);
    const title = closeAskTitle(agent.workspaceId);
    const asked = Object.values(runtime.store.getGraph().nodes).find((node): node is NextActionNode => node.kind === 'next_action' && node.title === title);
    if (asked) {
      // Unanswered, the question stays; answered, it is settled for good, closed or kept.
      if (!asked.awaitingHuman) return asked.status === 'finished' ? 'closed' : 'kept';
      const response = sentResponse(asked);
      if (!response) return 'asked';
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
      return closed ? 'closed' : 'kept';
    }
    const key = `${agent.target}/${agent.workspaceId}`;
    if (removeTried.has(key) && !retry) return 'refused';
    removeTried.add(key);
    try {
      await remove(agent.target, agent.workspaceId);
      log(`closed ${what}`);
      return 'closed';
    } catch (error) {
      const message = errorMessage(error);
      log(`left ${what} open: ${message}`);
      if (message.includes(PROTECTED_WORKSPACE)) return 'protected';
      if (!message.includes('dirty_worktree_requires_force')) return 'refused';
      const { node } = runtime.agent.addNextAction({ title, summary: closeAskText(agent.workspaceId) });
      runtime.agent.requestHuman(node.id, closeAskText(agent.workspaceId), [KEEP_WORKSPACE, DISCARD_AND_CLOSE]);
      return 'asked';
    }
  }
}

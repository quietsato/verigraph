import { canPoke, canSend, type HerdrAgent, type PokeResult } from '../src/domain/workspace.ts';
import { runHerdr, targetArgs } from './herdrAgents.ts';
import type { WorkspaceRegistry } from './workspaceRegistry.ts';

/**
 * Tells an idle agent in a herdr pane that a Verigraph investigation waits on
 * it, with `herdr agent prompt`. The text is fixed and carries only ids that
 * the registry validated: never an answer, an ask or a memo, which anyone who
 * can write to Verigraph could fill with instructions. The agent reads those
 * itself through its Verigraph tools.
 *
 * A human sends it from the sidebar; with `autoAfterMs` the server also sends
 * it once per turn when the agent has not called Verigraph since the turn
 * came and is still idle after that delay. Either way only to agents on a
 * herdr server the user turned sending on for.
 */

/** Runs `herdr <target> agent prompt <pane> <text>`; rejects when herdr refuses, e.g. `agent_blocked`. */
export type RunPrompt = (target: string, paneId: string, text: string) => Promise<void>;

export interface HerdrPokerOptions {
  registry: WorkspaceRegistry;
  run?: RunPrompt;
  /** Send without a human after the turn has waited this long. Absent: only the button sends. */
  autoAfterMs?: number;
  now?: () => number;
  log?: (message: string) => void;
}

export interface HerdrPoker {
  /** Sends to every idle agent whose turn it is on the investigation; when it is nobody's turn, to the assignee. */
  poke: (projectId: string, investigationId: string) => Promise<PokeResult>;
  /** Sends where `autoAfterMs` has passed; a no-op without it. Call after each herdr poll. */
  auto: () => Promise<void>;
}

const runPrompt: RunPrompt = async (target, paneId, text) => {
  await runHerdr([...targetArgs(target), 'agent', 'prompt', paneId, text]);
};

export const pokeText = (projectId: string, investigationId: string): string =>
  `The Verigraph investigation ${projectId}/${investigationId} is waiting on you. ` +
  `Call verigraph_get_graph with projectId '${projectId}' and investigationId '${investigationId}', ` +
  'read humanInstructions first, then the responses in awaitingHumanNodes, the asks in awaitingAgentNodes and the memos, and act on them within the limits the user set.';

/** For a human nudge with nothing waiting: the agent should look again, not hunt for answers that are not there. */
export const checkInText = (projectId: string, investigationId: string): string =>
  `The user asked you to check the Verigraph investigation ${projectId}/${investigationId}. ` +
  `Call verigraph_get_graph with projectId '${projectId}' and investigationId '${investigationId}', ` +
  'review the current graph (objectives, hypotheses, and open next actions), and continue if there is remaining work; ' +
  'otherwise briefly report the current status and wait.';

export function createHerdrPoker({ registry, run = runPrompt, autoAfterMs, now = Date.now, log = () => {} }: HerdrPokerOptions): HerdrPoker {
  // Turns already tried automatically, as `conversation@since`, sent or not: one try each.
  // In memory only: a restart may send one more.
  const autoSent = new Set<string>();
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
          reason: error instanceof Error ? error.message : String(error),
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
      return send(assignee ? [assignee] : [], checkInText(projectId, investigationId));
    },
    auto: async () => {
      if (autoAfterMs === undefined || autoRunning) return;
      autoRunning = true;
      try {
        await autoOnce(autoAfterMs);
      } finally {
        autoRunning = false;
      }
    },
  };

  async function autoOnce(afterMs: number): Promise<void> {
    for (const project of registry.listProjects().projects) {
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
}

import { runHerdr, targetArgs } from './herdrAgents.ts';

/**
 * Reads what a herdr agent's terminal shows, with `herdr agent read`, for the
 * screen panel. The terminal holds whatever the agent printed, files and
 * secrets included, so only this machine and, on a server that listens on the
 * LAN, the machines on a network the user trusted may read it.
 */

/** Runs `herdr agent read <pane>` on the herdr server `target` and resolves with the terminal text. */
export type RunRead = (target: string, paneId: string) => Promise<string>;

export const SCREEN_LINES = 200;

export const readAgentScreen: RunRead = (target, paneId) =>
  runHerdr([...targetArgs(target), 'agent', 'read', paneId, '--source', 'recent-unwrapped', '--lines', String(SCREEN_LINES), '--format', 'text']);

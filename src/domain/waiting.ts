import type { Timestamp } from './types.ts';
import { canPoke, type InvestigationSummary, type ProjectSummary } from './workspace.ts';

/** An open investigation nobody has written to for this long, with no agent present, counts as stalled. */
export const STALL_AFTER_MS = 30 * 60 * 1000;

/**
 * Who an open investigation is waiting on: the user, an agent that has not
 * picked up an answer, the user's next instruction to an agent that finished
 * with work still open, or nobody, because it went quiet without asking.
 */
export type WaitKind = 'human' | 'agent' | 'next' | 'stalled';

export interface Waiting {
  kind: WaitKind;
  /** When the wait began, as far as the summary tells; the user's turn has no own time, so it uses the last write. */
  since: Timestamp;
}

/**
 * Why the investigation is not moving, or undefined while it moves, is
 * archived, or has stopped only briefly. A resolved one can still wait on a
 * request made after it was resolved, but its going quiet is expected.
 */
export function waitingOn(inv: InvestigationSummary, now: number): Waiting | undefined {
  if (inv.status === 'archived') return undefined;
  if ((inv.awaitingHumanCount ?? 0) > 0) return { kind: 'human', since: inv.updatedAt };
  // The user stopped it on purpose; it shows in its own section instead of as a wait.
  if (inv.stopped) return undefined;
  if (inv.agentTurnSince) return { kind: 'agent', since: inv.agentTurnSince };
  if (inv.status !== 'active') return undefined;
  // Done reads like resolved: its going quiet is expected.
  if (inv.actionsDone) return undefined;
  // Waiting on another investigation is expected, not a stall.
  if (inv.waitingOn && inv.waitingOn.length > 0) return undefined;
  // Its agent finished its turn with next actions still open: only the user can move it, so it shows at once.
  if (inv.agents?.some(canPoke) && !inv.agents.some((a) => a.status === 'working' || a.status === 'blocked')) {
    return { kind: 'next', since: inv.updatedAt };
  }
  if (inv.activeSessions.length > 0) return undefined;
  // A herdr agent that works or waits for an approval is not stalled, even without writing to the graph.
  if (inv.agents?.some((a) => a.status === 'working' || a.status === 'blocked')) return undefined;
  if (now - Date.parse(inv.updatedAt) < STALL_AFTER_MS) return undefined;
  return { kind: 'stalled', since: inv.updatedAt };
}

export interface WaitingInvestigation extends Waiting {
  projectId: string;
  projectName: string;
  investigation: InvestigationSummary;
}

const ORDER: Record<WaitKind, number> = { human: 0, agent: 1, next: 2, stalled: 3 };

/** Every waiting investigation across projects: the user's turn first, then the longest waits. */
export function listWaiting(projects: readonly ProjectSummary[], now: number): WaitingInvestigation[] {
  const rows: WaitingInvestigation[] = [];
  for (const project of projects) {
    if (project.archived) continue;
    for (const investigation of project.investigations) {
      const waiting = waitingOn(investigation, now);
      if (waiting) rows.push({ ...waiting, projectId: project.id, projectName: project.name, investigation });
    }
  }
  return rows.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.since.localeCompare(b.since));
}

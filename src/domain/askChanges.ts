import type { Timestamp } from './types.ts';
import type { ProjectSummary } from './workspace.ts';

/**
 * Which open questions the reader has not seen yet, so someone who looked
 * away finds the ones that came or changed meanwhile. The reader marks the
 * questions as seen on purpose: opening the page does not, or a glance and a
 * reload would lose them.
 */

/** `project/investigation/node` of each question the reader marked as seen, with when that question was asked. */
export type SeenAsks = Readonly<Record<string, Timestamp>>;

/** Open questions of one investigation the reader has not seen: asked on a node that had none, or in place of one they saw. */
export interface AskChanges {
  added: number;
  replaced: number;
}

const askKey = (projectId: string, investigationId: string, nodeId: string) => `${projectId}/${investigationId}/${nodeId}`;

/** Every open question of `projects`, as the reader would mark them seen now. */
export function openAsksOf(projects: readonly ProjectSummary[]): Record<string, Timestamp> {
  const seen: Record<string, Timestamp> = {};
  for (const project of projects) {
    for (const inv of project.investigations) {
      for (const ask of inv.openAsks ?? []) seen[askKey(project.id, inv.id, ask.nodeId)] = ask.requestedAt;
    }
  }
  return seen;
}

/** Unseen questions by `project/investigation`; investigations with none are left out. */
export function askChangesSince(projects: readonly ProjectSummary[], seen: SeenAsks): Map<string, AskChanges> {
  const changes = new Map<string, AskChanges>();
  for (const project of projects) {
    for (const inv of project.investigations) {
      let added = 0;
      let replaced = 0;
      for (const ask of inv.openAsks ?? []) {
        const seenAt = seen[askKey(project.id, inv.id, ask.nodeId)];
        if (seenAt === undefined) added += 1;
        else if (seenAt !== ask.requestedAt) replaced += 1;
      }
      if (added + replaced > 0) changes.set(`${project.id}/${inv.id}`, { added, replaced });
    }
  }
  return changes;
}

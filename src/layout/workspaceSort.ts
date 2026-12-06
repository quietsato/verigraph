import { displayStatus, type InvestigationSummary, type ProjectSummary } from '../domain/workspace.ts';
import type { Locale } from '../i18n/locale.ts';

export type WorkspaceSortOrder = 'updated' | 'name' | 'created';

export const WORKSPACE_SORT_ORDERS: readonly WorkspaceSortOrder[] = ['updated', 'name', 'created'];
export const DEFAULT_WORKSPACE_SORT: WorkspaceSortOrder = 'updated';

export const isWorkspaceSortOrder = (value: unknown): value is WorkspaceSortOrder =>
  value === 'updated' || value === 'name' || value === 'created';

function timestampMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Latest DAG activity timestamp for a project: the most recent `updatedAt`
 * across all investigations inside the project, falling back to the project's
 * own `updatedAt` when it has no investigations yet.
 */
export function projectDagUpdatedAt(project: ProjectSummary): string {
  if (project.investigations.length === 0) return project.updatedAt;
  let latest = project.investigations[0]!.updatedAt;
  let latestMs = timestampMs(latest);
  for (let i = 1; i < project.investigations.length; i++) {
    const candidate = project.investigations[i]!.updatedAt;
    const ms = timestampMs(candidate);
    if (ms > latestMs) {
      latest = candidate;
      latestMs = ms;
    }
  }
  return latest;
}

/** An open investigation whose agent is busy and asks nothing of the user: nothing there needs the user until its turn ends. */
function isAgentWorking(investigation: InvestigationSummary): boolean {
  const agents = investigation.agents ?? [];
  return (
    displayStatus(investigation) === 'active' &&
    (investigation.awaitingHumanCount ?? 0) === 0 &&
    agents.some((a) => a.status === 'working') &&
    !agents.some((a) => a.status === 'blocked')
  );
}

/**
 * Whatever the order, those an agent is working on come first, then the rest
 * in progress, then those that read as done and wait for the user's review,
 * then those a person resolved.
 */
const STATUS_RANK = { working: 0, active: 1, done: 2, resolved: 3, archived: 4 } as const;
const rankOf = (investigation: InvestigationSummary): number =>
  STATUS_RANK[isAgentWorking(investigation) ? 'working' : displayStatus(investigation)];

function compareInvestigations(a: InvestigationSummary, b: InvestigationSummary, order: WorkspaceSortOrder, locale: Locale): number {
  const rank = rankOf(a) - rankOf(b);
  if (rank !== 0) return rank;
  // A working agent writes every few seconds; ordering those by update time would reshuffle the rows on every write.
  if (order === 'updated' && isAgentWorking(a)) order = 'created';
  if (order === 'updated') {
    const diff = timestampMs(b.updatedAt) - timestampMs(a.updatedAt);
    if (diff !== 0) return diff;
  } else if (order === 'created') {
    const diff = timestampMs(b.createdAt) - timestampMs(a.createdAt);
    if (diff !== 0) return diff;
  }
  return a.title.localeCompare(b.title, locale, { sensitivity: 'base' });
}

/** Returns a new sorted array of projects with each project's investigations sorted in the same order. */
export function sortProjects(
  projects: readonly ProjectSummary[],
  order: WorkspaceSortOrder,
  locale: Locale,
): ProjectSummary[] {
  const withSortedChildren = projects.map((project) => ({
    ...project,
    investigations: [...project.investigations].sort((a, b) => compareInvestigations(a, b, order, locale)),
  }));

  withSortedChildren.sort((a, b) => {
    if (order === 'updated') {
      const diff = timestampMs(projectDagUpdatedAt(b)) - timestampMs(projectDagUpdatedAt(a));
      if (diff !== 0) return diff;
    } else if (order === 'created') {
      const diff = timestampMs(b.createdAt) - timestampMs(a.createdAt);
      if (diff !== 0) return diff;
    }
    return a.name.localeCompare(b.name, locale, { sensitivity: 'base' });
  });

  return withSortedChildren;
}

export interface FlatInvestigationEntry {
  project: ProjectSummary;
  investigation: InvestigationSummary;
}

/** Flattens every project's investigations into a single list sorted by the active order. */
export function flattenInvestigations(
  projects: readonly ProjectSummary[],
  order: WorkspaceSortOrder,
  locale: Locale,
): FlatInvestigationEntry[] {
  const entries: FlatInvestigationEntry[] = [];
  for (const project of projects) {
    for (const investigation of project.investigations) {
      entries.push({ project, investigation });
    }
  }
  entries.sort((a, b) => {
    const diff = compareInvestigations(a.investigation, b.investigation, order, locale);
    if (diff !== 0) return diff;
    return a.project.name.localeCompare(b.project.name, locale, { sensitivity: 'base' });
  });
  return entries;
}

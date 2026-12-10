import { type InvestigationSummary, type ProjectSummary } from '../domain/workspace.ts';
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

/**
 * Whatever the order, resolved investigations follow open ones and archived ones come last.
 * Only the saved status counts: the agent working or every action read as done change on each
 * turn, and ranking by them made rows jump while several investigations ran side by side.
 */
const STATUS_RANK = { active: 0, resolved: 1, archived: 2 } as const;

function compareInvestigations(a: InvestigationSummary, b: InvestigationSummary, order: WorkspaceSortOrder, locale: Locale): number {
  const rank = STATUS_RANK[a.status] - STATUS_RANK[b.status];
  if (rank !== 0) return rank;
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

/** A row's place in the sidebar: its key, and what a person changes on it (saved status, names). */
export interface RowPlace {
  key: string;
  status: InvestigationSummary['status'];
  label: string;
}

/**
 * Whether `key` moved between two orders of the sidebar on its own: the rows
 * above it, among those in both, changed while no row's saved status or name did.
 * Rows added or removed do not count, nor does a resolve, archive or rename.
 */
export function movedOnItsOwn(before: readonly RowPlace[], after: readonly RowPlace[], key: string): boolean {
  const was = new Map(before.map((r) => [r.key, r]));
  const kept = after.filter((r) => was.has(r.key));
  if (kept.some((r) => was.get(r.key)?.status !== r.status || was.get(r.key)?.label !== r.label)) return false;
  const keptKeys = new Set(kept.map((r) => r.key));
  const above = (rows: readonly RowPlace[]) => {
    const i = rows.findIndex((r) => r.key === key);
    return i < 0 ? null : rows.slice(0, i).filter((r) => keptKeys.has(r.key)).map((r) => r.key).sort().join('\n');
  };
  const from = above(before.filter((r) => keptKeys.has(r.key)));
  const to = above(kept);
  return from !== null && to !== null && from !== to;
}

export interface RowMoveSeen {
  rows: readonly RowPlace[];
  key: string;
  view: string;
}

/**
 * What one sidebar render records for the open investigation: `open` whenever another investigation
 * is opened, shown or not, and `use` when the row of the one shown then moved on its own.
 */
export function rowMoveStep(before: RowMoveSeen | null, now: RowMoveSeen, visible: boolean): 'open' | 'use' | null {
  if (!now.key) return null;
  if (before?.key !== now.key) return 'open';
  return visible && before.view === now.view && movedOnItsOwn(before.rows, now.rows, now.key) ? 'use' : null;
}

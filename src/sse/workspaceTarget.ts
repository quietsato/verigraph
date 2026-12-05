import type { InvestigationSummary, ProjectSummary, WorkspaceSnapshot } from '../domain/workspace.ts';

/** A `{ projectId, investigationId }` pair naming one investigation. */
export interface WorkspaceTarget {
  projectId: string;
  investigationId: string;
}

export const PROJECT_PARAM = 'project';
export const INVESTIGATION_PARAM = 'investigation';
export const NODE_PARAM = 'node';

/** Reads `?node=...`, returning null if absent or empty. */
export function readNodeFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get(NODE_PARAM);
  return value && value.trim().length > 0 ? value : null;
}

/** Returns `href` with `?node=` set (or removed), preserving all other query params. */
export function withNodeInUrl(href: string, nodeId: string | null): string {
  const url = new URL(href);
  if (nodeId) url.searchParams.set(NODE_PARAM, nodeId);
  else url.searchParams.delete(NODE_PARAM);
  return url.toString();
}

/** Reads `?project=...&investigation=...`; null unless both are present. */
export function readTargetFromSearch(search: string): WorkspaceTarget | null {
  const params = new URLSearchParams(search);
  const projectId = params.get(PROJECT_PARAM);
  const investigationId = params.get(INVESTIGATION_PARAM);
  return projectId && investigationId ? { projectId, investigationId } : null;
}

/** Returns `href` with the target params set (or removed), keeping every other param such as `?mode=`. */
export function withTargetInUrl(href: string, target: WorkspaceTarget | null): string {
  const url = new URL(href);
  if (target) {
    url.searchParams.set(PROJECT_PARAM, target.projectId);
    url.searchParams.set(INVESTIGATION_PARAM, target.investigationId);
  } else {
    url.searchParams.delete(PROJECT_PARAM);
    url.searchParams.delete(INVESTIGATION_PARAM);
  }
  return url.toString();
}

export function findInvestigation(
  snapshot: WorkspaceSnapshot | null,
  target: WorkspaceTarget | null,
): { project: ProjectSummary; investigation: InvestigationSummary } | null {
  if (!snapshot || !target) return null;
  const project = snapshot.projects.find((p) => p.id === target.projectId);
  const investigation = project?.investigations.find((i) => i.id === target.investigationId);
  return project && investigation ? { project, investigation } : null;
}

/**
 * The investigation to show: the requested one while it exists, otherwise the
 * server's default target, otherwise the first investigation of any project.
 */
export function resolveTarget(snapshot: WorkspaceSnapshot | null, requested: WorkspaceTarget | null): WorkspaceTarget | null {
  if (!snapshot) return null;
  if (findInvestigation(snapshot, requested)) return requested;
  if (findInvestigation(snapshot, snapshot.defaultTarget)) return snapshot.defaultTarget;
  for (const project of snapshot.projects) {
    const first = project.investigations[0];
    if (first) return { projectId: project.id, investigationId: first.id };
  }
  return null;
}

export const sameTarget = (a: WorkspaceTarget | null, b: WorkspaceTarget | null): boolean =>
  a === b || (a !== null && b !== null && a.projectId === b.projectId && a.investigationId === b.investigationId);

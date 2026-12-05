import { useCallback, useEffect, useMemo, useState } from 'react';
import type { InvestigationStatus, InvestigationSummary, ProjectSummary, WorkspaceSnapshot } from '../domain/workspace.ts';
import { requestJson, sendJson } from './http.ts';
import {
  WORKSPACE_API_PATHS,
  WORKSPACE_SSE_EVENT,
  workspacePaths,
  type CreateInvestigationRequest,
  type CreateProjectRequest,
  type CreateProjectResponse,
  type InvestigationResponse,
  type UpdateInvestigationRequest,
  type UpdateProjectRequest,
} from './protocol.ts';
import {
  findInvestigation,
  readTargetFromSearch,
  resolveTarget,
  sameTarget,
  withNodeInUrl,
  withTargetInUrl,
  type WorkspaceTarget,
} from './workspaceTarget.ts';

/**
 * Projects and investigations on the local server, kept live through the
 * `/api/workspaces/events` meta stream so investigations created or updated
 * by MCP / CLI agents appear without a reload.
 *
 * The selected investigation is mirrored into `?project=&investigation=`.
 * When those params are absent or name a deleted investigation, the
 * server's default target is shown instead.
 */

export type WorkspaceLoadState = 'idle' | 'loading' | 'ready' | 'error';

export interface WorkspaceActions {
  select: (target: WorkspaceTarget) => void;
  createProject: (name: string) => Promise<ProjectSummary | null>;
  updateProject: (projectId: string, patch: UpdateProjectRequest) => Promise<void>;
  deleteProject: (projectId: string) => Promise<void>;
  createInvestigation: (projectId: string, title: string) => Promise<InvestigationSummary | null>;
  updateInvestigation: (projectId: string, investigationId: string, patch: UpdateInvestigationRequest) => Promise<void>;
  deleteInvestigation: (projectId: string, investigationId: string) => Promise<void>;
}

export interface WorkspacesResult {
  snapshot: WorkspaceSnapshot | null;
  state: WorkspaceLoadState;
  /** Last failed action or load, cleared by the next success. */
  error: string | null;
  /** The investigation being shown, once the snapshot is known. */
  target: WorkspaceTarget | null;
  project: ProjectSummary | null;
  investigation: InvestigationSummary | null;
  actions: WorkspaceActions;
}

function parseSnapshot(data: unknown): WorkspaceSnapshot | null {
  if (typeof data !== 'string') return null;
  try {
    const value = JSON.parse(data) as Partial<WorkspaceSnapshot> | null;
    return value && Array.isArray(value.projects) && value.defaultTarget ? (value as WorkspaceSnapshot) : null;
  } catch {
    return null;
  }
}

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const readUrlTarget = (): WorkspaceTarget | null =>
  typeof window === 'undefined' ? null : readTargetFromSearch(window.location.search);

export function useWorkspaces(enabled: boolean): WorkspacesResult {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [state, setState] = useState<WorkspaceLoadState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [requested, setRequested] = useState<WorkspaceTarget | null>(readUrlTarget);

  const refresh = useCallback(async (): Promise<WorkspaceSnapshot | null> => {
    try {
      const next = await requestJson<WorkspaceSnapshot>(WORKSPACE_API_PATHS.projects);
      setSnapshot(next);
      setState('ready');
      return next;
    } catch (e) {
      setError(errorMessage(e));
      return null;
    }
  }, []);

  // Initial fetch plus the live meta stream. EventSource reconnects on its own.
  useEffect(() => {
    if (!enabled) {
      setState('idle');
      return;
    }
    let disposed = false;
    setState((prev) => (prev === 'ready' ? prev : 'loading'));
    requestJson<WorkspaceSnapshot>(WORKSPACE_API_PATHS.projects)
      .then((next) => {
        if (disposed) return;
        setSnapshot(next);
        setState('ready');
      })
      .catch(() => {
        if (!disposed) setState((prev) => (prev === 'ready' ? prev : 'error'));
      });

    const source = new EventSource(WORKSPACE_API_PATHS.events);
    const onFrame = (message: MessageEvent<unknown>) => {
      const next = parseSnapshot(message.data);
      if (!next || disposed) return;
      setSnapshot(next);
      setState('ready');
    };
    source.addEventListener(WORKSPACE_SSE_EVENT, onFrame as EventListener);
    return () => {
      disposed = true;
      source.close();
    };
  }, [enabled]);

  const target = useMemo(() => resolveTarget(snapshot, requested), [snapshot, requested]);
  const found = useMemo(() => findInvestigation(snapshot, target), [snapshot, target]);

  // Sync requested target when the user navigates with browser Back / Forward.
  useEffect(() => {
    if (!enabled) return;
    const onPopState = () => {
      setRequested(readUrlTarget());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [enabled]);

  // Mirror the shown investigation into the URL, replacing params that named a deleted one.
  useEffect(() => {
    if (!enabled || !target) return;
    if (sameTarget(readUrlTarget(), target)) return;
    window.history.replaceState(window.history.state, '', withTargetInUrl(window.location.href, target));
  }, [enabled, target]);

  const navigateToTarget = useCallback((next: WorkspaceTarget) => {
    if (typeof window !== 'undefined' && !sameTarget(readUrlTarget(), next)) {
      const nextUrl = withNodeInUrl(withTargetInUrl(window.location.href, next), null);
      window.history.pushState(null, '', nextUrl);
    }
    setRequested(next);
  }, []);

  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | null> => {
    try {
      const result = await action();
      setError(null);
      return result;
    } catch (e) {
      setError(errorMessage(e));
      return null;
    }
  }, []);

  const actions = useMemo<WorkspaceActions>(
    () => ({
      select: (next) => navigateToTarget(next),

      createProject: async (name) => {
        const body: CreateProjectRequest = { name };
        const created = await run(() => sendJson<CreateProjectResponse>('POST', WORKSPACE_API_PATHS.projects, body));
        if (!created) return null;
        const next = await refresh();
        return next?.projects.find((p) => p.id === created.project.id) ?? { ...created.project, investigations: [] };
      },

      updateProject: async (projectId, patch) => {
        await run(() => sendJson('PATCH', workspacePaths.project(projectId), patch));
        await refresh();
      },

      deleteProject: async (projectId) => {
        await run(() => sendJson('DELETE', workspacePaths.project(projectId)));
        await refresh();
      },

      createInvestigation: async (projectId, title) => {
        const body: CreateInvestigationRequest = { title };
        const created = await run(() =>
          sendJson<InvestigationResponse>('POST', workspacePaths.investigations(projectId), body),
        );
        if (!created) return null;
        // Refresh first so the new investigation resolves instead of falling back to the default.
        await refresh();
        navigateToTarget({ projectId, investigationId: created.investigation.id });
        return created.investigation;
      },

      updateInvestigation: async (projectId, investigationId, patch) => {
        await run(() => sendJson('PATCH', workspacePaths.investigation(projectId, investigationId), patch));
        await refresh();
      },

      deleteInvestigation: async (projectId, investigationId) => {
        await run(() => sendJson('DELETE', workspacePaths.investigation(projectId, investigationId)));
        await refresh();
      },
    }),
    [navigateToTarget, refresh, run],
  );

  return {
    snapshot,
    state,
    error,
    target,
    project: found?.project ?? null,
    investigation: found?.investigation ?? null,
    actions,
  };
}

export const NEXT_INVESTIGATION_STATUS: Record<InvestigationStatus, InvestigationStatus> = {
  active: 'resolved',
  resolved: 'archived',
  archived: 'active',
};

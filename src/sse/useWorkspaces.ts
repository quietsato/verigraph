import { useCallback, useEffect, useMemo, useState } from 'react';
import { objectiveFromText, type InvestigationSummary, type ProjectSummary, type WorkspaceSnapshot } from '../domain/workspace.ts';
import { requestJson, sendJson } from './http.ts';
import { applyWorkspacePatch, type WorkspacePatch } from '../domain/workspacePatch.ts';
import { reconnectDelay } from './useGraphStream.ts';
import {
  WORKSPACE_API_PATHS,
  WORKSPACE_SSE_EVENT,
  WORKSPACE_PATCH_SSE_EVENT,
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
 * When those params are absent or name an investigation that does not exist, the
 * server's default target is shown instead.
 */

export type WorkspaceLoadState = 'idle' | 'loading' | 'ready' | 'error';

export interface WorkspaceActions {
  select: (target: WorkspaceTarget) => void;
  createProject: (name: string) => Promise<ProjectSummary | null>;
  updateProject: (projectId: string, patch: UpdateProjectRequest) => Promise<void>;
  /** With `ask`, `text` is the objective in the user's words: it also becomes O1, flagged for the agent with `ask`. */
  /** `title` names the investigation when the first line of `text` should not. */
  createInvestigation: (projectId: string, text: string, ask?: string, title?: string) => Promise<InvestigationSummary | null>;
  updateInvestigation: (projectId: string, investigationId: string, patch: UpdateInvestigationRequest) => Promise<void>;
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

export function useWorkspaces(): WorkspacesResult {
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

  // Initial fetch plus the live meta stream. Every connect starts with a snapshot, so reopening catches up.
  useEffect(() => {
    let disposed = false;
    // The stream's own snapshot that patches apply to; REST replies never replace it.
    let base: WorkspaceSnapshot | null = null;
    setState((prev) => (prev === 'ready' ? prev : 'loading'));
    requestJson<WorkspaceSnapshot>(WORKSPACE_API_PATHS.projects)
      .then((next) => {
        if (disposed || base) return;
        setSnapshot(next);
        setState('ready');
      })
      .catch(() => {
        if (!disposed) setState((prev) => (prev === 'ready' ? prev : 'error'));
      });

    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const onFrame = (message: MessageEvent<unknown>) => {
      const next = parseSnapshot(message.data);
      if (!next || disposed) return;
      base = next;
      attempt = 0;
      setSnapshot(next);
      setState('ready');
    };
    const onPatch = (message: MessageEvent<unknown>) => {
      if (disposed || !base || typeof message.data !== 'string') return;
      base = applyWorkspacePatch(base, JSON.parse(message.data) as WorkspacePatch);
      setSnapshot(base);
    };
    const open = () => {
      if (disposed) return;
      const es = new EventSource(`${WORKSPACE_API_PATHS.events}?patch=1`);
      source = es;
      es.addEventListener(WORKSPACE_SSE_EVENT, onFrame as EventListener);
      es.addEventListener(WORKSPACE_PATCH_SSE_EVENT, onPatch as EventListener);
      es.onerror = () => {
        // The browser retries a dropped connection itself, but gives up for good on an error response such as a proxy's 502.
        if (disposed || source !== es || es.readyState !== EventSource.CLOSED) return;
        es.close();
        source = null;
        retryTimer = setTimeout(open, reconnectDelay(attempt));
        attempt += 1;
      };
    };
    open();
    return () => {
      disposed = true;
      source?.close();
      clearTimeout(retryTimer);
    };
  }, []);

  const target = useMemo(() => resolveTarget(snapshot, requested), [snapshot, requested]);
  const found = useMemo(() => findInvestigation(snapshot, target), [snapshot, target]);

  // Sync requested target when the user navigates with browser Back / Forward.
  useEffect(() => {
    const onPopState = () => {
      setRequested(readUrlTarget());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Mirror the shown investigation into the URL, replacing params that named one that does not exist.
  useEffect(() => {
    if (!target) return;
    if (sameTarget(readUrlTarget(), target)) return;
    window.history.replaceState(window.history.state, '', withTargetInUrl(window.location.href, target));
  }, [target]);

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

      createInvestigation: async (projectId, text, ask, title) => {
        const objective = ask === undefined ? null : objectiveFromText(text);
        const body: CreateInvestigationRequest = { title: title ?? objective?.title ?? text };
        const created = await run(() =>
          sendJson<InvestigationResponse>('POST', workspacePaths.investigations(projectId), body),
        );
        if (!created) return null;
        if (objective) {
          // The investigation stays even if this fails, so the form closes and a retry does not make a second one.
          const investigationId = created.investigation.id;
          await run(async () => {
            const { node } = await sendJson<{ node: { id: string } }>('POST', workspacePaths.graph(projectId, investigationId, '/objectives'), objective);
            await sendJson('POST', workspacePaths.graphNodeRequestAgent(projectId, investigationId, node.id), { ask });
          });
        }
        // Refresh first so the new investigation resolves instead of falling back to the default.
        await refresh();
        navigateToTarget({ projectId, investigationId: created.investigation.id });
        return created.investigation;
      },

      updateInvestigation: async (projectId, investigationId, patch) => {
        await run(() => sendJson('PATCH', workspacePaths.investigation(projectId, investigationId), patch));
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

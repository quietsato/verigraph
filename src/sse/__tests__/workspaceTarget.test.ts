import { describe, expect, it } from 'vitest';
import type { InvestigationSummary, WorkspaceSnapshot } from '../../domain/workspace.ts';
import { readTargetFromSearch, resolveTarget, sameTarget, withTargetInUrl } from '../workspaceTarget.ts';

const TS = '2026-01-01T00:00:00Z';
const inv = (projectId: string, id: string): InvestigationSummary => ({
  id,
  projectId,
  title: id,
  status: 'active',
  createdAt: TS,
  updatedAt: TS,
  nodeCount: 0,
  edgeCount: 0,
  graphVersion: 0,
  activeSessions: [],
});

const snapshot: WorkspaceSnapshot = {
  projects: [
    { id: 'demo', name: 'Demo', createdAt: TS, updatedAt: TS, investigations: [inv('demo', 'inc-4127')] },
    { id: 'payments', name: 'Payments', createdAt: TS, updatedAt: TS, investigations: [inv('payments', 'db-lag')] },
  ],
  defaultTarget: { projectId: 'demo', investigationId: 'inc-4127' },
};

describe('workspace target', () => {
  it('reads both params from the query string', () => {
    expect(readTargetFromSearch('?node=H1&project=payments&investigation=db-lag')).toEqual({
      projectId: 'payments',
      investigationId: 'db-lag',
    });
    expect(readTargetFromSearch('?project=payments')).toBeNull();
  });

  it('writes the target while preserving other query params', () => {
    const href = withTargetInUrl('http://localhost:5173/?debug=1', { projectId: 'demo', investigationId: 'inc-4127' });
    const params = new URL(href).searchParams;
    expect(params.get('debug')).toBe('1');
    expect(params.get('project')).toBe('demo');
    expect(params.get('investigation')).toBe('inc-4127');
    expect(new URL(withTargetInUrl(href, null)).search).toBe('?debug=1');
  });

  it('keeps an existing target and falls back for missing ones', () => {
    const wanted = { projectId: 'payments', investigationId: 'db-lag' };
    expect(resolveTarget(snapshot, wanted)).toBe(wanted);
    expect(resolveTarget(snapshot, { projectId: 'payments', investigationId: 'deleted' })).toEqual(snapshot.defaultTarget);
    expect(resolveTarget(snapshot, null)).toEqual(snapshot.defaultTarget);
    expect(resolveTarget(null, wanted)).toBeNull();

    const withoutDefault = { ...snapshot, defaultTarget: { projectId: 'gone', investigationId: 'gone' } };
    expect(resolveTarget(withoutDefault, null)).toEqual({ projectId: 'demo', investigationId: 'inc-4127' });
    expect(sameTarget(resolveTarget(snapshot, null), snapshot.defaultTarget)).toBe(true);
  });
});

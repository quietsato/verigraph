import { describe, expect, it } from 'vitest';
import type { WorkspaceSnapshot } from '../workspace.ts';
import { applyWorkspacePatch, diffWorkspace } from '../workspacePatch.ts';

const inv = (id: string, extra: object = {}) => ({ id, title: id, nodeCount: 0, ...extra });
const snap = (projects: object[], extra: object = {}) =>
  ({ projects, defaultTarget: { projectId: 'demo', investigationId: 'inc-1' }, ...extra }) as unknown as WorkspaceSnapshot;

describe('diffWorkspace', () => {
  it('rebuilds the new snapshot from the old one and the patch', () => {
    const from = snap([
      { id: 'a', name: 'A', investigations: [inv('1'), inv('2', { archived: true })] },
      { id: 'b', name: 'B', investigations: [] },
      { id: 'constructor', name: 'K', investigations: [] },
    ], { linkableAgents: [{ id: 'x' }] });
    const to = snap([
      { id: 'b', name: 'B', investigations: [inv('3')] },
      { id: 'a', name: 'A', investigations: [inv('2', { nodeCount: 4 }), inv('1')] },
      { id: '__proto__', name: 'P', investigations: [inv('constructor')] },
    ]);
    const patch = diffWorkspace(from, to);
    expect(patch).toBeTruthy();
    expect(applyWorkspacePatch(from, patch!)).toEqual(to);
    expect(applyWorkspacePatch(to, diffWorkspace(to, from)!)).toEqual(from);
  });

  it('sends nothing for an unchanged snapshot and asks for the whole one when a value is null', () => {
    const s = snap([{ id: 'a', name: 'A', investigations: [inv('1')] }]);
    expect(diffWorkspace(s, s)).toBeUndefined();
    expect(diffWorkspace(s, snap([{ id: 'a', name: null, investigations: [] }]))).toBeNull();
  });
});

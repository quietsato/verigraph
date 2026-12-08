import { expect, it } from 'vitest';
import type { GraphNode } from '../../src/domain/types.ts';
import type { DraftStore, Line } from '../answerDrafter.ts';
import { MemoryEventLog } from '../eventLog.ts';
import { createLoopInspector, evaluate, parseDeclaration, type Declaration } from '../loopInspector.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';

const NOW = '2026-03-20T12:00:00.000Z';
const since = (at: string, viewed: number): Line => ({ type: 'since', projectId: 'p', investigationId: 'i', at, updated: 2, viewed });
const days = (n: number, viewed: number, from = 19) => Array.from({ length: n }, (_, i) => since(`2026-03-${String(from - i).padStart(2, '0')}T09:00:00.000Z`, viewed));
const reasons = (lines: Line[], declarations: Declaration[] = []) => evaluate(lines, declarations, 'p', NOW).map((t) => t.reason);

it('fires a metric nobody declared when it had enough chances and was never used, or is used less than before', () => {
  expect(reasons(days(4, 0))).toEqual([]);
  expect(reasons(days(5, 0))).toEqual(['unused']);
  expect(reasons(days(5, 1))).toEqual([]);
  // Used every time in the week before, three times out of five in this one.
  expect(reasons([...days(5, 1, 12), ...days(3, 1), ...days(2, 0, 16)])).toEqual(['declined']);
  // Another project's records do not count.
  expect(reasons(days(5, 0).map((l) => ({ ...l, projectId: 'q' })))).toEqual([]);
});

it('fires a declared change on its count or its date, and leaves its metric alone otherwise', () => {
  const declared = (opportunities: number, deadline: string): Declaration => ({ investigationId: 'i', nodeId: 'H2', metric: 'since-review', opportunities, deadline, since: '2026-03-15T00:00:00.000Z' });
  expect(evaluate(days(5, 0), [declared(5, '2026-04-01')], 'p', NOW)).toEqual([{ key: 'i/H2', metric: 'since-review', reason: 'due-count', opportunities: 5, uses: 0, target: 'p/i/H2' }]);
  expect(reasons(days(5, 0), [declared(10, '2026-03-20')])).toEqual(['due-date']);
  // Not due yet: the unused metric stays quiet, since the declaration says when to look.
  expect(reasons(days(5, 0), [declared(10, '2026-04-01')])).toEqual([]);
  // Chances before the declaration are not counted toward it.
  expect(reasons(days(5, 0), [{ ...declared(5, '2026-04-01'), since: '2026-03-18T00:00:00.000Z' }])).toEqual([]);
});

it('reads a declaration only from an open hypothesis that names a known metric', () => {
  const node = (patch: object) => ({ id: 'H2', kind: 'hypothesis', status: 'pending', title: 't', createdAt: NOW, updatedAt: NOW, detail: 'Why.\n\ninspect: since-review 10 2026-12-23\n', ...patch }) as unknown as GraphNode;
  expect(parseDeclaration('i', node({}))).toEqual({ investigationId: 'i', nodeId: 'H2', metric: 'since-review', opportunities: 10, deadline: '2026-12-23', since: NOW });
  expect(parseDeclaration('i', node({ status: 'validated' }))).toBeUndefined();
  expect(parseDeclaration('i', node({ kind: 'evidence' }))).toBeUndefined();
  expect(parseDeclaration('i', node({ detail: 'inspect: unknown-metric 10 2026-12-23' }))).toBeUndefined();
  expect(parseDeclaration('i', node({ detail: 'We will inspect: since-review 10 2026-12-23' }))).toBeUndefined();
});

it('counts only after the user did something, and records the same trigger once a week', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { id: projectId } = registry.createProject({ name: 'P' });
  const lines: Line[] = [];
  const store: DraftStore = { read: () => lines, append: (line) => void lines.push(line) };
  let now = NOW;
  const inspector = createLoopInspector({ registry, store, now: () => now });
  const runs = () => lines.filter((l) => l.type === 'inspect');

  inspector.inspect(projectId);
  expect(runs()).toEqual([]);

  lines.push(...days(5, 0).map((l) => ({ ...l, projectId })));
  inspector.inspect(projectId);
  expect(runs()).toHaveLength(1);
  expect(runs()[0]).toMatchObject({ projectId, at: NOW, triggers: [{ key: 'since-review:unused', opportunities: 5, uses: 0 }] });

  // Nothing new from the user: the next hour does not even count.
  now = '2026-03-20T13:00:00.000Z';
  inspector.inspect(projectId);
  expect(runs()).toHaveLength(1);

  // The user is back, the feature still unused: the run is recorded, the trigger is not repeated.
  lines.push({ ...since('2026-03-20T13:30:00.000Z', 0), projectId });
  now = '2026-03-20T14:00:00.000Z';
  inspector.inspect(projectId);
  expect(runs()).toHaveLength(2);
  expect(runs()[1]).toMatchObject({ triggers: [] });
});

import { expect, it } from 'vitest';
import type { Line } from '../answerDrafter.ts';
import { MemoryEventLog } from '../eventLog.ts';
import { buildHumanInstructionsReport, buildMemoReport, runOperation } from '../graphOperations.ts';
import { computeKpis } from '../kpis.ts';
import { createKpiWatch } from '../kpiWatch.ts';
import { contextOf } from '../loopInspection.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';

it('records what moved on the last whole day against the week before, once each, every 12 hours the user was around', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const lines: Line[] = [];
  const store = { read: () => [...lines], append: (line: Line) => void lines.push(line) };
  // 2026-12-02 to 12-08: every day the reader opened 8 of 10 changes and clicked the history view, and drafts used 1,000 tokens.
  for (let day = 2; day <= 8; day += 1) {
    const at = `2026-12-0${day}T10:00:00Z`;
    lines.push({ type: 'since', projectId: 'vg', investigationId: 'inv', at, updated: 10, viewed: 8 }, { type: 'ui', projectId: 'vg', investigationId: 'inv', at, variant: 'node-history', action: 'use' }, { type: 'usage', projectId: 'vg', at, by: 'draft', tokens: 1000, costUsd: 0 });
  }
  // 12-09: 1 of 10 opened, no history clicks, and one draft of 245,000 tokens.
  lines.push({ type: 'since', projectId: 'vg', investigationId: 'inv', at: '2026-12-09T10:00:00Z', updated: 10, viewed: 1 }, { type: 'usage', projectId: 'vg', at: '2026-12-09T23:00:00Z', by: 'draft', tokens: 245_000, costUsd: 0 });
  let now = '2026-12-10T01:00:00Z';
  const watch = createKpiWatch({ registry, store, now: () => now });

  watch.watch('vg');
  const keys = (i: number) => (lines.filter((l) => l.type === 'kpi-watch')[i] as Extract<Line, { type: 'kpi-watch' }>).changes.map((c) => c.key).sort();
  expect(keys(0)).toEqual(['call:draft:2026-12-09T23:00:00Z', 'since-viewed:2026-12-09', 'tokens:2026-12-09', 'ui:node-history:2026-12-09']);
  // No investigation is chosen for it, so it only records.
  expect(lines.at(-1)).not.toHaveProperty('memo');
  expect(Object.keys(registry.getInvestigation('vg', 'inv')!.store.getGraph().memos ?? {})).toEqual([]);

  // Within 12 hours nothing runs; after them, with the user back, the same changes are not recorded again.
  now = '2026-12-10T12:00:00Z';
  watch.watch('vg');
  expect(lines.filter((l) => l.type === 'kpi-watch')).toHaveLength(1);
  lines.push({ type: 'since', projectId: 'vg', investigationId: 'inv', at: '2026-12-10T13:00:00Z', updated: 1, viewed: 1 });
  now = '2026-12-10T14:00:00Z';
  watch.watch('vg');
  expect(keys(1)).toEqual([]);

  // Without the user, a later run records nothing.
  now = '2026-12-11T03:00:00Z';
  watch.watch('vg');
  expect(lines.filter((l) => l.type === 'kpi-watch')).toHaveLength(2);
});

it('takes a day the user did nothing as a day off, not as counts that stopped', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const lines: Line[] = [];
  const store = { read: () => [...lines], append: (line: Line) => void lines.push(line) };
  for (let day = 2; day <= 8; day += 1) lines.push({ type: 'ui', projectId: 'vg', investigationId: 'inv', at: `2026-12-0${day}T10:00:00Z`, variant: 'node-history', action: 'use' });
  lines.push({ type: 'since', projectId: 'vg', investigationId: 'inv', at: '2026-12-10T00:30:00Z', updated: 1, viewed: 1 });
  createKpiWatch({ registry, store, now: () => '2026-12-10T01:00:00Z' }).watch('vg');
  expect(lines.at(-1)).toMatchObject({ type: 'kpi-watch', changes: [] });
});

it('leaves what moved as a memo in the chosen investigation, kept out of the user\'s instructions, and counts the memos an agent turned into nodes', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { runtime } = registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'other', title: 'Other' });
  expect(() => registry.updateProject('vg', { kpiWatchInvestigation: 'missing' })).toThrow(/no investigation/);
  registry.updateProject('vg', { kpiWatchInvestigation: 'inv' });
  const lines: Line[] = [];
  const store = { read: () => [...lines], append: (line: Line) => void lines.push(line) };
  for (let day = 2; day <= 8; day += 1) lines.push({ type: 'ui', projectId: 'vg', investigationId: 'inv', at: `2026-12-0${day}T10:00:00Z`, variant: 'node-history', action: 'use' });
  lines.push({ type: 'since', projectId: 'vg', investigationId: 'inv', at: '2026-12-09T10:00:00Z', updated: 1, viewed: 1 });
  createKpiWatch({ registry, store, now: () => '2026-12-10T01:00:00Z' }).watch('vg');

  const line = lines.at(-1) as Extract<Line, { type: 'kpi-watch' }>;
  expect(line.memo).toEqual({ investigationId: 'inv', id: expect.any(String) });
  const memo = runtime.store.getGraph().memos![line.memo!.id]!;
  expect(memo.text).toContain('| ui:node-history | stopped | 1 | 0 |');
  expect(memo.createdBy).toMatchObject({ sessionId: 'kpi-watch' });
  expect(buildMemoReport(runtime.store.getGraph())?.memos).toEqual([expect.objectContaining({ id: memo.id, from: 'kpi-watch' })]);
  expect(Object.keys(registry.getInvestigation('vg', 'other')!.store.getGraph().memos ?? {})).toEqual([]);
  expect(computeKpis(registry, lines, 'vg', new Date('2026-12-10T02:00:00Z')).kpiWatch).toMatchObject({ memos: 1, acted: 0 });

  const ctx = contextOf(registry, runtime);
  const added = runOperation(ctx, 'verigraph_add_hypothesis', { title: 'The history view moved behind a menu' }) as { node: { id: string } };
  runOperation(ctx, 'verigraph_resolve_memo', { id: memo.id, nodeIds: [added.node.id], note: 'Looking into it' });
  expect(computeKpis(registry, lines, 'vg', new Date('2026-12-10T02:00:00Z')).kpiWatch).toMatchObject({ memos: 1, acted: 1 });
  expect(buildHumanInstructionsReport(runtime.store.getGraph())?.humanInstructions.archivedMemos ?? []).toEqual([]);

  registry.updateProject('vg', { kpiWatchInvestigation: null });
  expect(registry.getProject('vg')).not.toHaveProperty('kpiWatchInvestigation');
});

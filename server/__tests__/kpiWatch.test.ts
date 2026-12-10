import { expect, it } from 'vitest';
import type { Line } from '../answerDrafter.ts';
import { MemoryEventLog } from '../eventLog.ts';
import { createKpiWatch } from '../kpiWatch.ts';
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

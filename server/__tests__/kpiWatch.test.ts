import { expect, it } from 'vitest';
import type { Line } from '../answerDrafter.ts';
import { MemoryEventLog } from '../eventLog.ts';
import { buildHumanInstructionsReport, buildMemoReport, runOperation } from '../graphOperations.ts';
import { computeKpis } from '../kpis.ts';
import type { LaunchInput } from '../herdrLaunch.ts';
import { createKpiWatch } from '../kpiWatch.ts';
import { contextOf } from '../loopInspection.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';

it('records what moved on the last whole day against the week before, once each, every 12 hours the user was around', async () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const lines: Line[] = [];
  const store = { read: () => [...lines], append: (line: Line) => void lines.push(line) };
  // 2026-12-02 to 12-08: every day the reader opened 8 of 10 changes and clicked the history view, and drafts used 1,000 tokens.
  for (let day = 2; day <= 8; day += 1) {
    const at = `2026-12-0${day}T10:00:00Z`;
    lines.push({ type: 'since', projectId: 'vg', investigationId: 'inv', at, updated: 10, viewed: 8 }, { type: 'ui', projectId: 'vg', investigationId: 'inv', at, variant: 'node-history', action: 'use' }, { type: 'usage', projectId: 'vg', at, by: 'draft', tokens: 1000, costUsd: 0 });
  }
  // The graph streams sent 100 kB an hour, and 300 kB an hour on 12-09; the project list stream and another project's graph stream do not count.
  const stream = (projectId: string, stream: 'workspaces' | 'graph', at: string, bytes: number): Line => ({ type: 'stream', projectId, stream, at, bytes, ms: 3 * 3_600_000, patch: false });
  for (let day = 2; day <= 9; day += 1) lines.push(stream('', 'workspaces', `2026-12-0${day}T11:00:00Z`, day === 9 ? 3_000 : 3_000_000), stream('vg', 'graph', `2026-12-0${day}T11:00:00Z`, day === 9 ? 900_000 : 300_000));
  lines.push(stream('other', 'graph', '2026-12-08T11:00:00Z', 100_000_000));
  // 12-09: 1 of 10 opened, no history clicks, and one draft of 245,000 tokens.
  lines.push({ type: 'since', projectId: 'vg', investigationId: 'inv', at: '2026-12-09T10:00:00Z', updated: 10, viewed: 1 }, { type: 'usage', projectId: 'vg', at: '2026-12-09T23:00:00Z', by: 'draft', tokens: 245_000, costUsd: 0 });
  let now = '2026-12-10T01:00:00Z';
  const watch = createKpiWatch({ registry, store, now: () => now });

  await watch.watch('vg');
  const keys = (i: number) => (lines.filter((l) => l.type === 'kpi-watch')[i] as Extract<Line, { type: 'kpi-watch' }>).changes.map((c) => c.key).sort();
  expect(keys(0)).toEqual(['call:draft:2026-12-09T23:00:00Z', 'since-viewed:2026-12-09', 'stream-bytes-per-hour:2026-12-09', 'tokens:2026-12-09', 'ui:node-history:2026-12-09']);
  // No investigation is chosen for it, so it only records.
  expect(lines.at(-1)).not.toHaveProperty('memo');
  expect(Object.keys(registry.getInvestigation('vg', 'inv')!.store.getGraph().memos ?? {})).toEqual([]);

  // Within 12 hours nothing runs; after them, with the user back, the same changes are not recorded again.
  now = '2026-12-10T12:00:00Z';
  await watch.watch('vg');
  expect(lines.filter((l) => l.type === 'kpi-watch')).toHaveLength(1);
  lines.push({ type: 'since', projectId: 'vg', investigationId: 'inv', at: '2026-12-10T13:00:00Z', updated: 1, viewed: 1 });
  now = '2026-12-10T14:00:00Z';
  await watch.watch('vg');
  expect(keys(1)).toEqual([]);

  // Without the user, a later run records nothing.
  now = '2026-12-11T03:00:00Z';
  await watch.watch('vg');
  expect(lines.filter((l) => l.type === 'kpi-watch')).toHaveLength(2);
});

it('takes a day the user did nothing as a day off, not as counts that stopped', async () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const lines: Line[] = [];
  const store = { read: () => [...lines], append: (line: Line) => void lines.push(line) };
  for (let day = 2; day <= 8; day += 1) lines.push({ type: 'ui', projectId: 'vg', investigationId: 'inv', at: `2026-12-0${day}T10:00:00Z`, variant: 'node-history', action: 'use' });
  lines.push({ type: 'since', projectId: 'vg', investigationId: 'inv', at: '2026-12-10T00:30:00Z', updated: 1, viewed: 1 });
  await createKpiWatch({ registry, store, now: () => '2026-12-10T01:00:00Z' }).watch('vg');
  expect(lines.at(-1)).toMatchObject({ type: 'kpi-watch', changes: [] });
});

it('leaves what moved as a memo in the chosen investigation, kept out of the user\'s instructions, and counts the memos an agent turned into nodes', async () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { runtime } = registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'other', title: 'Other' });
  expect(() => registry.updateProject('vg', { kpiWatchInvestigation: 'missing' })).toThrow(/no investigation/);
  registry.updateProject('vg', { kpiWatchInvestigation: 'inv' });
  const lines: Line[] = [];
  const store = { read: () => [...lines], append: (line: Line) => void lines.push(line) };
  for (let day = 2; day <= 8; day += 1) lines.push({ type: 'ui', projectId: 'vg', investigationId: 'inv', at: `2026-12-0${day}T10:00:00Z`, variant: 'node-history', action: 'use' });
  lines.push({ type: 'since', projectId: 'vg', investigationId: 'inv', at: '2026-12-09T10:00:00Z', updated: 1, viewed: 1 });
  await createKpiWatch({ registry, store, now: () => '2026-12-10T01:00:00Z' }).watch('vg');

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

it('opens an investigation for what moved and starts an agent in it, then writes to it while it is active, and opens the next one once it is resolved', async () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  registry.setHerdrSettings({ watch: ['local'], send: ['local'] });
  registry.setLaunchDir('vg', process.cwd());
  registry.updateProject('vg', { kpiWatchLaunch: 'local' });
  const started: LaunchInput[] = [];
  let blocked = false;
  const launchAgent = async (input: LaunchInput) => (started.push(input), { conversationId: `c${started.length}`, name: 'kpi', paneId: 'p1', blocked });
  const lines: Line[] = [];
  const store = { read: () => [...lines], append: (line: Line) => void lines.push(line) };
  // Each run sees the user around and one large draft it has not seen.
  const run = async (at: string) => {
    const before = (ms: number) => new Date(Date.parse(at) - ms).toISOString();
    lines.push({ type: 'since', projectId: 'vg', investigationId: 'inv', at: before(3_600_000), updated: 1, viewed: 1 }, { type: 'usage', projectId: 'vg', at: before(1_800_000), by: 'draft', tokens: 200_000, costUsd: 0 });
    await createKpiWatch({ registry, store, launchAgent, now: () => at }).watch('vg');
    return lines.at(-1) as Extract<Line, { type: 'kpi-watch' }>;
  };

  const first = await run('2026-12-10T12:00:00Z');
  const opened = first.opened!.investigationId;
  expect(first.opened).toEqual({ investigationId: opened, launched: true });
  expect(first.memo?.investigationId).toBe(opened);
  expect(registry.getProject('vg')?.kpiWatchInvestigation).toBe(opened);
  expect(started).toEqual([expect.objectContaining({ projectId: 'vg', investigationId: opened, target: 'local', cwd: process.cwd(), worktree: true })]);
  expect(registry.getInvestigation('vg', opened)?.meta).toMatchObject({ assignee: { conversationId: 'c1' } });

  const second = await run('2026-12-11T00:00:00Z');
  expect(second.opened).toBeUndefined();
  expect(second.memo?.investigationId).toBe(opened);
  expect(started).toHaveLength(1);

  registry.updateInvestigation('vg', opened, { status: 'resolved' });
  const third = await run('2026-12-11T12:00:00Z');
  expect(third.opened).toMatchObject({ launched: true });
  expect(third.opened!.investigationId).not.toBe(opened);
  expect(started).toHaveLength(2);
  expect(computeKpis(registry, lines, 'vg', new Date('2026-12-11T13:00:00Z')).kpiWatch).toMatchObject({ opened: [opened, third.opened!.investigationId], launched: 2, settled: 1 });

  // Sending turned off since: the investigation is still opened, and why no agent started is kept.
  registry.updateInvestigation('vg', third.opened!.investigationId, { status: 'resolved' });
  registry.setHerdrSettings({ watch: ['local'], send: [] });
  const fourth = await run('2026-12-12T00:00:00Z');
  expect(fourth.opened).toMatchObject({ launched: false, reason: 'not-allowed' });
  expect(started).toHaveLength(2);

  // With sending back on, the next move starts an agent in that investigation rather than opening another; one stopped at a prompt is not counted as working.
  registry.setHerdrSettings({ watch: ['local'], send: ['local'] });
  blocked = true;
  const fifth = await run('2026-12-12T12:00:00Z');
  expect(fifth.opened).toEqual({ investigationId: fourth.opened!.investigationId, launched: false, reason: 'blocked' });
  expect(registry.getInvestigation('vg', fourth.opened!.investigationId)?.meta.assignee).toMatchObject({ conversationId: 'c3' });
  expect(computeKpis(registry, lines, 'vg', new Date('2026-12-12T13:00:00Z')).kpiWatch).toMatchObject({ opened: [opened, third.opened!.investigationId, fourth.opened!.investigationId], launched: 2 });
});

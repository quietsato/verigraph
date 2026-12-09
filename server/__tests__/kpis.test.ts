import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { KPI_API_PATH, SINCE_REVIEW_API_PATH, UI_USE_API_PATH, type KpiReport, type LaunchOutcome } from '../../src/sse/protocol.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { listen } from './sseTestClient.ts';
import type { GraphEvent } from '../../src/domain/events.ts';
import type { Line } from '../answerDrafter.ts';
import { MemoryEventLog } from '../eventLog.ts';
import { computeKpis } from '../kpis.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';

const agent = { sessionId: 'a1', label: 'claude-code' };

/** The node `id` asked at `askedAt`, answered by `by` at `answeredAt`. */
const answered = (id: string, askedAt: string, answeredAt: string, by: object): GraphEvent =>
  ({
    id: `evt-${id}`,
    seq: 1,
    timestamp: answeredAt,
    type: 'node_updated',
    payload: {
      nodeId: id,
      patch: {},
      node: {
        id,
        kind: 'next_action',
        title: 'Ship it',
        createdAt: askedAt,
        updatedAt: answeredAt,
        createdBy: agent,
        awaitingHuman: { ask: 'Merge it?', options: ['Merge', 'Wait'], requestedAt: askedAt, requestedBy: agent, response: { outcome: 'respond', option: 'Merge', respondedAt: answeredAt, respondedBy: by } },
      },
    },
  }) as unknown as GraphEvent;

it('counts the user\'s own answers, their wait and the drafts\' tokens within the days asked for', () => {
  const eventLog = new MemoryEventLog();
  const registry = new WorkspaceRegistry({ eventLog });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const human = { sessionId: 'human', kind: 'human' };
  eventLog.append('vg', 'inv', answered('A1', '2026-12-06T10:00:00Z', '2026-12-06T10:02:00Z', human));
  eventLog.append('vg', 'inv', answered('A2', '2026-12-07T09:00:00Z', '2026-12-07T09:10:00Z', human));
  // Too old for two days, and an agent's answer never counts.
  eventLog.append('vg', 'inv', answered('A3', '2026-12-01T09:00:00Z', '2026-12-01T09:01:00Z', human));
  eventLog.append('vg', 'inv', answered('A4', '2026-12-07T09:00:00Z', '2026-12-07T09:30:00Z', agent));
  const lines: Line[] = [
    { type: 'draft', key: 'k1', projectId: 'vg', at: '2026-12-07T08:00:00Z', ask: 'Merge it?', option: 'Merge', text: '' },
    { type: 'match', key: 'k1', projectId: 'vg', at: '2026-12-07T10:00:00Z', by: 'option', match: true, first: false },
    { type: 'usage', projectId: 'vg', at: '2026-12-07T08:00:00Z', by: 'draft', tokens: 300, costUsd: 0.02 },
    { type: 'usage', projectId: 'vg', at: '2026-12-07T10:00:00Z', by: 'judge', tokens: 100, costUsd: 0.01 },
    { type: 'usage', projectId: 'other', at: '2026-12-07T10:00:00Z', by: 'judge', tokens: 999, costUsd: 1 },
    { type: 'since', projectId: 'vg', investigationId: 'inv', at: '2026-12-07T11:00:00Z', updated: 3, viewed: 2 },
    { type: 'since', projectId: 'vg', investigationId: 'inv', at: '2026-12-07T11:30:00Z', updated: 1, viewed: 1 },
    { type: 'since', projectId: 'vg', investigationId: 'inv', at: '2026-12-01T11:00:00Z', updated: 9, viewed: 0 },
    { type: 'ui', projectId: 'vg', investigationId: 'inv', at: '2026-12-06T11:00:00Z', variant: 'node-history', action: 'open' },
    { type: 'ui', projectId: 'vg', investigationId: 'inv', at: '2026-12-07T11:00:00Z', variant: 'node-history', action: 'use' },
    { type: 'ui', projectId: 'vg', investigationId: 'inv', at: '2026-12-07T11:10:00Z', variant: 'events-split', action: 'open' },
    { type: 'ui', projectId: 'vg', investigationId: 'inv', at: '2026-12-01T11:00:00Z', variant: 'events-split', action: 'use' },
    { type: 'inspect', projectId: 'vg', at: '2026-12-07T12:00:00Z', triggers: [{ key: 'since-review:unused', metric: 'since-review', reason: 'unused', opportunities: 5, uses: 0 }] },
    { type: 'inspect', projectId: 'vg', at: '2026-12-07T13:00:00Z', triggers: [] },
    { type: 'inspect', projectId: 'vg', at: '2026-12-01T12:00:00Z', triggers: [] },
    { type: 'inspection', projectId: 'vg', at: '2026-12-07T12:00:01Z', key: 'since-review:unused', metric: 'since-review', verdict: 'fix', investigationId: 'i1', nodeId: 'A1' },
    { type: 'inspection', projectId: 'vg', at: '2026-12-07T12:00:02Z', key: 'draft-match:unused', metric: 'draft-match', verdict: 'keep' },
    { type: 'inspection', projectId: 'vg', at: '2026-12-07T12:00:03Z', key: 'draft-match:declined', metric: 'draft-match', error: 'timed out' },
    { type: 'usage', projectId: 'vg', at: '2026-12-07T12:00:04Z', by: 'inspect', tokens: 50, costUsd: 0 },
    { type: 'inspection-outcome', projectId: 'vg', at: '2026-12-07T12:30:00Z', key: 'since-review:unused', investigationId: 'i1', verdict: 'fix', first: 'keep' },
    { type: 'inspection-outcome', projectId: 'vg', at: '2026-12-07T12:40:00Z', key: 'since-review:unused', investigationId: 'i1', verdict: 'fix', first: 'keep', final: 'fix' },
  ];

  const report = computeKpis(registry, lines, 'vg', new Date('2026-12-07T12:00:00Z'), 2);

  expect(report).toMatchObject({ days: 2, answered: 2, answerMinutes: { median: 10, p90: 10 }, tokens: 450, draftTokens: 300, sinceReview: { updated: 4, viewed: 3 }, uiUse: { 'node-history': { open: 1, use: 1 }, 'events-split': { open: 1, use: 0 }, 'new-investigation': { open: 0, use: 0 } }, inspections: { runs: 2, triggers: [{ key: 'since-review:unused', at: '2026-12-07T12:00:00Z' }], inspected: 2, opened: 1, acted: 1, tokens: 50 }, byKind: { merge: { draft: 1, first: 0, compared: 1 } } });
  expect(report.costUsd).toBeCloseTo(0.03);
  expect(report.daily).toEqual([
    { day: '2026-12-06', answered: 1, medianMinutes: 2, tokens: 0, sinceViewedRate: null, uiUse: { 'node-history': 0, 'events-split': 0, 'new-investigation': 0, 'event-cause': 0, 'event-diff': 0 }, oneClickRate: null },
    { day: '2026-12-07', answered: 1, medianMinutes: 10, tokens: 450, sinceViewedRate: 0.75, uiUse: { 'node-history': 1, 'events-split': 0, 'new-investigation': 0, 'event-cause': 0, 'event-diff': 0 }, oneClickRate: null },
  ]);
  expect(computeKpis(registry, lines, 'vg', new Date('2026-12-07T12:00:00Z')).days).toBe(7);
});

it('counts each created investigation once, with its last failure and a later start from its menu', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const at = '2026-12-07T10:00:00Z';
  const launch = (investigationId: string, via: 'create' | 'menu' | 'quick-task', outcome: LaunchOutcome, custom?: boolean): Line => ({ type: 'launch', projectId: 'vg', investigationId, at, via, outcome, custom });
  const lines = [
    launch('i1', 'create', 'ok', true),
    launch('i2', 'create', 'blocked'),
    launch('i3', 'create', 'no-dir'),
    launch('i3', 'create', 'login'),
    launch('i3', 'menu', 'ok'),
    launch('i4', 'create', 'skipped'),
    launch('i5', 'menu', 'ok'),
    launch('q1', 'quick-task', 'ok'),
    launch('q2', 'quick-task', 'failed'),
  ];
  const report = computeKpis(registry, lines, 'vg', new Date('2026-12-07T12:00:00Z'), 1);
  expect(report.launches).toEqual({ created: 4, started: 2, failed: 1, recovered: 1, custom: 1, reasons: { login: 1 }, quickTasks: 1 });
  expect(report.daily[0]?.oneClickRate).toBe(0.5);
});

it('records a "mark as seen" for the KPIs and refuses one that claims more opened nodes than changed', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vg-kpis-'));
  const draftsFile = path.join(dir, 'drafts.jsonl');
  const server = createScenarioServer({ intervalMs: 20, draftsFile });
  const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
  try {
    const post = (body: object) => fetch(`${http.baseUrl}${SINCE_REVIEW_API_PATH}`, { method: 'POST', body: JSON.stringify(body) });
    const review = { projectId: 'demo', investigationId: 'inc-4127', updated: 4, viewed: 3 };
    expect((await post(review)).status).toBe(200);
    expect((await post({ ...review, viewed: 5 })).status).toBe(400);
    expect((await post({ ...review, investigationId: 'missing' })).status).toBe(404);
    const report = (await (await fetch(`${http.baseUrl}${KPI_API_PATH}?project=demo&days=7`)).json()) as KpiReport;
    expect(report.sinceReview).toEqual({ updated: 4, viewed: 3 });
  } finally {
    await http.close();
    server.dispose();
    rmSync(dir, { recursive: true });
  }
});

it('records opening the node history and clicks in it, and refuses an unknown variant or investigation', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vg-kpis-'));
  const draftsFile = path.join(dir, 'drafts.jsonl');
  const server = createScenarioServer({ intervalMs: 20, draftsFile });
  const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
  try {
    const post = (body: object) => fetch(`${http.baseUrl}${UI_USE_API_PATH}`, { method: 'POST', body: JSON.stringify(body) });
    const use = { projectId: 'demo', investigationId: 'inc-4127', variant: 'node-history', action: 'open' };
    expect((await post(use)).status).toBe(200);
    expect((await post({ ...use, action: 'use' })).status).toBe(200);
    expect((await post({ ...use, variant: 'events-split' })).status).toBe(200);
    expect((await post({ ...use, variant: 'other' })).status).toBe(400);
    expect((await post({ ...use, investigationId: 'missing' })).status).toBe(404);
    const lines = readFileSync(draftsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Line);
    expect(lines.map((l) => (l.type === 'ui' ? `${l.variant}:${l.action}` : l.type))).toEqual(['node-history:open', 'node-history:use', 'events-split:open']);
  } finally {
    await http.close();
    server.dispose();
    rmSync(dir, { recursive: true });
  }
});

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { ASKS_SEEN_API_PATH, FEEDBACK_API_PATH, KPI_API_PATH, SINCE_REVIEW_API_PATH, UI_USE_API_PATH, type KpiReport, type LaunchOutcome, type StructureDiffOutcome } from '../../src/sse/protocol.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { listen } from './sseTestClient.ts';
import type { GraphEvent } from '../../src/domain/events.ts';
import { summarizeDrafts, type Line } from '../answerDrafter.ts';
import { MemoryEventLog } from '../eventLog.ts';
import { computeKpis, previousCounts } from '../kpis.ts';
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
    { type: 'ui', projectId: 'vg', investigationId: 'inv', at: '2026-12-07T11:20:00Z', variant: 'canvas-memo', action: 'open' },
    { type: 'ui', projectId: 'vg', investigationId: 'inv', at: '2026-12-07T11:21:00Z', variant: 'canvas-memo', action: 'use' },
    { type: 'ui', projectId: 'vg', investigationId: 'inv', at: '2026-12-01T11:00:00Z', variant: 'events-split', action: 'use' },
    { type: 'ui', projectId: 'vg', at: '2026-12-07T11:30:00Z', variant: 'kpi-section', action: 'open' },
    { type: 'ui', projectId: 'vg', at: '2026-12-07T11:31:00Z', variant: 'kpi-section', action: 'use', section: 'features' },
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

  expect(report).toMatchObject({ days: 2, answered: 2, answerMinutes: { median: 10, p90: 10 }, tokens: 450, draftTokens: 300, draftMaxTokens: 300, sinceReview: { updated: 4, viewed: 3 }, uiUse: { 'node-history': { open: 1, use: 1 }, 'events-split': { open: 1, use: 0 }, 'new-investigation': { open: 0, use: 0 }, 'canvas-memo': { open: 1, use: 1 }, 'node-memo': { open: 0, use: 0 }, 'kpi-section': { open: 1, use: 1 } }, kpiSections: { features: 1 }, inspections: { runs: 2, triggers: [{ key: 'since-review:unused', at: '2026-12-07T12:00:00Z' }], inspected: 2, opened: 1, acted: 1, tokens: 50 }, byKind: { merge: { draft: 1, first: 0, compared: 1 } } });
  expect(report.costUsd).toBeCloseTo(0.03);
  expect(report.daily).toEqual([
    { day: '2026-12-06', answered: 1, medianMinutes: 2, tokens: 0, sinceViewedRate: null, uiUse: { 'node-history': 0, 'events-split': 0, 'new-investigation': 0, 'event-cause': 0, 'event-diff': 0, 'event-milestones': 0, 'event-oldest': 0, 'row-moved': 0, 'markdown-export': 0, 'writer-cost': 0, 'answer-focus': 0, 'canvas-memo': 0, 'node-memo': 0, 'memo-mention': 0, 'markdown-reply': 0, 'markdown-diff': 0, 'inbox-row': 0, 'draft-bar': 0, 'row-pin': 0, 'sidebar-filter': 0, 'label-filter': 0, 'status-filter': 0, 'header-new-investigation': 0, 'kpi-section': 0, 'kpi-delta': 0, 'kpi-note': 0 }, oneClickRate: null, sinceUpdated: 0, created: 0, streamBytes: 0, streamHours: 0 },
    { day: '2026-12-07', answered: 1, medianMinutes: 10, tokens: 450, sinceViewedRate: 0.75, uiUse: { 'node-history': 1, 'events-split': 0, 'new-investigation': 0, 'event-cause': 0, 'event-diff': 0, 'event-milestones': 0, 'event-oldest': 0, 'row-moved': 0, 'markdown-export': 0, 'writer-cost': 0, 'answer-focus': 0, 'canvas-memo': 1, 'node-memo': 0, 'memo-mention': 0, 'markdown-reply': 0, 'markdown-diff': 0, 'inbox-row': 0, 'draft-bar': 0, 'row-pin': 0, 'sidebar-filter': 0, 'label-filter': 0, 'status-filter': 0, 'header-new-investigation': 0, 'kpi-section': 1, 'kpi-delta': 0, 'kpi-note': 0 }, oneClickRate: null, sinceUpdated: 4, created: 0, streamBytes: 0, streamHours: 0 },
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
  expect(report.launches).toEqual({ created: 4, started: 2, blocked: 1, failed: 1, recovered: 1, custom: 1, reasons: { login: 1 }, quickTasks: 1 });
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
    expect((await post({ ...review, viewed: 0, list: true })).status).toBe(200);
    expect((await post({ ...review, viewed: 5 })).status).toBe(400);
    expect((await post({ ...review, investigationId: 'missing' })).status).toBe(404);
    const report = (await (await fetch(`${http.baseUrl}${KPI_API_PATH}?project=demo&days=7`)).json()) as KpiReport;
    expect(report.sinceReview).toEqual({ updated: 8, viewed: 3, reviews: 2, lists: 1 });
    // Every review was just recorded, so the seven days before these hold none.
    expect(report.previous?.sinceReview).toEqual({ updated: 0, viewed: 0 });
    // The list opened counts as the change looked at, as every node opened does; one node of four opened does not.
    expect(report.metrics['since-review']).toEqual({ opportunities: 2, uses: 1 });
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
    expect((await post({ ...use, variant: 'inbox-row', action: 'use' })).status).toBe(200);
    expect((await post({ ...use, variant: 'other' })).status).toBe(400);
    expect((await post({ ...use, investigationId: 'missing' })).status).toBe(404);
    const lines = readFileSync(draftsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Line);
    expect(lines.map((l) => (l.type === 'ui' ? `${l.variant}:${l.action}` : l.type))).toEqual(['node-history:open', 'node-history:use', 'events-split:open', 'inbox-row:use']);
  } finally {
    await http.close();
    server.dispose();
    rmSync(dir, { recursive: true });
  }
});

it('adds the request sizes of the machine to the KPIs only while the usage display is on', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vg-kpis-'));
  const usageDir = path.join(dir, 'usage');
  const claudeProjectsDir = path.join(dir, 'projects');
  mkdirSync(path.join(claudeProjectsDir, 'p1'), { recursive: true });
  const usage = { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 249_990, output_tokens: 100 };
  writeFileSync(path.join(claudeProjectsDir, 'p1', 's1.jsonl'), `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'm1', model: 'claude-opus-5-5', usage } })}\n`);
  const server = createScenarioServer({ intervalMs: 20, usageDir, claudeProjectsDir });
  const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
  try {
    const report = async () => (await (await fetch(`${http.baseUrl}${KPI_API_PATH}?project=demo`)).json()) as KpiReport;
    expect(await report()).not.toHaveProperty('tokenHealth');
    // All time has no period before it.
    expect(await report()).not.toHaveProperty('previous');
    mkdirSync(usageDir);
    expect((await report()).tokenHealth).toEqual({
      day: [{ model: 'claude-opus-5-5', calls: 1, context: 250_000, large: 1, tokens: 250_100 }],
      week: [{ model: 'claude-opus-5-5', calls: 1, context: 250_000, large: 1, tokens: 250_100 }],
      sessions: [{ sessionId: 's1', place: 'p1', model: 'claude-opus-5-5', calls: 1, context: 250_000, tokens: 250_100, lastAt: expect.any(Number) }],
      heavy: { tokens: 250_100, total: 250_100 },
    });
  } finally {
    await http.close();
    server.dispose();
    rmSync(dir, { recursive: true });
  }
});

/** The node `id` as it was at `at`, waiting on a human with the request `flag`, or on nobody. */
const asked = (id: string, at: string, by: object, flag?: object): GraphEvent =>
  ({ id: `evt-${id}-${at}`, seq: 1, timestamp: at, actor: by, type: 'node_updated', payload: { nodeId: id, patch: {}, node: { id, kind: 'next_action', title: 'Ship it', createdAt: at, updatedAt: at, createdBy: agent, ...(flag ? { awaitingHuman: flag } : {}) } } }) as unknown as GraphEvent;

it('counts the PR gate decisions: passed, blocked, and passed ones the user flagged a miss on', () => {
  const eventLog = new MemoryEventLog();
  const registry = new WorkspaceRegistry({ eventLog });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const gate = (at: string, decision: 'pass' | 'stop', misses = 0, claims: object[] = [{ check: 'tests', result: 'pass', evidence: 'E1' }]) => ({ commit: 'abc1234', decision, claims, at, ...(misses ? { misses: [{ text: 'Missed', at }] } : {}) });
  const log = (id: string, at: string, prGate: object) =>
    eventLog.append('vg', 'inv', { id: `${id}-${at}`, seq: 0, type: 'node_updated', timestamp: at, version: 0, payload: { nodeId: id, patch: { prGate }, node: { id, kind: 'next_action', title: id, prGate } } } as unknown as GraphEvent);
  // A1: blocked, then passed on a later report, then flagged. A2: passed. A3: passed before the period.
  log('A1', '2026-12-07T10:00:00Z', gate('2026-12-07T10:00:00Z', 'stop'));
  log('A1', '2026-12-07T10:10:00Z', gate('2026-12-07T10:10:00Z', 'pass'));
  log('A1', '2026-12-07T10:30:00Z', gate('2026-12-07T10:10:00Z', 'pass', 1));
  log('A2', '2026-12-07T11:00:00Z', gate('2026-12-07T11:00:00Z', 'pass'));
  log('A3', '2026-12-01T11:00:00Z', gate('2026-12-01T11:00:00Z', 'pass'));
  // A4: asked without claims, which is not a PR held back.
  log('A4', '2026-12-07T11:30:00Z', gate('2026-12-07T11:30:00Z', 'stop', 0, []));
  expect(computeKpis(registry, [], 'vg', new Date('2026-12-07T12:00:00Z'), 2).prGate).toEqual({ passed: 2, blocked: 1, missed: 1 });
  expect(computeKpis(registry, [], 'vg', new Date('2026-12-07T12:00:00Z'), 30).prGate).toEqual({ passed: 3, blocked: 1, missed: 1 });
});

it('counts proxy answers, the ones the user overturned and the ones not reviewed yet', () => {
  const eventLog = new MemoryEventLog();
  const registry = new WorkspaceRegistry({ eventLog });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const human = { sessionId: 'human', kind: 'human' };
  const parent = { sessionId: 'parent' };
  const flag = (requestedAt: string, response?: object) => ({ ask: 'Merge it?', requestedAt, requestedBy: agent, ...(response ? { response } : {}) });
  const log = (e: GraphEvent) => eventLog.append('vg', 'inv', e);
  const proxy = (respondedAt: string, kept?: boolean) => ({ outcome: 'respond', option: 'Merge', respondedAt, respondedBy: parent, proxy: { basis: ['H1'], reason: 'Checks passed', ...(kept ? { kept: { at: respondedAt } } : {}) } });
  // A1: answered by proxy and cleared, never looked at. A2: kept. A3: overturned. A4: the user's own answer. A5: a proxy answer before the period.
  log(asked('A1', '2026-12-07T10:00:00Z', agent, flag('2026-12-07T10:00:00Z')));
  log(asked('A1', '2026-12-07T10:01:00Z', parent, flag('2026-12-07T10:00:00Z', proxy('2026-12-07T10:01:00Z'))));
  log(asked('A1', '2026-12-07T10:02:00Z', agent));
  log(asked('A2', '2026-12-07T10:00:00Z', agent, flag('2026-12-07T10:00:00Z')));
  log(asked('A2', '2026-12-07T10:01:00Z', parent, flag('2026-12-07T10:00:00Z', proxy('2026-12-07T10:01:00Z'))));
  log(asked('A2', '2026-12-07T10:03:00Z', human, flag('2026-12-07T10:00:00Z', proxy('2026-12-07T10:01:00Z', true))));
  log(asked('A3', '2026-12-07T10:00:00Z', agent, flag('2026-12-07T10:00:00Z')));
  log(asked('A3', '2026-12-07T10:01:00Z', parent, flag('2026-12-07T10:00:00Z', proxy('2026-12-07T10:01:00Z'))));
  log(asked('A3', '2026-12-07T10:04:00Z', human, flag('2026-12-07T10:00:00Z', { outcome: 'respond', option: 'Wait', respondedAt: '2026-12-07T10:04:00Z', respondedBy: human, overturns: proxy('2026-12-07T10:01:00Z') })));
  log(asked('A4', '2026-12-07T10:00:00Z', agent, flag('2026-12-07T10:00:00Z')));
  log(asked('A4', '2026-12-07T10:05:00Z', human, flag('2026-12-07T10:00:00Z', { outcome: 'respond', option: 'Merge', respondedAt: '2026-12-07T10:05:00Z', respondedBy: human })));
  log(asked('A5', '2026-12-01T10:00:00Z', agent, flag('2026-12-01T10:00:00Z')));
  log(asked('A5', '2026-12-01T10:01:00Z', parent, flag('2026-12-01T10:00:00Z', proxy('2026-12-01T10:01:00Z'))));
  expect(computeKpis(registry, [], 'vg', new Date('2026-12-07T12:00:00Z'), 2).proxyAnswers).toEqual({ answered: 3, overturned: 1, unreviewed: 1 });
  expect(computeKpis(registry, [], 'vg', new Date('2026-12-07T12:00:00Z'), 30).proxyAnswers).toEqual({ answered: 4, overturned: 1, unreviewed: 2 });
});

it('counts the user\'s answers to multi-choice questions that picked several, and single-choice answers in text only', () => {
  const eventLog = new MemoryEventLog();
  const registry = new WorkspaceRegistry({ eventLog });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const human = { sessionId: 'human', kind: 'human' };
  const at = '2026-12-07T10:00:00Z';
  const answer = (id: string, options: string[], response: object, multiSelect = true) =>
    eventLog.append('vg', 'inv', asked(id, '2026-12-07T10:01:00Z', human, { ask: 'Which apply?', options, ...(multiSelect ? { multiSelect } : {}), requestedAt: at, requestedBy: agent, response: { outcome: 'respond', respondedAt: '2026-12-07T10:01:00Z', respondedBy: human, ...response } }));
  // A1: one pick. A2: two picks. A3: text only. A4: one choice offered. A5: a draft. A6: an agent in the user's place.
  answer('A1', ['A', 'B'], { option: 'A' });
  answer('A2', ['A', 'B', 'C'], { options: ['A', 'C'] });
  answer('A3', ['A', 'B'], { text: 'Neither' });
  answer('A4', ['A'], { option: 'A' });
  answer('A5', ['A', 'B'], { options: ['A', 'B'], draft: true });
  answer('A6', ['A', 'B'], { options: ['A', 'B'], respondedBy: agent });
  // B1: a single-choice pick. B2: a single-choice answer in text only.
  answer('B1', ['A', 'B'], { option: 'A' }, false);
  answer('B2', ['A', 'B'], { text: 'Neither' }, false);
  const report = computeKpis(registry, [], 'vg', new Date('2026-12-07T12:00:00Z'), 2);
  expect(report.multiPick).toEqual({ answered: 2, several: 1 });
  expect(report.singlePick).toEqual({ answered: 2, textOnly: 1 });
});

it('counts the marks of seen questions, and the questions that ended between two marks without the reader', () => {
  const eventLog = new MemoryEventLog();
  const registry = new WorkspaceRegistry({ eventLog });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const human = { sessionId: 'human', kind: 'human' };
  const flag = (requestedAt: string, response?: object) => ({ ask: 'Merge it?', requestedAt, requestedBy: agent, ...(response ? { response } : {}) });
  const log = (e: GraphEvent) => eventLog.append('vg', 'inv', e);
  // A1: asked after the first mark and withdrawn by the agent before the next one.
  log(asked('A1', '2026-12-07T10:00:00Z', agent, flag('2026-12-07T10:00:00Z')));
  log(asked('A1', '2026-12-07T10:30:00Z', agent));
  // A2: answered by an agent in the reader's place, then cleared.
  log(asked('A2', '2026-12-07T10:05:00Z', agent, flag('2026-12-07T10:05:00Z')));
  log(asked('A2', '2026-12-07T10:20:00Z', agent, flag('2026-12-07T10:05:00Z', { outcome: 'respond', option: 'Merge', respondedAt: '2026-12-07T10:20:00Z', respondedBy: agent })));
  log(asked('A2', '2026-12-07T10:25:00Z', agent));
  // A3: the reader answered it themselves. A4: the reader closed it. Neither ended unseen.
  log(asked('A3', '2026-12-07T10:06:00Z', agent, flag('2026-12-07T10:06:00Z')));
  log(asked('A3', '2026-12-07T10:07:00Z', human, flag('2026-12-07T10:06:00Z', { outcome: 'respond', option: 'Merge', respondedAt: '2026-12-07T10:07:00Z', respondedBy: human })));
  log(asked('A3', '2026-12-07T10:08:00Z', agent));
  log(asked('A4', '2026-12-07T10:06:00Z', agent, flag('2026-12-07T10:06:00Z')));
  log(asked('A4', '2026-12-07T10:09:00Z', human));
  // A5: open across the second mark, so the reader saw it. A6: asked before any mark. A7: still open.
  log(asked('A5', '2026-12-07T10:40:00Z', agent, flag('2026-12-07T10:40:00Z')));
  log(asked('A5', '2026-12-07T11:30:00Z', agent));
  log(asked('A6', '2026-12-07T08:00:00Z', agent, flag('2026-12-07T08:00:00Z')));
  log(asked('A6', '2026-12-07T08:30:00Z', agent));
  log(asked('A7', '2026-12-07T11:40:00Z', agent, flag('2026-12-07T11:40:00Z')));
  const lines: Line[] = [
    { type: 'asks-seen', projectId: 'vg', at: '2026-12-07T09:00:00Z', added: 0, replaced: 0 },
    { type: 'asks-seen', projectId: 'vg', at: '2026-12-07T11:00:00Z', added: 1, replaced: 2 },
    { type: 'asks-seen', projectId: 'other', at: '2026-12-07T10:10:00Z', added: 5, replaced: 5 },
  ];
  expect(computeKpis(registry, lines, 'vg', new Date('2026-12-07T12:00:00Z'), 2).askMarks).toEqual({ marks: 2, ended: 5, endedUnseen: 2 });
  // Without a mark there is nothing to have missed.
  expect(computeKpis(registry, [], 'vg', new Date('2026-12-07T12:00:00Z'), 2).askMarks).toEqual({ marks: 0, ended: 0, endedUnseen: 0 });
});

it('records a mark of seen questions for a project, and refuses an unknown project or a negative count', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vg-kpis-'));
  const draftsFile = path.join(dir, 'drafts.jsonl');
  const server = createScenarioServer({ intervalMs: 20, draftsFile });
  const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
  try {
    const post = (body: object) => fetch(`${http.baseUrl}${ASKS_SEEN_API_PATH}`, { method: 'POST', body: JSON.stringify(body) });
    expect((await post({ projectId: 'demo', added: 1, replaced: 0 })).status).toBe(200);
    expect((await post({ projectId: 'missing', added: 1, replaced: 0 })).status).toBe(404);
    expect((await post({ projectId: 'demo', added: -1, replaced: 0 })).status).toBe(400);
    const lines = readFileSync(draftsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Line);
    expect(lines).toMatchObject([{ type: 'asks-seen', projectId: 'demo', added: 1, replaced: 0 }]);
  } finally {
    await http.close();
    server.dispose();
    rmSync(dir, { recursive: true });
  }
});

it('aggregates invariant byCode counts, self-correction episodes, and decision audit metrics', () => {
  const registry = new WorkspaceRegistry();
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv-1', title: 'Alpha' });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv-2', title: 'Beta' });

  const lines: Line[] = [
    // Unmatched leading ok and cross-project line with same investigationId
    {
      type: 'invariant',
      projectId: 'vg',
      investigationId: 'inv-1',
      at: '2026-12-07T09:59:00Z',
      mode: 'enforce',
      by: 'agent',
      outcome: 'ok',
      errorCount: 0,
      warningCount: 0,
      codes: [],
      durationMs: 0.2,
    },
    {
      type: 'invariant',
      projectId: 'other',
      investigationId: 'inv-1',
      at: '2026-12-07T10:00:10Z',
      mode: 'enforce',
      by: 'agent',
      outcome: 'blocked',
      errorCount: 1,
      warningCount: 0,
      codes: ['DAG_CYCLE_DETECTED'],
      durationMs: 0.9,
    },
    // inv-1: 1-turn self-correction (blocked at .000Z -> ok at .500Z, deliberately out of order in input)
    {
      type: 'invariant',
      projectId: 'vg',
      investigationId: 'inv-1',
      at: '2026-12-07T10:00:00.500Z',
      mode: 'enforce',
      by: 'agent',
      outcome: 'ok',
      errorCount: 0,
      warningCount: 0,
      codes: [],
      durationMs: 0.2,
    },
    {
      type: 'invariant',
      projectId: 'vg',
      investigationId: 'inv-1',
      at: '2026-12-07T10:00:00Z',
      mode: 'enforce',
      by: 'agent',
      outcome: 'blocked',
      errorCount: 1,
      warningCount: 0,
      codes: ['VALIDATED_WITHOUT_SUPPORT'],
      durationMs: 0.4,
    },
    // inv-1: 2-write self-correction (warned -> warned -> ok), with duplicate code in one write deduplicated
    {
      type: 'invariant',
      projectId: 'vg',
      investigationId: 'inv-1',
      at: '2026-12-07T10:02:00Z',
      mode: 'warn',
      by: 'agent',
      outcome: 'warned',
      errorCount: 2,
      warningCount: 0,
      codes: ['CONCLUDED_FROM_STALE_UPSTREAM', 'CONCLUDED_FROM_STALE_UPSTREAM'],
      durationMs: 0.6,
    },
    {
      type: 'invariant',
      projectId: 'vg',
      investigationId: 'inv-1',
      at: '2026-12-07T10:03:00Z',
      mode: 'warn',
      by: 'agent',
      outcome: 'warned',
      errorCount: 1,
      warningCount: 0,
      codes: ['CONCLUDED_FROM_STALE_UPSTREAM'],
      durationMs: 0.5,
    },
    {
      type: 'invariant',
      projectId: 'vg',
      investigationId: 'inv-1',
      at: '2026-12-07T10:04:00Z',
      mode: 'warn',
      by: 'agent',
      outcome: 'ok',
      errorCount: 0,
      warningCount: 1,
      codes: ['EVIDENCE_MISSING_PROVENANCE'],
      durationMs: 0.3,
    },
    // inv-2: blocked -> human override -> subsequent ok (does not count as agent self-correction or double-count byCode)
    {
      type: 'invariant',
      projectId: 'vg',
      investigationId: 'inv-2',
      at: '2026-12-07T10:00:30Z',
      mode: 'enforce',
      by: 'agent',
      outcome: 'blocked',
      errorCount: 1,
      warningCount: 0,
      codes: ['VALIDATED_WITHOUT_SUPPORT'],
      durationMs: 0.4,
    },
    {
      type: 'invariant',
      projectId: 'vg',
      investigationId: 'inv-2',
      at: '2026-12-07T10:01:30Z',
      mode: 'enforce',
      by: 'human',
      outcome: 'overridden',
      errorCount: 0,
      warningCount: 1,
      codes: ['VALIDATED_WITHOUT_SUPPORT'],
      durationMs: 0.3,
    },
    {
      type: 'invariant',
      projectId: 'vg',
      investigationId: 'inv-2',
      at: '2026-12-07T10:01:45Z',
      mode: 'enforce',
      by: 'agent',
      outcome: 'ok',
      errorCount: 0,
      warningCount: 0,
      codes: [],
      durationMs: 0.2,
    },
    // inv-2: agent violation fixed by human write (closes episode without counting as agent self-correction)
    {
      type: 'invariant',
      projectId: 'vg',
      investigationId: 'inv-2',
      at: '2026-12-07T10:05:00Z',
      mode: 'warn',
      by: 'agent',
      outcome: 'warned',
      errorCount: 1,
      warningCount: 0,
      codes: ['UNRESOLVED_REFUTATION'],
      durationMs: 0.5,
    },
    {
      type: 'invariant',
      projectId: 'vg',
      investigationId: 'inv-2',
      at: '2026-12-07T10:05:30Z',
      mode: 'warn',
      by: 'human',
      outcome: 'ok',
      errorCount: 0,
      warningCount: 0,
      codes: [],
      durationMs: 0.2,
    },
    // Decision audit usage and summary (must NOT leak into summarizeDrafts)
    { type: 'usage', projectId: 'vg', at: '2026-12-07T11:00:00Z', by: 'audit', tokens: 4200, costUsd: 0.05 },
    { type: 'audit', projectId: 'vg', at: '2026-12-07T11:00:00Z', judged: 12, doubtful: 2, violation: 1 },
  ];

  const report = computeKpis(registry, lines, 'vg', new Date('2026-12-07T12:00:00Z'), 2);
  expect(report.invariants.checked).toBe(11);
  // inv-1's second warning repeats the first, so it is not counted again.
  expect(report.invariants.warned).toBe(2);
  expect(report.invariants.blocked).toBe(2);
  expect(report.invariants.overridden).toBe(1);
  expect(report.invariants.byCode).toEqual({
    VALIDATED_WITHOUT_SUPPORT: 2,
    CONCLUDED_FROM_STALE_UPSTREAM: 2,
    EVIDENCE_MISSING_PROVENANCE: 1,
    UNRESOLVED_REFUTATION: 1,
  });
  expect(report.invariants.selfCorrection).toEqual({
    triggered: 4,
    resolved: 2,
    oneTurn: 1,
    medianWrites: 2,
  });
  expect(report.audit).toEqual({
    runs: 1,
    judged: 12,
    doubtful: 2,
    violation: 1,
    tokens: 4200,
    costUsd: 0.05,
  });
  expect(report.tokens).toBe(4200);
  expect(report.costUsd).toBeCloseTo(0.05);
  expect(summarizeDrafts(lines)).toEqual({});

  // Unresolved-only case keeps medianWrites as null
  const unresolvedOnly = computeKpis(
    registry,
    [
      {
        type: 'invariant',
        projectId: 'vg',
        investigationId: 'inv-1',
        at: '2026-12-07T10:00:00Z',
        mode: 'warn',
        by: 'agent',
        outcome: 'warned',
        errorCount: 1,
        warningCount: 0,
        codes: ['VALIDATED_WITHOUT_SUPPORT'],
        durationMs: 0.3,
      },
    ],
    'vg',
    new Date('2026-12-07T12:00:00Z'),
    2,
  );
  expect(unresolvedOnly.invariants.selfCorrection).toEqual({
    triggered: 1,
    resolved: 0,
    oneTurn: 0,
    medianWrites: null,
  });
});

it('counts the questions agents answered, those citing a node made after the question or sent with a write, those another request replaced, what the user did with them, how long settling took, the settled ones asked again and the oldest answer waiting', () => {
  // Each write a second apart: a question sent back in the same instant would read as the same question.
  let tick = Date.parse('2026-12-07T09:00:00Z');
  vi.useFakeTimers({ toFake: ['Date'] });
  const step = () => vi.setSystemTime((tick += 1000));
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { store } = registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' }).runtime;
  const bot = { actor: { sessionId: 'bot' } };
  const human = { actor: { sessionId: 'human', kind: 'human' as const } };
  const old = '2000-01-01T00:00:00Z';
  store.addNode({ id: 'E0', kind: 'evidence', title: 'Old', createdAt: old, updatedAt: old });
  for (const id of ['S1', 'S2', 'S3']) store.commit([{ type: 'addNode', node: { id, kind: 'symptom', title: 'Slow' } as never }], bot);
  step();
  for (const id of ['S1', 'S2', 'S3']) store.requestAgent(id, 'Why?', { ...human, origin: 'human' });
  step();
  const fresh = new Date(tick).toISOString();
  store.addNode({ id: 'E1', kind: 'evidence', title: 'New', createdAt: fresh, updatedAt: fresh });
  const answeredAt = (id: string) => store.getNode(id)!.awaitingAgent!.answer!.answeredAt;
  step();
  store.answerAgent('S1', 'Because.', ['E1'], bot, true);
  step();
  store.settleRequest('S1', answeredAt('S1'), human);
  store.answerAgent('S2', 'Because.', ['E0'], bot);
  step();
  store.sendBackRequest('S2', answeredAt('S2'), 'Show me.', human);
  store.answerAgent('S3', 'Because.', ['E0'], bot);
  // An agent's request is held behind a sent question but still replaces an unsent draft.
  store.requestAgent('S3', 'Rerun it.', bot);
  store.commit([{ type: 'addNode', node: { id: 'S4', kind: 'symptom', title: 'Slow' } as never }], bot);
  store.requestAgent('S4', 'Why?', { ...human, origin: 'human', draft: true });
  step();
  store.requestAgent('S4', 'Rerun it.', bot);
  // Only a question the user sent after the settle counts as asking again: not an agent's request,
  // not a plain request, and not a draft.
  store.requestAgent('S1', 'Rerun it.', bot);
  store.resolveAgent('S1', bot);
  step();
  store.requestAgent('S1', 'Rerun it.', human);
  step();
  store.requestAgent('S1', 'And the other one?', { ...human, origin: 'human', draft: true });
  // A later answer waiting on the user, so the oldest has to be picked.
  store.commit([{ type: 'addNode', node: { id: 'S5', kind: 'symptom', title: 'Slow' } as never }], bot);
  store.requestAgent('S5', 'Why?', { ...human, origin: 'human' });
  store.answerAgent('S5', 'Because.', ['E1'], bot);
  expect(computeKpis(registry, [], 'vg', new Date('2026-12-07T12:00:00Z'), 2).questions.reasked).toBe(0);
  step();
  store.sendDrafts(human);
  store.updateNode('S1', { title: 'Slower' }, bot);
  const waitedSince = Date.parse(answeredAt('S3'));
  vi.useRealTimers();
  const now = new Date('2026-12-07T12:00:00Z');
  expect(computeKpis(registry, [], 'vg', now, 2).questions).toEqual({ answered: 4, freshEvidence: 1, withWrite: 1, overwritten: 1, settled: 1, sentBack: 1, waiting: 2, settleMinutes: 1 / 60, reasked: 1, oldestWaitingMinutes: (now.getTime() - waitedSince) / 60_000 });
});

it('counts the requests an agent cleared and those it left a result on, leaving out the ones the user took back', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { store } = registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' }).runtime;
  const bot = { actor: { sessionId: 'bot' } };
  const human = { actor: { sessionId: 'human', kind: 'human' as const } };
  // One node each: requests made in the same instant on one node would read as one put back.
  for (const id of ['S1', 'S2', 'S3']) store.commit([{ type: 'addNode', node: { id, kind: 'symptom', title: 'Slow' } as never }], bot);
  for (const id of ['S1', 'S2', 'S3']) store.requestAgent(id, 'Run it again', human);
  store.resolveAgent('S1', bot, { nodeIds: ['S1'], note: 'Ran.' });
  store.resolveAgent('S2', bot);
  store.resolveAgent('S3', human);
  expect(computeKpis(registry, [], 'vg', new Date(), 2).requestResults).toEqual({ closed: 2, recorded: 1, released: 0, releasedEmpty: 0 });
});

it('counts the held requests sent on settle or withdrawal, and those the agent closed with nothing written', () => {
  vi.useFakeTimers();
  let tick = Date.parse('2026-12-07T00:00:00Z');
  vi.setSystemTime(tick);
  const step = () => vi.setSystemTime((tick += 1000));
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { store } = registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' }).runtime;
  const bot = { actor: { sessionId: 'bot' } };
  const human = { actor: { sessionId: 'human', kind: 'human' as const } };
  for (const id of ['S1', 'S2', 'S3']) store.commit([{ type: 'addNode', node: { id, kind: 'symptom', title: 'Slow' } as never }], bot);
  for (const id of ['S1', 'S2', 'S3']) store.requestAgent(id, 'Why?', { ...human, origin: 'human' });
  step();
  // An automatic request on each node is held behind the user's question.
  for (const id of ['S1', 'S2', 'S3']) store.requestAgent(id, 'The PR gate was missed.', bot);
  for (const id of ['S1', 'S2']) store.answerAgent(id, 'Because.', [id], bot);
  step();
  // S1 and S2 are settled and S3 withdrawn: each sends what it held.
  for (const id of ['S1', 'S2']) store.settleRequest(id, store.getGraph().nodes[id]!.awaitingAgent!.answer!.answeredAt, human);
  store.resolveAgent('S3', human);
  step();
  store.resolveAgent('S1', bot, { nodeIds: ['S1'], note: 'Ran the gate.' });
  store.resolveAgent('S2', bot, { nodeIds: [], note: 'Already done.' });
  store.resolveAgent('S3', bot);
  vi.useRealTimers();
  expect(computeKpis(registry, [], 'vg', new Date('2026-12-07T12:00:00Z'), 2).requestResults).toEqual({ closed: 3, recorded: 2, released: 3, releasedEmpty: 2 });
});

it('counts the evidence retracted within the days asked for', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const store = registry.requireInvestigation('vg', 'inv').store;
  const at = '2026-12-01T00:00:00Z';
  const evidence = (id: string, retractedAt?: string) =>
    store.addNode({ id, kind: 'evidence', title: id, createdAt: at, updatedAt: at, ...(retractedAt ? { retracted: true, retractedAt } : {}) });
  evidence('E1', '2026-12-07T09:00:00Z');
  evidence('E2', '2026-12-02T09:00:00Z');
  evidence('E3');
  const now = new Date('2026-12-07T12:00:00Z');
  expect(computeKpis(registry, [], 'vg', now, 2).invariants.retracted).toBe(1);
  expect(computeKpis(registry, [], 'vg', now, 7).invariants.retracted).toBe(2);
});

it('records a press of good or bad and a note for the KPIs, and refuses a body that is neither or both', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vg-kpis-'));
  const server = createScenarioServer({ intervalMs: 20, draftsFile: path.join(dir, 'drafts.jsonl') });
  const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
  try {
    const post = (body: object) => fetch(`${http.baseUrl}${FEEDBACK_API_PATH}`, { method: 'POST', body: JSON.stringify(body) });
    const base = { projectId: 'demo', investigationId: 'inc-4127', feature: 'since-list' };
    expect((await post({ ...base, vote: 'good' })).status).toBe(200);
    expect((await post({ ...base, vote: 'bad' })).status).toBe(200);
    expect((await post({ ...base, note: '  Too long to read.  ' })).status).toBe(200);
    // A feature outside an investigation can carry the buttons too.
    expect((await post({ projectId: 'demo', feature: 'since-list', vote: 'bad' })).status).toBe(200);
    expect((await post(base)).status).toBe(400);
    expect((await post({ ...base, vote: 'bad', note: 'Both' })).status).toBe(400);
    expect((await post({ ...base, note: ' ' })).status).toBe(400);
    expect((await post({ ...base, note: 'x'.repeat(281) })).status).toBe(400);
    expect((await post({ ...base, note: 'y'.repeat(280) })).status).toBe(200);
    expect((await post({ ...base, feature: 'unknown', vote: 'good' })).status).toBe(400);
    expect((await post({ ...base, investigationId: 'missing', vote: 'good' })).status).toBe(404);
    const report = (await (await fetch(`${http.baseUrl}${KPI_API_PATH}?project=demo&days=7`)).json()) as KpiReport;
    // A note is not a second press.
    expect(report.feedback.votes).toEqual({ 'since-list': { good: 1, bad: 2 } });
    // Newest first.
    expect(report.feedback.notes.map((n) => [n.feature, n.text])).toEqual([['since-list', 'y'.repeat(280)], ['since-list', 'Too long to read.']]);
  } finally {
    await http.close();
    server.dispose();
    rmSync(dir, { recursive: true });
  }
});

it('counts feedback of the period and project only, keeps the newest notes, and leaves out a feature the code no longer knows', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'T' });
  const line = (at: string, patch: object, projectId = 'vg') => ({ type: 'feedback', projectId, at, feature: 'since-list', ...patch }) as Line;
  const lines: Line[] = [
    line('2026-12-01T10:00:00Z', { vote: 'bad' }),
    line('2026-12-07T09:00:00Z', { vote: 'good' }),
    line('2026-12-07T09:01:00Z', { vote: 'good' }, 'other'),
    line('2026-12-07T09:02:00Z', { feature: 'gone', vote: 'good' }),
    ...Array.from({ length: 12 }, (_, i) => line(`2026-12-07T10:${String(i).padStart(2, '0')}:00Z`, { note: `n${i}` })),
  ];
  const report = computeKpis(registry, lines, 'vg', new Date('2026-12-07T12:00:00Z'), 1);
  expect(report.feedback.votes).toEqual({ 'since-list': { good: 1, bad: 0 } });
  expect(report.feedback.notes.map((n) => n.text)).toEqual(['n11', 'n10', 'n9', 'n8', 'n7', 'n6', 'n5', 'n4', 'n3', 'n2']);
});

it('counts the next-step asks in the period, and the ones repeated to the same agent with no turn between', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const ask = (at: string, conversationId: string | null, investigationId = 'i1'): Line => ({ type: 'next-step-ask', projectId: 'vg', investigationId, at, conversationId });
  const lines = [
    ask('2026-12-01T10:00:00Z', 'a'),
    ask('2026-12-07T09:00:00Z', 'a'),
    ask('2026-12-07T09:30:00Z', null),
    ask('2026-12-07T10:00:00Z', 'a'),
    ask('2026-12-07T10:00:00Z', 'b', 'i2'),
  ];
  expect(computeKpis(registry, lines, 'vg', new Date('2026-12-07T12:00:00Z'), 1).nextStepAsks).toEqual({ asked: 3, repeated: 1 });
});

it('counts the get_graph reply sizes, and the graph tool calls made between sending a request and its first answer or clearing', () => {
  let tick = Date.parse('2026-12-07T09:00:00Z');
  vi.useFakeTimers({ toFake: ['Date'] });
  const step = () => vi.setSystemTime((tick += 1000));
  vi.setSystemTime(tick);
  const at = () => new Date(tick).toISOString();
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { store } = registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' }).runtime;
  registry.openInvestigation({ projectId: 'vg', investigationId: 'other', title: 'Other' });
  const bot = { actor: { sessionId: 'bot' } };
  const human = { actor: { sessionId: 'human', kind: 'human' as const } };
  const lines: Line[] = [];
  // Stamped in the same instant as the write it made, as the server stamps a call before running it.
  const call = (tool: string, bytes = 100, extra: Partial<Line> = {}) => lines.push({ type: 'tool', projectId: 'vg', investigationId: 'inv', at: at(), tool, bytes, ...extra } as Line);
  for (const id of ['S0', 'S1', 'S2', 'S3', 'S4']) store.commit([{ type: 'addNode', node: { id, kind: 'symptom', title: 'Slow' } as never }], bot);
  // Sent before any call was recorded, so its count would come out short.
  store.requestAgent('S0', 'Run it again', human);
  step();
  call('verigraph_get_graph', 9000);
  step();
  store.requestAgent('S1', 'Why?', { ...human, origin: 'human' });
  store.requestAgent('S2', 'Run it again', human);
  // The app's own request is not one the user sent.
  store.requestAgent('S3', 'Run it again', bot);
  store.requestAgent('S4', 'Why not?', { ...human, origin: 'human' });
  step();
  call('verigraph_get_graph', 3000, { presets: 'sent' });
  call('verigraph_get_nodes');
  call('verigraph_get_graph', 1000, { investigationId: 'other', outline: 'changes' });
  // A refused call counts as a call, but its reply is no graph read.
  call('verigraph_get_graph', 50_000, { error: true });
  step();
  call('verigraph_add_evidence');
  store.answerAgent('S1', 'Because.', ['S1'], bot);
  step();
  store.sendBackRequest('S1', store.getNode('S1')!.awaitingAgent!.answer!.answeredAt, 'Show me.', human);
  call('verigraph_get_graph', 2000, { presets: 'hook', outline: 'full' });
  call('verigraph_resolve_agent');
  for (const id of ['S0', 'S2', 'S3', 'S4']) store.resolveAgent(id, bot);
  step();
  call('verigraph_answer');
  store.answerAgent('S1', 'Here.', ['S1'], bot);
  step();
  // Calls after the answer or clearing do not count.
  call('verigraph_get_graph', 4000);
  // S1 first asked: get_graph, get_nodes, the refused call, add_evidence. S2 and S4, cleared, the question without an answer: those and get_graph,
  // resolve_agent. S1 sent back: get_graph, resolve_agent, the answering call.
  expect(computeKpis(registry, lines, 'vg', new Date(tick), 1).toolCalls).toEqual({ graphReads: 5, graphMedianBytes: 3000, graphMaxBytes: 9000, requests: 4, callsPerRequest: 6, presetsSent: 1, presetsFromHook: 1, changeReads: 1, changeMedianBytes: 1000, fullMedianBytes: 4000, fullAfterSince: 1 });
  vi.useRealTimers();
});

it('records each graph tool an agent calls over MCP with the size of its reply', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vg-kpis-'));
  const draftsFile = path.join(dir, 'drafts.jsonl');
  const server = createScenarioServer({ intervalMs: 20, draftsFile });
  const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
  try {
    const res = await fetch(`${http.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'verigraph_get_graph', arguments: { projectId: 'demo', investigationId: 'inc-4127' } } }),
    });
    const text = ((await res.json()) as { result: { content: [{ text: string }] } }).result.content[0].text;
    const refused = await fetch(`${http.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verigraph_update_node', arguments: { projectId: 'demo', investigationId: 'inc-4127', id: 'missing', title: 'x' } } }),
    });
    expect(((await refused.json()) as { result: { isError?: boolean } }).result.isError).toBe(true);
    const lines = readFileSync(draftsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Line);
    expect(lines).toEqual([
      { type: 'tool', projectId: 'demo', investigationId: 'inc-4127', at: expect.any(String), tool: 'verigraph_get_graph', bytes: Buffer.byteLength(text) },
      { type: 'tool', projectId: 'demo', investigationId: 'inc-4127', at: expect.any(String), tool: 'verigraph_update_node', bytes: expect.any(Number), error: true },
    ]);
  } finally {
    await http.close();
    server.dispose();
    rmSync(dir, { recursive: true });
  }
});

it('counts structure-diff runs by outcome, and the drawn ones whose images some evidence shows', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { store } = registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'Review' }).runtime;
  const at = '2026-12-07T10:00:00Z';
  store.addNode({ id: 'E1', kind: 'evidence', title: 'API', detail: '![OpenAPI](/api/assets/a.png)', createdAt: at, updatedAt: at });
  const run = (outcome: StructureDiffOutcome, ms: number, images: string[] = []): Line => ({ type: 'structure-diff', projectId: 'vg', at, outcome, candidates: images.length, images, ms });
  const lines = [run('off', 10), run('no-change', 300), run('drawn', 4000, ['/api/assets/a.png']), run('drawn', 5000, ['/api/assets/b.png'])];
  expect(computeKpis(registry, lines, 'vg', new Date('2026-12-07T12:00:00Z'), 1).structureDiff).toEqual({ runs: 4, outcomes: { off: 1, 'no-change': 1, drawn: 2 }, pasted: 1, medianMs: 5000 });
});

it('counts the previous period as a report twice as long minus the current one, so later records stay out of it', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const since = (at: string, updated: number, viewed: number): Line => ({ type: 'since', projectId: 'vg', investigationId: 'inv', at, updated, viewed });
  // Two days end on 2026-12-07; the two before them start on 2026-12-04, and the line on 2026-12-03 is older than both.
  const lines = [since('2026-12-07T10:00:00Z', 4, 4), since('2026-12-06T00:00:00Z', 6, 2), since('2026-12-05T23:59:59Z', 10, 5), since('2026-12-04T00:00:00Z', 2, 1), since('2026-12-03T23:59:59Z', 100, 0)];
  const now = new Date('2026-12-07T12:00:00Z');
  const current = computeKpis(registry, lines, 'vg', now, 2);

  const previous = previousCounts(computeKpis(registry, lines, 'vg', now, 4), current);

  expect(current.sinceReview).toMatchObject({ updated: 10, viewed: 6 });
  expect(previous.sinceReview).toEqual({ updated: 12, viewed: 6 });
  expect(previous.requestResults).toEqual({ closed: 0, recorded: 0, released: 0, releasedEmpty: 0 });
});

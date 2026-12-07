import { expect, it } from 'vitest';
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
  ];

  const report = computeKpis(registry, lines, 'vg', new Date('2026-12-07T12:00:00Z'), 2);

  expect(report).toMatchObject({ days: 2, answered: 2, answerMinutes: { median: 10, p90: 10 }, tokens: 400, draftTokens: 300, byKind: { merge: { draft: 1, first: 0, compared: 1 } } });
  expect(report.costUsd).toBeCloseTo(0.03);
  expect(report.daily).toEqual([
    { day: '2026-12-06', answered: 1, medianMinutes: 2, tokens: 0 },
    { day: '2026-12-07', answered: 1, medianMinutes: 10, tokens: 400 },
  ]);
  expect(computeKpis(registry, lines, 'vg', new Date('2026-12-07T12:00:00Z')).days).toBe(7);
});

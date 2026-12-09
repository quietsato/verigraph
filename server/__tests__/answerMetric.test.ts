import { expect, it } from 'vitest';
import type { RequestRecord } from '../../src/domain/requestHistory.ts';
import { answerDayLines, answerOutcome } from '../answerMetric.ts';
import { MemoryEventLog } from '../eventLog.ts';
import { countMetric } from '../loopInspector.ts';
import { collectScenes } from '../loopInspection.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';

const ASKED = '2026-03-10T09:00:00.000Z';
const after = (hours: number) => new Date(Date.parse(ASKED) + hours * 3_600_000).toISOString();
const human = { sessionId: 'human', kind: 'human' as const };
const agent = { sessionId: 'bot' };
const record = (patch: Partial<RequestRecord>): RequestRecord => ({ nodeId: 'A1', turn: 'human', ask: 'Merge it?', requestedAt: ASKED, ...patch });
const answered = (hours: number, by = human, extra: object = {}) => ({ outcome: 'respond' as const, option: 'Yes', respondedAt: after(hours), respondedBy: by, ...extra });
const at = (hours: number) => Date.parse(after(hours));

it('counts a question as answered in time only when the user answered it within a day', () => {
  expect(answerOutcome(record({ response: answered(2), endedAt: after(3), endedBy: agent }), at(100))).toEqual({ used: true, minutes: 120 });
  expect(answerOutcome(record({ response: answered(24) }), at(100))).toEqual({ used: true, minutes: 1440 });
  expect(answerOutcome(record({ response: answered(30) }), at(100))).toEqual({ used: false, minutes: 1800 });
  // Left open for a day, or taken back only after one: the user had the day and did not answer.
  expect(answerOutcome(record({}), at(24))).toEqual({ used: false });
  expect(answerOutcome(record({ endedAt: after(40), endedBy: agent }), at(100))).toEqual({ used: false });
});

it('leaves out a question that was never the user\'s to answer in the end', () => {
  // Still within its day.
  expect(answerOutcome(record({}), at(23))).toBeUndefined();
  // Answered by another agent in their place, whether or not it was cleared since.
  expect(answerOutcome(record({ response: answered(1, { sessionId: 'parent' } as never, { proxy: { basis: ['H1'], reason: 'ok' } }), endedAt: after(2), endedBy: agent }), at(100))).toBeUndefined();
  // Taken back or asked again by the agent, or closed by the user without an answer, within the day.
  expect(answerOutcome(record({ endedAt: after(5), endedBy: agent }), at(100))).toBeUndefined();
  expect(answerOutcome(record({ endedAt: after(5), endedBy: agent, replaced: true }), at(100))).toBeUndefined();
  expect(answerOutcome(record({ endedAt: after(5), endedBy: human }), at(100))).toBeUndefined();
  // A draft has not been sent.
  expect(answerOutcome(record({ response: answered(1, human, { draft: true }) }), at(23))).toBeUndefined();
  // A request the user made of an agent is not a question to them.
  expect(answerOutcome(record({ turn: 'agent' }), at(100))).toBeUndefined();
});

it('reads the questions of a project from its event logs, and counts and shows them as the other metrics', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { store } = registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'Checkout latency' }).runtime;
  for (const id of ['S1', 'S2']) store.commit([{ type: 'addNode', node: { id, kind: 'symptom', title: 'Slow' } as never }], { actor: agent });
  store.requestHuman('S1', 'Merge it?', undefined, { actor: agent });
  store.requestHuman('S2', 'Ship it?', undefined, { actor: agent });
  store.respondHuman('S1', { outcome: 'respond', text: 'Yes' }, { actor: human });
  const now = new Date(Date.now() + 25 * 3_600_000).toISOString();
  const lines = answerDayLines(registry, 'vg', now);
  expect(lines.map((l) => [l.ask, l.used])).toEqual([['Merge it?', true], ['Ship it?', false]]);
  const from = new Date(Date.now() - 3_600_000).toISOString();
  expect(countMetric('answer-day', lines, 'vg', from, now)).toEqual({ opportunities: 2, uses: 1 });
  // The same questions a day earlier: the unanswered one is still within its day.
  expect(answerDayLines(registry, 'vg', new Date().toISOString())).toHaveLength(1);
  const scenes = collectScenes('answer-day', { registry, lines, projectId: 'vg', from, to: now, locale: 'ja' });
  expect(scenes.map((s) => [s.used, s.text])).toEqual([
    [true, '「Checkout latency」で、エージェントが質問しました: Merge it?\nユーザーは 0 分後に答えました。'],
    [false, '「Checkout latency」で、エージェントが質問しました: Ship it?\nユーザーはまだ答えていません。'],
  ]);
});

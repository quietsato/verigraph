import { describe, expect, it } from 'vitest';
import { InvestigationAgent } from '../../agent/investigationAgent.ts';
import { DagValidationError } from '../dagValidator.ts';
import { GraphStore } from '../graphStore.ts';
import { answerEvidenceWarning, answeredRequest, sentRequest, type AwaitingAgentInfo, type GraphNode, type RequestAnswer } from '../types.ts';
import { HUMAN_ACTOR } from '../workspace.ts';

describe('agent requests', () => {
  it('records the human request next to the content and clears it on resolve', () => {
    const store = new GraphStore({ now: () => '2026-12-05T09:00:00.000Z' });
    const human = new InvestigationAgent(store).withActor(HUMAN_ACTOR);
    human.addSymptom({ title: 'Slow' });
    const asked = human.requestAgent('S1', 'Look again');
    expect(asked.awaitingAgent).toEqual({ ask: 'Look again', requestedAt: '2026-12-05T09:00:00.000Z', requestedBy: HUMAN_ACTOR });
    expect(asked.createdBy).toEqual(HUMAN_ACTOR);
    expect(asked.updatedAt).toBe(asked.createdAt);

    const agent = new InvestigationAgent(store);
    expect(agent.resolveAgent('S1').awaitingAgent).toBeUndefined();
    const version = store.version;
    agent.resolveAgent('S1');
    expect(store.version).toBe(version);
  });

  it('keeps a question the user asked until the user settles the answer, and lets them send it back', () => {
    let tick = 0;
    const store = new GraphStore({ now: () => `2026-12-05T09:00:0${tick++}.000Z` });
    const human = new InvestigationAgent(store).withActor(HUMAN_ACTOR);
    const agent = new InvestigationAgent(store).withActor({ sessionId: 'bot' });
    agent.addSymptom({ title: 'Slow' });
    agent.addEvidence({ title: 'Trace' });
    human.requestAgent('S1', 'Is the pool too small?', undefined, false, 'human');
    expect(() => agent.answerAgent('E1', 'No.', ['E1'])).toThrow(DagValidationError);

    const answered = agent.answerAgent('S1', ' No: the pool never filled. ', ['E1', 'E1']);
    expect(answered.awaitingAgent?.answer).toMatchObject({ summary: 'No: the pool never filled.', nodeIds: ['E1'], answeredBy: { sessionId: 'bot' } });
    expect(sentRequest(answered)).toBeUndefined();
    const answeredAt = answeredRequest(answered)!.answer.answeredAt;

    // Only the user settles or sends back, and only the answer they read.
    expect(() => agent.settleRequest('S1', answeredAt)).toThrow(expect.objectContaining({ code: 'SETTLE_NOT_ALLOWED' }));
    expect(() => human.settleRequest('S1', 'earlier')).toThrow(expect.objectContaining({ code: 'ANSWER_CHANGED' }));
    expect(() => human.sendBackRequest('S1', answeredAt, '  ')).toThrow(DagValidationError);

    const back = human.sendBackRequest('S1', answeredAt, 'Check production too.');
    expect(back.awaitingAgent).toMatchObject({ ask: 'Is the pool too small?\n\n---\n\nCheck production too.', origin: 'human' });
    expect(back.awaitingAgent).not.toHaveProperty('answer');
    expect(sentRequest(back)).toBeDefined();
    expect(() => human.settleRequest('S1', answeredAt)).toThrow(expect.objectContaining({ code: 'NOT_ANSWERED' }));

    const again = agent.answerAgent('S1', 'No, in production either.', ['E1']);
    expect(human.settleRequest('S1', again.awaitingAgent!.answer!.answeredAt)).not.toHaveProperty('awaitingAgent');
  });

  it('rejects a blank ask and an unknown actor kind', () => {
    const store = new GraphStore();
    const agent = new InvestigationAgent(store);
    agent.addSymptom({ title: 'Slow' });
    expect(() => agent.requestAgent('S1', '  ')).toThrow(DagValidationError);
    expect(() =>
      agent.withActor({ sessionId: 'x', kind: 'robot' as 'human' }).addSymptom({ title: 'Other' }),
    ).toThrow(DagValidationError);
  });
});

describe('answerEvidenceWarning', () => {
  const at = (iso: string) => ({ createdAt: iso, updatedAt: iso });
  const nodes = {
    H1: { id: 'H1', kind: 'hypothesis', title: 'Asked', status: 'investigating', ...at('2026-12-07T09:00:05Z') },
    E0: { id: 'E0', kind: 'evidence', title: 'Old', ...at('2026-12-07T08:00:00Z') },
    E1: { id: 'E1', kind: 'evidence', title: 'New', ...at('2026-12-07T09:00:10Z') },
    E2: { id: 'E2', kind: 'evidence', title: 'Retracted', retracted: true, ...at('2026-12-07T09:00:10Z') },
    E3: { id: 'E3', kind: 'evidence', title: 'Stale', stale: { fromNodeIds: ['H1'], reason: 'node_updated', markedAt: '2026-12-07T09:00:20Z' }, ...at('2026-12-07T09:00:10Z') },
  } as unknown as Record<string, GraphNode>;
  const request = (nodeIds: string[]) => ({
    ask: 'Why?',
    requestedAt: '2026-12-07T09:00:00Z',
    answer: { summary: 'Because.', nodeIds, answeredAt: '2026-12-07T09:00:30Z' },
  }) as AwaitingAgentInfo & { answer: RequestAnswer };

  it.each([
    [[], 'none'],
    [['H1'], 'self'],
    [['H1', 'E2'], 'stale'],
    [['E1', 'E3'], 'stale'],
    [['H1', 'E0'], 'old'],
    [['H1', 'E1'], null],
    [['E0', 'E1'], null],
    [['H1', 'E9'], 'none'],
  ] as const)('judges %j as %s', (ids, expected) => {
    expect(answerEvidenceWarning(nodes, 'H1', request([...ids]))).toBe(expected);
  });
});

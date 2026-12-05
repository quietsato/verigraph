import { describe, expect, it } from 'vitest';
import { InvestigationAgent } from '../../agent/investigationAgent.ts';
import { DagValidationError } from '../dagValidator.ts';
import { GraphStore } from '../graphStore.ts';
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

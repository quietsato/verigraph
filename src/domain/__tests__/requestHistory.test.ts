import { describe, expect, it } from 'vitest';
import { InvestigationAgent } from '../../agent/investigationAgent.ts';
import type { GraphEvent } from '../events.ts';
import { GraphStore } from '../graphStore.ts';
import { isDismissed, listRequestHistory } from '../requestHistory.ts';
import { HUMAN_ACTOR } from '../workspace.ts';

function recordedStore() {
  let tick = 0;
  const store = new GraphStore({ now: () => `2026-12-05T09:00:${String(tick++).padStart(2, '0')}.000Z` });
  const events: GraphEvent[] = [];
  store.subscribe((event) => events.push(event));
  const bot = { sessionId: 'bot', label: 'claude-code' };
  return { store, events, agent: new InvestigationAgent(store).withActor(bot), human: new InvestigationAgent(store).withActor(HUMAN_ACTOR), bot };
}

describe('listRequestHistory', () => {
  it('keeps the ask and the answer after the request is resolved', () => {
    const { store, events, agent, human, bot } = recordedStore();
    agent.addSymptom({ title: 'Slow' });
    agent.requestHuman('S1', 'Which one?', ['A', 'B']);
    human.respondHuman('S1', { outcome: 'respond', option: 'A', text: 'A please' });
    agent.resolveHuman('S1');
    expect(store.getNode('S1')!.awaitingHuman).toBeUndefined();

    const [record, ...rest] = listRequestHistory(events);
    expect(rest).toEqual([]);
    expect(record).toMatchObject({
      nodeId: 'S1',
      turn: 'human',
      ask: 'Which one?',
      options: ['A', 'B'],
      requestedBy: bot,
      response: { outcome: 'respond', option: 'A', text: 'A please' },
      endedBy: bot,
    });
    expect(record!.endedAt).toBeDefined();
    expect(record!.replaced).toBeUndefined();
  });

  it('marks a question the human closed without an answer as dismissed, not one an agent cleared', () => {
    const { events, agent, human } = recordedStore();
    agent.addSymptom({ title: 'Slow' });
    agent.addSymptom({ title: 'Down' });
    agent.requestHuman('S1', 'Still slow?');
    agent.requestHuman('S2', 'Still down?');
    human.resolveHuman('S1');
    agent.resolveHuman('S2');
    expect(listRequestHistory(events).map((r) => [r.nodeId, isDismissed(r)])).toEqual([
      ['S1', true],
      ['S2', false],
    ]);

    // Restoring reopens the same record rather than adding one.
    const [dismissed] = listRequestHistory(events);
    human.restoreHuman('S1', dismissed!);
    expect(listRequestHistory(events).map((r) => [r.nodeId, r.endedAt === undefined])).toEqual([
      ['S1', true],
      ['S2', false],
    ]);
  });

  it('tells a replaced request from a resolved one and tracks agent requests separately', () => {
    const { events, agent, human } = recordedStore();
    agent.addSymptom({ title: 'Slow' });
    agent.requestHuman('S1', 'First');
    agent.requestHuman('S1', 'Second');
    human.requestAgent('S1', 'Look again');
    agent.resolveAgent('S1');

    const records = listRequestHistory(events);
    expect(records.map((r) => [r.turn, r.ask, r.replaced ?? false, r.endedAt !== undefined])).toEqual([
      ['human', 'First', true, true],
      ['human', 'Second', false, false],
      ['agent', 'Look again', false, true],
    ]);
  });

  it('ends open requests on nodes a reset drops', () => {
    const { store, events, agent } = recordedStore();
    agent.addSymptom({ title: 'Slow' });
    agent.requestHuman('S1', 'Still there?');
    store.reset();
    const [record] = listRequestHistory(events);
    expect(record!.endedAt).toBeDefined();
  });
});

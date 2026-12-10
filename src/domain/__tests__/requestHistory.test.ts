import { describe, expect, it } from 'vitest';
import { InvestigationAgent } from '../../agent/investigationAgent.ts';
import type { GraphEvent } from '../events.ts';
import { GraphStore } from '../graphStore.ts';
import { closedByAgent, isDismissed, lacksResult, listRequestHistory } from '../requestHistory.ts';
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
  it('keeps each answer to a question the user asked, and whether they sent it back or settled it', () => {
    const { events, agent, human } = recordedStore();
    agent.addSymptom({ title: 'Slow' });
    agent.addEvidence({ title: 'Trace' });
    human.requestAgent('S1', 'Is the pool too small?', undefined, false, 'human');
    const first = agent.answerAgent('S1', 'No.', ['E1']).awaitingAgent!.answer!;
    human.sendBackRequest('S1', first.answeredAt, 'Check production.');
    const second = agent.answerAgent('S1', 'No, in production either.', ['E1']).awaitingAgent!.answer!;
    human.settleRequest('S1', second.answeredAt);

    const [backRecord, settledRecord] = listRequestHistory(events).filter((r) => r.turn === 'agent');
    expect(backRecord).toMatchObject({ question: true, answers: [first], sentBack: true })
    expect(backRecord).not.toHaveProperty('replaced');;
    expect(settledRecord).toMatchObject({ question: true, answers: [second], settled: true });
    expect(closedByAgent(settledRecord!)).toBe(false);
  });

  it('keeps a draft question as one request once it is sent, made when it was sent', () => {
    const { store, events, agent, human } = recordedStore();
    agent.addSymptom({ title: 'Slow' });
    human.requestAgent('S1', 'Is the pool too small?', undefined, true, 'human');
    store.sendDrafts({ actor: HUMAN_ACTOR });
    const sentAt = store.getNode('S1')!.awaitingAgent!.requestedAt;

    const records = listRequestHistory(events).filter((r) => r.turn === 'agent');
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ question: true, requestedAt: sentAt });
    expect(records[0]).not.toHaveProperty('draft');
  });

  it('counts a settle that sends the request held behind the question as settled, not replaced', () => {
    const { events, agent, human } = recordedStore();
    agent.addSymptom({ title: 'Slow' });
    agent.addEvidence({ title: 'Trace' });
    human.requestAgent('S1', 'Is the pool too small?', undefined, false, 'human');
    const answer = agent.answerAgent('S1', 'No.', ['E1']).awaitingAgent!.answer!;
    agent.requestAgent('S1', 'Rerun the trace');
    human.settleRequest('S1', answer.answeredAt);

    const [question, held] = listRequestHistory(events).filter((r) => r.turn === 'agent');
    expect(question).toMatchObject({ question: true, settled: true });
    expect(question).not.toHaveProperty('replaced');
    expect(held).toMatchObject({ ask: 'Rerun the trace', requestedBy: { sessionId: 'bot' } });
    expect(held).not.toHaveProperty('endedAt');

    // Withdrawing a question that holds a request is not a replacement either.
    human.resolveAgent('S1');
    human.requestAgent('S1', 'Why so slow?', undefined, false, 'human');
    agent.requestAgent('S1', 'Rerun it once more');
    human.resolveAgent('S1');
    const withdrawn = listRequestHistory(events).filter((r) => r.ask === 'Why so slow?');
    expect(withdrawn).toHaveLength(1);
    expect(withdrawn[0]).not.toHaveProperty('replaced');
  });

  it('keeps what an agent said came of a request it cleared, and tells one it cleared without a word from one the user took back', () => {
    const { store, events, agent, human } = recordedStore();
    agent.addSymptom({ title: 'Slow' });
    agent.addEvidence({ title: 'Trace' });
    const agentRequests = () => listRequestHistory(events).filter((r) => r.turn === 'agent');

    // With the nodes that hold the result and a note: both stay on the record, duplicates and blanks dropped.
    human.requestAgent('S1', 'Run it again');
    store.resolveAgent('S1', { actor: agent.actor }, { nodeIds: ['E1', 'E1'], note: '  Ran twice.  ' });
    expect(agentRequests().at(-1)).toMatchObject({ ask: 'Run it again', result: { nodeIds: ['E1'], note: 'Ran twice.' } });
    expect(lacksResult(agentRequests().at(-1)!)).toBe(false);
    expect(store.getNode('S1')).not.toHaveProperty('awaitingAgent');

    // Cleared with nothing said: the record has no result, and says so.
    human.requestAgent('S1', 'And again');
    store.resolveAgent('S1', { actor: agent.actor }, { nodeIds: [], note: ' ' });
    expect(agentRequests().at(-1)).not.toHaveProperty('result');
    expect(lacksResult(agentRequests().at(-1)!)).toBe(true);

    // Taken back by the user, or replaced by a newer request: there was nothing for an agent to report.
    human.requestAgent('S1', 'Never mind');
    store.resolveAgent('S1', { actor: HUMAN_ACTOR });
    human.requestAgent('S1', 'First');
    human.requestAgent('S1', 'Second');
    expect(agentRequests().slice(-3, -1).map((r) => [closedByAgent(r), lacksResult(r)])).toEqual([[false, false], [false, false]]);

    // A node that does not exist is refused, and the request stays.
    expect(() => store.resolveAgent('S1', { actor: agent.actor }, { nodeIds: ['E9'] })).toThrow();
    expect(store.getNode('S1')!.awaitingAgent).toBeDefined();
  });

  it('lets the user keep or overturn a proxy answer, before and after the agent cleared it', () => {
    const { store, events, agent, human } = recordedStore();
    const proxy = new InvestigationAgent(store).withActor({ sessionId: 'parent' });
    const byProxy = (option: string) => ({ outcome: 'respond' as const, option, proxy: { basis: ['S1'], reason: 'Looked fine' } });
    agent.addSymptom({ title: 'Slow' });
    agent.addHypothesis({ title: 'Pool', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    const last = () => listRequestHistory(events).at(-1)!;
    const request = () => {
      const { ask, options, requestedAt, requestedBy, response } = last();
      return { ask, ...(options ? { options } : {}), requestedAt, ...(requestedBy ? { requestedBy } : {}), ...(response ? { response } : {}) };
    };

    // Kept while still open: the mark is the user's alone, and the agent's turn stays.
    agent.requestHuman('S1', 'Which one?', ['A', 'B']);
    proxy.respondHuman('S1', byProxy('A'));
    expect(() => proxy.keepProxyAnswer('S1')).toThrow(/Only the user/);
    human.keepProxyAnswer('S1');
    expect(store.getNode('S1')!.awaitingHuman!.response!.proxy!.kept).toBeDefined();
    agent.resolveHuman('S1');

    // Kept after the agent cleared it: the same record gets the mark and no new question appears.
    agent.requestHuman('S1', 'Again?', ['A', 'B']);
    proxy.respondHuman('S1', byProxy('A'));
    agent.resolveHuman('S1');
    const before = listRequestHistory(events).length;
    human.keepProxyAnswer('S1', request());
    expect(store.getNode('S1')!.awaitingHuman).toBeUndefined();
    expect(listRequestHistory(events)).toHaveLength(before);
    expect(last().response!.proxy!.kept).toBeDefined();
    expect(last().endedAt).toBeDefined();

    // Overturned after the agent cleared it: the question is back with the user's answer and what it replaced.
    agent.requestHuman('S1', 'Once more?', ['A', 'B']);
    proxy.respondHuman('S1', byProxy('A'));
    agent.resolveHuman('S1');
    human.overturnProxyAnswer('S1', { outcome: 'respond', option: 'B' }, request());
    const answer = store.getNode('S1')!.awaitingHuman!.response!;
    expect(answer).toMatchObject({ option: 'B', respondedBy: { kind: 'human' }, overturns: { option: 'A', proxy: { reason: 'Looked fine' } } });
    expect(store.getNode('H1')!.stale).toMatchObject({ fromNodeIds: ['S1'] });
    expect(listRequestHistory(events)).toHaveLength(before + 1);
    expect(last().endedAt).toBeUndefined();

    // An unsent answer over a proxy answer gives the proxy answer back when discarded.
    agent.resolveHuman('S1');
    agent.requestHuman('S1', 'Last?', ['A', 'B']);
    proxy.respondHuman('S1', byProxy('A'));
    human.respondHuman('S1', { outcome: 'respond', option: 'B' }, undefined, true);
    expect(store.getNode('S1')!.awaitingHuman!.response).toMatchObject({ draft: true, overturns: { option: 'A' } });
    human.discardResponse('S1');
    expect(store.getNode('S1')!.awaitingHuman!.response).toMatchObject({ option: 'A', proxy: { basis: ['S1'] } });
  });

  it('records an answer another agent gave in the user\'s place, with its basis, and refuses the rest', () => {
    const { store, events, agent, human } = recordedStore();
    const proxy = new InvestigationAgent(store).withActor({ sessionId: 'parent', label: 'claude-code' });
    agent.addSymptom({ title: 'Slow' });
    agent.addSymptom({ title: 'Seen before' });
    agent.requestHuman('S1', 'Which one?', ['A', 'B']);
    const answer = { outcome: 'respond' as const, option: 'A', proxy: { basis: ['S2'], reason: 'Same as last time' } };

    // Not the asker itself, not the user, not without a name, and only on nodes that exist.
    expect(() => agent.respondHuman('S1', answer)).toThrow(/cannot answer its own question/);
    expect(() => human.respondHuman('S1', answer)).toThrow(/must come from an agent session/);
    expect(() => new InvestigationAgent(store).respondHuman('S1', answer)).toThrow(/must come from an agent session/);
    expect(() => proxy.respondHuman('S1', { ...answer, proxy: { basis: ['S9'], reason: 'x' } })).toThrow(/S9 does not exist/);
    expect(store.getNode('S1')!.awaitingHuman!.response).toBeUndefined();

    proxy.respondHuman('S1', answer);
    expect(() => proxy.respondHuman('S1', answer)).toThrow(/already has an answer/);
    agent.resolveHuman('S1');

    const [record] = listRequestHistory(events);
    expect(record!.response).toMatchObject({
      option: 'A',
      respondedBy: { sessionId: 'parent' },
      proxy: { basis: ['S2'], reason: 'Same as last time' },
    });

    // The user's own answer, even an unsent one, is never replaced by a proxy.
    agent.requestHuman('S1', 'And now?');
    human.respondHuman('S1', { outcome: 'respond', text: 'wait' }, undefined, true);
    expect(() => proxy.respondHuman('S1', { outcome: 'respond', text: 'go', proxy: { basis: ['S2'], reason: 'x' } })).toThrow(/already has an answer/);

    // A question nobody is recorded as asking came from the server, which acts on the answer itself.
    new InvestigationAgent(store).requestHuman('S2', 'Discard the changes?', ['Keep', 'Discard']);
    expect(() => proxy.respondHuman('S2', { outcome: 'respond', option: 'Discard', proxy: { basis: ['S1'], reason: 'x' } })).toThrow(/Only the user can answer/);
  });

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

  it('stores one pick as option and several as options, without duplicates', () => {
    const { store, agent, human } = recordedStore();
    agent.addSymptom({ title: 'Slow' });
    const answer = () => store.getNode('S1')!.awaitingHuman!.response!;
    agent.requestHuman('S1', 'Which apply?', ['A', 'B', 'C']);
    human.respondHuman('S1', { outcome: 'respond', options: ['B'] });
    expect(answer()).toMatchObject({ option: 'B' });
    expect(answer()).not.toHaveProperty('options');
    expect(() => human.respondHuman('S1', { outcome: 'respond', options: ['A', 'B'] })).toThrow(/at most one choice/);
    agent.resolveHuman('S1');
    agent.requestHuman('S1', 'Which apply?', ['A', 'B', 'C'], undefined, true);
    human.respondHuman('S1', { outcome: 'respond', option: 'A', options: ['C', 'A'] });
    expect(answer()).toMatchObject({ options: ['A', 'C'] });
    expect(answer()).not.toHaveProperty('option');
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

import { describe, expect, it } from 'vitest';
import { InvestigationAgent } from '../../agent/investigationAgent.ts';
import type { GraphEvent } from '../events.ts';
import { graphAtVersion } from '../graphReducer.ts';
import { GraphStore } from '../graphStore.ts';

const input = { title: 'Use document view', summary: 'Long explanations fit', decider: 'human',
  priority: 'Reading', tradeoff: 'Opening graph takes one click', links: [{ fromNodeId: 'C1' }] } as const;

function seed() {
  const store = new GraphStore();
  const events: GraphEvent[] = [];
  store.subscribe(e => events.push(e));
  const agent = new InvestigationAgent(store).withActor({ sessionId: 'scribe' });
  agent.addHypothesis({ title: 'Split helps' });
  agent.addEvidence({ title: 'Initial trial', evaluations: [{ targetId: 'H1', relation: 'supports' }] });
  agent.addConclusion({ title: 'Insufficient data', links: [{ fromNodeId: 'H1', label: 'one participant' }] });
  return { agent, store, events };
}

describe('recorded choices', () => {
  it('replays a decision after restart without changing original records', () => {
    const { agent, store, events } = seed();
    const old = structuredClone(store.getGraph());
    const { node, edges } = agent.addDecision(input);
    expect(node.createdBy?.sessionId).toBe('scribe');
    expect(node.basisVersion).toBe(old.version);
    expect(() => store.removeEdge(edges[0]!.id)).toThrow(/immutable/);
    expect(() => store.updateNode(node.id, { summary: 'changed' })).toThrow();
    store.updateNode('C1', { title: 'Revised' });
    agent.addDecision({ ...input, replaces: node.id, title: 'Split' });
    const restored = new GraphStore({ restoredGraph: JSON.parse(JSON.stringify(store.getGraph())) });
    expect(restored.getNode('D1')).toMatchObject({ basis: [{ title: 'Insufficient data' }] });
    expect(restored.getNode('D2')).toMatchObject({ replaces: 'D1', basis: [{ title: 'Revised' }] });
    expect(graphAtVersion(events, store.version)).toEqual(restored.getGraph());
    expect(graphAtVersion(events, node.basisVersion)).toEqual(old);
    expect(new GraphStore({ restoredGraph: old }).getGraph()).toEqual(old);
  });

  it('rejects invalid decisions atomically and does not guess who decided', () => {
    const { agent, store } = seed();
    const v = store.version;
    expect(() => agent.addDecision({ ...input, links: [] })).toThrow();
    expect(() => agent.addDecision({ ...input, links: [{ fromNodeId: 'H1' }] })).toThrow();
    expect(() => agent.addDecision({ ...input, replaces: 'C1' })).toThrow();
    expect(() => agent.addDecision({ ...input, decider: 'ai' })).toThrow();
    expect(() => agent.addDecision(input, { expectedVersion: 0 })).toThrow();
    expect(store.version).toBe(v);
    expect(agent.addDecision({ ...input, decider: 'unknown' }).node.decider).toBe('unknown');
  });
});

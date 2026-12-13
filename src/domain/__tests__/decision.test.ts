import { describe, expect, it } from 'vitest';
import { InvestigationAgent } from '../../agent/investigationAgent.ts';
import type { GraphEvent } from '../events.ts';
import { decisionsFor, recordedGraph } from '../decision.ts';
import { exportGraphToMarkdown, exportGraphDeltaToMarkdown } from '../exportMarkdown.ts';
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
    expect(node.decidedAt).toBeUndefined();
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

  it('rejects restored decisions with missing inputs or circular replacement history', () => {
    const { agent, store } = seed();
    const { edges } = agent.addDecision(input);
    const graph = store.getGraph();
    const remaining = { ...graph.edges };
    delete remaining[edges[0]!.id];
    expect(() => new GraphStore({ restoredGraph: { ...graph, edges: remaining } })).toThrow(/inputs/);
    const d = graph.nodes.D1!;
    if (d.kind !== 'decision') throw new Error('Missing decision');
    expect(Object.isFrozen(d.basis[0])).toBe(true);
    const nodes = { ...graph.nodes, D1: { ...d, replaces: 'D1' } };
    expect(() => new GraphStore({ restoredGraph: { ...graph, nodes } })).toThrow(/history/);
  });

  it('marks only dependent choices on new links and withdrawn counterevidence', () => {
    const { agent, store } = seed();
    agent.addConclusion({ title: 'Independent' });
    agent.addDecision(input);
    agent.addDecision({ ...input, links: [{ fromNodeId: 'C2' }] });
    agent.addEvidence({ title: 'Contradiction', evaluations: [{ targetId: 'H1', relation: 'refutes' }] });
    expect(store.getNode('D1')?.stale).toMatchObject({ reason: 'edge_added', fromNodeIds: ['E2'] });
    expect(store.getNode('D2')?.stale).toBeUndefined();
    store.clearNodeStale('D1');
    store.updateNode('E2', { retracted: true, retractedReason: 'Confounded' });
    expect(store.getNode('D1')?.stale?.fromNodeIds).toEqual(['E2']);
    expect(store.getNode('D2')?.stale).toBeUndefined();
    store.clearNodeStale('D1');
    agent.unlinkNodes('H1-concludes-C1');
    expect(store.getNode('D1')?.stale?.reason).toBe('edge_removed');
    expect(store.getNode('D2')?.stale).toBeUndefined();
  });

  it('flags only the decision behind a challenged action, including changes to the observation', () => {
    const { agent, store, events } = seed();
    agent.addDecision({ ...input, decider: 'ai', delegation: 'Operations policy v2' });
    agent.addDecision(input);
    agent.addNextAction({ title: 'Reduce retries', links: [{ fromNodeId: 'D1' }] });
    agent.addEvidence({ title: 'Shorter wait', evaluations: [{ targetId: 'A1', relation: 'supports' }] });
    expect(store.getNode('D1')?.stale).toBeUndefined();
    agent.addEvidence({ title: 'More failures', evaluations: [{ targetId: 'A1', relation: 'refutes' }] });
    const expected = { reason: 'action_evidence_changed', fromNodeIds: ['E3'] };
    expect(store.getNode('D1')?.stale).toMatchObject(expected);
    expect(store.getNode('C1')?.stale).toBeUndefined();
    agent.addDecision({ ...input, replaces: 'D1' });
    for (const patch of [{ summary: 'Updated' }, { retracted: true }, { retracted: false }]) {
      store.clearNodeStale('D1');
      store.updateNode('E3', patch);
      expect(store.getNode('D1')?.stale).toMatchObject(expected);
    }
    store.clearNodeStale('D1');
    agent.unlinkNodes('E3-refutes-A1');
    expect(store.getNode('D1')?.stale).toMatchObject(expected);
    expect(store.getNode('D2')?.stale).toBeUndefined();
    expect(store.getNode('D3')?.stale).toBeUndefined();
    expect(graphAtVersion(events, store.version)).toEqual(store.getGraph());
  });

  it('never substitutes present-day evidence for missing historical inputs', () => {
    const { agent, store, events } = seed();
    const { node } = agent.addDecision(input);
    store.updateNode('E1', { retracted: true });
    const log = [...events].reverse();
    expect(recordedGraph(node, log)?.nodes.E1).not.toHaveProperty('retracted');
    expect(recordedGraph(node, log.filter(e => e.version !== 2))).toBeUndefined();
    expect(recordedGraph(node, [])).toBeUndefined();
    expect(recordedGraph(node, log.filter(e => e.version !== node.basisVersion))).toBeUndefined();
  });

  it('keeps a replaced choice in the export while surfacing the current one', () => {
    const { agent, store } = seed();
    agent.addDecision(input);
    const before = store.getGraph();
    agent.addDecision({ ...input, priority: 'comparison', replaces: 'D1', title: 'Split', alternatives: 'Narrow on mobile' });
    const graph = store.getGraph();
    expect(decisionsFor(graph, 'C1').map(n => n.id)).toEqual(['D2']);
    expect(exportGraphToMarkdown(graph).markdown).toMatch(/D1 · Use document view[\s\S]*D2 · Split[\s\S]*Replaces · D1/);
    expect(exportGraphDeltaToMarkdown(before, graph).markdown).toContain('Narrow on mobile');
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

describe('comparison snapshots', () => {
  const review = {
    title: 'Choose a view', summary: 'Test both views', priority: 'reading', links: input.links,
    comparison: { phase: 'review', question: 'What view?', criteria: ['width'], options: [
      { id: 'doc', title: 'Document', status: 'recommended', reason: 'fits',
        assessments: [{ criterion: 'width', text: 'wide', basis: ['C1'] }] },
      { id: 'split', title: 'Split', status: 'considering', reason: 'compare', assessments: [] },
    ] },
  } as const;
  it('keeps a legacy comparison readable without accepting new unscoped notes', () => {
    const { agent, store } = seed();
    const legacy = { ...review, comparison: { ...review.comparison, caveat: 'Old note' } };
    expect(() => agent.addDecision(legacy)).toThrow(/caveat/);
    agent.addDecision(review);
    const snapshot = JSON.parse(JSON.stringify(store.getGraph()));
    snapshot.nodes.D1.comparison.caveat = 'Old note';
    const restored = new GraphStore({ restoredGraph: snapshot });
    expect(restored.getNode('D1')?.title).toBe(review.title);
    expect(exportGraphToMarkdown(restored.getGraph())).not.toContain('Old note');
  });

  it('freezes the comparison, keeps old assessments and separates a recommendation from an action', () => {
    const { agent, store } = seed();
    const draft = structuredClone(review);
    const { node } = agent.addDecision(draft);
    expect(node.decidedAt).toBeUndefined();
    expect(node.decider).toBeUndefined();
    const saved = node.comparison!.options[0]!.assessments[0]!;
    Object.assign(draft.comparison.options[0].assessments[0], { text: 'edited' });
    expect(saved.text).toBe('wide');
    expect(Object.isFrozen(saved.basis)).toBe(true);
    expect(() => agent.addNextAction({ title: 'deploy', links: [{ fromNodeId: node.id }] })).toThrow();
    const revision = agent.addDecision({ ...draft, replaces: node.id }).node;
    const decided = agent.addDecision({ ...input, replaces: revision.id,
      comparison: { ...draft.comparison, phase: 'decided', options: [
        { ...draft.comparison.options[0], status: 'selected' }, { ...draft.comparison.options[1], status: 'deferred' },
      ] } }).node;
    expect(decisionsFor(store.getGraph(), 'C1')).toEqual([decided]);
    expect(() => agent.addDecision({ ...draft, replaces: decided.id })).toThrow();
    const restored = new GraphStore({ restoredGraph: JSON.parse(JSON.stringify(store.getGraph())) });
    expect(restored.getGraph()).toEqual(store.getGraph());
    expect(restored.getNode(node.id)).toMatchObject({comparison: review.comparison});
  });

  it('rejects misleading outcomes, ambiguous identifiers, axes and unrelated findings atomically', () => {
    const { agent, store } = seed();
    const before = store.version;
    const c = review.comparison;
    const [first, second] = c.options;
    for (const invalid of [
      { ...review, decider: 'human' as const },
      { ...review, decidedAt: new Date().toISOString() },
      { ...review, comparison: { ...c, options: [first, first] } },
      { ...review, comparison: { ...c, options: [{ ...first, summary: ' ' }] } },
      { ...review, comparison: { ...c, options: [{ ...first, references: [{title: 'Bad', url: 'file:///tmp/test'}] }] } },
      { ...review, comparison: { ...c, options: [{ ...first, previewUrl: 'file:///tmp/screen.png' }] } },
      { ...review, comparison: { ...c, options: [{ ...first, status: 'selected' as const }] } },
      { ...review, comparison: { ...c, criteria: ['width','width'] } },
      { ...review, comparison: { ...c, criteria: ['speed'] } },
      { ...review, comparison: { ...c, options: [{ ...second, assessments: [
        { criterion: 'width', text: 'narrow', basis: ['C2'] }] }] } },
      { ...input, comparison: { ...c, phase: 'decided' as const } },
    ]) expect(() => agent.addDecision(invalid)).toThrow();
    expect(store.version).toBe(before);
  });
});

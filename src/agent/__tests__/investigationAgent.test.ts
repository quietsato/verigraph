import { describe, expect, it } from 'vitest';
import { CycleDetectedError, DagValidationError, validateGraph } from '../../domain/dagValidator';
import { GRAPH_EVENT_TYPES, type GraphEvent } from '../../domain/events';
import { GraphStore } from '../../domain/graphStore';
import { HYPOTHESIS_STATUSES, type HypothesisNode, type HypothesisStatus } from '../../domain/types';
import { InvestigationAgent } from '../investigationAgent';
import { INC_4127_STEPS, ScenarioController } from '../scenarioRunner';

const NOW = '2026-11-30T09:00:00.000Z';

function setup() {
  const store = new GraphStore({ now: () => NOW });
  const events: GraphEvent[] = [];
  store.subscribe((e) => events.push(e));
  return { store, events, agent: new InvestigationAgent(store) };
}

describe('InvestigationAgent', () => {
  it('runs a converging investigation workflow', () => {
    const { agent, events } = setup();

    const s1 = agent.addSymptom({ title: 'P99 spike', severity: 'critical' });
    const s2 = agent.addSymptom({ title: '503s' });
    expect([s1.id, s2.id]).toEqual(['S1', 'S2']);

    const h1 = agent.addHypothesis({
      title: 'Pool exhaustion',
      links: [
        { fromNodeId: 'S1', relation: 'suggests' },
        { fromNodeId: 'S2', relation: 'suggests' },
      ],
    });
    const h2 = agent.addHypothesis({ title: 'Cache stampede', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    expect(h1).toMatchObject({ id: 'H1', status: 'pending', confidence: 50 });
    expect(h2.id).toBe('H2');

    const e1 = agent.addEvidence({
      title: 'Pool telemetry',
      evaluations: [
        { hypothesisId: 'H1', relation: 'supports' },
        { hypothesisId: 'H2', relation: 'refutes', label: 'cache flat' },
      ],
    });
    expect(e1.id).toBe('E1');

    agent.updateHypothesisStatus('H1', 'investigating', { confidence: 70 });
    const invalidated = agent.updateHypothesisStatus('H2', 'invalidated', { confidence: 5, summary: 'ruled out' });
    expect(invalidated).toMatchObject({ status: 'invalidated', confidence: 5, summary: 'ruled out' });

    const assessed = agent.updateHypothesisAssessment('H1', { confidence: 85, query: 'SELECT 1', snippet: 'ok' });
    expect(assessed).toMatchObject({ status: 'investigating', confidence: 85, query: 'SELECT 1', snippet: 'ok' });

    const snapshot = agent.getSnapshot();
    expect(Object.values(snapshot.edges).map((e) => `${e.source}-${e.relation}-${e.target}`).sort()).toEqual(
      ['E1-refutes-H2', 'E1-supports-H1', 'S1-suggests-H1', 'S1-suggests-H2', 'S2-suggests-H1'].sort(),
    );
    expect(snapshot.edges['E1-refutes-H2']?.label).toBe('cache flat');
    expect(validateGraph(snapshot).valid).toBe(true);

    // Node + links are emitted together, in order, from a single commit.
    expect(events.slice(2, 5).map((e) => e.type)).toEqual(['node_added', 'edge_added', 'edge_added']);
    expect(events.at(-1)?.type).toBe('node_updated');
  });

  it('returns a detached snapshot', () => {
    const { agent, store } = setup();
    agent.addHypothesis({ id: 'H1', title: 'x' });
    const snapshot = agent.getSnapshot();
    (snapshot.nodes['H1'] as HypothesisNode).confidence = 1;
    expect((store.getNode('H1') as HypothesisNode).confidence).toBe(50);
  });

  it('fails atomically when any link is invalid', () => {
    const { agent, store, events } = setup();
    agent.addSymptom({ id: 'S1', title: 's' });
    const version = store.version;

    expect(() =>
      agent.addHypothesis({
        id: 'H1',
        title: 'h',
        links: [
          { fromNodeId: 'S1', relation: 'suggests' },
          { fromNodeId: 'S404', relation: 'suggests' },
        ],
      }),
    ).toThrow(DagValidationError);
    expect(store.getNode('H1')).toBeUndefined();
    expect(store.version).toBe(version);
    expect(events).toHaveLength(1);

    expect(() =>
      agent.addEvidence({ id: 'E1', title: 'e', evaluations: [{ hypothesisId: 'S1', relation: 'supports' }] }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_EDGE_ENDPOINTS' }));
    expect(store.getNode('E1')).toBeUndefined();

    expect(() =>
      agent.addHypothesis({ title: 'h', links: [{ fromNodeId: 'S1', relation: 'supports' as never }] }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RELATION' }));
    expect(events).toHaveLength(1);
  });

  it('rejects cyclic links and unlinks edges', () => {
    const { agent, store } = setup();
    agent.addHypothesis({ id: 'H1', title: 'a' });
    agent.addHypothesis({ id: 'H2', title: 'b', links: [{ fromNodeId: 'H1', relation: 'derives' }] });
    agent.addHypothesis({ id: 'H3', title: 'c', links: [{ fromNodeId: 'H2', relation: 'derives' }] });

    const version = store.version;
    expect(() => agent.linkNodes({ source: 'H3', target: 'H1', relation: 'derives' })).toThrow(CycleDetectedError);
    expect(store.version).toBe(version);

    const edge = agent.linkNodes({ source: 'H1', target: 'H3', relation: 'derives', label: 'shortcut' });
    expect(edge).toMatchObject({ id: 'H1-derives-H3', label: 'shortcut' });
    agent.unlinkNodes(edge.id);
    expect(store.getEdge(edge.id)).toBeUndefined();
    // Same semantic link may be re-added once the old one is gone.
    expect(agent.linkNodes({ source: 'H1', target: 'H3', relation: 'derives' }).id).toBe('H1-derives-H3');
  });

  it('refuses hypothesis updates on other node kinds', () => {
    const { agent } = setup();
    agent.addSymptom({ id: 'S1', title: 's' });
    expect(() => agent.updateHypothesisStatus('S1', 'validated')).toThrow(
      expect.objectContaining({ code: 'NOT_A_HYPOTHESIS' }),
    );
    expect(() => agent.updateHypothesisAssessment('S1', { summary: 'x' })).toThrow(
      expect.objectContaining({ code: 'NOT_A_HYPOTHESIS' }),
    );
  });
});

describe('ScenarioController (INC-4127)', () => {
  it('replays the whole scenario into a valid DAG emitting every event type', () => {
    const controller = new ScenarioController();
    const events: GraphEvent[] = [];
    controller.subscribe((e) => events.push(e));

    expect(controller.getProgress()).toMatchObject({ completed: 0, total: INC_4127_STEPS.length, phase: 'triage' });
    controller.reset();
    const results = controller.runAll();

    expect(results).toHaveLength(INC_4127_STEPS.length);
    expect(results.every((r) => r.events.length > 0)).toBe(true);
    expect(controller.isComplete()).toBe(true);
    expect(controller.step()).toBeNull();
    expect(controller.getProgress()).toMatchObject({
      completed: INC_4127_STEPS.length,
      phase: 'resolution',
      nextStep: null,
    });

    const graph = controller.agent.getSnapshot();
    expect(validateGraph(graph)).toEqual({ valid: true, errors: [] });
    expect(new Set(events.map((e) => e.type))).toEqual(new Set(GRAPH_EVENT_TYPES));
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));

    // Every status appears over the run.
    const seen = new Set<HypothesisStatus>();
    for (const e of events) {
      if (e.type === 'node_added' && e.payload.node.kind === 'hypothesis') seen.add(e.payload.node.status);
      if (e.type === 'status_changed') seen.add(e.payload.status);
    }
    expect([...seen].sort()).toEqual([...HYPOTHESIS_STATUSES].sort());

    const status = (id: string) => (graph.nodes[id] as HypothesisNode).status;
    expect({ H1: status('H1'), H2: status('H2'), H3: status('H3'), H4: status('H4'), H5: status('H5') }).toEqual({
      H1: 'validated',
      H2: 'invalidated',
      H3: 'inconclusive',
      H4: 'pending',
      H5: 'validated',
    });

    const edges = Object.values(graph.edges);
    const parents = (id: string) => edges.filter((e) => e.target === id && !['supports', 'refutes'].includes(e.relation));
    expect(parents('H1').map((e) => e.source).sort()).toEqual(['S1', 'S2']);
    expect(parents('H5').map((e) => e.source).sort()).toEqual(['H1', 'H3']);
    expect(graph.edges['H3-derives-H5']?.label).toBe('amplifier only');
    const e1 = edges.filter((e) => e.source === 'E1').map((e) => `${e.relation}:${e.target}`).sort();
    expect(e1).toEqual(['refutes:H2', 'supports:H1']);
    const e3 = edges.filter((e) => e.source === 'E3').map((e) => `${e.relation}:${e.target}`).sort();
    expect(e3).toEqual(['supports:H1', 'supports:H5']);

    // The penultimate step concludes the investigation: H5 (root cause) and H1 (mechanism) converge on C1.
    expect(INC_4127_STEPS.find((s) => s.id === 'conclude-root-cause')).toMatchObject({ phase: 'resolution' });
    expect(graph.nodes.C1).toMatchObject({ kind: 'conclusion', title: 'Move payment capture retry outside DB transaction' });
    expect(graph.nodes.C1?.summary).toMatch(/PaymentCapture\.captureWithRetry/);
    expect(graph.nodes.C1?.detail).toMatch(/\*\*Remediation\*\*/);
    const concludes = edges.filter((e) => e.relation === 'concludes').map((e) => `${e.source}:${e.label}`);
    expect(concludes).toEqual(['H5:root cause', 'H1:mechanism']);

    // The final step proposes the fix PR A1 from C1.
    const last = INC_4127_STEPS[INC_4127_STEPS.length - 1]!;
    expect(INC_4127_STEPS).toHaveLength(21);
    expect(last).toMatchObject({ id: 'propose-next-action', phase: 'resolution' });
    expect(graph.nodes.A1).toMatchObject({
      kind: 'next_action',
      title: 'Ship fix PR: decouple capture retry and lower HikariCP timeout',
    });
    expect(graph.nodes.A1?.summary).toMatch(/C1.*PaymentCapture\.captureWithRetry.*connectionTimeout.*3s.*retries at 2.*regression test/);
    expect(graph.nodes.A1?.references?.map((r) => r.url)).toEqual(graph.nodes.C1?.references?.map((r) => r.url));
    const proposes = edges.filter((e) => e.relation === 'proposes').map((e) => `${e.source}->${e.target}:${e.label}`);
    expect(proposes).toEqual(['C1->A1:fix PR']);
  });

  it('is deterministic and resettable', () => {
    const a = new ScenarioController();
    const b = new ScenarioController();
    a.runAll();
    b.step();
    b.step();
    expect(b.getProgress().completed).toBe(2);
    const snapshot = b.reset();
    expect(snapshot.payload.graph.nodes).toEqual({});
    expect(b.isComplete()).toBe(false);
    b.runAll();
    expect(b.agent.getSnapshot().nodes).toEqual(a.agent.getSnapshot().nodes);
    expect(b.agent.getSnapshot().edges).toEqual(a.agent.getSnapshot().edges);
  });
});

describe('InvestigationAgent conclusions', () => {
  function withHypotheses() {
    const ctx = setup();
    ctx.agent.addSymptom({ title: 'P99 spike' });
    ctx.agent.addHypothesis({ title: 'Pool exhaustion', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    ctx.agent.addHypothesis({ title: 'Retry leak', links: [{ fromNodeId: 'H1', relation: 'derives' }] });
    ctx.agent.addEvidence({ title: 'Thread dump', evaluations: [{ hypothesisId: 'H2', relation: 'supports' }] });
    ctx.events.length = 0;
    return ctx;
  }

  it('adds a conclusion with converging concludes edges atomically and returns both', () => {
    const { agent, store, events } = withHypotheses();
    const version = store.version;
    const { node, edges } = agent.addConclusion({
      title: 'Move retry out of the transaction',
      summary: 'H2 pins connections (H1).',
      detail: '**Fix**',
      references: [{ title: 'Docs', url: 'https://example.com/docs' }],
      links: [{ fromNodeId: 'H2', label: 'root cause' }, { fromNodeId: 'H1' }],
    });
    expect(node).toMatchObject({ id: 'C1', kind: 'conclusion', summary: 'H2 pins connections (H1).', detail: '**Fix**' });
    expect(node).not.toHaveProperty('status');
    expect(edges.map((e) => [e.id, e.source, e.target, e.relation, e.label])).toEqual([
      ['H2-concludes-C1', 'H2', 'C1', 'concludes', 'root cause'],
      ['H1-concludes-C1', 'H1', 'C1', 'concludes', undefined],
    ]);
    expect(events.map((e) => e.type)).toEqual(['node_added', 'edge_added', 'edge_added']);
    expect(store.version).toBe(version + 3);
    expect(validateGraph(store.getGraph()).valid).toBe(true);

    expect(agent.addConclusion({ title: 'Also cap the pool wait' }).node.id).toBe('C2');
    expect(agent.addConclusion({ id: 'C9', title: 'Explicit id', links: [{ fromNodeId: 'H1' }] }).edges).toHaveLength(1);
  });

  it('records risk on a hypothesis only when given', () => {
    const { agent, store } = withHypotheses();
    const node = agent.addHypothesis({
      title: 'PR leaks the session token into logs',
      risk: true,
      links: [{ fromNodeId: 'S1', relation: 'suggests' }],
    });
    expect(node).toMatchObject({ id: 'H3', kind: 'hypothesis', status: 'pending', risk: true });
    expect(store.getNode('H3')).toMatchObject({ risk: true });
    expect(agent.addHypothesis({ title: 'Explicitly not a risk', risk: false })).toMatchObject({ risk: false });
    expect(agent.addHypothesis({ title: 'Plain cause' })).not.toHaveProperty('risk');
    expect(agent.updateNode('H3', { risk: false })).toMatchObject({ risk: false });
    expect(validateGraph(store.getGraph()).valid).toBe(true);
  });

  it('records polarity on a conclusion only when given', () => {
    const { agent, store } = withHypotheses();
    const { node } = agent.addConclusion({
      title: 'Block merge: critical vulnerability confirmed',
      polarity: 'negative',
      links: [{ fromNodeId: 'H2' }],
    });
    expect(node).toMatchObject({ id: 'C1', kind: 'conclusion', polarity: 'negative' });
    expect(store.getNode('C1')).toMatchObject({ polarity: 'negative' });
    expect(agent.addConclusion({ title: 'LGTM', polarity: 'positive' }).node).toMatchObject({ polarity: 'positive' });
    expect(agent.addConclusion({ title: 'Default tone' }).node).not.toHaveProperty('polarity');
    expect(agent.updateNode('C1', { polarity: 'positive' })).toMatchObject({ polarity: 'positive' });
    expect(validateGraph(store.getGraph()).valid).toBe(true);
  });

  it('rolls back the whole conclusion when a link does not start at a hypothesis', () => {
    const { agent, store, events } = withHypotheses();
    const version = store.version;
    for (const fromNodeId of ['S1', 'E1', 'H9']) {
      expect(() => agent.addConclusion({ title: 'Bad', links: [{ fromNodeId: 'H1' }, { fromNodeId }] }), fromNodeId).toThrow(
        DagValidationError,
      );
    }
    expect(() => agent.addConclusion({ title: 'Dup', links: [{ fromNodeId: 'H1' }, { fromNodeId: 'H1' }] })).toThrow(/DUPLICATE|already exists/);
    expect(store.getNode('C1')).toBeUndefined();
    expect(store.version).toBe(version);
    expect(events).toEqual([]);
  });

  it('links and edits conclusions through linkNodes and updateNode', () => {
    const { agent, store } = withHypotheses();
    agent.addConclusion({ title: 'Fix', links: [{ fromNodeId: 'H2' }] });

    const edge = agent.linkNodes({ source: 'H1', target: 'C1', relation: 'concludes', label: 'mechanism' });
    expect(edge).toMatchObject({ id: 'H1-concludes-C1', relation: 'concludes' });
    expect(() => agent.linkNodes({ source: 'C1', target: 'H1', relation: 'derives' })).toThrow(DagValidationError);
    expect(() => agent.linkNodes({ source: 'E1', target: 'C1', relation: 'concludes' })).toThrow(/INVALID_EDGE_ENDPOINTS|must connect/);

    const updated = agent.updateNode('C1', { title: 'Move retry out', summary: 'Updated', references: [] });
    expect(updated).toMatchObject({ kind: 'conclusion', title: 'Move retry out', summary: 'Updated', references: [] });
    expect(() => agent.updateNode('C1', { confidence: 80 })).toThrow(/Cannot patch confidence/);
    expect(() => agent.updateHypothesisStatus('C1', 'validated')).toThrow(/not a hypothesis/);
    expect(store.getNode('C1')?.title).toBe('Move retry out');
  });
});

describe('InvestigationAgent next actions', () => {
  function withConclusion() {
    const ctx = setup();
    ctx.agent.addSymptom({ title: 'P99 spike' });
    ctx.agent.addHypothesis({ title: 'Pool exhaustion', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    ctx.agent.addHypothesis({ title: 'Retry leak', links: [{ fromNodeId: 'H1', relation: 'derives' }] });
    ctx.agent.addEvidence({ title: 'Thread dump', evaluations: [{ hypothesisId: 'H2', relation: 'supports' }] });
    ctx.agent.addConclusion({ title: 'Move retry out', links: [{ fromNodeId: 'H2' }] });
    ctx.events.length = 0;
    return ctx;
  }

  it('adds a next action with proposes edges from a conclusion and a hypothesis atomically', () => {
    const { agent, store, events } = withConclusion();
    const version = store.version;
    const { node, edges } = agent.addNextAction({
      title: 'Ship fix PR',
      summary: 'Implements C1.',
      detail: '1. Move the retry',
      references: [{ title: 'Docs', url: 'https://example.com/docs' }],
      links: [{ fromNodeId: 'C1', label: 'fix PR' }, { fromNodeId: 'H1' }],
    });
    expect(node).toMatchObject({ id: 'A1', kind: 'next_action', summary: 'Implements C1.', detail: '1. Move the retry' });
    expect(node).not.toHaveProperty('status');
    expect(edges.map((e) => [e.id, e.source, e.target, e.relation, e.label])).toEqual([
      ['C1-proposes-A1', 'C1', 'A1', 'proposes', 'fix PR'],
      ['H1-proposes-A1', 'H1', 'A1', 'proposes', undefined],
    ]);
    expect(events.map((e) => e.type)).toEqual(['node_added', 'edge_added', 'edge_added']);
    expect(store.version).toBe(version + 3);
    expect(validateGraph(store.getGraph()).valid).toBe(true);

    // One conclusion may propose several actions.
    const a2 = agent.addNextAction({ title: 'Add pool alert', links: [{ fromNodeId: 'C1' }] });
    expect(a2.node.id).toBe('A2');
    expect(agent.addNextAction({ id: 'A9', title: 'Explicit id' }).edges).toEqual([]);
  });

  it('rolls back the whole next action when a link does not start at a conclusion or hypothesis', () => {
    const { agent, store, events } = withConclusion();
    agent.addNextAction({ title: 'Existing' });
    events.length = 0;
    const version = store.version;
    for (const fromNodeId of ['S1', 'E1', 'A1', 'C9']) {
      expect(() => agent.addNextAction({ title: 'Bad', links: [{ fromNodeId: 'C1' }, { fromNodeId }] }), fromNodeId).toThrow(
        DagValidationError,
      );
    }
    expect(store.getNode('A2')).toBeUndefined();
    expect(store.version).toBe(version);
    expect(events).toEqual([]);
  });

  it('links and edits next actions through linkNodes and updateNode', () => {
    const { agent, store } = withConclusion();
    agent.addNextAction({ title: 'Ship fix PR', links: [{ fromNodeId: 'C1' }] });

    expect(agent.linkNodes({ source: 'H2', target: 'A1', relation: 'proposes', label: 'check' })).toMatchObject({
      id: 'H2-proposes-A1',
      relation: 'proposes',
    });
    expect(() => agent.linkNodes({ source: 'A1', target: 'C1', relation: 'proposes' })).toThrow(/INVALID_EDGE_ENDPOINTS|must connect/);
    expect(() => agent.linkNodes({ source: 'A1', target: 'C1', relation: 'concludes' })).toThrow(DagValidationError);

    const updated = agent.updateNode('A1', { title: 'Ship fix PR #42', summary: 'Updated', references: [] });
    expect(updated).toMatchObject({ kind: 'next_action', title: 'Ship fix PR #42', summary: 'Updated', references: [] });
    expect(() => agent.updateNode('A1', { confidence: 80 })).toThrow(/Cannot patch confidence/);
    expect(() => agent.updateHypothesisStatus('A1', 'validated')).toThrow(/not a hypothesis/);
    expect(store.getNode('A1')?.title).toBe('Ship fix PR #42');
  });
});

describe('InvestigationAgent stale nodes', () => {
  function staleChain() {
    const { agent, store, events } = setup();
    agent.addSymptom({ id: 'S1', title: 'P99 spike' });
    agent.addHypothesis({ id: 'H1', title: 'Pool', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    agent.addHypothesis({ id: 'H10', title: 'Leak', links: [{ fromNodeId: 'H1', relation: 'derives' }] });
    agent.addHypothesis({ id: 'H2', title: 'Locks', links: [{ fromNodeId: 'H1', relation: 'derives' }] });
    agent.addConclusion({ id: 'C1', title: 'Fix', links: [{ fromNodeId: 'H10' }] });
    return { agent, store, events };
  }

  it('lists stale nodes sorted by id', () => {
    const { agent } = staleChain();
    expect(agent.getStaleNodes()).toEqual([]);
    agent.updateNode('H1', { summary: 'revised' });
    expect(agent.getStaleNodes().map((n) => n.id)).toEqual(['C1', 'H2', 'H10']);
  });

  it('clears one stale node, returning it even when it was already fresh', () => {
    const { agent, store } = staleChain();
    const actor = { sessionId: 'claude-db' };
    agent.updateNode('H1', { summary: 'revised' });

    const cleared = agent.withActor(actor).clearNodeStale('H10');
    expect(cleared).toMatchObject({ id: 'H10' });
    expect(cleared).not.toHaveProperty('stale');
    expect(cleared).not.toHaveProperty('updatedBy');
    expect(agent.getStaleNodes().map((n) => n.id)).toEqual(['C1', 'H2']);

    const version = store.version;
    expect(agent.clearNodeStale('H10')).toBe(store.getNode('H10'));
    expect(store.version).toBe(version);
    expect(() => agent.clearNodeStale('H9')).toThrow(DagValidationError);
    expect(() => agent.clearNodeStale('C1', { expectedVersion: version - 1 })).toThrow(/Version conflict/);
  });

  it('finishes INC-4127 with no stale nodes', () => {
    const controller = new ScenarioController();
    const results = controller.runAll();
    expect(results).toHaveLength(INC_4127_STEPS.length);
    expect(controller.agent.getStaleNodes()).toEqual([]);

    // Validating H1 marks H5 and H4 stale; the step acknowledges both.
    const validatePool = results.find((r) => r.step.id === 'validate-pool')!;
    const marked = validatePool.events.filter((e) => e.type === 'node_updated' && e.payload.node.stale);
    expect(marked.map((e) => e.type === 'node_updated' && e.payload.nodeId).sort()).toEqual(['H4', 'H5']);
  });
});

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

import { describe, expect, it } from 'vitest';
import { CycleDetectedError, DagValidationError, VersionConflictError } from '../dagValidator';
import type { GraphEvent } from '../events';
import { GraphStore } from '../graphStore';
import type { GraphEdge, GraphNode, HypothesisNode } from '../types';

const T0 = '2026-11-30T09:00:00.000Z';

function fixedClock() {
  let minute = 0;
  return {
    now: () => new Date(Date.UTC(2026, 10, 30, 9, minute, 0)).toISOString(),
    tick: () => {
      minute += 1;
    },
  };
}

const symptom = (id: string): GraphNode => ({ id, kind: 'symptom', title: id, createdAt: T0, updatedAt: T0 });
const hypothesis = (id: string, confidence = 50): HypothesisNode => ({
  id,
  kind: 'hypothesis',
  title: id,
  status: 'pending',
  confidence,
  createdAt: T0,
  updatedAt: T0,
});
const edge = (source: string, target: string, relation: GraphEdge['relation']): GraphEdge => ({
  id: `${source}-${relation}-${target}`,
  source,
  target,
  relation,
  createdAt: T0,
});

function recordingStore() {
  const clock = fixedClock();
  const store = new GraphStore({ now: clock.now });
  const events: GraphEvent[] = [];
  store.subscribe((e) => events.push(e));
  return { store, events, clock };
}

describe('GraphStore', () => {
  it('emits each event type with monotonic seq and version', () => {
    const { store, events, clock } = recordingStore();

    store.addNode(symptom('S1'));
    store.addNode(hypothesis('H1'));
    store.addEdge(edge('S1', 'H1', 'suggests'));
    clock.tick();
    store.updateNode('H1', { summary: 'pool saturated', confidence: 70 });
    store.changeHypothesisStatus('H1', { status: 'investigating', confidence: 75, summary: 'digging in' });
    store.removeEdge('S1-suggests-H1');
    store.reset();

    expect(events.map((e) => e.type)).toEqual([
      'node_added',
      'node_added',
      'edge_added',
      'node_updated',
      'status_changed',
      'edge_removed',
      // Removing S1 -> H1 marks H1 stale.
      'node_updated',
      'snapshot',
    ]);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(events.map((e) => e.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
    expect(store.version).toBe(8);
    expect(store.seq).toBe(8);

    const updated = events[3];
    expect(updated?.type === 'node_updated' && updated.payload).toMatchObject({
      nodeId: 'H1',
      patch: { summary: 'pool saturated', confidence: 70 },
      node: { id: 'H1', confidence: 70, updatedAt: '2026-11-30T09:01:00.000Z' },
    });

    const status = events[4];
    expect(status?.type === 'status_changed' && status.payload).toEqual({
      hypothesisId: 'H1',
      previousStatus: 'pending',
      status: 'investigating',
      confidence: 75,
      summary: 'digging in',
      updatedAt: '2026-11-30T09:01:00.000Z',
    });

    const snapshot = events[7];
    expect(snapshot?.type === 'snapshot' && snapshot.payload.graph).toEqual({ nodes: {}, edges: {}, version: 8 });
  });

  it('rejects a cyclic edge without changing state or emitting events', () => {
    const { store, events } = recordingStore();
    store.addNode(hypothesis('H1'));
    store.addNode(hypothesis('H2'));
    store.addEdge(edge('H1', 'H2', 'derives'));
    const before = store.getGraph();
    const emitted = events.length;

    expect(() => store.addEdge(edge('H2', 'H1', 'derives'))).toThrow(CycleDetectedError);

    expect(store.getGraph()).toBe(before);
    expect(store.version).toBe(3);
    expect(store.seq).toBe(3);
    expect(events).toHaveLength(emitted);
    expect(Object.keys(store.getGraph().edges)).toEqual(['H1-derives-H2']);
  });

  it('commits batches atomically', () => {
    const { store, events } = recordingStore();
    store.addNode(symptom('S1'));
    expect(() =>
      store.commit([
        { type: 'addNode', node: hypothesis('H1') },
        { type: 'addEdge', edge: edge('S1', 'H1', 'suggests') },
        { type: 'addEdge', edge: edge('S1', 'H404', 'suggests') },
      ]),
    ).toThrow(DagValidationError);
    expect(store.getNode('H1')).toBeUndefined();
    expect(store.version).toBe(1);
    expect(events).toHaveLength(1);
  });

  it('validates status changes and patches', () => {
    const { store } = recordingStore();
    store.addNode(symptom('S1'));
    store.addNode(hypothesis('H1'));

    const code = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        return (e as DagValidationError).code;
      }
      return null;
    };
    expect(code(() => store.changeHypothesisStatus('S1', { status: 'validated' }))).toBe('NOT_A_HYPOTHESIS');
    expect(code(() => store.changeHypothesisStatus('H9', { status: 'validated' }))).toBe('NODE_NOT_FOUND');
    expect(code(() => store.changeHypothesisStatus('H1', { status: 'validated', confidence: 101 }))).toBe(
      'CONFIDENCE_OUT_OF_RANGE',
    );
    expect(code(() => store.updateNode('S1', { confidence: 10 }))).toBe('INVALID_PATCH');
    expect(code(() => store.updateNode('H1', {}))).toBe('INVALID_PATCH');
    expect(code(() => store.updateNode('H1', { status: 'validated' } as never))).toBe('INVALID_PATCH');
    expect(code(() => store.removeEdge('nope'))).toBe('EDGE_NOT_FOUND');
    expect(code(() => store.addNode(symptom('S1')))).toBe('DUPLICATE_NODE_ID');
    expect(store.version).toBe(2);
  });

  it('keeps published graphs immutable', () => {
    const { store } = recordingStore();
    store.addNode(hypothesis('H1'));
    const graph = store.getGraph();
    expect(Object.isFrozen(graph)).toBe(true);
    expect(Object.isFrozen(graph.nodes['H1'])).toBe(true);
    store.updateNode('H1', { confidence: 90 });
    expect((graph.nodes['H1'] as HypothesisNode).confidence).toBe(50);
  });

  it('creates snapshot events without advancing seq or notifying subscribers', () => {
    const { store, events } = recordingStore();
    store.addNode(hypothesis('H1'));
    const snapshot = store.createSnapshotEvent();
    expect(snapshot).toMatchObject({ type: 'snapshot', seq: 1, version: 1 });
    expect(Object.keys(snapshot.payload.graph.nodes)).toEqual(['H1']);
    expect(store.seq).toBe(1);
    expect(events).toHaveLength(1);
  });

  it('stops notifying after unsubscribe and isolates throwing listeners', () => {
    const errors: unknown[] = [];
    const store = new GraphStore({ onListenerError: (e) => errors.push(e) });
    const seen: string[] = [];
    store.subscribe(() => {
      throw new Error('boom');
    });
    const unsubscribe = store.subscribe((e) => seen.push(e.type));
    store.addNode(hypothesis('H1'));
    unsubscribe();
    store.addNode(hypothesis('H2'));
    expect(seen).toEqual(['node_added']);
    expect(errors).toHaveLength(2);
    expect(store.version).toBe(2);
  });
});

describe('GraphStore references', () => {
  const REF = { title: 'HikariCP README', url: 'https://github.com/brettwooldridge/HikariCP#frequently-used' };
  const REF2 = { title: 'PostgreSQL docs', url: 'https://www.postgresql.org/docs/current/monitoring-stats.html' };
  const T0 = '2026-11-30T09:00:00.000Z';
  const hypothesis = (id: string): HypothesisNode => ({
    id,
    kind: 'hypothesis',
    title: id,
    status: 'pending',
    confidence: 50,
    createdAt: T0,
    updatedAt: T0,
  });

  it('stores a frozen copy on addNode', () => {
    const store = new GraphStore({ now: () => T0 });
    const refs = [{ ...REF }];
    const added = store.addNode({ ...hypothesis('H1'), references: refs });
    refs[0]!.url = 'javascript:alert(1)';
    refs.push(REF2);
    expect(added.references).toEqual([REF]);
    expect(Object.isFrozen(added.references)).toBe(true);
    expect(Object.isFrozen(added.references![0])).toBe(true);
  });

  it('replaces and clears references through updateNode', () => {
    const store = new GraphStore({ now: () => T0 });
    store.addNode({ ...hypothesis('H1'), references: [REF] });
    const events: GraphEvent[] = [];
    store.subscribe((e) => events.push(e));
    expect(store.updateNode('H1', { references: [REF, REF2] }).references).toEqual([REF, REF2]);
    expect(events[0]).toMatchObject({ type: 'node_updated', payload: { patch: { references: [REF, REF2] } } });
    expect(store.updateNode('H1', { references: [] }).references).toEqual([]);
  });

  it('rejects unsafe references without committing', () => {
    const store = new GraphStore({ now: () => T0 });
    store.addNode(hypothesis('H1'));
    const version = store.version;
    expect(() => store.updateNode('H1', { references: [{ title: 'x', url: 'javascript:alert(1)' }] })).toThrow(DagValidationError);
    expect(() =>
      store.addNode({ ...hypothesis('H2'), references: [{ title: ' ', url: 'https://example.com' }] }),
    ).toThrow(/title/);
    expect(() => store.changeHypothesisStatus('H1', { status: 'validated', references: [{ title: 'x', url: 'data:,x' }] })).toThrow(
      DagValidationError,
    );
    expect(store.version).toBe(version);
    expect(store.getNode('H1')?.references).toBeUndefined();
  });

  it('changeHypothesisStatus updates references only when provided', () => {
    const store = new GraphStore({ now: () => T0 });
    store.addNode({ ...hypothesis('H1'), references: [REF] });
    const events: GraphEvent[] = [];
    store.subscribe((e) => events.push(e));

    store.changeHypothesisStatus('H1', { status: 'investigating' });
    expect(store.getNode('H1')?.references).toEqual([REF]);
    expect(events[0]?.payload).not.toHaveProperty('references');

    store.changeHypothesisStatus('H1', { status: 'validated', references: [REF2] });
    expect(store.getNode('H1')?.references).toEqual([REF2]);
    expect(events[1]).toMatchObject({ type: 'status_changed', payload: { references: [REF2] } });
  });

  describe('actor attribution', () => {
    const DB = { sessionId: 'claude-db', label: 'Claude (DB)' };
    const APP = { sessionId: 'agy-app' };

    it('stamps createdBy/updatedBy on nodes, createdBy on edges and actor on events', () => {
      const { store, events } = recordingStore();

      store.addNode(symptom('S1'), { actor: DB });
      store.addNode(hypothesis('H1'), { actor: DB });
      store.addEdge(edge('S1', 'H1', 'suggests'), { actor: APP });
      store.updateNode('H1', { summary: 'pool saturated' }, { actor: APP });

      expect(store.getNode('S1')).toMatchObject({ createdBy: DB, updatedBy: DB });
      expect(store.getNode('H1')).toMatchObject({ createdBy: DB, updatedBy: APP });
      expect(store.getEdge('S1-suggests-H1')?.createdBy).toEqual(APP);
      expect(events.map((e) => e.actor?.sessionId)).toEqual(['claude-db', 'claude-db', 'agy-app', 'agy-app']);

      store.changeHypothesisStatus('H1', { status: 'validated' }, { actor: DB });
      expect(store.getNode('H1')).toMatchObject({ createdBy: DB, updatedBy: DB });
      expect(events.at(-1)).toMatchObject({ type: 'status_changed', actor: DB, payload: { updatedBy: DB } });

      store.removeEdge('S1-suggests-H1', { actor: APP });
      store.reset(undefined, { actor: DB });
      expect(events.slice(-3).map((e) => [e.type, e.actor?.sessionId])).toEqual([
        ['edge_removed', 'agy-app'],
        // The stale mark on H1 is attributed to the write that caused it.
        ['node_updated', 'agy-app'],
        ['snapshot', 'claude-db'],
      ]);
    });

    it('omits attribution for unattributed writes and clears updatedBy on unattributed updates', () => {
      const { store, events } = recordingStore();
      store.addNode(hypothesis('H1'));
      expect(store.getNode('H1')).not.toHaveProperty('createdBy');
      expect(events[0]).not.toHaveProperty('actor');

      store.updateNode('H1', { summary: 'a' }, { actor: DB });
      store.updateNode('H1', { summary: 'b' });
      expect(store.getNode('H1')).not.toHaveProperty('updatedBy');
      store.changeHypothesisStatus('H1', { status: 'investigating' });
      expect(events.at(-1)?.payload).not.toHaveProperty('updatedBy');
    });

    it('normalises the actor and rejects a blank sessionId without committing', () => {
      const { store, events } = recordingStore();
      store.addNode(symptom('S1'), { actor: { sessionId: '  claude-db  ' } });
      expect(store.getNode('S1')?.createdBy).toEqual({ sessionId: 'claude-db' });
      expect(Object.isFrozen(store.getNode('S1')?.createdBy)).toBe(true);

      expect(() => store.addNode(symptom('S2'), { actor: { sessionId: '   ' } })).toThrow(
        expect.objectContaining({ code: 'INVALID_ACTOR' }),
      );
      expect(() => store.addNode({ ...symptom('S3'), createdBy: { sessionId: '' } })).toThrow(DagValidationError);
      expect(store.getNode('S2')).toBeUndefined();
      expect(events).toHaveLength(1);
    });
  });

  describe('expectedVersion', () => {
    it('applies the write when expectedVersion matches', () => {
      const { store } = recordingStore();
      store.addNode(symptom('S1'), { expectedVersion: 0 });
      store.addNode(hypothesis('H1'), { expectedVersion: 1 });
      store.commit([{ type: 'addEdge', edge: edge('S1', 'H1', 'suggests') }], { expectedVersion: 2 });
      expect(store.version).toBe(3);
    });

    it('throws VersionConflictError and leaves state, seq and subscribers untouched on mismatch', () => {
      const { store, events } = recordingStore();
      store.addNode(symptom('S1'));
      store.addNode(hypothesis('H1'));
      const graph = store.getGraph();
      const seq = store.seq;
      const emitted = events.length;

      let thrown: unknown;
      try {
        store.addEdge(edge('S1', 'H1', 'suggests'), { expectedVersion: 1, actor: { sessionId: 'agy-app' } });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(VersionConflictError);
      expect(thrown).toMatchObject({ code: 'VERSION_CONFLICT', expectedVersion: 1, currentVersion: 2 });

      expect(() => store.updateNode('H1', { summary: 'x' }, { expectedVersion: 5 })).toThrow(VersionConflictError);
      expect(() => store.changeHypothesisStatus('H1', { status: 'validated' }, { expectedVersion: 0 })).toThrow(
        VersionConflictError,
      );
      expect(() => store.removeEdge('nope', { expectedVersion: 0 })).toThrow(VersionConflictError);
      expect(() => store.commit([], { expectedVersion: 0 })).toThrow(VersionConflictError);
      expect(() => store.reset(undefined, { expectedVersion: 0 })).toThrow(VersionConflictError);

      expect(store.getGraph()).toBe(graph);
      expect(store.seq).toBe(seq);
      expect(events).toHaveLength(emitted);
    });
  });

  describe('restored state', () => {
    it('resumes from restoredGraph and initialSeq while reset() still returns to initialGraph', () => {
      const source = new GraphStore({ now: () => T0 });
      source.addNode(symptom('S1'), { actor: { sessionId: 'claude-db' } });
      source.addNode(hypothesis('H1'));
      const saved = JSON.parse(JSON.stringify(source.getGraph()));

      const store = new GraphStore({ now: () => T0, restoredGraph: saved, initialSeq: source.seq });
      const events: GraphEvent[] = [];
      store.subscribe((e) => events.push(e));
      expect(store.version).toBe(2);
      expect(store.seq).toBe(2);
      expect(store.getNode('S1')?.createdBy).toEqual({ sessionId: 'claude-db' });

      store.addEdge(edge('S1', 'H1', 'suggests'));
      expect(events[0]).toMatchObject({ id: 'evt-3', seq: 3, version: 3 });

      store.reset();
      expect(Object.keys(store.getGraph().nodes)).toEqual([]);
      expect(store.version).toBe(4);
    });

    it('rejects a negative or fractional initialSeq', () => {
      expect(() => new GraphStore({ initialSeq: -1 })).toThrow(RangeError);
      expect(() => new GraphStore({ initialSeq: 1.5 })).toThrow(RangeError);
    });
  });
});

describe('GraphStore conclusions', () => {
  const conclusion = (id: string): GraphNode => ({ id, kind: 'conclusion', title: id, createdAt: T0, updatedAt: T0 });
  const codeOf = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      return (e as DagValidationError).code;
    }
    return null;
  };

  it('adds a conclusion and its concludes edges, and emits node_added / edge_added', () => {
    const { store, events } = recordingStore();
    store.commit([
      { type: 'addNode', node: hypothesis('H1') },
      { type: 'addNode', node: hypothesis('H5') },
      { type: 'addNode', node: conclusion('C1') },
      { type: 'addEdge', edge: edge('H5', 'C1', 'concludes') },
      { type: 'addEdge', edge: edge('H1', 'C1', 'concludes') },
    ]);
    expect(store.getNode('C1')).toMatchObject({ kind: 'conclusion', title: 'C1' });
    expect(events.map((e) => e.type)).toEqual(['node_added', 'node_added', 'node_added', 'edge_added', 'edge_added']);
  });

  it('allows content patches on conclusions and rejects hypothesis- or symptom-only fields', () => {
    const { store } = recordingStore();
    store.addNode(conclusion('C1'));
    const patched = store.updateNode('C1', {
      title: 'Move retry out of the transaction',
      summary: 'H5 + H1',
      detail: '**Fix**',
      query: 'q',
      snippet: 's',
      references: [{ title: 'Docs', url: 'https://example.com/docs' }],
    });
    expect(patched).toMatchObject({ kind: 'conclusion', title: 'Move retry out of the transaction', detail: '**Fix**' });
    expect(patched).not.toHaveProperty('status');
    expect(patched).not.toHaveProperty('confidence');

    const version = store.version;
    expect(codeOf(() => store.updateNode('C1', { confidence: 90 }))).toBe('INVALID_PATCH');
    expect(codeOf(() => store.updateNode('C1', { status: 'validated' } as never))).toBe('INVALID_PATCH');
    expect(codeOf(() => store.updateNode('C1', { severity: 'high' }))).toBe('INVALID_PATCH');
    expect(codeOf(() => store.updateNode('C1', { source: 'Grafana' }))).toBe('INVALID_PATCH');
    expect(codeOf(() => store.changeHypothesisStatus('C1', { status: 'validated' }))).toBe('NOT_A_HYPOTHESIS');
    expect(store.version).toBe(version);
  });

  it('stores polarity on add, patches it on conclusions only and rejects unknown values', () => {
    const { store, events } = recordingStore();
    store.addNode({ ...conclusion('C1'), polarity: 'negative' } as GraphNode);
    expect(store.getNode('C1')).toMatchObject({ polarity: 'negative' });
    expect(codeOf(() => store.addNode({ ...conclusion('C2'), polarity: 'bad' } as unknown as GraphNode))).toBe('INVALID_PATCH');
    expect(store.getNode('C2')).toBeUndefined();

    const flipped = store.updateNode('C1', { polarity: 'positive' });
    expect(flipped).toMatchObject({ kind: 'conclusion', polarity: 'positive' });
    expect(events.at(-1)).toMatchObject({ type: 'node_updated', payload: { nodeId: 'C1', patch: { polarity: 'positive' } } });
    expect(store.updateNode('C1', { polarity: 'negative' })).toMatchObject({ polarity: 'negative' });

    store.addNode(hypothesis('H1'));
    store.addNode(symptom('S1'));
    const version = store.version;
    expect(codeOf(() => store.updateNode('C1', { polarity: 'bad' } as never))).toBe('INVALID_PATCH');
    expect(codeOf(() => store.updateNode('H1', { polarity: 'negative' }))).toBe('INVALID_PATCH');
    expect(codeOf(() => store.updateNode('S1', { polarity: 'negative' }))).toBe('INVALID_PATCH');
    expect(store.getNode('C1')).toMatchObject({ polarity: 'negative' });
    expect(store.version).toBe(version);
  });

  it('stores risk on add, patches it on hypotheses only and rejects non-boolean values', () => {
    const { store, events } = recordingStore();
    store.addNode({ ...hypothesis('H1'), risk: true });
    expect(store.getNode('H1')).toMatchObject({ kind: 'hypothesis', risk: true });
    store.addNode(hypothesis('H2'));
    expect(store.getNode('H2')).not.toHaveProperty('risk');
    expect(codeOf(() => store.addNode({ ...hypothesis('H3'), risk: 'yes' } as unknown as GraphNode))).toBe('INVALID_PATCH');
    expect(store.getNode('H3')).toBeUndefined();

    const cleared = store.updateNode('H1', { risk: false });
    expect(cleared).toMatchObject({ kind: 'hypothesis', risk: false });
    expect(events.at(-1)).toMatchObject({ type: 'node_updated', payload: { nodeId: 'H1', patch: { risk: false } } });
    expect(store.updateNode('H2', { risk: true })).toMatchObject({ risk: true });

    // A status change keeps the risk framing.
    expect(store.changeHypothesisStatus('H2', { status: 'validated' })).toMatchObject({ status: 'validated', risk: true });

    store.addNode(conclusion('C1'));
    store.addNode(symptom('S1'));
    const version = store.version;
    expect(codeOf(() => store.updateNode('H2', { risk: 'no' } as never))).toBe('INVALID_PATCH');
    expect(codeOf(() => store.updateNode('C1', { risk: true }))).toBe('INVALID_PATCH');
    expect(codeOf(() => store.updateNode('S1', { risk: true }))).toBe('INVALID_PATCH');
    expect(store.getNode('H2')).toMatchObject({ risk: true });
    expect(store.version).toBe(version);
  });

  it('rejects a batch whose concludes edge starts at a non-hypothesis, committing nothing', () => {
    const { store, events } = recordingStore();
    store.addNode(symptom('S1'));
    expect(
      codeOf(() =>
        store.commit([
          { type: 'addNode', node: conclusion('C1') },
          { type: 'addEdge', edge: edge('S1', 'C1', 'concludes') },
        ]),
      ),
    ).toBe('INVALID_EDGE_ENDPOINTS');
    expect(store.getNode('C1')).toBeUndefined();
    expect(events).toHaveLength(1);
  });
});

describe('GraphStore next actions', () => {
  const conclusion = (id: string): GraphNode => ({ id, kind: 'conclusion', title: id, createdAt: T0, updatedAt: T0 });
  const nextAction = (id: string): GraphNode => ({ id, kind: 'next_action', title: id, createdAt: T0, updatedAt: T0 });
  const codeOf = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      return (e as DagValidationError).code;
    }
    return null;
  };

  it('adds a next action proposed by a conclusion and a hypothesis, and emits node_added / edge_added', () => {
    const { store, events } = recordingStore();
    store.commit([
      { type: 'addNode', node: hypothesis('H1') },
      { type: 'addNode', node: conclusion('C1') },
      { type: 'addEdge', edge: edge('H1', 'C1', 'concludes') },
      { type: 'addNode', node: nextAction('A1') },
      { type: 'addEdge', edge: edge('C1', 'A1', 'proposes') },
      { type: 'addEdge', edge: edge('H1', 'A1', 'proposes') },
    ]);
    expect(store.getNode('A1')).toMatchObject({ kind: 'next_action', title: 'A1' });
    expect(events.map((e) => e.type)).toEqual(['node_added', 'node_added', 'edge_added', 'node_added', 'edge_added', 'edge_added']);
  });

  it('allows content patches on next actions and rejects hypothesis- or symptom-only fields', () => {
    const { store } = recordingStore();
    store.addNode(nextAction('A1'));
    const patched = store.updateNode('A1', {
      title: 'Ship fix PR',
      summary: 'Implements C1',
      detail: '1. Move retry',
      query: 'q',
      snippet: 's',
      references: [{ title: 'Docs', url: 'https://example.com/docs' }],
    });
    expect(patched).toMatchObject({ kind: 'next_action', title: 'Ship fix PR', detail: '1. Move retry' });
    expect(patched).not.toHaveProperty('status');

    const version = store.version;
    expect(codeOf(() => store.updateNode('A1', { confidence: 90 }))).toBe('INVALID_PATCH');
    expect(codeOf(() => store.updateNode('A1', { severity: 'high' }))).toBe('INVALID_PATCH');
    expect(codeOf(() => store.updateNode('A1', { source: 'Grafana' }))).toBe('INVALID_PATCH');
    expect(codeOf(() => store.changeHypothesisStatus('A1', { status: 'validated' }))).toBe('NOT_A_HYPOTHESIS');
    expect(store.version).toBe(version);
  });

  it('rejects a batch whose proposes edge starts at an evidence node, committing nothing', () => {
    const { store, events } = recordingStore();
    store.addNode({ id: 'E1', kind: 'evidence', title: 'E1', createdAt: T0, updatedAt: T0 });
    expect(
      codeOf(() =>
        store.commit([
          { type: 'addNode', node: nextAction('A1') },
          { type: 'addEdge', edge: edge('E1', 'A1', 'proposes') },
        ]),
      ),
    ).toBe('INVALID_EDGE_ENDPOINTS');
    expect(store.getNode('A1')).toBeUndefined();
    expect(events).toHaveLength(1);
  });
});

describe('GraphStore premise changes (stale)', () => {
  const DB = { sessionId: 'claude-db', label: 'Claude (DB)' };
  const conclusion = (id: string): GraphNode => ({ id, kind: 'conclusion', title: id, createdAt: T0, updatedAt: T0 });
  const nextAction = (id: string): GraphNode => ({ id, kind: 'next_action', title: id, createdAt: T0, updatedAt: T0 });
  const evidence = (id: string): GraphNode => ({ id, kind: 'evidence', title: id, createdAt: T0, updatedAt: T0 });

  /** S1 -> H1 -> H2 -> C1 -> A1, plus S1 -> H3 (a sibling branch). */
  function chainStore() {
    const recorded = recordingStore();
    const { store } = recorded;
    store.commit([
      { type: 'addNode', node: symptom('S1') },
      { type: 'addNode', node: hypothesis('H1') },
      { type: 'addNode', node: hypothesis('H2') },
      { type: 'addNode', node: hypothesis('H3') },
      { type: 'addNode', node: conclusion('C1') },
      { type: 'addNode', node: nextAction('A1') },
      { type: 'addEdge', edge: edge('S1', 'H1', 'suggests') },
      { type: 'addEdge', edge: edge('H1', 'H2', 'derives') },
      { type: 'addEdge', edge: edge('H2', 'C1', 'concludes') },
      { type: 'addEdge', edge: edge('C1', 'A1', 'proposes') },
      { type: 'addEdge', edge: edge('S1', 'H3', 'suggests') },
    ]);
    recorded.events.length = 0;
    recorded.clock.tick();
    return recorded;
  }

  const staleIds = (store: GraphStore) =>
    Object.values(store.getGraph().nodes)
      .filter((n) => n.stale)
      .map((n) => n.id)
      .sort();

  describe('updateNode', () => {
    it('marks every transitive downstream node stale without touching their updatedAt/updatedBy', () => {
      const { store, events } = chainStore();
      store.updateNode('H1', { summary: 'revised' }, { actor: DB });

      expect(staleIds(store)).toEqual(['A1', 'C1', 'H2']);
      for (const id of ['H2', 'C1', 'A1']) {
        const n = store.getNode(id)!;
        expect(n.stale).toEqual({ fromNodeIds: ['H1'], reason: 'node_updated', markedAt: '2026-11-30T09:01:00.000Z' });
        expect(n.updatedAt).toBe(T0);
        expect(n).not.toHaveProperty('updatedBy');
      }
      expect(store.getNode('H3')?.stale).toBeUndefined();
      expect(store.getNode('H1')?.stale).toBeUndefined();

      // The write's own event first, then one node_updated per stale node in BFS order.
      expect(events.map((e) => [e.type, e.type === 'node_updated' ? e.payload.nodeId : ''])).toEqual([
        ['node_updated', 'H1'],
        ['node_updated', 'H2'],
        ['node_updated', 'C1'],
        ['node_updated', 'A1'],
      ]);
      expect(events.map((e) => e.version)).toEqual([12, 13, 14, 15]);
      expect(store.version).toBe(15);
      const mark = events[1]!;
      expect(mark.type === 'node_updated' && mark.payload).toEqual({
        nodeId: 'H2',
        patch: { stale: store.getNode('H2')!.stale },
        node: store.getNode('H2'),
      });
    });

    it('clears the updated node\'s own flag and merges upstream ids on repeated marks', () => {
      const { store, clock } = chainStore();
      store.updateNode('S1', { summary: 'p99 4s' });
      expect(store.getNode('H2')?.stale?.fromNodeIds).toEqual(['S1']);

      clock.tick();
      store.updateNode('H1', { summary: 'revised' });
      expect(store.getNode('H1')?.stale).toBeUndefined();
      expect(store.getNode('H2')?.stale).toEqual({
        fromNodeIds: ['S1', 'H1'],
        reason: 'node_updated',
        markedAt: '2026-11-30T09:02:00.000Z',
      });

      store.updateNode('H1', { summary: 'revised again' });
      expect(store.getNode('H2')?.stale?.fromNodeIds).toEqual(['S1', 'H1']);
    });
  });

  describe('changeHypothesisStatus', () => {
    it('does not stale downstream when investigation merely starts', () => {
      const { store, events } = chainStore();
      store.changeHypothesisStatus('H1', { status: 'investigating', confidence: 60 });
      expect(staleIds(store)).toEqual([]);
      expect(events.map((e) => e.type)).toEqual(['status_changed']);
    });

    it('stales downstream when starting investigation also revises the summary', () => {
      const { store } = chainStore();
      store.changeHypothesisStatus('H1', { status: 'investigating', summary: 'new angle' });
      expect(staleIds(store)).toEqual(['A1', 'C1', 'H2']);
      expect(store.getNode('H2')?.stale?.reason).toBe('status_changed');
    });

    it.each(['validated', 'invalidated', 'inconclusive'] as const)(
      'stales downstream on a move to %s and clears the hypothesis\'s own flag',
      (status) => {
        const { store } = chainStore();
        store.updateNode('S1', { summary: 'revised' });
        expect(store.getNode('H1')?.stale).toBeDefined();

        store.changeHypothesisStatus('H1', { status });
        expect(store.getNode('H1')?.stale).toBeUndefined();
        expect(store.getNode('H2')?.stale).toMatchObject({ fromNodeIds: ['S1', 'H1'], reason: 'status_changed' });
        expect(store.getNode('A1')?.stale).toMatchObject({ fromNodeIds: ['S1', 'H1'], reason: 'status_changed' });
      },
    );

    it('stales downstream when a settled verdict is reopened', () => {
      const { store } = chainStore();
      store.changeHypothesisStatus('H1', { status: 'validated' });
      for (const id of ['H2', 'C1', 'A1']) store.clearNodeStale(id);
      store.changeHypothesisStatus('H1', { status: 'investigating' });
      expect(staleIds(store)).toEqual(['A1', 'C1', 'H2']);
    });
  });

  describe('addEdge', () => {
    it('does not stale an open hypothesis that receives evidence', () => {
      const { store, events } = chainStore();
      store.commit([
        { type: 'addNode', node: evidence('E1') },
        { type: 'addEdge', edge: edge('E1', 'H1', 'supports') },
      ]);
      expect(staleIds(store)).toEqual([]);
      expect(events.map((e) => e.type)).toEqual(['node_added', 'edge_added']);
    });

    it('stales a settled hypothesis and its downstream when new evidence arrives', () => {
      const { store, events } = chainStore();
      store.changeHypothesisStatus('H1', { status: 'validated' });
      store.clearNodeStale('H2');
      store.clearNodeStale('C1');
      store.clearNodeStale('A1');
      events.length = 0;

      store.commit([
        { type: 'addNode', node: evidence('E1') },
        { type: 'addEdge', edge: edge('E1', 'H1', 'refutes') },
      ]);
      expect(staleIds(store)).toEqual(['A1', 'C1', 'H1', 'H2']);
      expect(store.getNode('H1')?.stale).toMatchObject({ fromNodeIds: ['E1'], reason: 'evidence_added' });
      expect(store.getNode('H1')).toMatchObject({ status: 'validated' });
      expect(events.map((e) => (e.type === 'node_updated' ? e.payload.nodeId : e.type))).toEqual([
        'node_added',
        'edge_added',
        'H1',
        'H2',
        'C1',
        'A1',
      ]);
    });

    it('does not stale anything for non-evidential edges', () => {
      const { store } = chainStore();
      store.addEdge(edge('H3', 'C1', 'concludes'));
      expect(staleIds(store)).toEqual([]);
    });
  });

  describe('removeEdge', () => {
    it('stales the removed edge\'s target and its downstream', () => {
      const { store } = chainStore();
      store.removeEdge('H1-derives-H2');
      expect(staleIds(store)).toEqual(['A1', 'C1', 'H2']);
      expect(store.getNode('H2')?.stale).toMatchObject({ fromNodeIds: ['H1'], reason: 'edge_removed' });
      expect(store.getNode('H1')?.stale).toBeUndefined();
    });
  });

  describe('clearNodeStale', () => {
    it('clears only the target without staling downstream or touching attribution', () => {
      const { store, events } = chainStore();
      store.updateNode('H1', { summary: 'revised' });
      events.length = 0;
      const before = store.getNode('H2')!;

      const cleared = store.clearNodeStale('H2', { actor: DB });
      expect(cleared).toEqual({ ...before, stale: undefined });
      expect(cleared).not.toHaveProperty('stale');
      expect(cleared).not.toHaveProperty('updatedBy');
      expect(cleared?.updatedAt).toBe(T0);
      expect(staleIds(store)).toEqual(['A1', 'C1']);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: 'node_updated', actor: DB, payload: { nodeId: 'H2', patch: {}, node: cleared } });
    });

    it('is a no-op for a fresh node and throws NODE_NOT_FOUND for a missing one', () => {
      const { store, events } = chainStore();
      const version = store.version;
      expect(store.clearNodeStale('H1')).toBeNull();
      expect(store.version).toBe(version);
      expect(events).toHaveLength(0);
      expect(() => store.clearNodeStale('H9')).toThrow(expect.objectContaining({ code: 'NODE_NOT_FOUND' }));
    });

    it('honours expectedVersion', () => {
      const { store } = chainStore();
      store.updateNode('H1', { summary: 'revised' });
      expect(() => store.clearNodeStale('H2', { expectedVersion: 0 })).toThrow(VersionConflictError);
      expect(store.getNode('H2')?.stale).toBeDefined();
    });
  });

  it('round-trips stale through a restored graph', () => {
    const { store } = chainStore();
    store.updateNode('H1', { summary: 'revised' });
    const restored = new GraphStore({ restoredGraph: JSON.parse(JSON.stringify(store.getGraph())) });
    expect(restored.getNode('C1')?.stale).toEqual(store.getNode('C1')?.stale);
  });
});

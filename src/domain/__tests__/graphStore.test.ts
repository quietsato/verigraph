import { describe, expect, it } from 'vitest';
import { CycleDetectedError, DagValidationError } from '../dagValidator';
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
      'snapshot',
    ]);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(events.map((e) => e.version)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
    expect(store.version).toBe(7);
    expect(store.seq).toBe(7);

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

    const snapshot = events[6];
    expect(snapshot?.type === 'snapshot' && snapshot.payload.graph).toEqual({ nodes: {}, edges: {}, version: 7 });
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
});

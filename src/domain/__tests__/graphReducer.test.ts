import { describe, expect, it } from 'vitest';
import { ScenarioController } from '../../agent/scenarioRunner';
import type { GraphEvent } from '../events';
import {
  RECENT_EVENT_LIMIT,
  applyGraphEvent,
  applyGraphEvents,
  createInitialStreamState,
  type GraphStreamState,
} from '../graphReducer';
import { GraphStore } from '../graphStore';
import type { GraphEdge, GraphNode, HypothesisNode } from '../types';

const T0 = '2026-11-30T09:00:00.000Z';
const T1 = '2026-11-30T09:05:00.000Z';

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
const edge = (source: string, target: string, relation: GraphEdge['relation'], id?: string): GraphEdge => ({
  id: id ?? `${source}-${relation}-${target}`,
  source,
  target,
  relation,
  createdAt: T0,
});

/** Records every event a store emits while `build` runs. */
function record(build: (store: GraphStore) => void): { store: GraphStore; events: GraphEvent[] } {
  const store = new GraphStore({ now: () => T1 });
  const events: GraphEvent[] = [];
  store.subscribe((e) => events.push(e));
  build(store);
  return { store, events };
}

function reduce(events: readonly GraphEvent[], state: GraphStreamState = createInitialStreamState()): GraphStreamState {
  return applyGraphEvents(state, events);
}

/** Builds an incremental event with an id/seq the store never issued. */
function forged<E extends GraphEvent>(event: E, seq: number): E {
  return { ...event, id: `forged-${seq}`, seq, version: seq };
}

describe('applyGraphEvent', () => {
  it('applies node_added, node_updated, status_changed, edge_added and edge_removed', () => {
    const { store, events } = record((s) => {
      s.addNode(symptom('S1'));
      s.addNode(hypothesis('H1'));
      s.addEdge(edge('S1', 'H1', 'suggests'));
      s.updateNode('H1', { title: 'Pool exhaustion', confidence: 60 });
      s.changeHypothesisStatus('H1', { status: 'validated', confidence: 90, summary: 'confirmed' });
      s.removeEdge('S1-suggests-H1');
    });
    expect(events.map((e) => e.type)).toEqual([
      'node_added',
      'node_added',
      'edge_added',
      'node_updated',
      'status_changed',
      'edge_removed',
      'node_updated',
    ]);

    const state = reduce(events);
    expect(state.graph).toEqual(store.getGraph());
    expect(state.lastSeq).toBe(7);
    expect(state.graph.version).toBe(7);
    expect(state.graph.nodes.H1).toMatchObject({
      title: 'Pool exhaustion',
      status: 'validated',
      confidence: 90,
      summary: 'confirmed',
      updatedAt: T1,
    });
    expect(state.graph.nodes.H1?.stale).toEqual({ fromNodeIds: ['S1'], reason: 'edge_removed', markedAt: T1 });
    expect(state.graph.edges).toEqual({});
    expect(state.seenEventIds.size).toBe(7);
  });

  it('keeps recentEvents newest first and bounded', () => {
    const { events } = record((s) => {
      for (let i = 0; i < RECENT_EVENT_LIMIT + 20; i += 1) s.addNode(symptom(`S${i}`));
    });
    const state = reduce(events);
    expect(state.recentEvents).toHaveLength(RECENT_EVENT_LIMIT);
    expect(state.recentEvents[0]).toBe(events.at(-1));
    expect(state.recentEvents.at(-1)).toBe(events[20]);
  });

  it('returns the same state for a re-delivered event', () => {
    const { events } = record((s) => s.addNode(symptom('S1')));
    const once = reduce(events);
    expect(applyGraphEvent(once, events[0]!)).toBe(once);
  });

  it('ignores stale seq even under a new id', () => {
    const { events } = record((s) => {
      s.addNode(hypothesis('H1'));
      s.changeHypothesisStatus('H1', { status: 'investigating' });
    });
    const state = reduce(events);
    const stale = { ...events[1]!, id: 'replayed-with-new-id' };
    expect(applyGraphEvent(state, stale)).toBe(state);
  });

  it('treats a duplicate node_added as an upsert without duplicating the node', () => {
    const { events } = record((s) => s.addNode(symptom('S1')));
    const dup = forged(events[0]!, 2);
    const state = reduce([events[0]!, dup]);
    expect(Object.keys(state.graph.nodes)).toEqual(['S1']);
    expect(state.lastSeq).toBe(2);
  });

  it('ignores node_updated and status_changed for missing or wrong-kind nodes', () => {
    const { events } = record((s) => {
      s.addNode(symptom('S1'));
      s.addNode(hypothesis('H1'));
      s.updateNode('H1', { confidence: 70 });
      s.changeHypothesisStatus('H1', { status: 'investigating' });
    });
    const [, , updated, status] = events as [GraphEvent, GraphEvent, GraphEvent, GraphEvent];
    if (updated.type !== 'node_updated' || status.type !== 'status_changed') throw new Error('unexpected events');

    // Only S1 exists on the client.
    const base = reduce([events[0]!]);
    const afterUpdate = applyGraphEvent(base, updated);
    expect(afterUpdate.graph.nodes).toEqual(base.graph.nodes);
    expect(afterUpdate.lastSeq).toBe(3);

    const wrongKind = forged({ ...status, payload: { ...status.payload, hypothesisId: 'S1' } }, 4);
    const afterStatus = applyGraphEvent(afterUpdate, wrongKind);
    expect(afterStatus.graph.nodes.S1).toEqual(symptom('S1'));
    expect(afterStatus.seenEventIds.has(wrongKind.id)).toBe(true);
  });

  it('treats duplicate edge_added (same id or same endpoints) as a no-op', () => {
    const { events } = record((s) => {
      s.addNode(symptom('S1'));
      s.addNode(hypothesis('H1'));
      s.addEdge(edge('S1', 'H1', 'suggests'));
    });
    const added = events[2]!;
    if (added.type !== 'edge_added') throw new Error('expected edge_added');
    const base = reduce(events);

    const sameId = applyGraphEvent(base, forged(added, 4));
    expect(sameId.graph.edges).toBe(base.graph.edges);
    expect(sameId.lastSeq).toBe(4);
    expect(sameId.seenEventIds.has('forged-4')).toBe(true);

    const twin = forged({ ...added, payload: { edge: edge('S1', 'H1', 'suggests', 'other-id') } }, 5);
    const sameEndpoints = applyGraphEvent(sameId, twin);
    expect(Object.keys(sameEndpoints.graph.edges)).toEqual(['S1-suggests-H1']);
    expect(sameEndpoints.lastSeq).toBe(5);
  });

  it('rejects cyclic and dangling edge_added', () => {
    const { events } = record((s) => {
      s.addNode(hypothesis('H1'));
      s.addNode(hypothesis('H2'));
      s.addEdge(edge('H1', 'H2', 'derives'));
    });
    const added = events[2]!;
    if (added.type !== 'edge_added') throw new Error('expected edge_added');
    const base = reduce(events);

    const cyclic = forged({ ...added, payload: { edge: edge('H2', 'H1', 'derives') } }, 4);
    const afterCycle = applyGraphEvent(base, cyclic);
    expect(Object.keys(afterCycle.graph.edges)).toEqual(['H1-derives-H2']);

    const dangling = forged({ ...added, payload: { edge: edge('H1', 'H9', 'derives') } }, 5);
    const afterDangling = applyGraphEvent(afterCycle, dangling);
    expect(Object.keys(afterDangling.graph.edges)).toEqual(['H1-derives-H2']);
    expect(afterDangling.lastSeq).toBe(5);
  });

  it('treats removing a nonexistent edge as a no-op', () => {
    const { events } = record((s) => {
      s.addNode(symptom('S1'));
      s.addNode(hypothesis('H1'));
      s.addEdge(edge('S1', 'H1', 'suggests'));
      s.removeEdge('S1-suggests-H1');
    });
    const removed = events[3]!;
    const state = reduce(events);
    const again = applyGraphEvent(state, forged(removed, 5));
    expect(again.graph.edges).toBe(state.graph.edges);
    expect(again.graph.nodes).toBe(state.graph.nodes);
    expect(again.lastSeq).toBe(5);
  });

  it('resets cleanly on snapshot and ignores pre-snapshot events afterwards', () => {
    const { store, events } = record((s) => {
      s.addNode(symptom('S1'));
      s.addNode(hypothesis('H1'));
    });
    const before = reduce(events);
    const snapshot = store.reset();
    const after = applyGraphEvent(before, snapshot);

    expect(after.graph).toBe(snapshot.payload.graph);
    expect(after.graph.nodes).toEqual({});
    expect(after.lastSeq).toBe(snapshot.seq);
    expect([...after.seenEventIds]).toEqual([snapshot.id]);
    expect(after.recentEvents[0]).toBe(snapshot);

    // Re-delivered snapshot and old events are no-ops.
    expect(applyGraphEvent(after, snapshot)).toBe(after);
    expect(reduce(events, after)).toBe(after);
  });

  it('accepts a late-join snapshot and continues with the following events', () => {
    const store = new GraphStore({ now: () => T1 });
    store.addNode(symptom('S1'));
    const late = createInitialStreamState();
    const snapshot = store.createSnapshotEvent();
    const tail: GraphEvent[] = [];
    store.subscribe((e) => tail.push(e));
    store.addNode(hypothesis('H1'));
    store.addEdge(edge('S1', 'H1', 'suggests'));

    const state = reduce([snapshot, ...tail], late);
    expect(state.graph).toEqual(store.getGraph());
  });
});

describe('applyGraphEvent with the INC-4127 scenario', () => {
  it('reproduces store.getGraph() from a stream replayed twice with duplicates injected', () => {
    const controller = new ScenarioController();
    const events: GraphEvent[] = [controller.store.createSnapshotEvent()];
    controller.subscribe((e) => events.push(e));
    controller.runAll();
    const types = new Set(events.map((e) => e.type));
    expect([...types].sort()).toEqual(
      ['edge_added', 'edge_removed', 'node_added', 'node_updated', 'snapshot', 'status_changed'].sort(),
    );

    // Every event delivered twice in a row, then the whole stream again.
    const noisy = [...events.flatMap((e) => [e, e]), ...events];
    const state = reduce(noisy);

    expect(state.graph).toEqual(controller.store.getGraph());
    expect(state.lastSeq).toBe(controller.store.seq);
    expect(state.seenEventIds.size).toBe(events.length);
  });

  it('follows a reset mid-stream', () => {
    const controller = new ScenarioController();
    const events: GraphEvent[] = [];
    controller.subscribe((e) => events.push(e));
    controller.step();
    controller.step();
    controller.reset();
    controller.step();

    const state = reduce([...events, ...events]);
    expect(state.graph).toEqual(controller.store.getGraph());
    expect(Object.keys(state.graph.nodes)).toEqual(['S1']);
  });
});

describe('applyGraphEvent references', () => {
  const REF = { title: 'Spring @Transactional', url: 'https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/annotations.html' };
  const REF2 = { title: 'Stripe status', url: 'https://status.stripe.com/' };

  it('mirrors references through node_added, node_updated, status_changed and snapshot', () => {
    const store = new GraphStore({ now: () => '2026-11-30T09:00:00.000Z' });
    const events: GraphEvent[] = [];
    store.subscribe((e) => events.push(e));
    store.addNode({
      id: 'H1',
      kind: 'hypothesis',
      title: 'H1',
      status: 'pending',
      confidence: 50,
      references: [REF],
      createdAt: '2026-11-30T09:00:00.000Z',
      updatedAt: '2026-11-30T09:00:00.000Z',
    });
    let state = applyGraphEvents(createInitialStreamState(), events);
    expect(state.graph.nodes.H1?.references).toEqual([REF]);

    store.updateNode('H1', { references: [REF, REF2] });
    store.changeHypothesisStatus('H1', { status: 'investigating' });
    state = applyGraphEvents(state, events);
    expect(state.graph.nodes.H1?.references).toEqual([REF, REF2]);

    store.changeHypothesisStatus('H1', { status: 'validated', references: [REF2] });
    state = applyGraphEvents(state, events);
    expect(state.graph.nodes.H1?.references).toEqual([REF2]);
    expect(state.graph).toEqual({ ...store.getGraph() });

    const fresh = applyGraphEvent(createInitialStreamState(), store.createSnapshotEvent());
    expect(fresh.graph.nodes.H1?.references).toEqual([REF2]);
  });

  it('preserves createdBy/updatedBy and actor across every event type', () => {
    const DB = { sessionId: 'claude-db' };
    const APP = { sessionId: 'agy-app', label: 'Antigravity' };
    const store = new GraphStore({ now: () => T0 });
    const events: GraphEvent[] = [];
    store.subscribe((e) => events.push(e));

    store.addNode(symptom('S1'), { actor: DB });
    store.addNode(hypothesis('H1'), { actor: DB });
    store.addEdge(edge('S1', 'H1', 'suggests'), { actor: APP });
    store.updateNode('H1', { summary: 'x' }, { actor: APP });
    store.changeHypothesisStatus('H1', { status: 'validated' }, { actor: DB });

    const state = applyGraphEvents(createInitialStreamState(), events);
    expect(state.graph.nodes).toEqual(store.getGraph().nodes);
    expect(state.graph.edges).toEqual(store.getGraph().edges);
    expect(state.graph.nodes.H1).toMatchObject({ createdBy: DB, updatedBy: DB });
    expect(state.recentEvents.map((e) => e.actor?.sessionId)).toEqual([
      'claude-db',
      'agy-app',
      'agy-app',
      'claude-db',
      'claude-db',
    ]);

    // Patch-only node_updated falls back to the event actor for updatedBy.
    const fallback = { ...events[3]!, id: 'patch-only', seq: 99 } as GraphEvent;
    (fallback.payload as { node?: unknown }).node = undefined;
    const patched = applyGraphEvent(applyGraphEvents(createInitialStreamState(), events.slice(0, 3)), fallback);
    expect(patched.graph.nodes.H1).toMatchObject({ createdBy: DB, updatedBy: APP, summary: 'x' });

    store.removeEdge('S1-suggests-H1', { actor: APP });
    store.reset(store.getGraph(), { actor: DB });
    const final = applyGraphEvents(state, events.slice(5));
    expect(final.recentEvents[0]).toMatchObject({ type: 'snapshot', actor: DB });
    expect(final.graph.nodes.S1?.createdBy).toEqual(DB);
    expect(final.graph.edges).toEqual({});
  });
});

describe('applyGraphEvent conclusions', () => {
  it('projects conclusion nodes, concludes edges and conclusion patches like the store', () => {
    const { store, events } = record((s) => {
      s.addNode(hypothesis('H1'));
      s.addNode({ id: 'C1', kind: 'conclusion', title: 'Fix', createdAt: T0, updatedAt: T0 });
      s.addEdge(edge('H1', 'C1', 'concludes'));
      s.updateNode('C1', { summary: 'H1 explains it', detail: '**Fix**' });
    });
    const state = applyGraphEvents(createInitialStreamState(), events);
    expect(state.graph).toEqual(store.getGraph());
    expect(state.graph.nodes.C1).toMatchObject({ kind: 'conclusion', summary: 'H1 explains it', detail: '**Fix**' });
    expect(state.graph.edges['H1-concludes-C1']?.relation).toBe('concludes');
  });

  it('ignores status_changed aimed at a conclusion', () => {
    const { events } = record((s) => s.addNode({ id: 'C1', kind: 'conclusion', title: 'Fix', createdAt: T0, updatedAt: T0 }));
    const state = applyGraphEvents(createInitialStreamState(), events);
    const bogus: GraphEvent = {
      id: 'evt-x',
      seq: 99,
      version: 99,
      type: 'status_changed',
      timestamp: T1,
      payload: { hypothesisId: 'C1', previousStatus: 'pending', status: 'validated', confidence: 90, updatedAt: T1 },
    };
    expect(applyGraphEvent(state, bogus).graph.nodes).toBe(state.graph.nodes);
  });
});

describe('applyGraphEvent risk hypotheses', () => {
  it('keeps risk across node_added, node_updated and status_changed like the store', () => {
    const { store, events } = record((s) => {
      s.addNode({ ...hypothesis('H1'), risk: true });
      s.updateNode('H1', { summary: 'Token reaches the request log' });
      s.changeHypothesisStatus('H1', { status: 'validated' });
      s.addNode(hypothesis('H2'));
      s.updateNode('H2', { risk: true });
      s.changeHypothesisStatus('H2', { status: 'invalidated' });
      s.updateNode('H2', { risk: false });
    });
    const state = applyGraphEvents(createInitialStreamState(), events);
    expect(state.graph).toEqual(store.getGraph());
    expect(state.graph.nodes.H1).toMatchObject({ status: 'validated', risk: true, summary: 'Token reaches the request log' });
    expect(state.graph.nodes.H2).toMatchObject({ status: 'invalidated', risk: false });
  });
});

describe('applyGraphEvent next actions', () => {
  it('projects next action nodes, proposes edges and next action patches like the store', () => {
    const { store, events } = record((s) => {
      s.addNode(hypothesis('H1'));
      s.addNode({ id: 'C1', kind: 'conclusion', title: 'Fix', createdAt: T0, updatedAt: T0 });
      s.addNode({ id: 'A1', kind: 'next_action', title: 'Ship PR', createdAt: T0, updatedAt: T0 });
      s.addEdge(edge('C1', 'A1', 'proposes'));
      s.addEdge(edge('H1', 'A1', 'proposes'));
      s.updateNode('A1', { summary: 'Implements C1', detail: '1. Move retry' });
    });
    const state = applyGraphEvents(createInitialStreamState(), events);
    expect(state.graph).toEqual(store.getGraph());
    expect(state.graph.nodes.A1).toMatchObject({ kind: 'next_action', summary: 'Implements C1', detail: '1. Move retry' });
    expect(state.graph.edges['C1-proposes-A1']?.relation).toBe('proposes');
    expect(state.graph.edges['H1-proposes-A1']?.relation).toBe('proposes');
  });
});

describe('applyGraphEvent stale flags', () => {
  const conclusion = (id: string): GraphNode => ({ id, kind: 'conclusion', title: id, createdAt: T0, updatedAt: T0 });

  it('mirrors stale marks, status-change clearing and explicit clears from the store', () => {
    const { store, events } = record((s) => {
      s.addNode(symptom('S1'));
      s.addNode(hypothesis('H1'));
      s.addNode(hypothesis('H2'));
      s.addNode(conclusion('C1'));
      s.addEdge(edge('S1', 'H1', 'suggests'));
      s.addEdge(edge('H1', 'H2', 'derives'));
      s.addEdge(edge('H2', 'C1', 'concludes'));
    });
    // Already-applied events are skipped, so the growing log can be re-fed each time.
    let state = reduce(events);

    store.updateNode('S1', { summary: 'revised' });
    state = reduce(events, state);
    expect(state.graph).toEqual(store.getGraph());
    expect(state.graph.nodes.H1?.stale).toEqual({ fromNodeIds: ['S1'], reason: 'node_updated', markedAt: T1 });
    expect(state.graph.nodes.C1?.stale).toBeDefined();

    store.changeHypothesisStatus('H1', { status: 'validated' });
    state = reduce(events, state);
    expect(state.graph).toEqual(store.getGraph());
    expect(state.graph.nodes.H1).not.toHaveProperty('stale');
    expect(state.graph.nodes.H2?.stale?.fromNodeIds).toEqual(['S1', 'H1']);

    store.clearNodeStale('H2');
    state = reduce(events, state);
    expect(state.graph).toEqual(store.getGraph());
    expect(state.graph.nodes.H2).not.toHaveProperty('stale');
    expect(state.graph.nodes.C1?.stale).toBeDefined();
  });

  it('clears stale on status_changed even when the hypothesis was marked in an earlier session', () => {
    const { events } = record((s) => {
      s.addNode(hypothesis('H1'));
      s.changeHypothesisStatus('H1', { status: 'validated' });
    });
    const staleGraph = {
      nodes: { H1: { ...hypothesis('H1'), stale: { fromNodeIds: ['S1'], reason: 'edge_removed' as const, markedAt: T0 } } },
      edges: {},
      version: 1,
    };
    const state = reduce([events[1]!], createInitialStreamState(staleGraph));
    expect(state.graph.nodes.H1).toMatchObject({ status: 'validated' });
    expect(state.graph.nodes.H1).not.toHaveProperty('stale');
  });
});

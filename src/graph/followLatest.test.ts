import { describe, expect, it } from 'vitest';
import type { GraphEvent } from '../domain/events.ts';
import { applyGraphEvents, createInitialStreamState, type GraphStreamState } from '../domain/graphReducer.ts';
import { GraphStore } from '../domain/graphStore.ts';
import type { GraphEdge, GraphNode, HypothesisGraph } from '../domain/types.ts';
import { changedNodesFromEvents, findLatestUpdatedNodeId, resolveFocusTarget, targetNodeIdFromEvents } from './followLatest.ts';

const T0 = '2026-11-30T09:00:00.000Z';

const node = (id: string, kind: GraphNode['kind'], updatedAt = T0): GraphNode =>
  (kind === 'hypothesis'
    ? { id, kind, title: id, status: 'pending', createdAt: T0, updatedAt }
    : { id, kind, title: id, createdAt: T0, updatedAt }) as GraphNode;

const edge = (source: string, target: string, relation: GraphEdge['relation']): GraphEdge => ({
  id: `${source}-${relation}-${target}`,
  source,
  target,
  relation,
  createdAt: T0,
});

const graphOf = (nodes: GraphNode[], edges: GraphEdge[] = []): HypothesisGraph => ({
  nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
  edges: Object.fromEntries(edges.map((e) => [e.id, e])),
  version: 1,
});

/** A store whose clock advances one second per write, so every write has its own `updatedAt`. */
function liveStore() {
  let tick = 0;
  const store = new GraphStore({ now: () => new Date(Date.parse(T0) + 1000 * tick++).toISOString() });
  let state: GraphStreamState = createInitialStreamState();
  const events: GraphEvent[] = [];
  store.subscribe((e) => events.push(e));
  return {
    store,
    /** Applies everything emitted so far and returns the client state. */
    sync(): GraphStreamState {
      state = applyGraphEvents(state, events.splice(0));
      return state;
    },
  };
}

/** S1 -> H1, E1 supports H1, H1 concludes C1, C1 proposes A1. */
function seeded() {
  const live = liveStore();
  const { store } = live;
  store.addNode(node('S1', 'symptom'));
  store.addNode(node('H1', 'hypothesis'));
  store.addEdge(edge('S1', 'H1', 'suggests'));
  store.addNode(node('E1', 'evidence'));
  store.addEdge(edge('E1', 'H1', 'supports'));
  store.addNode(node('C1', 'conclusion'));
  store.addEdge(edge('H1', 'C1', 'concludes'));
  store.addNode(node('A1', 'next_action'));
  store.addEdge(edge('C1', 'A1', 'proposes'));
  return live;
}

describe('findLatestUpdatedNodeId', () => {
  it('returns null for an empty graph', () => {
    expect(findLatestUpdatedNodeId(graphOf([]))).toBeNull();
  });

  it('picks the newest updatedAt', () => {
    const g = graphOf([
      node('S1', 'symptom', '2026-11-30T09:00:00.000Z'),
      node('H1', 'hypothesis', '2026-11-30T09:10:00.000Z'),
      node('H2', 'hypothesis', '2026-11-30T09:05:00.000Z'),
    ]);
    expect(findLatestUpdatedNodeId(g)).toBe('H1');
  });

  it('breaks ties in favour of the later inserted node', () => {
    const g = graphOf([node('S1', 'symptom'), node('H1', 'hypothesis'), node('H2', 'hypothesis')]);
    expect(findLatestUpdatedNodeId(g)).toBe('H2');
  });

  it('skips nodes without a card when visibleIds is given', () => {
    const g = graphOf([
      node('S1', 'symptom', '2026-11-30T09:00:00.000Z'),
      node('H1', 'hypothesis', '2026-11-30T09:01:00.000Z'),
      node('H2', 'hypothesis', '2026-11-30T09:09:00.000Z'),
    ]);
    expect(findLatestUpdatedNodeId(g, new Set(['S1', 'H1']))).toBe('H1');
    expect(findLatestUpdatedNodeId(g, new Set())).toBeNull();
  });

  it('keeps hidden evidence whose host is visible', () => {
    const g = graphOf(
      [node('H1', 'hypothesis', '2026-11-30T09:00:00.000Z'), node('E1', 'evidence', '2026-11-30T09:05:00.000Z')],
      [edge('E1', 'H1', 'supports')],
    );
    expect(findLatestUpdatedNodeId(g, new Set(['H1']))).toBe('E1');
    expect(resolveFocusTarget(g, 'E1', new Set(['H1']))).toBe('H1');
    expect(findLatestUpdatedNodeId(g, new Set())).toBeNull();
  });
});

describe('resolveFocusTarget', () => {
  const g = graphOf([node('H1', 'hypothesis'), node('E1', 'evidence')], [edge('E1', 'H1', 'refutes')]);

  it('returns visible nodes as they are and drops missing ones', () => {
    expect(resolveFocusTarget(g, 'E1', new Set(['E1', 'H1']))).toBe('E1');
    expect(resolveFocusTarget(g, 'H1')).toBe('H1');
    expect(resolveFocusTarget(g, 'X9')).toBeNull();
    expect(resolveFocusTarget(g, 'H1', new Set(['E1']))).toBeNull();
  });
});

describe('targetNodeIdFromEvents', () => {
  it('follows node_added', () => {
    const live = seeded();
    const before = live.sync().lastSeq;
    live.store.addNode(node('H2', 'hypothesis'));
    const state = live.sync();
    expect(targetNodeIdFromEvents(state.recentEvents, before, state.graph)).toEqual({ nodeId: 'H2', maxSeq: state.lastSeq });
  });

  it('follows status_changed, not the stale marks it causes downstream', () => {
    const live = seeded();
    live.store.changeHypothesisStatus('H1', { status: 'validated' });
    const before = live.sync().lastSeq;
    live.store.changeHypothesisStatus('H1', { status: 'invalidated', summary: 'refuted after all' });
    const state = live.sync();
    const fresh = state.recentEvents.filter((e) => e.seq > before).map((e) => e.type);
    // The stale marks on C1 / A1 come after the status change itself.
    expect(fresh.at(-1)).toBe('status_changed');
    expect(fresh.slice(0, -1).every((type) => type === 'node_updated')).toBe(true);
    expect(fresh.length).toBeGreaterThan(1);
    expect(targetNodeIdFromEvents(state.recentEvents, before, state.graph).nodeId).toBe('H1');
  });

  it('follows node_updated but ignores pure stale marks', () => {
    const live = seeded();
    const before = live.sync().lastSeq;
    live.store.updateNode('H1', { summary: 'connection pool exhausted' });
    const state = live.sync();
    expect(state.graph.nodes.C1?.stale).toBeDefined();
    expect(targetNodeIdFromEvents(state.recentEvents, before, state.graph).nodeId).toBe('H1');
  });

  it('focuses new evidence from an add_evidence batch (node_added + edge_added)', () => {
    const live = seeded();
    const before = live.sync().lastSeq;
    live.store.addNode(node('E2', 'evidence'));
    live.store.addEdge(edge('E2', 'H1', 'refutes'));
    const state = live.sync();
    expect(targetNodeIdFromEvents(state.recentEvents, before, state.graph).nodeId).toBe('E2');
    // With evidence hidden by a filter, the host card stands in.
    const visible = new Set(['S1', 'H1', 'C1', 'A1']);
    const { nodeId } = targetNodeIdFromEvents(state.recentEvents, before, state.graph, visible);
    expect(nodeId).toBe('E2');
    expect(resolveFocusTarget(state.graph, nodeId!, visible)).toBe('H1');
  });

  it('focuses the host when existing evidence is linked to another hypothesis', () => {
    const live = seeded();
    live.store.addNode(node('H2', 'hypothesis'));
    live.store.addEdge(edge('S1', 'H2', 'suggests'));
    const before = live.sync().lastSeq;
    live.store.addEdge(edge('E1', 'H2', 'supports'));
    const state = live.sync();
    expect(targetNodeIdFromEvents(state.recentEvents, before, state.graph).nodeId).toBe('H2');
  });

  it('focuses the downstream node of other new edges', () => {
    const live = seeded();
    live.store.addNode(node('H2', 'hypothesis'));
    const before = live.sync().lastSeq;
    live.store.addEdge(edge('H2', 'C1', 'concludes'));
    const state = live.sync();
    expect(targetNodeIdFromEvents(state.recentEvents, before, state.graph).nodeId).toBe('C1');
  });

  it('respects afterSeq', () => {
    const live = seeded();
    live.store.addNode(node('H2', 'hypothesis'));
    const afterH2 = live.sync().lastSeq;
    const state = live.sync();
    expect(targetNodeIdFromEvents(state.recentEvents, afterH2, state.graph)).toEqual({ nodeId: null, maxSeq: afterH2 });
    expect(targetNodeIdFromEvents(state.recentEvents, afterH2 - 1, state.graph).nodeId).toBe('H2');
  });

  it('skips changes that have no card and falls back to the previous visible one', () => {
    const live = seeded();
    const before = live.sync().lastSeq;
    live.store.addNode(node('H2', 'hypothesis'));
    live.store.addNode(node('H3', 'hypothesis'));
    const state = live.sync();
    const visible = new Set(['S1', 'H1', 'E1', 'C1', 'A1', 'H2']);
    expect(targetNodeIdFromEvents(state.recentEvents, before, state.graph, visible).nodeId).toBe('H2');
    expect(targetNodeIdFromEvents(state.recentEvents, before, state.graph, new Set()).nodeId).toBeNull();
  });

  it('uses the latest updated node of a snapshot and drops events before it', () => {
    const live = seeded();
    live.store.addNode(node('H2', 'hypothesis'));
    const state = live.sync();
    const snapshot = live.store.createSnapshotEvent();
    const after = applyGraphEvents(createInitialStreamState(), [snapshot]);
    expect(targetNodeIdFromEvents(after.recentEvents, 0, after.graph).nodeId).toBe('H2');
    // An empty snapshot (reset) gives nothing to follow.
    const reset = live.store.reset({ nodes: {}, edges: {}, version: 0 });
    const cleared = applyGraphEvents(state, [reset]);
    expect(targetNodeIdFromEvents(cleared.recentEvents, -1, cleared.graph).nodeId).toBeNull();
  });
});

describe('changedNodesFromEvents', () => {
  const freshSince = (state: GraphStreamState, afterSeq: number) => state.recentEvents.filter((e) => e.seq > afterSeq);

  it('marks added nodes as added and their link targets not at all', () => {
    const live = seeded();
    const before = live.sync().lastSeq;
    live.store.addNode(node('H2', 'hypothesis'));
    live.store.addEdge(edge('S1', 'H2', 'suggests'));
    live.store.updateNode('C1', { title: 'renamed' });
    const state = live.sync();
    expect(changedNodesFromEvents(freshSince(state, before), state.graph)).toEqual(
      new Map([
        ['H2', 'added'],
        ['C1', 'updated'],
      ]),
    );
  });

  it('marks the host card as updated when new evidence is folded into it', () => {
    const live = seeded();
    const before = live.sync().lastSeq;
    live.store.addNode(node('E2', 'evidence'));
    live.store.addEdge(edge('E2', 'H1', 'refutes'));
    const state = live.sync();
    const visible = new Set(['S1', 'H1', 'C1', 'A1']);
    expect(changedNodesFromEvents(freshSince(state, before), state.graph, visible)).toEqual(new Map([['H1', 'updated']]));
  });

  it('ignores snapshots', () => {
    const state = seeded().sync();
    const snapshot = { ...state.recentEvents[0]!, type: 'snapshot', payload: { graph: state.graph } } as GraphEvent;
    expect(changedNodesFromEvents([snapshot], state.graph).size).toBe(0);
  });
});

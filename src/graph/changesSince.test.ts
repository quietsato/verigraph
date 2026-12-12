import { describe, expect, it } from 'vitest';
import type { GraphEvent } from '../domain/events.ts';
import type { GraphNode, HypothesisGraph } from '../domain/types.ts';
import { changesSince, nodesBeforeUpdates } from './changesSince.ts';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const node = (id: string, title: string, minute: number): GraphNode =>
  ({ id, kind: 'conclusion', title, createdAt: at(minute), updatedAt: at(minute) }) as GraphNode;
const event = (seq: number, minute: number, type: string, payload: unknown): GraphEvent =>
  ({ id: `e${seq}`, seq, type, timestamp: at(minute), version: seq, payload }) as GraphEvent;

const events = [
  event(1, 0, 'node_added', { node: node('C1', 'old', 0) }),
  event(2, 1, 'node_added', { node: node('C2', 'same', 1) }),
  event(3, 10, 'node_updated', { nodeId: 'C1', patch: { title: 'new' }, node: node('C1', 'new', 0) }),
  event(4, 10, 'node_added', { node: node('C3', 'fresh', 10) }),
];
const graph = { nodes: { C1: node('C1', 'new', 0), C2: node('C2', 'same', 1), C3: node('C3', 'fresh', 10) }, edges: {} } as unknown as HypothesisGraph;

describe('changesSince', () => {
  it('reports added nodes and what changed nodes said before', () => {
    const changes = changesSince(events, Date.parse(at(5)), graph);
    expect([...changes.keys()]).toEqual(['C1', 'C3']);
    expect(changes.get('C3')).toEqual({ kind: 'added' });
    expect(changes.get('C1')).toMatchObject({ kind: 'updated', fields: ['title'], before: { title: 'old' } });
  });

  it('is empty once the baseline is past the last change', () => {
    expect(changesSince(events, Date.parse(at(11)), graph).size).toBe(0);
  });

  it('does not report a node made before the log began as added', () => {
    const older = { nodes: { ...graph.nodes, C0: { ...node('C0', 'before the log', 0), createdAt: new Date(Date.UTC(2025, 0, 1)).toISOString() } }, edges: {} } as unknown as HypothesisGraph;
    expect(changesSince(events, Date.parse(at(11)), older).size).toBe(0);
  });
});

describe('nodesBeforeUpdates', () => {
  it('keeps the node as it read before each update, and nothing for an update the log cannot reach back from', () => {
    const orphan = event(5, 11, 'node_updated', { nodeId: 'X9', patch: { title: 'x' }, node: node('X9', 'x', 11) });
    const before = nodesBeforeUpdates([...events, orphan]);
    expect(before.get('e3')?.title).toBe('old');
    expect(before.has('e5')).toBe(false);
  });

  it('drops the outdated mark when a status change clears it, so a later empty update is not read as clearing it', () => {
    const stale = { fromNodeIds: ['H2'], reason: 'status_changed', markedAt: at(1) };
    const h = { id: 'H1', kind: 'hypothesis', title: 'h', status: 'pending', createdAt: at(0), updatedAt: at(0) } as GraphNode;
    const before = nodesBeforeUpdates([
      event(1, 0, 'node_added', { node: h }),
      event(2, 1, 'node_updated', { nodeId: 'H1', patch: { stale }, node: { ...h, stale } }),
      event(3, 2, 'status_changed', { hypothesisId: 'H1', previousStatus: 'pending', status: 'investigating', updatedAt: at(2) }),
      event(4, 3, 'node_updated', { nodeId: 'H1', patch: {}, node: { ...h, status: 'investigating' } }),
    ]);
    expect(before.get('e4')?.stale).toBeUndefined();
    expect(before.get('e3')?.stale).toBeDefined();
  });
});

it('tracks evidence withdrawals, source edits and changed constraints without treating cloned arrays as changes', () => {
  const e = { ...node('E1', 'load', 0), kind: 'evidence', references: [{ title: 'A', url: 'https://example.org/' }] } as const;
  const o = { ...node('O1', 'goal', 0), kind: 'objective', constraints: ['fast'] } as const;
  const history = [event(1, 0, 'node_added', { node: e }), event(2, 1, 'node_added', { node: o })];
  const initial = { nodes: { E1: e, O1: o }, edges: {}, version: 2 };
  expect(changesSince(history, Date.parse(at(2)), structuredClone(initial)).size).toBe(0);
  const changes = changesSince(history, Date.parse(at(2)), {
    ...initial, nodes: {
      E1: { ...e, retracted: true, retractedReason: 'different cluster', references: [] },
      O1: { ...o, constraints: ['accurate'] },
    },
  });
  expect(changes.get('E1')).toMatchObject({ fields: ['retracted', 'retractedReason', 'references'] });
  expect(changes.get('O1')).toMatchObject({ fields: ['constraints'] });
});

it('uses the references set by a status change as the next baseline', () => {
  const h = { ...node('H1', 'pool', 0), kind: 'hypothesis', status: 'pending' } as const;
  const references = [{ title: 'run', url: 'https://example.org/run' }];
  const history = [
    event(1, 0, 'node_added', { node: h }),
    event(2, 1, 'status_changed', { hypothesisId: 'H1', status: 'validated', references }),
  ];
  expect(changesSince(history, Date.parse(at(2)), {
    nodes: { H1: { ...h, status: 'validated', references } }, edges: {}, version: 2,
  }).size).toBe(0);
});

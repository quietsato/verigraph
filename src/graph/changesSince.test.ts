import { describe, expect, it } from 'vitest';
import type { GraphEvent } from '../domain/events.ts';
import type { GraphNode, HypothesisGraph } from '../domain/types.ts';
import { burstBaseline, changesSince } from './changesSince.ts';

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

  it('puts the burst baseline before the latest run of writes', () => {
    expect(burstBaseline(events)).toBe(Date.parse(at(1)));
    expect([...changesSince(events, burstBaseline(events), graph).keys()]).toEqual(['C1', 'C3']);
  });
});

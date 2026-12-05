import { describe, expect, it } from 'vitest';
import type { EdgeRelation, GraphEdge, GraphNode, HypothesisGraph } from '../domain/types.ts';
import { pickFocusNode } from './focusNode.ts';

const at = (minute: number) => `2026-12-05T10:${String(minute).padStart(2, '0')}:00.000Z`;

function graphOf(nodes: GraphNode[], edges: GraphEdge[] = []): HypothesisGraph {
  return {
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
    edges: Object.fromEntries(edges.map((e) => [e.id, e])),
    version: 1,
  };
}

const hyp = (id: string, minute: number, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, kind: 'hypothesis', title: id, status: 'investigating', createdAt: at(0), updatedAt: at(minute), ...extra }) as GraphNode;

const edge = (source: string, relation: EdgeRelation, target: string): GraphEdge => ({
  id: `${source}-${relation}-${target}`,
  source,
  target,
  relation,
  createdAt: at(0),
});

const risk = hyp('H1', 1, { status: 'validated', risk: true } as Partial<GraphNode>);
const conclusion = { id: 'C1', kind: 'conclusion', title: 'C1', createdAt: at(0), updatedAt: at(9) } as GraphNode;
const stale = hyp('H2', 0, { stale: { fromNodeIds: ['H1'], reason: 'node_updated', markedAt: at(0) } });

describe('pickFocusNode', () => {
  it('features a request waiting on the user above every alert, oldest request first', () => {
    const asked = (id: string, minute: number) =>
      hyp(id, 0, { awaitingHuman: { ask: `answer ${id}`, requestedAt: at(minute) } } as Partial<GraphNode>);
    expect(pickFocusNode(graphOf([risk, conclusion, stale, asked('H8', 5), asked('H9', 3)]), false)).toMatchObject({
      node: { id: 'H9' },
      reason: 'human',
    });
  });

  it('returns null for an empty graph', () => {
    expect(pickFocusNode(graphOf([]), false)).toBeNull();
  });

  it('features the newest node when nothing stands out', () => {
    expect(pickFocusNode(graphOf([hyp('H1', 1), hyp('H2', 3), hyp('H3', 2)]), false)).toMatchObject({
      node: { id: 'H2' },
      reason: 'latest',
    });
  });

  it('prefers a pending next action over a newer hypothesis', () => {
    const action = { id: 'A1', kind: 'next_action', title: 'A1', createdAt: at(0), updatedAt: at(1) } as GraphNode;
    expect(pickFocusNode(graphOf([action, hyp('H1', 5)]), false)).toMatchObject({ node: { id: 'A1' }, reason: 'milestone' });
  });

  it('ignores finished next actions as milestones', () => {
    const done = { id: 'A1', kind: 'next_action', status: 'finished', title: 'A1', createdAt: at(0), updatedAt: at(9) } as GraphNode;
    expect(pickFocusNode(graphOf([done, hyp('H1', 1)]), false)).toMatchObject({ node: { id: 'A1' }, reason: 'latest' });
  });

  it('puts an undecided validated risk above everything else', () => {
    expect(pickFocusNode(graphOf([risk, conclusion]), true)).toMatchObject({ node: { id: 'H1' }, reason: 'alert' });
  });

  it('drops a validated risk once a countermeasure or verdict leaves it', () => {
    for (const relation of ['proposes', 'concludes'] as const) {
      const graph = graphOf([risk, conclusion], [edge('H1', relation, 'C1')]);
      expect(pickFocusNode(graph, true)).toMatchObject({ node: { id: 'C1' }, reason: 'milestone' });
    }
  });

  it('keeps a validated risk that something merely derives from', () => {
    const graph = graphOf([risk, conclusion, hyp('H3', 0)], [edge('H1', 'derives', 'H3')]);
    expect(pickFocusNode(graph, true)).toMatchObject({ node: { id: 'H1' }, reason: 'alert' });
  });

  it('raises a stale node only once the agent has stopped', () => {
    expect(pickFocusNode(graphOf([conclusion, stale]), true)).toMatchObject({ node: { id: 'C1' }, reason: 'milestone' });
    expect(pickFocusNode(graphOf([conclusion, stale]), false)).toMatchObject({ node: { id: 'H2' }, reason: 'alert' });
  });
});

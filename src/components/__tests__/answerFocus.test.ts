import { describe, expect, it } from 'vitest';
import type { GraphEdge, GraphNode } from '../../domain/types.ts';
import { neighbourIdsOf } from '../DagCanvas.tsx';

const at = '2026-12-07T09:00:00.000Z';
const node = (id: string, awaitingAgent?: object) => ({ id, kind: 'hypothesis', title: id, status: 'investigating', createdAt: at, updatedAt: at, ...(awaitingAgent ? { awaitingAgent } : {}) }) as unknown as GraphNode;
const question = { ask: 'Why?', requestedAt: at, origin: 'human' };
const answered = (nodeIds: string[]) => ({ ...question, answer: { summary: 'Because.', nodeIds, answeredAt: at } });
const edge = (source: string, target: string) => ({ id: `${source}-${target}`, source, target, kind: 'supports' }) as unknown as GraphEdge;

describe('nodes lit around the selection', () => {
  // H1 links to S1; E1 is a card of its own, E2 sits inside the card of H2.
  const layout = (h1: GraphNode) => ({ nodes: [h1, node('S1'), node('E1'), node('H2')], edges: [edge('S1', 'H1')], attachments: {}, hostsByEvidence: { E2: ['H2'] } });

  it.each([
    ['an answer citing a card and attached evidence', node('H1', answered(['E1', 'E2'])), ['S1', 'E1', 'E2', 'H2']],
    ['an answer citing only the question itself', node('H1', answered(['H1'])), ['S1', 'H1']],
    ['a question not yet answered', node('H1', question), ['S1']],
    ['a node without a question', node('H1'), ['S1']],
  ])('%s', (_, h1, lit) => {
    expect([...neighbourIdsOf(layout(h1), 'H1')].sort()).toEqual([...lit].sort());
  });

  it('lights the answer of a question asked on evidence folded into a card', () => {
    const e2 = { ...node('E2', answered(['E1'])), kind: 'evidence' } as GraphNode;
    const folded = { ...layout(node('H1')), attachments: { H2: [{ evidence: e2, relation: 'supports', edgeId: 'E2-H2' }] } } as unknown as Parameters<typeof neighbourIdsOf>[0];
    expect([...neighbourIdsOf(folded, 'E2')].sort()).toEqual(['E1', 'H2']);
  });

  it('lights nothing without a selection', () => {
    expect(neighbourIdsOf(layout(node('H1', answered(['E1']))), null).size).toBe(0);
  });
});

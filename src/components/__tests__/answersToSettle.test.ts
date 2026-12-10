import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GraphNode, HypothesisGraph } from '../../domain/types.ts';
import { listAnsweredNodes, listAnsweredQuestions } from '../../graph/inspectorSelectors.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { AnswersToSettle } from '../InspectorPanel.tsx';
import { NodeRefProvider } from '../NodeRefContext.tsx';

const at = (s: number) => `2026-12-07T09:00:${String(s).padStart(2, '0')}.000Z`;
const node = (id: string, awaitingAgent?: object) =>
  ({ id, kind: 'hypothesis', title: `Title ${id}`, status: 'investigating', createdAt: at(0), updatedAt: at(0), ...(awaitingAgent ? { awaitingAgent } : {}) }) as unknown as GraphNode;
const question = { ask: 'Why?', requestedAt: at(1), origin: 'human' };
const answer = (answeredAt: string, nodeIds: string[]) => ({ ...question, answer: { summary: 'Because.', nodeIds, answeredAt } });
const graphOf = (...nodes: GraphNode[]) => ({ nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), edges: {}, version: 1 }) as unknown as HypothesisGraph;

const render = (graph: HypothesisGraph) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(NodeRefProvider, {
        graph,
        visibleIds: new Set(Object.keys(graph.nodes)),
        jumpTo: () => {},
        children: createElement(AnswersToSettle, { graph, visibleIds: new Set(Object.keys(graph.nodes)), onSettle: async () => true, onSendBack: async () => true }),
      }),
    }),
  );

describe('answers to settle', () => {
  const open = node('H1', question);
  const answered = node('H2', answer(at(9), ['H2']));
  const older = node('H3', answer(at(5), ['E1']));
  const draft = node('H4', { ...answer(at(3), ['E1']), draft: true });
  const evidence = { ...node('E1'), kind: 'evidence' } as GraphNode;

  it('lists answered questions oldest answer first, apart from the questions the agent has yet to answer', () => {
    const graph = graphOf(open, answered, older, draft, evidence);
    expect(listAnsweredQuestions(graph).map((n) => n.id)).toEqual(['H3', 'H2']);
    expect(listAnsweredNodes(graph).map((n) => n.id)).toEqual(['H1']);
    expect(listAnsweredQuestions(graphOf(open)).map((n) => n.id)).toEqual([]);
    expect(listAnsweredNodes(graphOf(answered)).map((n) => n.id)).toEqual([]);
  });

  it('shows each answer with its question, a warning on weak evidence, and the buttons to settle or send it back', () => {
    const html = render(graphOf(answered, older, evidence));
    expect(html).toContain('Answers to settle');
    expect(html).toContain('Title H2');
    expect(html).toContain('Why?');
    expect(html.match(/Because\./g)).toHaveLength(2);
    expect(html).toContain('The only evidence is this node itself.');
    expect(html).toContain('No evidence was added or updated after the question.');
    expect(html.match(/>Settle</g)).toHaveLength(2);
    expect(html.match(/>Send back</g)).toHaveLength(2);
  });

  it('renders the cited nodes as buttons the reader can open, which the evidence KPI counts', () => {
    const html = render(graphOf(older, evidence));
    expect(html).toMatch(/class="agent-answer"[\s\S]*awaiting-by"[\s\S]*data-node-id="E1"/);
  });

  it('renders nothing when no answer waits for the user', () => {
    expect(render(graphOf(open, draft))).toBe('');
  });
});

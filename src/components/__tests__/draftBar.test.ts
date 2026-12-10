import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GraphNode, HypothesisGraph } from '../../domain/types.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { DraftBar } from '../DraftTray.tsx';

const node = (id: string, extra: Partial<GraphNode>) =>
  ({ id, kind: 'hypothesis', title: id, status: 'pending', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...extra }) as unknown as GraphNode;

const render = (nodes: GraphNode[], memos: HypothesisGraph['memos'] = {}) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(DraftBar, { graph: { nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), edges: {}, memos, version: 1 } as HypothesisGraph, onSend: async () => true }),
    }),
  );

describe('DraftBar', () => {
  it('stays hidden while nothing is unsent', () => {
    expect(render([node('H1', { awaitingAgent: { ask: 'Check it', requestedAt: '2026-12-01T00:00:00.000Z' } as GraphNode['awaitingAgent'] })])).toBe('');
  });

  it('counts request drafts and memo drafts together and offers to send them all', () => {
    const html = render(
      [node('H1', { awaitingAgent: { ask: 'Check it', requestedAt: '2026-12-01T00:00:00.000Z', draft: true } as GraphNode['awaitingAgent'] })],
      { M1: { id: 'M1', text: 'Note', createdAt: '2026-12-01T00:00:00.000Z', draft: true } } as unknown as HypothesisGraph['memos'],
    );
    expect(html).toContain('role="region"');
    expect(html).toContain('Send all 2');
  });
});

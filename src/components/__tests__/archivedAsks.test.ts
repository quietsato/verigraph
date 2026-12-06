import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GraphNode } from '../../domain/types.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { ArchivedAsks } from '../ArchivedAsks.tsx';
import { NodeRefProvider } from '../NodeRefContext.tsx';

const asked = {
  id: 'A1',
  kind: 'next_action',
  title: 'Ship the fix',
  status: 'pending',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  awaitingHuman: { ask: 'Close the workspace?', options: ['Keep it', 'Close it'], requestedAt: '2026-12-01T00:00:00.000Z' },
} as unknown as GraphNode;

const render = (archived: boolean, nodes: GraphNode[]) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'ja',
      children: createElement(NodeRefProvider, {
        graph: { nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), edges: {}, version: 1 },
        visibleIds: new Set(nodes.map((n) => n.id)),
        jumpTo: () => {},
        children: createElement(ArchivedAsks, { archived, nodes, onRespond: async () => true }),
      }),
    }),
  );

describe('ArchivedAsks', () => {
  it('shows each open question of an archived investigation in full, with its choices to answer', () => {
    const html = render(true, [asked]);
    expect(html).toContain('アーカイブ済みの要対応 (1件)');
    expect(html).toContain('Ship the fix');
    expect(html).toContain('Close the workspace?');
    expect(html).toContain('Keep it');
    expect(html).toContain('Close it');
  });

  it('shows nothing for an investigation still in the inbox, or with nothing asked', () => {
    expect(render(false, [asked])).toBe('');
    expect(render(true, [])).toBe('');
  });
});

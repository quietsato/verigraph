import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GraphNode, HypothesisGraph } from '../../domain/types.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { CanvasAsks } from '../CanvasAsks.tsx';
import { CanvasDrafts } from '../DraftTray.tsx';
import { NodeRefProvider } from '../NodeRefContext.tsx';

const at = '2026-12-01T00:00:00.000Z';
const node = (extra: object) => ({ id: 'A1', kind: 'next_action', title: 'Ship the fix', status: 'pending', createdAt: at, updatedAt: at, ...extra }) as unknown as GraphNode;
const asked = node({ awaitingHuman: { ask: 'Close the workspace?', requestedAt: at } });
const drafted = node({ id: 'A2', title: 'Draft request', awaitingAgent: { ask: 'Please look at this', draft: true, requestedAt: at } });

const render = (asks: GraphNode[], drafts: GraphNode[]) => {
  const graph = { nodes: Object.fromEntries([...asks, ...drafts].map((n) => [n.id, n])), edges: {}, version: 1 } as unknown as HypothesisGraph;
  const noop = async () => true;
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(NodeRefProvider, {
        graph,
        visibleIds: new Set(Object.keys(graph.nodes)),
        jumpTo: () => {},
        children: createElement(
          'div',
          { className: 'canvas-left-stack' },
          createElement(CanvasAsks, { archived: false, nodes: asks, onRespond: noop, onDismiss: noop }),
          createElement(CanvasDrafts, { graph, onSend: noop, onDiscardRequest: noop, onDiscardResponse: noop, onDiscardMemo: noop, onSelectNode: () => {} }),
        ),
      }),
    }),
  );
};

describe('canvas left stack: Waiting on you and drafts together', () => {
  it('shows both panels, the questions first, when both have something', () => {
    const html = render([asked], [drafted]);
    const asks = html.indexOf('Waiting on you');
    const drafts = html.indexOf('Drafts');
    expect(asks).toBeGreaterThan(-1);
    expect(drafts).toBeGreaterThan(asks);
    expect(html).toContain('Please look at this');
    expect(html).toContain('Send all 1');
  });

  it('shows only the questions when nothing is unsent', () => {
    const html = render([asked], []);
    expect(html).toContain('Waiting on you');
    expect(html).not.toContain('canvas-drafts');
  });

  it('shows only the drafts when nothing is asked', () => {
    const html = render([], [drafted]);
    expect(html).toContain('canvas-drafts');
    expect(html).not.toContain('Waiting on you');
  });

  it('renders nothing but the empty stack when neither has anything', () => {
    expect(render([], [])).toBe('<div class="canvas-left-stack"></div>');
  });

  it('positions only the stack, so the panels cannot overlap', () => {
    const css = readFileSync(new URL('../../styles/awaiting-human.css', import.meta.url), 'utf8');
    const block = (sel: string) => css.match(new RegExp(`\\n${sel.replace('.', '\\.')} \\{([^}]*)\\}`))?.[1] ?? '';
    expect(block('.canvas-left-stack')).toContain('position: absolute');
    expect(block('.canvas-asks')).not.toContain('position: absolute');
  });
});

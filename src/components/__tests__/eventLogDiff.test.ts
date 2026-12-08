import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GraphEvent } from '../../domain/events.ts';
import type { GraphNode } from '../../domain/types.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { NodeRefProvider } from '../NodeRefContext.tsx';
import { EventLog } from '../EventLog.tsx';

const at = '2026-12-01T00:00:00.000Z';
const node = (title: string, status = 'pending'): GraphNode =>
  ({ id: 'H1', kind: 'hypothesis', title, status, createdAt: at, updatedAt: at }) as GraphNode;
const update = (id: string, patch: Partial<GraphNode>, after: GraphNode): GraphEvent =>
  ({ id, seq: 2, type: 'node_updated', timestamp: at, version: 2, payload: { nodeId: 'H1', patch, node: after } }) as GraphEvent;

const render = (events: GraphEvent[], before: Map<string, GraphNode>) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(NodeRefProvider, {
        graph: { nodes: {}, edges: {}, version: 1 },
        visibleIds: new Set<string>(),
        jumpTo: () => {},
        children: createElement(EventLog, { events, received: 0, ignored: 0, version: 2, lastSeq: 2, before, selectedId: null, onSelectNode: () => {} }),
      }),
    }),
  );

describe('event log before and after', () => {
  it('marks the removed and added words of a changed field', () => {
    const html = render([update('e2', { title: 'pool exhausted' }, node('pool exhausted'))], new Map([['e2', node('pool drained')]]));
    expect(html).toContain('event-diff');
    expect(html).toContain('<del>drained</del>');
    expect(html).toContain('<ins>exhausted</ins>');
  });

  it('lists only the field names without the earlier state, and for flags such as stale', () => {
    const missing = render([update('e2', { title: 'pool exhausted' }, node('pool exhausted'))], new Map());
    const stale = render([update('e2', { stale: { fromNodeIds: [], reason: 'status_changed', markedAt: at } } as unknown as Partial<GraphNode>, node('t'))], new Map([['e2', node('t')]]));
    for (const html of [missing, stale]) expect(html).not.toContain('event-diff');
  });
});

describe('field diff whitespace', () => {
  it('marks each added line on its own and leaves the line breaks unmarked', () => {
    const html = render([update('e2', { detail: 'x\n\ny' } as Partial<GraphNode>, { ...node('t'), detail: 'x\n\ny' } as GraphNode)], new Map([['e2', node('t')]]));
    expect(html).toContain('<ins>x</ins>\n\n<ins>y</ins>');
  });
});

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GraphNode } from '../../domain/types.ts';
import type { SinceChange } from '../../graph/changesSince.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { SinceBarView } from '../SinceBar.tsx';

const node = (id: string, title: string, summary = ''): GraphNode =>
  ({ id, kind: 'evidence', title, summary, createdAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-03-01T00:00:00.000Z' }) as unknown as GraphNode;
const nodes = { E1: node('E1', 'Disk fills at night', 'Logs grow fast'), E2: node('E2', 'New probe') };
const updated: [string, SinceChange] = ['E1', { kind: 'updated', before: node('E1', 'Disk fills at night', 'Logs grow slowly'), fields: ['summary'] }];
const addedOne: [string, SinceChange] = ['E2', { kind: 'added' }];

const render = (changes: [string, SinceChange][], open: boolean) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(SinceBarView, { changes: new Map(changes), nodes, open, onToggle: () => {}, onMarkSeen: () => {}, onSelect: () => {} }),
    }),
  );

describe('SinceBarView', () => {
  it('shows nothing when nothing changed', () => {
    expect(render([], false)).toBe('');
    expect(render([], true)).toBe('');
  });

  it('closed, lists the ids and says on each what changed, with both buttons', () => {
    const html = render([updated, addedOne], false);
    expect(html).toContain('title="Disk fills at night · Summary"');
    expect(html).not.toContain('Show on canvas');
    expect(html).toContain('title="New probe · Added"');
    expect(html).toContain('Show changes');
    expect(html).toContain('Mark as seen');
    expect(html).not.toContain('since-list');
  });

  it.each([
    ['both', [updated, addedOne], true, true],
    ['only a changed node', [updated], true, false],
    ['only an added node', [addedOne], false, true],
  ] as const)('open with %s, lists each title with its diff or its added mark', (_name, changes, hasDiff, hasAdded) => {
    const html = render([...changes], true);
    expect(html).toContain('Hide changes');
    expect(html).toContain('Mark as seen');
    expect(html).not.toContain('since-chip');
    expect(html.includes('<del>slowly</del>') && html.includes('<ins>fast</ins>')).toBe(hasDiff);
    expect(html.includes('New probe')).toBe(hasAdded);
    expect(html.includes('is-added')).toBe(hasAdded);
  });
});

import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GraphNode } from '../../domain/types.ts';
import type { SinceChange } from '../../graph/changesSince.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { FeatureFeedbackView, type FeedbackState } from '../FeatureFeedback.tsx';
import { SinceBarView } from '../SinceBar.tsx';

const node = (id: string, title: string, summary = ''): GraphNode =>
  ({ id, kind: 'evidence', title, summary, createdAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-03-01T00:00:00.000Z' }) as unknown as GraphNode;
const nodes = { E1: node('E1', 'Disk fills at night', 'Logs grow fast'), E2: node('E2', 'New probe') };
const updated: [string, SinceChange] = ['E1', { kind: 'updated', before: node('E1', 'Disk fills at night', 'Logs grow slowly'), fields: ['summary'] }];
const addedOne: [string, SinceChange] = ['E2', { kind: 'added' }];

const render = (changes: [string, SinceChange][], open: boolean, feedback?: ReactNode) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(SinceBarView, { changes: new Map(changes), nodes, open, feedback, onToggle: () => {}, onMarkSeen: () => {}, onSelect: () => {} }),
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

describe('FeatureFeedbackView', () => {
  const view = (state: FeedbackState | null) =>
    renderToStaticMarkup(createElement(I18nProvider, { initialLocale: 'en', children: createElement(FeatureFeedbackView, { feature: 'since-list', state, onVote: () => {}, onNote: () => {} }) }));
  const buttons = (html: string) => html.match(/<button[^>]*aria-label="(?:Useful|Not useful)"[^>]*>/g) ?? [];

  it('asks, with both buttons ready and no note field, before anything is pressed', () => {
    const html = view(null);
    expect(html).toContain('Was this list of changes useful?');
    expect(buttons(html)).toHaveLength(2);
    expect(buttons(html).some((b) => b.includes('aria-disabled="true"'))).toBe(false);
    expect(html).not.toContain('feature-feedback-note');
  });

  it.each([
    ['good', 'Useful', false],
    ['bad', 'Not useful', true],
    ['noted', 'Not useful', false],
  ] as const)('after %s, locks both buttons, marks the pressed one, and offers the note only right after bad', (state, picked, note) => {
    const html = view(state);
    expect(html).toContain(state === 'noted' ? 'Note sent. Thank you.' : 'Thanks for the feedback.');
    // Locked without leaving the tab order.
    expect(buttons(html).every((b) => b.includes('aria-disabled="true"') && !b.includes(' disabled'))).toBe(true);
    const pressed = buttons(html).filter((b) => b.includes('aria-pressed="true"'));
    expect(pressed).toHaveLength(1);
    expect(pressed[0]).toContain(`aria-label="${picked}"`);
    expect(html.includes('feature-feedback-note')).toBe(note);
  });
});

describe('SinceBarView with feedback', () => {
  const row = createElement(FeatureFeedbackView, { feature: 'since-list', state: null, onVote: () => {}, onNote: () => {} });

  it('shows the feedback row with the list, and neither while the list is closed', () => {
    const open = render([updated, addedOne], true, row);
    expect(open).toContain('Was this list of changes useful?');
    // Between the buttons and the list.
    expect(open.indexOf('Mark as seen')).toBeLessThan(open.indexOf('Was this list of changes useful?'));
    expect(open.indexOf('Was this list of changes useful?')).toBeLessThan(open.indexOf('since-list'));
    expect(render([updated, addedOne], false, row)).not.toContain('Was this list of changes useful?');
    // The list alone, on a page that passes no row.
    expect(render([updated, addedOne], true)).toContain('since-list');
    expect(render([], true, row)).toBe('');
  });
});

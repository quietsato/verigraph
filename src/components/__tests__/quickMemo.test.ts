import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import type { GraphNode } from '../../domain/types.ts';
import { mentionAt, mentionCandidates, QuickMemoPopover, withNodeId } from '../MemoInbox.tsx';
import { NodeRefProvider } from '../NodeRefContext.tsx';

describe('withNodeId', () => {
  it('starts an empty memo with the id', () => {
    expect(withNodeId('', 'H3')).toBe('H3 ');
    expect(withNodeId('  \n', 'H3')).toBe('H3 ');
  });
  it('appends the id once, and not when the text already names it', () => {
    expect(withNodeId('check the pool', 'H3')).toBe('check the pool H3 ');
    expect(withNodeId('H3 is weak', 'H3')).toBe('H3 is weak');
    expect(withNodeId('see (H3)', 'H3')).toBe('see (H3)');
  });
  it('does not take a longer id for the one given', () => {
    expect(withNodeId('H31 is weak', 'H3')).toBe('H31 is weak H3 ');
  });
  it("adds this investigation's id when the text names another investigation's node", () => {
    expect(withNodeId('like demo/inc-4127/H3', 'H3')).toBe('like demo/inc-4127/H3 H3 ');
  });
  it('appends on the same line after trailing blank lines', () => {
    expect(withNodeId('check the pool\n\n', 'H3')).toBe('check the pool H3 ');
  });
});

describe('mentionAt', () => {
  it('finds an @ that starts a word, with what follows it up to the caret', () => {
    expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionAt('see @H3', 7)).toEqual({ start: 4, query: 'H3' });
    expect(mentionAt('line\n@po', 8)).toEqual({ start: 5, query: 'po' });
    expect(mentionAt('see @H3 and more', 6)).toEqual({ start: 4, query: 'H' });
    expect(mentionAt('原因は ＠接続', 7)).toEqual({ start: 4, query: '接続' });
  });
  it('ignores an @ inside a word or one the caret has left', () => {
    expect(mentionAt('ops@example.local', 17)).toBeNull();
    expect(mentionAt('see @H3 and', 11)).toBeNull();
  });
});

describe('mentionCandidates', () => {
  const nodes = [
    { id: 'H10', kind: 'hypothesis', title: 'Cache warm-up' },
    { id: 'H2', kind: 'hypothesis', title: 'Pool exhaustion' },
    { id: 'E1', kind: 'evidence', title: 'Pool telemetry' },
  ] as GraphNode[];
  it('lists id matches in id order before title matches', () => {
    expect(mentionCandidates(nodes, 'h').map((n) => n.id)).toEqual(['H2', 'H10']);
    expect(mentionCandidates(nodes, 'pool').map((n) => n.id)).toEqual(['H2', 'E1']);
    expect(mentionCandidates(nodes, 'WARM').map((n) => n.id)).toEqual(['H10']);
  });
  it('lists every node for a bare @, up to the limit', () => {
    expect(mentionCandidates(nodes, '', 2).map((n) => n.id)).toEqual(['E1', 'H2']);
    expect(mentionCandidates(nodes, 'zzz')).toEqual([]);
  });
});

function render(open: boolean) {
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(NodeRefProvider, {
        graph: { nodes: {}, edges: {}, version: 1 },
        visibleIds: new Set<string>(),
        jumpTo: () => {},
        children: createElement(QuickMemoPopover, {
        popoverRef: createRef<HTMLDivElement>(),
        open,
        openCount: 1,
        onClose: () => {},
        onAdd: async () => true,
        text: 'H3 ',
        onTextChange: () => {},
        onSent: () => {},
        }),
      }),
    }),
  );
}

describe('QuickMemoPopover', () => {
  it('stays open on outside clicks and renders the form only while open', () => {
    const closed = render(false);
    expect(closed).toContain('popover="manual"');
    expect(closed).not.toContain('<textarea');
    const open = render(true);
    expect(open).toContain('<textarea');
    expect(open).toContain('H3 </textarea>');
    expect(open).toContain('aria-label="Close memo"');
  });
});

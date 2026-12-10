import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { QuickMemoPopover, withNodeId } from '../MemoInbox.tsx';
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

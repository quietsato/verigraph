import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { CopyIdsMenuItems, idsForChat, nextToasts, openMenuAt, type IdTarget, type Toast } from '../CopyIdsMenu.tsx';

function items(target: IdTarget) {
  const html = renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'ja',
      children: createElement(CopyIdsMenuItems, { target, onDone: () => {} }),
    }),
  );
  return [...html.matchAll(/<span class="ws-inv-menu-text">([^<]*)<span class="ws-inv-menu-value">([^<]*)<\/span>/g)].map(
    (m) => [m[1], m[2]],
  );
}

describe('idsForChat', () => {
  it('adds the node id only when given', () => {
    expect(idsForChat({ projectId: 'demo', investigationId: 'inc-4127' })).toBe(
      'projectId: demo, investigationId: inc-4127',
    );
    expect(idsForChat({ projectId: 'demo', investigationId: 'inc-4127', nodeId: 'H3' })).toBe(
      'projectId: demo, investigationId: inc-4127, nodeId: H3',
    );
  });
});

describe('CopyIdsMenuItems', () => {
  it('offers the combined ids, then the investigation id, then the project id', () => {
    expect(items({ projectId: 'demo', investigationId: 'inc-4127' })).toEqual([
      ['ID をコピー', 'projectId: demo, investigationId: inc-4127'],
      ['調査 ID をコピー', 'inc-4127'],
      ['プロジェクト ID をコピー', 'demo'],
    ]);
  });

  it('offers the combined ids with the node id, then the node id, for a node', () => {
    expect(items({ projectId: 'demo', investigationId: 'inc-4127', nodeId: 'H3' })).toEqual([
      ['ID をコピー', 'projectId: demo, investigationId: inc-4127, nodeId: H3'],
      ['ノード ID をコピー', 'H3'],
    ]);
  });
});

describe('openMenuAt', () => {
  it('keeps the menu inside the viewport of the window it is in, not the main one', () => {
    const style: Record<string, string> = {};
    const menu = {
      style,
      showPopover: () => {},
      getBoundingClientRect: () => ({ right: 380, bottom: 290, width: 100, height: 50 }),
      ownerDocument: { defaultView: { innerWidth: 300, innerHeight: 250 } },
    } as unknown as HTMLElement;
    openMenuAt(menu, 280, 240);
    expect(style.left).toBe('192px');
    expect(style.top).toBe('190px');
  });
});

describe('nextToasts', () => {
  const plain = (key: number): Toast => ({ key, message: `m${key}`, kind: 'copy' });
  const undo = (key: number): Toast => ({ key, message: `m${key}`, kind: 'info', action: { label: 'Undo', run: () => {} } });
  const keys = (toasts: Toast[]) => toasts.map((t) => t.key);

  it('replaces a toast without a button', () => {
    expect(keys(nextToasts([plain(1)], plain(2)))).toEqual([2]);
    expect(keys(nextToasts([plain(1)], undo(2)))).toEqual([2]);
  });

  it('keeps earlier undo toasts, dropping the oldest past three', () => {
    expect(keys(nextToasts([undo(1)], plain(2)))).toEqual([1, 2]);
    expect(keys(nextToasts([undo(1), undo(2)], undo(3)))).toEqual([1, 2, 3]);
    expect(keys(nextToasts([undo(1), undo(2), undo(3)], undo(4)))).toEqual([2, 3, 4]);
  });
});

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { CopyIdsMenuItems, idsForChat, type IdTarget } from '../CopyIdsMenu.tsx';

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

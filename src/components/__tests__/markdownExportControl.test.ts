import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../../data/sampleGraph.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { MarkdownExportControl } from '../MarkdownExportControl.tsx';

function render(locale: 'en' | 'ja' = 'en'): string {
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: locale,
      children: createElement(MarkdownExportControl, {
        graph: sampleGraph,
        projectId: 'demo',
        investigationId: 'inc-4127',
        title: 'Checkout latency regression',
      }),
    }),
  );
}

describe('MarkdownExportControl', () => {
  it('renders trigger button and accessible popover controls in English and Japanese', () => {
    const en = render('en');
    expect(en).toContain('aria-label="Export as Markdown"');
    expect(en).toContain('Copy as Markdown');
    expect(en).toContain('View text');
    expect(en).toContain('Download .md');
    expect(en).toContain('Select all');
    expect(en).toContain('Include Mermaid graph');
    expect(en).toContain('role="radiogroup"');

    const ja = render('ja');
    expect(ja).toContain('aria-label="Markdown 出力"');
    expect(ja).toContain('Markdown をコピー');
    expect(ja).toContain('テキスト表示');
    expect(ja).toContain('.md を保存');
    expect(ja).toContain('すべて選択');
    expect(ja).toContain('Mermaid グラフを含める');
  });
});

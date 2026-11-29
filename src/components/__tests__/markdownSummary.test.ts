import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GraphNode, HypothesisGraph } from '../../domain/types';
import { MarkdownSummary } from '../MarkdownSummary';
import { NodeRefProvider } from '../NodeRefContext';
import { parseInline, parseMarkdown, sanitizeHref } from '../markdown';

const TS = '2026-01-01T00:00:00Z';

function node(id: string): GraphNode {
  if (id.startsWith('H')) {
    return { id, kind: 'hypothesis', title: id, status: 'investigating', confidence: 50, createdAt: TS, updatedAt: TS };
  }
  return { id, kind: id.startsWith('S') ? 'symptom' : 'evidence', title: id, createdAt: TS, updatedAt: TS };
}

const IDS = ['S1', 'H1', 'H2', 'H5', 'E1'];
const graph: HypothesisGraph = {
  nodes: Object.fromEntries(IDS.map((id) => [id, node(id)])),
  edges: {},
  version: 1,
};

function render(text: string, variant: 'block' | 'compact' = 'block'): string {
  return renderToStaticMarkup(
    createElement(NodeRefProvider, {
      graph,
      visibleIds: new Set(IDS),
      jumpTo: () => {},
      children: createElement(MarkdownSummary, { text, placement: 'left', variant }),
    }),
  );
}

/** IDs rendered as `NodeRefTag` buttons, in document order. */
const tags = (html: string) => [...html.matchAll(/<button[^>]*class="node-ref-tag[^"]*"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

describe('parseMarkdown', () => {
  it('parses headings, paragraphs, lists, quotes, code and rules', () => {
    const blocks = parseMarkdown(
      ['## 結論', '', '本文', '', '- a', '- b', '', '1. x', '2. y', '', '> 引用', '', '```sql', 'SELECT 1;', '```', '', '---'].join('\n'),
    );
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'list', 'list', 'blockquote', 'code', 'rule']);
    expect(blocks[0]).toMatchObject({ type: 'heading', level: 2 });
    expect(blocks[2]).toMatchObject({ type: 'list', ordered: false });
    expect(blocks[3]).toMatchObject({ type: 'list', ordered: true, start: 1 });
    expect(blocks[5]).toEqual({ type: 'code', lang: 'sql', text: 'SELECT 1;' });
  });

  it('lets a list interrupt a paragraph without a blank line', () => {
    const blocks = parseMarkdown('根拠:\n- E1 により H2 を反証\n- H5 を支持');
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'list']);
  });

  it('nests lists by indentation', () => {
    const [list] = parseMarkdown('- parent\n  - child\n- sibling');
    expect(list).toMatchObject({ type: 'list', items: [[{ type: 'paragraph' }, { type: 'list' }], [{ type: 'paragraph' }]] });
  });

  it('parses GFM tables with alignment', () => {
    const [table] = parseMarkdown('| ID | 結果 |\n|:---|---:|\n| H1 | 支持 |');
    expect(table).toMatchObject({ type: 'table', align: ['left', 'right'] });
    if (table?.type !== 'table') throw new Error('expected table');
    expect(table.rows).toHaveLength(1);
  });

  it('keeps an unclosed fence as code to the end', () => {
    expect(parseMarkdown('```\nH1\nH2')).toEqual([{ type: 'code', lang: '', text: 'H1\nH2' }]);
  });
});

describe('parseInline', () => {
  it('parses bold, italic, strikethrough and code', () => {
    expect(parseInline('**a** *b* ~~c~~ `d`')).toEqual([
      { type: 'strong', children: [{ type: 'text', text: 'a' }] },
      { type: 'text', text: ' ' },
      { type: 'em', children: [{ type: 'text', text: 'b' }] },
      { type: 'text', text: ' ' },
      { type: 'del', children: [{ type: 'text', text: 'c' }] },
      { type: 'text', text: ' ' },
      { type: 'code', text: 'd' },
    ]);
  });

  it('handles bold directly adjacent to Japanese text', () => {
    expect(parseInline('原因は**接続プール**です')).toEqual([
      { type: 'text', text: '原因は' },
      { type: 'strong', children: [{ type: 'text', text: '接続プール' }] },
      { type: 'text', text: 'です' },
    ]);
  });

  it('leaves intraword underscores and lone tildes literal', () => {
    expect(parseInline('max_pool_size は 10~20')).toEqual([{ type: 'text', text: 'max_pool_size は 10~20' }]);
  });

  it('leaves unmatched delimiters literal', () => {
    expect(parseInline('a ** b * c `d')).toEqual([{ type: 'text', text: 'a ** b * c `d' }]);
  });

  it('honors backslash escapes', () => {
    expect(parseInline('\\*not em\\*')).toEqual([{ type: 'text', text: '*not em*' }]);
  });

  it('turns bare https URLs into links without trailing punctuation', () => {
    expect(parseInline('参照: https://example.com/a。')).toEqual([
      { type: 'text', text: '参照: ' },
      { type: 'link', href: 'https://example.com/a', children: [{ type: 'text', text: 'https://example.com/a' }] },
      { type: 'text', text: '。' },
    ]);
  });
});

describe('sanitizeHref', () => {
  it('allows http, https and mailto', () => {
    expect(sanitizeHref('https://example.com')).toBe('https://example.com');
    expect(sanitizeHref('HTTP://example.com')).toBe('HTTP://example.com');
    expect(sanitizeHref('mailto:a@example.com')).toBe('mailto:a@example.com');
  });

  it('blocks script, data, relative and obfuscated URLs', () => {
    for (const url of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'java\tscript:alert(1)',
      ' javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      '//evil.example.com',
      '/relative',
      'https://ok.example.com/\nx',
    ]) {
      expect(sanitizeHref(url), url).toBeNull();
    }
  });
});

describe('MarkdownSummary', () => {
  it('renders block Markdown to the expected elements', () => {
    const html = render(
      [
        '# 結論',
        '',
        '**太字** と *斜体* と `code`。',
        '',
        '- one',
        '- two',
        '',
        '1. first',
        '2. second',
        '',
        '> quoted',
        '',
        '```',
        'SELECT 1;',
        '```',
        '',
        '[docs](https://example.com/docs)',
      ].join('\n'),
    );
    expect(html).toContain('<h4 class="md-heading md-h1">結論</h4>');
    expect(html).toContain('<strong>太字</strong>');
    expect(html).toContain('<em>斜体</em>');
    expect(html).toContain('<code class="inline-code">code</code>');
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(html).toContain('<ol><li>first</li><li>second</li></ol>');
    expect(html).toContain('<blockquote><p>quoted</p></blockquote>');
    expect(html).toContain('<pre class="md-code-block"><code>SELECT 1;</code></pre>');
    expect(html).toContain(
      '<a class="md-link" href="https://example.com/docs" target="_blank" rel="noopener noreferrer">docs</a>',
    );
  });

  it('never renders unsafe link schemes as hrefs', () => {
    const html = render('[click](javascript:alert(1)) [x](data:text/html,hi) [ok](https://example.com)');
    expect(html).not.toMatch(/href="(?:javascript|data):/i);
    expect(html).toContain('<span class="md-link-blocked">click</span>');
    expect(html).toContain('href="https://example.com"');
  });

  it('escapes raw HTML instead of rendering it', () => {
    const html = render('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)> **<b>bold</b>**');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('renders node refs inside prose, bold, list items, quotes, headings and tables', () => {
    expect(tags(render('接続プールの枯渇が原因と見られる（H5）。'))).toEqual(['H5']);
    expect(tags(render('**H1** を *E1* が支持'))).toEqual(['H1', 'E1']);
    expect(tags(render('- E1 により H2 を反証\n- S1 を説明'))).toEqual(['E1', 'H2', 'S1']);
    expect(tags(render('> H5 が最有力'))).toEqual(['H5']);
    expect(tags(render('## H1 の検証'))).toEqual(['H1']);
    expect(tags(render('| 仮説 | 根拠 |\n|---|---|\n| H1 | E1 |'))).toEqual(['H1', 'E1']);
  });

  it('opens previews to the left inside the Inspector', () => {
    // The popover only mounts on hover, so check the tag itself renders as a focusable button.
    const html = render('H5');
    expect(html).toMatch(/<button type="button" class="node-ref-tag variant-inline kind-hypothesis[^"]*">H5<\/button>/);
  });

  it('keeps node IDs literal inside inline code and fenced code', () => {
    const html = render('`H5` は H1 とは別\n\n```\nH5 -> E1\n```');
    expect(tags(html)).toEqual(['H1']);
    expect(html).toContain('<code class="inline-code">H5</code>');
    expect(html).toContain('<code>H5 -&gt; E1</code>');
  });

  it('never nests node-ref buttons inside links', () => {
    const html = render('[H5 の詳細](https://example.com/H5) と H1');
    expect(html).toContain('>H5 の詳細</a>');
    const anchors = [...html.matchAll(/<a\b[^>]*>([^]*?)<\/a>/g)].map((m) => m[1]);
    expect(anchors).toEqual(['H5 の詳細']);
    expect(tags(html)).toEqual(['H1']);
  });

  it('renders a compact preview without interactive elements or block layout', () => {
    const html = render('## H1\n\n**重要**: `H5` を参照\n\n- E1\n- [link](https://example.com)', 'compact');
    expect(html.startsWith('<p class="md-summary md-compact">')).toBe(true);
    expect(html).not.toMatch(/<(?:button|a|div|ul|ol|li|h\d|pre)[\s>]/);
    expect(html).toContain('<strong>重要</strong>');
    expect(html).toContain('<code class="inline-code">H5</code>');
  });
});

import { createElement, type ReactNode } from 'react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GraphNode, HypothesisGraph } from '../../domain/types';
import { I18nProvider } from '../../i18n/I18nContext';
import { DagNode, type DagFlowNode } from '../DagNode';
import { CodeHighlightContext, MarkdownSummary } from '../MarkdownSummary';
import { NodeRefProvider } from '../NodeRefContext';
import { NodeRefTag } from '../NodeRefTag';
import { parseInline, parseMarkdown, sanitizeHref, sanitizeImageSrc } from '../markdown';
import { tokenizeNodeRefs } from '../nodeRefs';
import { appendMarkdownBlock, composeVerificationDetail, insertMarkdownAt } from '../verificationDetail';

const TS = '2026-01-01T00:00:00Z';

function node(id: string): GraphNode {
  if (id.startsWith('H')) {
    return { id, kind: 'hypothesis', title: id, status: 'investigating', confidence: 50, createdAt: TS, updatedAt: TS };
  }
  return { id, kind: id.startsWith('S') ? 'symptom' : 'evidence', title: id, createdAt: TS, updatedAt: TS };
}

/** A hypothesis whose title differs from its ID, so inline tags render the title too. */
const TITLED: GraphNode = {
  id: 'H9',
  kind: 'hypothesis',
  title: '接続プールの枯渇',
  status: 'pending',
  confidence: 30,
  createdAt: TS,
  updatedAt: TS,
};

const IDS = ['S1', 'H1', 'H2', 'H5', 'E1', 'H9'];
const graph: HypothesisGraph = {
  nodes: { ...Object.fromEntries(IDS.map((id) => [id, node(id)])), H9: TITLED },
  edges: {},
  version: 1,
};

function withRefs(children: ReactNode): string {
  return renderToStaticMarkup(createElement(NodeRefProvider, { graph, visibleIds: new Set(IDS), jumpTo: () => {}, children }));
}

function render(text: string, variant: 'block' | 'compact' = 'block'): string {
  return withRefs(createElement(MarkdownSummary, { text, placement: 'left', variant }));
}

/** IDs rendered as `NodeRefTag`s (inline `<span role="button">` or pill `<button>`), in document order. */
const tags = (html: string) =>
  [...html.matchAll(/<(?:button|span)[^>]*class="node-ref-tag[^"]*"[^>]*data-node-id="([^"]+)"[^>]*>/g)].map((m) => m[1]);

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
    expect(html).toMatch(
      /<span role="button" tabindex="0" class="node-ref-tag variant-inline kind-hypothesis[^"]*" data-node-id="H5">H5<\/span>/,
    );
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

const PNG_DATA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('sanitizeImageSrc', () => {
  it('allows http(s), uploaded asset paths and base64 raster data URIs', () => {
    expect(sanitizeImageSrc('https://example.com/chart.png')).toBe('https://example.com/chart.png');
    expect(sanitizeImageSrc('http://grafana.local/render?panel=2')).toBe('http://grafana.local/render?panel=2');
    expect(sanitizeImageSrc('/api/assets/abc.png')).toBe('/api/assets/abc.png');
    expect(sanitizeImageSrc('/api/assets/2f1c9a3e-0000-4000-8000-000000000000.webp')).toBe(
      '/api/assets/2f1c9a3e-0000-4000-8000-000000000000.webp',
    );
    expect(sanitizeImageSrc(PNG_DATA)).toBe(PNG_DATA);
    for (const type of ['jpeg', 'jpg', 'webp', 'gif']) {
      expect(sanitizeImageSrc(`data:image/${type};base64,AAAA`)).toBe(`data:image/${type};base64,AAAA`);
    }
  });

  it('rejects SVG, scripts, files, relative paths, traversal and obfuscation', () => {
    for (const url of [
      'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      'data:image/svg+xml,<svg onload=alert(1)>',
      'data:image/png,rawbytes',
      'data:text/html;base64,PHNjcmlwdD4=',
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'java\tscript:alert(1)',
      'file:///etc/passwd',
      'vbscript:x',
      'chart.png',
      './chart.png',
      '/etc/passwd',
      '/api/assets/../state.json',
      '/api/assets/..%2Fstate.json',
      '/api/assets/a/b.png',
      '/api/assets/x.svg',
      '//evil.example/x.png',
      'https://',
      ' https://example.com/a b.png',
      '',
    ]) {
      expect(sanitizeImageSrc(url), url).toBeNull();
    }
  });
});

describe('Markdown images', () => {
  it('parses inline images with optional titles', () => {
    expect(parseInline('see ![p99 *latency*](https://example.com/a.png "Grafana") now')).toEqual([
      { type: 'text', text: 'see ' },
      { type: 'image', src: 'https://example.com/a.png', alt: 'p99 latency', title: 'Grafana' },
      { type: 'text', text: ' now' },
    ]);
    expect(parseInline('![x](javascript:alert(1))')).toEqual([{ type: 'image', src: null, alt: 'x' }]);
  });

  it('turns a paragraph of only images into image blocks', () => {
    expect(parseMarkdown('![a](/api/assets/abc.png)\n![b](https://example.com/b.gif)')).toEqual([
      { type: 'image', src: '/api/assets/abc.png', alt: 'a' },
      { type: 'image', src: 'https://example.com/b.gif', alt: 'b' },
    ]);
    expect(parseMarkdown('text ![a](/api/assets/abc.png)')[0]).toMatchObject({ type: 'paragraph' });
  });

  it('renders standalone images as figures with an alt caption and a zoom button', () => {
    const html = render('![p99 latency](https://example.com/p99.png)');
    expect(html).toContain('<figure class="md-figure">');
    expect(html).toContain('<img class="md-image" src="https://example.com/p99.png" alt="p99 latency" loading="lazy"');
    expect(html).toContain('<figcaption>p99 latency</figcaption>');
    expect(html).toMatch(/<button type="button" class="md-image-button" aria-label="画像を拡大表示: p99 latency"/);
  });

  it('renders uploaded assets and safe data URIs, without a caption for empty alt', () => {
    const asset = render('![](/api/assets/abc.png)');
    expect(asset).toContain('src="/api/assets/abc.png"');
    expect(asset).not.toContain('<figcaption>');
    const data = render(`![dot](${PNG_DATA})`);
    expect(data).toContain(`src="${PNG_DATA}"`);
  });

  it('renders inline images inside prose', () => {
    const html = render('before ![icon](https://example.com/i.png) after');
    expect(html).toMatch(/<p>.*<img class="md-image" src="https:\/\/example.com\/i.png" alt="icon".*<\/p>/);
    expect(html).not.toContain('<figure');
  });

  it('never renders SVG or script image sources', () => {
    const html = render(
      '![svg](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)\n\n![js](javascript:alert(1))\n\n![rel](../secret.png)',
    );
    expect(html).not.toContain('<img');
    expect(html).not.toMatch(/src="(?:data:image\/svg|javascript:|\.\.)/i);
    expect(html).toContain('表示できない画像 URL です: svg');
    expect(html).toContain('表示できない画像 URL です: js');
  });

  it('keeps images as text placeholders in compact previews', () => {
    const html = render('見た目: ![p99 グラフ](https://example.com/p99.png)\n\n![](/api/assets/abc.png)', 'compact');
    expect(html).not.toContain('<img');
    expect(html).not.toMatch(/<(?:button|a|div|figure)[\s>]/);
    expect(html).toContain('[画像: p99 グラフ]');
    expect(html).toContain('[画像: 無題]');
  });

  it('adds a copy button and language label to fenced code', () => {
    const html = render('```promql\nrate(errors[5m])\n```');
    expect(html).toContain('<span class="md-code-lang">promql</span>');
    expect(html).toMatch(/<button type="button" class="md-code-copy[^"]*" aria-label="promql のコードをコピー"/);
    expect(html).toContain('<span>コピー</span>');
    expect(html).toContain(
      '<pre class="md-code-block" data-lang="promql"><code><span class="tok-keyword">rate</span>(errors[<span class="tok-number">5m</span>])</code></pre>',
    );
    expect(html).toMatch(/<button type="button" class="md-code-copy md-code-highlight is-on" aria-pressed="true" aria-label="シンタックスハイライト"/);
  });

  it('renders code monochrome when the highlight setting is off, and skips the toggle for unknown languages', () => {
    const off = withRefs(
      createElement(CodeHighlightContext, { value: false }, createElement(MarkdownSummary, { text: '```promql\nrate(errors[5m])\n```' })),
    );
    expect(off).toContain('<code>rate(errors[5m])</code>');
    expect(off).toContain('aria-pressed="false"');
    const plain = render('```text\nrate(errors[5m])\n```');
    expect(plain).toContain('<code>rate(errors[5m])</code>');
    expect(plain).not.toContain('md-code-highlight');
  });
});

describe('composeVerificationDetail', () => {
  const t = { inspector: { query: 'クエリ', output: '出力ログ' } };

  it('returns detail as is when there is nothing legacy to add', () => {
    expect(composeVerificationDetail({ detail: '#### メモ\n本文\n' }, t)).toBe('#### メモ\n本文');
    expect(composeVerificationDetail({}, t)).toBe('');
  });

  it('turns legacy query and snippet into fenced sections', () => {
    expect(composeVerificationDetail({ query: 'SELECT 1;', snippet: 'ERROR pool exhausted' }, t)).toBe(
      '#### クエリ\n```\nSELECT 1;\n```\n\n#### 出力ログ\n```\nERROR pool exhausted\n```',
    );
  });

  it('appends legacy fields after detail unless detail already contains them', () => {
    expect(composeVerificationDetail({ detail: '![a](/api/assets/a.png)', query: 'up' }, t)).toBe(
      '![a](/api/assets/a.png)\n\n#### クエリ\n```\nup\n```',
    );
    const saved = composeVerificationDetail({ query: 'up', snippet: '1' }, t);
    expect(composeVerificationDetail({ detail: saved, query: 'up', snippet: '1' }, t)).toBe(saved);
  });

  it('uses a longer fence when the content contains backticks', () => {
    expect(composeVerificationDetail({ snippet: 'a ``` b' }, t)).toBe('#### 出力ログ\n````\na ``` b\n````');
  });

  it('renders legacy-only nodes as headed code blocks with copy buttons', () => {
    const html = render(composeVerificationDetail({ query: 'rate(x[5m])', snippet: 'H5 spike' }, t));
    expect(html).toContain('<h6 class="md-heading md-h4">クエリ</h6>');
    expect(html).toContain('<code>rate(x[5m])</code>');
    expect(html).toContain('<code>H5 spike</code>');
    expect(tags(html)).toEqual([]);
    expect(html.match(/class="md-code-copy/g)).toHaveLength(2);
  });

  it('inserts and appends images on their own paragraph', () => {
    expect(appendMarkdownBlock('text\n\n', '![a](u)')).toBe('text\n\n![a](u)');
    expect(appendMarkdownBlock('', '![a](u)')).toBe('![a](u)');
    expect(insertMarkdownAt('abcdef', 3, 3, '![a](u)')).toEqual({ text: 'abc\n\n![a](u)\ndef', caret: 13 });
    expect(insertMarkdownAt('', 0, 0, '![a](u)')).toEqual({ text: '\n![a](u)\n', caret: 9 });
  });
});

describe('inline node links', () => {
  it('renders inline tags as wrappable `<span role="button">` with the title, and pills as `<button>`', () => {
    const html = render('原因は H9 と見られる');
    expect(html).toMatch(
      /<span role="button" tabindex="0" class="node-ref-tag variant-inline kind-hypothesis status-pending has-title" data-node-id="H9"><span class="node-ref-id">H9<\/span><span class="node-ref-title">接続プールの枯渇<\/span><\/span>/,
    );
    expect(html).not.toContain('<button');

    const pill = withRefs(createElement(NodeRefTag, { id: 'H9', variant: 'pill' }));
    expect(pill).toMatch(/^<button type="button" class="node-ref-tag variant-pill kind-hypothesis[^"]*" data-node-id="H9">H9<\/button>$/);
  });

  it('turns paragraph, list continuation and trailing-backslash newlines into `<br/>`', () => {
    expect(render('一行目\n二行目')).toContain('<p>一行目<br/>二行目</p>');
    expect(render('- 項目\n  続き')).toContain('<li>項目<br/>続き</li>');
    const html = render('一行目\\\n二行目');
    expect(html).toContain('<p>一行目<br/>二行目</p>');
    expect(html).not.toContain('\\');
    expect(parseInline('a\\\nb')).toEqual([{ type: 'text', text: 'a' }, { type: 'break' }, { type: 'text', text: 'b' }]);
  });

  it('renders `[H1]` as a tag without brackets but keeps unknown `[Z99]` literal', () => {
    const html = render('根拠は [H1] と [Z99]、[TODO]');
    expect(tags(html)).toEqual(['H1']);
    expect(html).not.toContain('[H1]');
    expect(html).not.toMatch(/\[<span/);
    expect(html).toContain('[Z99]');
    expect(html).toContain('[TODO]');
    expect(tokenizeNodeRefs('[H1][E1] と [H1](x)', ['H1', 'E1'])).toEqual([
      { type: 'ref', id: 'H1' },
      { type: 'ref', id: 'E1' },
      { type: 'text', text: ' と [' },
      { type: 'ref', id: 'H1' },
      { type: 'text', text: '](x)' },
    ]);
  });

  it('joins compact lines without spaces in Japanese but keeps spaces between Latin words', () => {
    const text = (html: string) => html.replace(/<[^>]+>/g, '');
    expect(text(render('原因は\nH1', 'compact'))).toBe('原因はH1');
    expect(text(render('一行目\n二行目', 'compact'))).toBe('一行目二行目');
    expect(text(render('root\ncause', 'compact'))).toBe('root cause');
    expect(text(render('段落一。\n\n段落二', 'compact'))).toBe('段落一。段落二');
    expect(text(render('first\n\nsecond', 'compact'))).toBe('first second');
    expect(text(render('- 項目一\n- 項目二', 'compact'))).toBe('• 項目一 • 項目二');
  });
});

describe('DagNode summary', () => {
  it('renders the card summary as compact Markdown without raw syntax', () => {
    const conclusion: GraphNode = {
      id: 'C1',
      kind: 'conclusion',
      title: '結論',
      summary: '**太字** と `code` と [docs](https://example.com)',
      createdAt: TS,
      updatedAt: TS,
    };
    const data: DagFlowNode['data'] = { node: conclusion, direction: 'RIGHT', related: false };
    const props = { id: 'C1', data, selected: false } as unknown as NodeProps<DagFlowNode>;
    const html = renderToStaticMarkup(
      createElement(I18nProvider, { initialLocale: 'ja', children: createElement(ReactFlowProvider, null, createElement(DagNode, props)) }),
    );
    expect(html).toContain('class="md-summary md-compact dag-node-summary"');
    expect(html).toContain('<strong>太字</strong>');
    expect(html).toContain('<code class="inline-code">code</code>');
    expect(html).not.toContain('**');
    expect(html).not.toContain('](https://');
  });
});

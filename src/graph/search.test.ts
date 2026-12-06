import { describe, expect, it } from 'vitest';
import type { GraphNode, HypothesisGraph, Memo } from '../domain/types.ts';
import { matchesSearchTerms, parseSearchQuery, searchInvestigations, searchMatchRanges, searchSnippet, type SearchSource } from './search.ts';

const T = '2026-01-01T00:00:00.000Z';

function node(fields: Partial<GraphNode> & Pick<GraphNode, 'id' | 'kind' | 'title'>): GraphNode {
  return { createdAt: T, updatedAt: T, ...(fields.kind === 'hypothesis' ? { status: 'pending' } : {}), ...fields } as GraphNode;
}

function source(id: string, fields: Partial<SearchSource> & { nodes?: GraphNode[]; memos?: Memo[] } = {}): SearchSource {
  const { nodes = [], memos = [], ...meta } = fields;
  const graph: HypothesisGraph = {
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
    edges: {},
    memos: Object.fromEntries(memos.map((m) => [m.id, m])),
    version: 1,
  };
  return { projectId: 'checkout', projectName: 'Checkout', investigationId: id, title: id, status: 'active', updatedAt: T, graph, ...meta };
}

describe('parseSearchQuery', () => {
  it('splits on whitespace, keeps a quoted phrase whole and normalizes each term', () => {
    expect(parseSearchQuery('  ＤＢ  Pool "time out" ')).toEqual(['db', 'pool', 'time out']);
    expect(parseSearchQuery('ｶﾀｶﾅ')).toEqual(['カタカナ']);
    expect(parseSearchQuery('"" ')).toEqual([]);
  });
});

describe('matchesSearchTerms', () => {
  it('matches two-character Japanese, full-width letters and case', () => {
    expect(matchesSearchTerms(['決済の遅延を調べる'], parseSearchQuery('遅延'))).toBe(true);
    expect(matchesSearchTerms(['ＨｉｋａｒｉＣＰ pool'], parseSearchQuery('hikaricp'))).toBe(true);
    expect(matchesSearchTerms(['ﾀｲﾑｱｳﾄ'], parseSearchQuery('タイムアウト'))).toBe(true);
  });

  it('needs every term, each in any of the texts', () => {
    expect(matchesSearchTerms(['pool size', 'timeout'], parseSearchQuery('pool timeout'))).toBe(true);
    expect(matchesSearchTerms(['pool size'], parseSearchQuery('pool timeout'))).toBe(false);
    expect(matchesSearchTerms(['pool size timeout'], parseSearchQuery('"pool timeout"'))).toBe(false);
  });
});

describe('searchSnippet', () => {
  it('cuts about 40 characters around the first match and maps back to the original text', () => {
    const text = `${'a'.repeat(60)} ＥＲＲＯＲ ${'b'.repeat(60)}`;
    const snippet = searchSnippet(text, parseSearchQuery('error'))!;
    expect(snippet).toContain('ＥＲＲＯＲ');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
    expect(snippet.length).toBeLessThan(100);
    // Half-width kana with voiced marks shrink when normalized; the snippet still comes from the original text.
    expect(searchSnippet(`ﾃﾞｰﾀﾍﾞｰｽ ${'z'.repeat(50)} ﾀｲﾑｱｳﾄ`, parseSearchQuery('タイムアウト'))).toBe(`…${'z'.repeat(39)} ﾀｲﾑｱｳﾄ`);
    expect(searchSnippet('short text', ['text'])).toBe('short text');
    expect(searchSnippet('short text', ['none'])).toBeUndefined();
  });
});

describe('searchMatchRanges', () => {
  it('finds every occurrence in the original text and merges overlaps', () => {
    expect(searchMatchRanges('Pool pool POOL', ['pool'])).toEqual([[0, 4], [5, 9], [10, 14]]);
    expect(searchMatchRanges('connection pool', ['connection', 'on p'])).toEqual([[0, 12]]);
    expect(searchMatchRanges('ﾃﾞｰﾀ ﾀｲﾑｱｳﾄ', parseSearchQuery('タイムアウト'))).toEqual([[5, 11]]);
    expect(searchMatchRanges('text', ['none'])).toEqual([]);
  });
});

describe('searchInvestigations', () => {
  it('searches investigation titles, node fields, objective conditions, references and memos', () => {
    const result = searchInvestigations(
      [
        source('inc-1', { title: 'Checkout 決済タイムアウト' }),
        source('inc-2', {
          nodes: [
            node({ id: 'O1', kind: 'objective', title: 'Goal', doneWhen: 'p99 under 300ms', constraints: ['Keep the 決済 API stable'] }),
            node({ id: 'E1', kind: 'evidence', title: 'Dashboard', references: [{ title: 'Grafana', url: 'https://grafana.example.local/d/checkout' }] }),
          ],
        }),
        source('inc-3', { memos: [{ id: 'M1', text: '決済の再試行を見直す', createdAt: T }] }),
      ],
      '決済',
    );
    expect(result.investigations.map((i) => [i.investigationId, i.hits.map((h) => (h.type === 'investigation' ? 'title' : h.id))])).toEqual([
      ['inc-1', ['title']],
      ['inc-2', ['O1']],
      ['inc-3', ['M1']],
    ]);
    expect(searchInvestigations([source('inc-2', { nodes: [node({ id: 'E1', kind: 'evidence', title: 'x', references: [{ title: 'G', url: 'https://grafana.example.local/d/checkout' }] })] })], 'grafana.example').total).toBe(1);
  });

  it('orders hits by kind, leaves the snippet empty for a title-only match and caps hits per investigation', () => {
    const nodes = [
      node({ id: 'S1', kind: 'symptom', title: 'pool exhausted' }),
      node({ id: 'H1', kind: 'hypothesis', title: 'h', summary: 'the pool is too small' }),
      node({ id: 'C1', kind: 'conclusion', title: 'Resize the pool' }),
      ...['E1', 'E2', 'E3', 'E4'].map((id) => node({ id, kind: 'evidence', title: `pool ${id}` })),
    ];
    const [inv] = searchInvestigations([source('inc-1', { nodes })], 'pool').investigations;
    expect(inv!.hitCount).toBe(7);
    expect(inv!.hits.map((h) => (h.type === 'node' ? h.id : ''))).toEqual(['C1', 'H1', 'E1', 'E2', 'E3']);
    expect(inv!.hits[0]).toMatchObject({ kind: 'conclusion', title: 'Resize the pool', snippet: '' });
    expect(inv!.hits[1]).toMatchObject({ snippet: 'the pool is too small' });
  });

  it('puts archived investigations last, newest first within each group, and applies the limit', () => {
    const match = [node({ id: 'H1', kind: 'hypothesis', title: 'cache' })];
    const sources = [
      source('old', { nodes: match, updatedAt: '2026-01-01T00:00:00.000Z' }),
      source('archived', { nodes: match, status: 'archived', updatedAt: '2026-03-01T00:00:00.000Z' }),
      source('new', { nodes: match, status: 'resolved', updatedAt: '2026-02-01T00:00:00.000Z' }),
      source('miss', { nodes: [node({ id: 'H1', kind: 'hypothesis', title: 'other' })] }),
    ];
    const result = searchInvestigations(sources, 'cache');
    expect(result.total).toBe(3);
    expect(result.investigations.map((i) => i.investigationId)).toEqual(['new', 'old', 'archived']);
    expect(searchInvestigations(sources, 'cache', 1).investigations.map((i) => i.investigationId)).toEqual(['new']);
    expect(searchInvestigations(sources, '   ').investigations).toEqual([]);
  });
});

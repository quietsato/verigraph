import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { EdgeRelation, GraphEdge, GraphNode, HypothesisGraph } from '../../domain/types.ts';
import type { GraphEvent } from '../../domain/events.ts';
import { computeStats } from '../../graph/filter.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { InspectorPanel } from '../InspectorPanel.tsx';
import { groupRelatedEdges, listAttachedEvidence, sortEdgesByNeighbour } from '../../graph/inspectorSelectors.ts';
import { NodeRefProvider } from '../NodeRefContext.tsx';

const TS = '2026-01-01T00:00:00Z';

const NODES: GraphNode[] = [
  { id: 'S1', kind: 'symptom', title: 'API のレイテンシ悪化', severity: 'high', createdAt: TS, updatedAt: TS },
  {
    id: 'H1',
    kind: 'hypothesis',
    title: '接続プールの枯渇',
    status: 'validated',
    summary: 'プールが **枯渇** している',
    detail: '```sql\nSELECT count(*) FROM pg_stat_activity;\n```',
    references: [{ title: 'Runbook', url: 'https://example.com/runbook' }],
    createdAt: TS,
    updatedAt: TS,
  },
  { id: 'H2', kind: 'hypothesis', title: '孤立した仮説', status: 'pending', createdAt: TS, updatedAt: TS },
  { id: 'E1', kind: 'evidence', title: '接続数が上限に張り付き', createdAt: TS, updatedAt: TS },
  {
    id: 'C1',
    kind: 'conclusion',
    title: 'プール上限が原因',
    summary: '**プール上限**の引き上げで解消する',
    createdAt: TS,
    updatedAt: TS,
  },
  {
    id: 'A1',
    kind: 'next_action',
    title: 'プール上限を引き上げる',
    status: 'in_progress',
    summary: '`max_connections` を **200** にする',
    createdAt: TS,
    updatedAt: TS,
  },
  {
    id: 'E2',
    kind: 'evidence',
    title: '引き上げ後の計測',
    stale: { fromNodeIds: ['H1'], reason: 'status_changed', markedAt: TS },
    createdAt: TS,
    updatedAt: TS,
  },
];

const edge = (id: string, source: string, target: string, relation: EdgeRelation): GraphEdge => ({
  id,
  source,
  target,
  relation,
  createdAt: TS,
});

const EDGES: GraphEdge[] = [
  edge('e1', 'S1', 'H1', 'suggests'),
  edge('e2', 'E1', 'H1', 'supports'),
  edge('e3', 'H1', 'C1', 'concludes'),
  edge('e4', 'C1', 'A1', 'proposes'),
  edge('e5', 'E2', 'A1', 'supports'),
];

const graph: HypothesisGraph = {
  nodes: Object.fromEntries(NODES.map((n) => [n.id, n])),
  edges: Object.fromEntries(EDGES.map((e) => [e.id, e])),
  version: 1,
};

function render(selectedId: string | null, extra: Record<string, unknown> = {}, g: HypothesisGraph = graph): string {
  const visibleIds = new Set(Object.keys(g.nodes));
  const panel = createElement(InspectorPanel, {
    graph: g,
    stats: computeStats(g),
    selectedId,
    visibleIds,
    onSelect: () => {},
    tab: 'details',
    onTabChange: () => {},
    stream: null,
    open: true,
    width: 400,
    onResize: () => {},
    onResetWidth: () => {},
    onCollapse: () => {},
    dock: 'right',
    onDockChange: () => {},
    height: 320,
    onResizeHeight: () => {},
    onResetHeight: () => {},
    floatRect: { x: 0, y: 0, width: 400, height: 500 },
    onFloatRectChange: () => {},
    overviewSplitOpen: true,
    onOverviewSplitOpenChange: () => {},
    overviewSplit: 0.36,
    onOverviewSplitChange: () => {},
    onResetOverviewSplit: () => {},
    detailsSplit: 0.4,
    onDetailsSplitChange: () => {},
    onResetDetailsSplit: () => {},
    detailsLayout: 'split',
    onDetailsLayoutChange: () => {},
    detailsTab: 'overview',
    onDetailsTabChange: () => {},
    ...extra,
  });
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'ja',
      children: createElement(NodeRefProvider, { graph: g, visibleIds, jumpTo: () => {}, children: panel }),
    }),
  );
}

/** The Related Nodes section's markup, or `null` when it is not rendered. */
function relatedSection(html: string): string | null {
  const start = html.indexOf('related-nodes-section');
  if (start < 0) return null;
  return html.slice(start, html.indexOf('</details>', start));
}

describe('selected node inspector hierarchy', () => {
  it('shows one half at a time in the tabbed layout', () => {
    const html = render('H1', { detailsLayout: 'tabs', detailsTab: 'verification' });
    expect(html).toContain('>概要</button>');
    expect(html).toContain('>検証</button>');
    expect(html).toMatch(/<header class="inspector-hero"[^>]*hidden=""/);
    expect(html).not.toMatch(/<div class="inspector-body"[^>]*hidden=""/);
  });

  it('orders sections summary → verification detail → evidence → references → related nodes', () => {
    const html = render('H1');
    const positions = [
      'summary-block',
      'detail-section',
      'inspector-evidence-section',
      'inspector-references',
      'related-nodes-section',
    ].map((cls) =>
      html.indexOf(cls),
    );
    for (const pos of positions) expect(pos).toBeGreaterThan(-1);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(html).not.toContain('edge-list');
  });

  it('offers a sort menu for Links, and for References only when a node has more than one', () => {
    const refsOf = (html: string) => html.slice(html.indexOf('inspector-references'), html.indexOf('related-nodes-section'));
    expect(render(null)).toMatch(/cited-links-head.*related-nodes-sort.*引用が多い順/s);
    expect(refsOf(render('H1'))).not.toContain('related-nodes-sort');
    const two: HypothesisGraph = {
      ...graph,
      nodes: {
        ...graph.nodes,
        H1: { ...graph.nodes.H1!, references: [...graph.nodes.H1!.references!, { title: 'Docs', url: 'https://example.com/docs' }] },
      },
    };
    expect(refsOf(render('H1', {}, two))).toMatch(/related-nodes-sort.*書かれた順/s);
  });

  it('groups related nodes by relation and direction as compact chips', () => {
    const html = render('H1');
    expect(html).toContain('<details class="inspector-section related-nodes-section" open="">');
    const section = relatedSection(html)!;
    expect(section).toContain('関連ノード');
    expect(section).toContain('示唆元');
    expect(section).toContain('導いた結論');
    expect(section).toContain('data-node-id="C1"');
    // Attached evidence is shown in full above, so it is not repeated as a chip.
    expect(section).not.toContain('支持元');
    expect(section).not.toContain('data-node-id="E1"');
    expect(section).toContain('related-chip');
  });

  it('puts the summary above the concluded-from and proposed-from chips', () => {
    const conclusion = render('C1');
    expect(conclusion.indexOf('summary-block')).toBeGreaterThan(-1);
    expect(conclusion.indexOf('summary-block')).toBeLessThan(conclusion.indexOf('class="concluded-from"'));
    expect(conclusion).toContain('concluded-from-item');
    const action = render('A1');
    expect(action.indexOf('summary-block')).toBeGreaterThan(-1);
    expect(action.indexOf('summary-block')).toBeLessThan(action.indexOf('class="proposed-from"'));
    expect(action).toContain('proposed-from-item');
  });

  it('shows the empty verification detail note when a node has neither detail nor attached evidence', () => {
    for (const id of ['E1', 'H2']) {
      const html = render(id);
      expect(html).toContain('detail-section');
      expect(html).toContain('検証詳細 (クエリ・ログ・画像等) は未登録です。');
      expect(html).not.toContain('inspector-evidence-section');
    }
  });

  it('shows a node\'s own verification detail right after the hero', () => {
    const html = render('H1');
    const heroEnd = html.indexOf('</header>');
    expect(html.slice(heroEnd)).toMatch(/^<\/header><div class="inspector-body"><section class="inspector-section detail-section"/);
    expect(html).toContain('pg_stat_activity');
  });

  it('omits the related nodes section when there is nothing to show', () => {
    expect(relatedSection(render('H2'))).toBeNull();
    expect(render('H2')).not.toContain('関連ノード');
  });

  it('does not repeat the header-listed concludes edges of a conclusion', () => {
    expect(groupRelatedEdges(graph, graph.nodes.C1!).map((g) => `${g.direction}:${g.relation}`)).toEqual(['out:proposes']);
    const html = render('C1');
    expect(html).toContain('concluded-from');
    const section = relatedSection(html)!;
    expect(section).not.toContain('data-node-id="H1"');
    expect(section).toContain('data-node-id="A1"');
  });

  it('shows execution evidence of a next action in the evidence section instead of related chips', () => {
    expect(groupRelatedEdges(graph, graph.nodes.A1!)).toEqual([]);
    const html = render('A1');
    expect(html).toContain('proposed-from');
    expect(relatedSection(html)).toBeNull();
    const start = html.indexOf('inspector-evidence-section');
    expect(start).toBeGreaterThan(-1);
    expect(html.slice(start)).toContain('引き上げ後の計測');
    expect(html.slice(start)).toContain('data-node-id="E2"');
  });

  it('still lists what a selected evidence node supports as related chips', () => {
    expect(groupRelatedEdges(graph, graph.nodes.E1!).map((g) => `${g.direction}:${g.relation}`)).toEqual(['out:supports']);
    expect(relatedSection(render('E1'))).toContain('data-node-id="H1"');
  });
});

describe('related node order', () => {
  // S1 links H10, H2 and H3 in that order; H2 is the most recently updated.
  const hyp = (id: string, updatedAt: string): GraphNode => ({ id, kind: 'hypothesis', title: id, status: 'pending', createdAt: TS, updatedAt });
  const g: HypothesisGraph = {
    nodes: {
      S1: { id: 'S1', kind: 'symptom', title: 'S1', createdAt: TS, updatedAt: TS },
      H10: hyp('H10', '2026-01-02T00:00:00Z'),
      H2: hyp('H2', '2026-01-05T00:00:00Z'),
      H3: hyp('H3', '2026-01-03T00:00:00Z'),
    },
    edges: Object.fromEntries(
      ['H10', 'H2', 'H3'].map((h) => [`S1-${h}`, edge(`S1-${h}`, 'S1', h, 'suggests')]),
    ),
    memos: {},
    version: 1,
  };
  const order = (sort?: 'id' | 'updated') =>
    groupRelatedEdges(g, g.nodes.S1!, sort).flatMap((group) => group.edges.map((e) => e.target));

  it('lists neighbours in numeric id order by default, not in the order the edges were added', () => {
    expect(order()).toEqual(['H2', 'H3', 'H10']);
  });

  it('lists the most recently updated neighbour first when sorted by update', () => {
    expect(order('updated')).toEqual(['H2', 'H3', 'H10']);
    g.nodes.H10 = hyp('H10', '2026-01-09T00:00:00Z');
    expect(order('updated')).toEqual(['H10', 'H2', 'H3']);
    expect(order('id')).toEqual(['H2', 'H3', 'H10']);
  });
  it('orders the hypotheses a conclusion is drawn from the same way', () => {
    // C9 was concluded from H10 before H3, so the edges hold the opposite of id order.
    const concludes = ['H10', 'H3'].map((h) => edge(`${h}-C9`, h, 'C9', 'concludes'));
    const sources = (sort: 'id' | 'updated') => sortEdgesByNeighbour(g, concludes, 'source', sort).map((e) => e.source);
    g.nodes.H10 = hyp('H10', '2026-01-02T00:00:00Z');
    expect(sources('id')).toEqual(['H3', 'H10']);
    expect(sources('updated')).toEqual(['H3', 'H10']);
    g.nodes.H10 = hyp('H10', '2026-01-09T00:00:00Z');
    expect(sources('updated')).toEqual(['H10', 'H3']);
  });
});

describe('investigation overview', () => {
  it('shows a slim stats strip with the breakdown folded away', () => {
    const html = render(null);
    expect(html).toContain('class="stats-strip"');
    expect(html).toMatch(/<details class="stats-strip-details">/);
    expect(html).not.toContain('summary-stats');
    expect(html).toContain('内訳');
  });

  it('renders the investigation header only when a title is passed', () => {
    expect(render(null)).not.toContain('overview-header');
    const html = render(null, { investigationTitle: 'INC-1 レイテンシ悪化', projectName: 'payments' });
    expect(html).toContain('overview-header');
    expect(html).toContain('INC-1 レイテンシ悪化');
    expect(html).toContain('payments');
  });

  it('leads with conclusions before statistics, review and other takeaways', () => {
    const html = render(null);
    const order = ['key-conclusions', 'stats-strip', 'needs-review', 'key-next-actions', 'key-hypotheses', 'key-symptoms', 'inspector-empty'].map(
      (cls) => html.indexOf(`class="${cls}`),
    );
    for (const pos of order) expect(pos).toBeGreaterThan(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html.slice(order[2], order[3])).toContain('data-node-id="E2"');
    expect(html.slice(order[5], order[6])).toContain('API のレイテンシ悪化');
  });

  it('renders takeaway summaries as compact Markdown', () => {
    const html = render(null);
    expect(html).toContain('<strong>プール上限</strong>');
    expect(html).toContain('<strong>200</strong>');
    expect(html).not.toContain('**');
    expect(html).toContain('md-compact key-conclusion-summary');
    expect(html).toContain('md-compact key-next-action-summary');
  });
});

describe('attached evidence details', () => {
  const nodes: GraphNode[] = [
    { id: 'S1', kind: 'symptom', title: '検索結果の並びが崩れる', createdAt: TS, updatedAt: TS },
    { id: 'H1', kind: 'hypothesis', title: 'created_at の同値で順序が不定', status: 'validated', createdAt: TS, updatedAt: TS },
    {
      id: 'E1',
      kind: 'evidence',
      title: '同一 created_at の行が 4,812 件あり、ORDER BY に tie-breaker がない',
      summary: 'タイブレークがないので **ページ跨ぎで重複** する',
      detail: '```sql\nSELECT created_at, count(*) FROM posts GROUP BY 1 HAVING count(*) > 1;\n```',
      source: 'postgres',
      references: [{ title: 'Query plan', url: 'https://example.com/plan' }],
      createdAt: TS,
      updatedAt: TS,
    },
    { id: 'E2', kind: 'evidence', title: 'インデックスは created_at 単独', createdAt: TS, updatedAt: TS },
    { id: 'E10', kind: 'evidence', title: 'id を加えると重複が消える', createdAt: TS, updatedAt: TS },
  ];
  const edges: GraphEdge[] = [
    edge('e1', 'S1', 'H1', 'suggests'),
    edge('e2', 'E2', 'H1', 'refutes'),
    edge('e3', 'E10', 'H1', 'supports'),
    { ...edge('e4', 'E1', 'H1', 'supports'), label: '本番 DB で確認' },
  ];
  const g: HypothesisGraph = {
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
    edges: Object.fromEntries(edges.map((e) => [e.id, e])),
    version: 1,
  };

  it('orders evidence supports first, then by numeric id', () => {
    expect(listAttachedEvidence(g, g.nodes.H1!).map((i) => `${i.relation}:${i.evidence.id}`)).toEqual([
      'supports:E1',
      'supports:E10',
      'refutes:E2',
    ]);
    expect(listAttachedEvidence(g, g.nodes.S1!)).toEqual([]);
  });

  it('renders the full evidence title, summary, detail and references above references and related nodes', () => {
    const html = render('H1', {}, g);
    // H1 has no detail of its own, and its evidence carries the verification material instead.
    expect(html).not.toContain('class="inspector-section detail-section"');
    const start = html.indexOf('inspector-evidence-section');
    expect(start).toBeGreaterThan(html.indexOf('</header>'));
    expect(start).toBeLessThan(html.indexOf('inspector-references'));
    expect(start).toBeLessThan(html.indexOf('related-nodes-section'));
    const section = html.slice(start, html.indexOf('inspector-references'));
    expect(section).toContain('検証エビデンス (3)');
    expect(section).toContain('同一 created_at の行が 4,812 件あり、ORDER BY に tie-breaker がない');
    expect(section).toContain('<strong>ページ跨ぎで重複</strong>');
    expect(section).toContain('HAVING</span> <span class="tok-keyword">count</span>(*) &gt; <span class="tok-number">1</span>');
    expect(section).toContain('<details class="inspector-evidence-detail-block" open="">');
    expect(section).toContain('https://example.com/plan');
    expect(section).toContain('本番 DB で確認');
    expect(section).toContain('postgres');
    expect(section).toContain('relation-supports');
    expect(section).toContain('relation-refutes');
    expect(section.indexOf('data-node-id="E10"')).toBeLessThan(section.indexOf('data-node-id="E2"'));
  });

  it('does not repeat attached evidence in related nodes', () => {
    const related = relatedSection(render('H1', {}, g))!;
    expect(related).toContain('data-node-id="S1"');
    for (const id of ['E1', 'E2', 'E10']) expect(related).not.toContain(`data-node-id="${id}"`);
  });
});

/** The view options menu item whose visible label is `label`, or undefined when the menu does not offer it. */
function menuItem(html: string, label: string): string | undefined {
  return html.match(/<button[^>]*role="menuitem[a-z]*"[^>]*>.*?<\/button>/g)?.find((item) => item.endsWith(`>${label}</button>`));
}

describe('overview + node details split mode', () => {
  it('shows overview and node details side by side with a resize handle when docked top or bottom', () => {
    for (const dock of ['bottom', 'top'] as const) {
      const html = render('H1', { dock });
      expect(html).toContain('panel-body inspector is-overview-split');
      expect(html).toContain('class="inspector-overview-pane"');
      expect(html).toContain('class="inspector-details-pane"');
      expect(html).toContain('overview-split-handle');
      expect(html).toContain('key-hypothesis status-validated is-selected');
      expect(html).toContain('aria-current="true"');
      expect(html).not.toContain('inspector-empty');
      expect(menuItem(html, '概要')).toMatch(/aria-checked="true" class="panel-dock-item is-active"/);
      expect(menuItem(html, '概要')).not.toContain('disabled=""');
    }
  });

  it('keeps overview full-width when nothing is selected even with split enabled', () => {
    const html = render(null, { dock: 'bottom', overviewSplitOpen: true });
    expect(html).not.toContain('is-overview-split');
    expect(html).toContain('class="inspector-overview-pane"');
    expect(html).not.toContain('class="inspector-details-pane"');
    expect(html).toContain('inspector-empty');
  });

  it('hides the overview pane when overview split is toggled off', () => {
    const html = render('H1', { dock: 'bottom', overviewSplitOpen: false });
    expect(html).not.toContain('is-overview-split');
    expect(html).not.toContain('class="inspector-overview-pane"');
    expect(html).toContain('class="inspector-details-pane"');
    expect(menuItem(html, '概要')).toContain('aria-checked="false"');
  });

  it('falls back to single view on narrow right panels while keeping the toggle state', () => {
    const html = render('H1', { dock: 'right', width: 400, overviewSplitOpen: true });
    expect(html).not.toContain('is-overview-split');
    expect(html).not.toContain('class="inspector-overview-pane"');
    expect(html).toContain('class="inspector-details-pane"');
    expect(menuItem(html, '概要')).toMatch(/aria-checked="true"[^>]*disabled=""/);
  });

  it('activates overview split on widened right and floating panels and gates inner two-column details by details pane width', () => {
    // 900px total with 36% overview leaves ~576px for details (< 760px): overview splits, inner 2-column button disables.
    const medium = render('H1', { dock: 'right', width: 900, overviewSplitOpen: true, overviewSplit: 0.36 });
    expect(medium).toContain('is-overview-split');
    expect(medium).toContain('2 列表示はパネルの幅を広げると使えます');

    // 1400px float panel leaves ~896px for details (>= 760px): both overview split and inner 2-column details are enabled.
    const wide = render('H1', { dock: 'float', floatRect: { x: 0, y: 0, width: 1400, height: 500 }, overviewSplitOpen: true, overviewSplit: 0.36 });
    expect(wide).toContain('is-overview-split');
    expect(wide).not.toContain('2 列表示はパネルの幅を広げると使えます');
  });

  it('highlights selected conclusions, next actions, symptoms and stale rows in the overview pane', () => {
    expect(render('C1', { dock: 'bottom' })).toContain('key-conclusion is-selected');
    expect(render('A1', { dock: 'bottom' })).toContain('key-next-action action-status-in_progress is-selected');
    expect(render('S1', { dock: 'bottom' })).toContain('key-symptom is-selected');
    expect(render('E2', { dock: 'bottom' })).toContain('needs-review-row is-selected');
  });

  it('disables overview split and hides the toggle in compact mobile mode', () => {
    const html = render('H1', { dock: 'bottom', compact: true, overviewSplitOpen: true });
    expect(html).not.toContain('is-overview-split');
    expect(html).not.toContain('panel-overview-split-btn');
    expect(html).not.toContain('class="inspector-overview-pane"');
  });
});

describe('node change history', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
  const added = (seq: number, id: string) =>
    ({ id: `e${seq}`, seq, type: 'node_added', timestamp: at(seq), version: seq, payload: { node: graph.nodes[id] } }) as GraphEvent;
  const stream = (events: GraphEvent[]) => ({ events, received: 0, ignored: 0, version: 1, lastSeq: 1, before: new Map() });

  it('appears folded with the count when the log has the node, and not without a log or events for it', () => {
    const html = render('H1', { stream: stream([added(2, 'H2'), added(1, 'H1')]) });
    expect(html).toMatch(/<details class="[^"]*node-history-section"><summary/);
    expect(html).toMatch(/イベント履歴<\/span><span class="related-nodes-count">1</);
    expect(render('H1')).not.toContain('node-history-section');
    expect(render('H1', { stream: stream([added(2, 'H2')]) })).not.toContain('node-history-section');
  });
  it('lists the events below the details only when switched on with a node selected and a log', () => {
    const events = stream([added(1, 'H1')]);
    const off = render('H1', { stream: events });
    expect(menuItem(off, 'イベント')).toContain('aria-checked="false"');
    expect(off).not.toContain('panel-events-split');
    expect(menuItem(render('H1'), 'イベント')).toBeUndefined();
    const g = globalThis as { window?: unknown };
    g.window = { localStorage: { getItem: () => 'true', setItem: () => {} } };
    try {
      const on = render('H1', { stream: events });
      expect(on).toContain('is-events-split');
      expect(menuItem(on, 'イベント')).toMatch(/aria-checked="true"[^>]*title="下のイベント表示を閉じる"/);
      const docked = render('H1', { stream: events, dock: 'bottom' });
      expect(docked).not.toContain('panel-events-split');
      expect(menuItem(docked, 'イベント')).toMatch(/disabled=""[^>]*title="ノード詳細の下へのイベント表示は/);
      expect(on).toMatch(/class="panel-body panel-body-events panel-events-split"[^>]*>.*event-log-header/);
      const none = render(null, { stream: events });
      expect(menuItem(none, 'イベント')).toBeUndefined();
      expect(none).not.toContain('panel-events-split');
      expect(render('H1', { stream: events, tab: 'events' })).not.toContain('panel-events-split');
    } finally {
      delete g.window;
    }
  });
});

describe('conclusion reasoning in the inspector', () => {
  it('shows grounds before approval, scoped to the conclusion, with the previous text', () => {
    const g = { ...graph, nodes: { ...graph.nodes, C1: { ...graph.nodes.C1!, awaitingHuman: { ask: 'Proceed?', requestedAt: TS } } } };
    const html = render('C1', {
      sinceChanges: new Map([['E1', { kind: 'updated', before: { ...graph.nodes.E1, title: 'old value' }, fields: ['title'] }]]),
      agentScreen: { projectId: 'demo', investigationId: 'checkout' },
    }, g);
    const section = html.split('class="rationale"')[1]!.split('class="concluded-from"')[0]!;
    expect(section).toContain('old value');
    expect(section).toContain('data-node-id="E1"');
    expect(section).not.toContain('data-node-id="E2"');
    expect(section).toContain('herdr');
    expect(section.indexOf('rationale-actions')).toBeLessThan(section.indexOf('Proceed?'));
    expect(render('H1')).not.toContain('class="rationale"');
  });

  it('shows the objective criterion and absent evidence source in the conclusion itself', () => {
    const g: HypothesisGraph = {
      ...graph,
      nodes: { ...graph.nodes, O1: { kind: 'objective', title: '可用性', id: 'O1', doneWhen: '復旧を確認', createdAt: TS, updatedAt: TS } },
      edges: { ...graph.edges, e6: edge('e6', 'O1', 'H1', 'suggests') },
    };
    const grounds = render('C1', {}, g).split('class="rationale"')[1]!.split('class="rationale-actions"')[0]!;
    expect(grounds).toContain('復旧を確認');
    expect(grounds).toContain('出典の記録はありません。');
  });

  it('folds three supporting checks together and retains all their links', () => {
    const g: HypothesisGraph = {
      ...graph,
      nodes: { ...graph.nodes, E3: { kind: 'evidence', id: 'E3', title: '追加計測', createdAt: TS, updatedAt: TS } },
      edges: { ...graph.edges, e6: edge('e6', 'E2', 'H1', 'supports'), e7: edge('e7', 'E3', 'H1', 'supports') },
    };
    const reading = render('C1', {}, g).split('class="rationale-reading"')[1]!.split('class="rationale-records"')[0]!;
    expect(reading).toContain('<details class="rationale-many">');
    expect(reading.match(/data-node-id="E[123]"/g)).toHaveLength(3);
  });

  it('leads with the counterexample and names the hypothesis before opening details', () => {
    const g: HypothesisGraph = {
      ...graph,
      nodes: { ...graph.nodes, C1: { ...graph.nodes.C1!, kind: 'conclusion', detail: '## 判断基準\n記録\n\n**見直し条件**\n\n説明' } },
      edges: { ...graph.edges, e6: edge('e6', 'E2', 'H1', 'refutes') },
    };
    const section = render('C1', {}, g).split('class="rationale"')[1]!;
    const reading = section.split('class="rationale-reading"')[1]!.split('class="rationale-records"')[0]!;
    expect(reading).toMatch(/data-node-id="H1".*?is-refutes.*?data-node-id="E2".*?is-supports.*?data-node-id="E1"/s);
    expect(reading).not.toContain('rationale-many');
    const first = section.split('class="rationale-ground"')[1]!;
    expect(first).toContain('data-node-id="E2"');
    expect(first).toMatch(/relation-refutes">反証.*?data-node-id="H1".*?node-ref-title">接続プールの枯渇/);
    expect(section).toContain('判断基準 · 見直し条件');
    expect(section).not.toContain('pg_stat_activity');
  });

  it('links withdrawn evidence to the affected hypotheses without counting it as live', () => {
    const g: HypothesisGraph = {
      ...graph,
      nodes: { ...graph.nodes, E1: { ...graph.nodes.E1!, kind: 'evidence', retracted: true, retractedReason: '重複計測' } },
      edges: { ...graph.edges, e6: edge('e6', 'E1', 'H2', 'refutes'), e7: edge('e7', 'H2', 'C1', 'concludes') },
    };
    const section = render('C1', {}, g).split('class="rationale"')[1]!.split('class="rationale-actions"')[0]!;
    const ground = section.split('class="rationale-ground"')[1]!;
    expect(ground).toContain('重複計測');
    expect(ground).toMatch(/取り下げ済み.*?relation-withdrawn">支持.*?data-node-id="H1".*?接続プールの枯渇/);
    expect(ground).toMatch(/取り下げ済み.*?relation-withdrawn">反証.*?data-node-id="H2".*?孤立した仮説/);
    expect(ground).not.toMatch(/relation-supports|relation-refutes/);
    expect(section.split('</summary>')[0]).not.toContain('反証');
  });

  it('keeps settled answers and send-backs with their evidence in past requests', () => {
    const question = { nodeId: 'C1', turn: 'agent', question: true, ask: 'Which pool?', requestedAt: TS, endedAt: TS,
      answers: [{ answeredAt: TS, nodeIds: ['E1'], summary: 'Orders connection pool.' }] };
    for (const state of ['settled', 'sentBack']) {
      const html = render('C1', { requests: [{ ...question, [state]: true }] });
      expect(html).toContain('Orders connection pool.');
      expect(html).toContain(state === 'sentBack' ? '回答を差し戻し' : '回答を決着');
      expect(html.split('Orders connection pool.')[1]).toContain('data-node-id="E1"');
    }
  });
});

it('links the proposing conclusion before asking for approval on an action', () => {
  const g = { ...graph, nodes: { ...graph.nodes, A1: { ...graph.nodes.A1!, awaitingHuman: { ask: 'Proceed?', requestedAt: TS } } } };
  const html = render('A1', {}, g);
  expect(html.match(/class="proposed-from"/g)).toHaveLength(1);
  // The overview and the pill tooltip also carry the question. Check the actual answer form.
  expect(html.indexOf('class="proposed-from"')).toBeLessThan(html.indexOf('awaiting-ask-text'));
});

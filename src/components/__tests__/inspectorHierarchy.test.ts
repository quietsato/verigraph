import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { EdgeRelation, GraphEdge, GraphNode, HypothesisGraph } from '../../domain/types';
import { computeStats } from '../../graph/filter';
import { I18nProvider } from '../../i18n/I18nContext';
import { InspectorPanel, groupRelatedEdges } from '../InspectorPanel';
import { NodeRefProvider } from '../NodeRefContext';

const TS = '2026-01-01T00:00:00Z';

const NODES: GraphNode[] = [
  { id: 'S1', kind: 'symptom', title: 'API のレイテンシ悪化', severity: 'high', createdAt: TS, updatedAt: TS },
  {
    id: 'H1',
    kind: 'hypothesis',
    title: '接続プールの枯渇',
    status: 'validated',
    confidence: 80,
    summary: 'プールが **枯渇** している',
    detail: '```sql\nSELECT count(*) FROM pg_stat_activity;\n```',
    references: [{ title: 'Runbook', url: 'https://example.com/runbook' }],
    createdAt: TS,
    updatedAt: TS,
  },
  { id: 'H2', kind: 'hypothesis', title: '孤立した仮説', status: 'pending', confidence: 10, createdAt: TS, updatedAt: TS },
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

function render(selectedId: string | null, extra: Record<string, unknown> = {}): string {
  const visibleIds = new Set(Object.keys(graph.nodes));
  const panel = createElement(InspectorPanel, {
    graph,
    stats: computeStats(graph),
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
    ...extra,
  });
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'ja',
      children: createElement(NodeRefProvider, { graph, visibleIds, jumpTo: () => {}, children: panel }),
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
  it('orders sections summary → verification detail → references → related nodes', () => {
    const html = render('H1');
    const positions = ['summary-block', 'detail-section', 'inspector-references', 'related-nodes-section'].map((cls) =>
      html.indexOf(cls),
    );
    for (const pos of positions) expect(pos).toBeGreaterThan(-1);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(html).not.toContain('edge-list');
  });

  it('groups related nodes by relation and direction as compact chips', () => {
    const html = render('H1');
    expect(html).toContain('<details class="inspector-section related-nodes-section" open="">');
    const section = relatedSection(html)!;
    expect(section).toContain('関連ノード');
    expect(section).toContain('支持元');
    expect(section).toContain('示唆元');
    expect(section).toContain('導いた結論');
    expect(section).toContain('data-node-id="E1"');
    expect(section).toContain('data-node-id="C1"');
    expect(section).toContain('related-chip');
  });

  it('omits verification detail when the node has none', () => {
    expect(render('E1')).not.toContain('detail-section');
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

  it('does not repeat the header-listed proposes edges of a next action but keeps execution evidence', () => {
    expect(groupRelatedEdges(graph, graph.nodes.A1!).map((g) => `${g.direction}:${g.relation}`)).toEqual(['in:supports']);
    const html = render('A1');
    expect(html).toContain('proposed-from');
    const section = relatedSection(html)!;
    expect(section).not.toContain('data-node-id="C1"');
    expect(section).toContain('data-node-id="E2"');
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

  it('surfaces stale nodes, takeaways, hypotheses and symptoms in order', () => {
    const html = render(null);
    const order = ['stats-strip', 'needs-review', 'key-conclusions', 'key-next-actions', 'key-hypotheses', 'key-symptoms', 'inspector-empty'].map(
      (cls) => html.indexOf(`class="${cls}`),
    );
    for (const pos of order) expect(pos).toBeGreaterThan(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html.slice(order[1], order[2])).toContain('data-node-id="E2"');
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

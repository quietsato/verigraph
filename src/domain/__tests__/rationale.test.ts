import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../../data/sampleGraph.ts';
import { conclusionRationale, rationaleChat, rationaleMarkdown } from '../rationale.ts';
import type { GraphEdge, HypothesisGraph } from '../types.ts';

const at = '2026-12-09T00:00:00.000Z';
const base = { createdAt: at, updatedAt: at };
const context = { projectId: 'demo', investigationId: 'decision' };

function decision(): HypothesisGraph {
  const edges: GraphEdge[] = [];
  function add(source: string, relation: GraphEdge['relation'], target: string, label?: string) {
    edges.push({ id: [source, relation, target].join('-'), source, relation, target, label, createdAt: at });
  }
  add('O1', 'suggests', 'H1');
  add('H1', 'derives', 'H2');
  add('H1', 'derives', 'H3');
  add('H2', 'concludes', 'C1', 'tentative');
  add('H2', 'derives', 'H4');
  add('H3', 'derives', 'H4');
  add('E1', 'supports', 'H2');
  add('E1', 'refutes', 'H4', 'sample too small');
  add('E2', 'refutes', 'H2');
  add('E1', 'refutes', 'H3');
  return {
    version: 23,
    nodes: {
      O1: { ...base, id: 'O1', kind: 'objective', title: 'Reduce review time', constraints: ['No extra costs'] },
      H1: { ...base, id: 'H1', kind: 'hypothesis', title: 'Images help', status: 'pending' },
      H2: { ...base, id: 'H2', kind: 'hypothesis', title: 'Adding a chart', status: 'inconclusive' },
      H3: { ...base, id: 'H3', kind: 'hypothesis', title: 'Unrelated sibling', status: 'invalidated' },
      H4: { ...base, id: 'H4', kind: 'hypothesis', title: 'Too few details', status: 'invalidated', risk: true },
      E1: {
        ...base, id: 'E1', kind: 'evidence', title: 'Measured sample', source: 'Trial results',
        detail: 'Large log', references: [{ title: 'Source', url: 'https://example.org/report' }],
      },
      E2: { ...base, id: 'E2', kind: 'evidence', title: 'Pilot', retracted: true, retractedReason: 'Outdated data' },
      C1: {
        ...base, id: 'C1', kind: 'conclusion', title: 'Try a chart', summary: 'A short pilot',
        detail: '# Alternatives\nUse plain text. ![test](/api/assets/1.png)',
        stale: { fromNodeIds: ['E2'], reason: 'node_updated', markedAt: at },
        awaitingAgent: { ask: 'Private request', requestedAt: at, draft: true },
      },
    },
    edges: Object.fromEntries(edges.map((e) => [e.id, e])),
  };
}

describe('conclusionRationale', () => {
  it('includes only connected roots, direct hypotheses and their parents or children; shared evidence is unique', () => {
    const r = conclusionRationale(decision(), 'C1')!;
    expect(r.direct.map((n) => n.id)).toEqual(['H2']);
    expect(r.hypotheses.map((n) => n.id)).toEqual(['H2', 'H1', 'H4']);
    expect(r.objectives.map((n) => n.id)).toEqual(['O1']);
    expect(r.evidence.map((n) => n.id)).toEqual(['E1', 'E2']);
    expect(r.nodes).toHaveLength(7);
    expect(r.edges).toHaveLength(7);
    expect(r.edges.some((e) => e.source === 'H3' || e.target === 'H3')).toBe(false);
    expect(r.edges.find((e) => e.source === 'E1' && e.target === 'H4')?.label).toBe('sample too small');
  });

  it('keeps multiple causes, symptoms and refutations but excludes proposed actions', () => {
    const r = conclusionRationale(sampleGraph, 'C1')!;
    expect(r.direct.map((n) => n.id)).toEqual(['H1', 'H5']);
    expect(r.symptoms.map((n) => n.id)).toEqual(['S1', 'S2', 'S3']);
    expect(r.edges.some((e) => e.relation === 'refutes' && e.source === 'E4')).toBe(true);
    expect(r.nodes.some((n) => n.kind === 'next_action')).toBe(false);
    expect(conclusionRationale(sampleGraph, 'H1')).toBeUndefined();
    expect(conclusionRationale(sampleGraph, 'missing')).toBeUndefined();
  });

  it('does not assume an orphan conclusion has grounds even when the investigation has evidence', () => {
    const r = conclusionRationale({ ...decision(), edges: {} }, 'C1')!;
    expect(r.nodes).toEqual([r.conclusion]);
    expect(rationaleMarkdown(r, 'ja')).toContain('結論に結びついた仮説はありません。');
  });

  it('preserves recorded reasoning, scope, limitations, references and conflicting edges without private drafts or raw logs', () => {
    const g = decision();
    const md = rationaleMarkdown(conclusionRationale(g, 'C1')!, 'en', context);
    expect(md).toContain('demo/decision/C1');
    expect(md).toContain('v23');
    expect(md).toContain('No extra costs');
    expect(md).toContain('### Alternatives');
    expect(md).toContain('E1 → H2 · supports');
    expect(md).toContain('E1 → H4 · refutes — sample too small');
    expect(md).toContain('H2 → C1 · concludes — tentative');
    expect(md).toContain('Inconclusive');
    expect(md).toContain('RISK · Invalidated');
    expect(md).toContain('Outdated');
    expect(md).toContain('E2 → H2 · Retracted');
    expect(md).toContain('Outdated data');
    expect(md).toContain('https://example.org/report');
    expect(md.match(/Measured sample/g)).toHaveLength(1);
    expect(md).not.toMatch(/Private request|Large log|api\/assets|Unrelated sibling|E2 → H2 · refutes/);
    g.edges = Object.fromEntries(Object.entries(g.edges).reverse());
    expect(rationaleMarkdown(conclusionRationale(g, 'C1')!, 'en', context)).toBe(md);
  });

  it('flags absent sources and explanations without inferring them from a title or an edge', () => {
    const r = conclusionRationale(decision(), 'C1')!;
    const e = r.evidence[0]!;
    e.source = ' ';
    e.references = [];
    r.conclusion.summary = undefined;
    r.conclusion.detail = ' ';
    expect(rationaleMarkdown(r, 'ja')).toContain('選定理由の記録はありません。');
    expect(rationaleMarkdown(r, 'ja').match(/出典の記録はありません/g)).toHaveLength(2);
    e.references = [{ title: 'Study', url: 'https://example.org/report' }];
    expect(rationaleMarkdown(r, 'en').match(/No source is recorded/g)).toHaveLength(1);
  });

  it('keeps both targets of a withdrawn check without treating either link as active', () => {
    const r = conclusionRationale(decision(), 'C1')!;
    const evidence = r.evidence.find(n => n.id === 'E1')!;
    evidence.retracted = true;
    const md = rationaleMarkdown(r, 'ja');
    expect(md).toContain('E1 → H2 · 取り下げ済み（支持）');
    expect(md).toContain('E1 → H4 · 取り下げ済み（反証） — sample too small');
    expect(md).not.toMatch(/E1 → H3|E1 → H[24] · (支持|反証)/);
    expect(md).toContain('理由は書かれていません');
    expect(rationaleMarkdown(r, 'en')).toContain('E1 → H4 · Retracted (refutation)');
  });

  it('preserves a negative conclusion when the visual color cue is absent', () => {
    const r = conclusionRationale(decision(), 'C1')!;
    r.conclusion.polarity = 'negative';
    expect(rationaleChat(r, 'ja')).toContain('【否定的な結論】');
    expect(rationaleMarkdown(r, 'en')).toContain('[Negative conclusion]');
  });

  it('keeps the chat reference compact and flags outdated premises and withdrawals', () => {
    const r = conclusionRationale(decision(), 'C1')!;
    const chat = rationaleChat(r, 'ja', context);
    expect(chat).toContain('demo/decision/C1');
    expect(chat).toContain('H2');
    expect(chat).toContain('証拠 · E1');
    expect(chat).toContain('反証 · E1');
    expect(chat).not.toMatch(/反証 · .*E2/);
    expect(chat).toContain('要再確認 · C1');
    expect(chat).toContain('取り下げ済み · E2');
    expect(chat).not.toMatch(/Private request|Large log|Alternatives|Unrelated sibling|example.org/);
  });
});

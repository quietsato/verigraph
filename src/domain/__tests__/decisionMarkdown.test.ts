import { describe, expect, it } from 'vitest';
import { comparisonChanges, decisionFields } from '../decision.ts';
import { decisionMarkdown, exportGraphDeltaToMarkdown, exportGraphToMarkdown } from '../exportMarkdown.ts';
import type { DecisionComparison, DecisionNode, DecisionOption, HypothesisGraph } from '../types.ts';

const at = '2026-12-12T01:00:00Z';
const later = '2026-12-12T03:00:00Z';
const document: DecisionOption = {
  id: 'a', title: 'Document', status: 'recommended', reason: 'Room for prose',
  assessments: [{ criterion: 'Width', text: 'Full', basis: ['C1'] }],
};
const split: DecisionOption = {
  id: 'b', title: 'Split | tabs', status: 'considering', reason: 'Needs more data', revisit: 'Run a second trial',
  assessments: [{ criterion: 'Errors', text: 'No estimate', basis: ['C1', 'C2'] }],
};
const comparison: DecisionComparison = {
  phase: 'review', question: 'Which view?', criteria: ['Width', 'Errors'], options: [document, split],
};
const review: DecisionNode = {
  id: 'D1', kind: 'decision', createdAt: at, updatedAt: at, createdBy: { sessionId: 'writer' },
  title: 'Compare', summary: 'Keep notes visible', basisVersion: 3, priority: 'Reading', comparison,
  basis: [{ id: 'C1', title: 'Wide screens', updatedAt: at }, { id: 'C2', title: 'Small sample', updatedAt: at }],
};
const decision: DecisionNode = {
  ...review, id: 'D2', replaces: 'D1', title: 'Use split view', priority: 'Verification', tradeoff: 'Less space',
  decider: 'ai', delegation: 'Policy 2', decidedAt: at, createdAt: later, updatedAt: later, basisVersion: 6,
  comparison: {
    ...comparison, phase: 'decided', options: [
      { ...split, status: 'selected', reason: 'Fewer errors', assessments: [{ criterion: 'Errors', text: 'Lower', basis: ['C2'] }] },
      { ...document, status: 'deferred', reason: 'Check again' },
    ],
  },
};

function graph(): HypothesisGraph {
  return { version: 9, edges: {}, nodes: {
    D1: review, D2: decision,
    C1: { id: 'C1', kind: 'conclusion', createdAt: at, updatedAt: at, title: 'Wide screens' },
    C2: { id: 'C2', kind: 'conclusion', createdAt: at, updatedAt: later, title: 'New finding', summary: 'Updated trial' },
  } };
}

describe('comparison exports', () => {
  it('distinguishes the recorded option overview from the rationale, including in revisions', () => {
    const option = { ...document, summary: 'Single column', references: [{ title: 'Design', url: 'https://example.org/design' }], previewUrl: 'https://example.org/view' };
    const next = { ...review, id: 'D3', replaces: 'D1', comparison: { ...comparison, options: [option, split] } };
    const md = decisionMarkdown(next, 'en');
    expect(md).toContain('https://example.org/design');
    expect(md).toContain('| Summary | Single column |  |');
    expect(md).toContain('| Preview | https://example.org/view |  |');
    expect(md).toContain('| Reason | Room for prose | Needs more data |');
    expect(comparisonChanges(next, review, 'en').join(' ')).toContain('Single column');
    expect(decisionMarkdown(review, 'en')).not.toContain('| Summary |');
  });

  it('does not imply any decision, delegation or tradeoff for a recommendation', () => {
    const md = decisionMarkdown(review, 'en');
    expect(md).toContain('In review · no decision yet');
    expect(md).toContain('Recorded by** · writer');
    expect(md).not.toMatch(/Decided by|Decided at|Unknown|Tradeoff|Delegation|Selected/);
    expect(md).toContain('Which view?');
    expect(md).toContain('Split \\| tabs');
    expect(md).toContain('| Width | Full [C1] | Not recorded |');
    expect(md).toContain('| Errors | Not recorded | No estimate [C1, C2] |');
    expect(md).toContain('Run a second trial');
    const legacy = { ...review, comparison: { ...comparison, caveat: 'One participant' } };
    expect(decisionMarkdown(legacy, 'en')).toBe(md);
    expect(decisionMarkdown(review, 'ja')).toContain('| 扱い | 推奨 | 検討中 |');
    expect(decisionFields(review, 'ja').flat()).not.toContain('決定者');
  });

  it('links changed assessments by stable option id and criterion, independent of row and column order', () => {
    const changes = comparisonChanges(decision, review, 'en');
    expect(changes).toContain('b · Split | tabs · Errors · No estimate [C1, C2] → Lower [C2]');
    expect(changes).toContain('a · Document · Recommended → Deferred');
    expect(changes).not.toContainEqual(expect.stringContaining('Width'));
    const reorder: DecisionNode = { ...review, id: 'D3', replaces: 'D1', comparison: {
      ...comparison, criteria: ['Errors', 'Width'], options: [
        { ...split, assessments: [{ criterion: 'Errors', text: 'No estimate', basis: ['C2', 'C1'] }] }, document,
      ],
    } };
    expect(comparisonChanges(reorder, review, 'ja')).toEqual([]);
    expect(comparisonChanges({ ...decision, replaces: undefined }, review, 'ja')).toEqual([]);
    expect(comparisonChanges(decision, { ...review, id: 'D9' }, 'en')).toEqual([]);
    expect(comparisonChanges(decision, undefined, 'en')).toEqual([]);
  });

  it('puts the adopted option first with its own assessments without rewriting the source', () => {
    const reversed = { ...decision, comparison: { ...decision.comparison!, options: [...decision.comparison!.options].reverse() } };
    expect(decisionMarkdown(reversed, 'ja')).toBe(decisionMarkdown(decision, 'ja'));
    expect(reversed.comparison.options[0]!.status).toBe('deferred');
  });

  it('indexes altered fields without repeating assessments when both tables are shared', () => {
    const md = decisionMarkdown(decision, 'en', true, { graph: graph(), includesPriorTable: true });
    expect(md).toContain('a · Document · Recommended → Deferred');
    expect(md).toContain('b · Split | tabs · Errors');
    expect(md).not.toContain('No estimate [C1, C2] → Lower [C2]');
    expect(md.match(/Lower \[C2\]/g)).toHaveLength(1);
  });

  it('reports added and removed options separately from another assessment or change of source', () => {
    const next: DecisionNode = { ...review, id: 'D2', replaces: 'D1', comparison: { ...comparison, criteria: [...comparison.criteria, 'Time'], options: [
      { ...document, assessments: [{ criterion: 'Width', text: 'Full', basis: ['C2'] }] },
      { ...split, id: 'c', title: 'New alternative' },
    ] } };
    const changes = comparisonChanges(next, review, 'ja');
    expect(changes).toContain('比較基準を追加 · Time');
    expect(changes).toContain('a · Document · Width · Full [C1] → Full [C2]');
    expect(changes).toContain('追加 · c · New alternative · 検討中');
    expect(changes).toContain('比較から除外 · b · Split | tabs · 検討中');
  });

  it('preserves the recorded scope and separates changed inputs from assessment changes', () => {
    const md = decisionMarkdown(decision, 'ja', true, { ref: 'project/investigation/D2', graph: graph() });
    expect(md).toContain('判断日時にさかのぼって復元していません');
    expect(md).toContain('優先条件の変更 · Reading → Verification');
    expect(md).toContain('比較の変更 · D1 → D2');
    expect(md).toContain('委譲の範囲** · Policy 2');
    expect(md).toContain('受け入れた欠点** · Less space');
    const [recorded, current] = md.split('## 変化した前提と参照する案 · v9');
    expect(recorded).toContain('## 記録時の前提 · v6');
    expect(recorded).toContain('C2 · Small sample');
    expect(recorded).not.toContain('New finding');
    expect(current).toContain('C2 · New finding — Updated trial');
    expect(current).toContain('b · Split | tabs · Errors');
    expect(current).not.toContain('Document');
  });

  it('shows only assessments linked to changed evidence when the conclusion itself did not change', () => {
    const now = graph();
    now.nodes.C2 = { ...review.basis[1]!, kind: 'conclusion', createdAt: at };
    const md = decisionMarkdown(review, 'en', true, { graph: now, changed: new Set(['C2']) });
    const current = md.split('Changed inputs and referencing options · v9')[1];
    expect(current).toContain('C2 · Basis changed');
    expect(current).toContain('b · Split | tabs · Errors');
    expect(current).not.toContain('Document');
  });

  it('includes the comparison and revision in both graph and delta exports without parsing legacy prose', () => {
    const now = graph();
    const before = graph();
    delete before.nodes.D2;
    before.version = 6;
    for (const result of [exportGraphToMarkdown(now), exportGraphDeltaToMarkdown(before, now)]) {
      expect(result.markdown).toContain('Comparison changes · D1 → D2');
      expect(result.markdown).toContain('No estimate [C1, C2] → Lower [C2]');
      expect(result.markdown).toContain('| Status | Selected | Deferred |');
    }
    const legacy = decisionMarkdown({ ...decision, comparison: undefined, alternatives: 'one | two' }, 'en');
    expect(legacy).toContain('one | two');
    expect(legacy).not.toContain('| Status |');
  });
});

import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../../data/sampleGraph';
import type { EdgeAddedEvent } from '../../domain/events';
import { isNegativeConclusion, type ConclusionNode, type HypothesisGraph, type HypothesisNode } from '../../domain/types';
import { MESSAGES } from '../../i18n/messages';
import { summarizeEvent } from '../eventSummary';
import { listConclusions } from '../InspectorPanel';
import {
  CANVAS_PALETTE,
  KIND_META,
  RELATION_META,
  formatCanvasEdgeLabel,
  isInconclusiveConclusionEdge,
  isInconclusiveOutgoingEdge,
  isNegativeConclusionEdge,
  isRuledOutConclusionEdge,
  minimapColor,
  nodeIcon,
  nodeSource,
} from '../presentation';

const TS = '2026-11-30T09:29:00.000Z';
const conclusion = (id: string): ConclusionNode => ({ id, kind: 'conclusion', title: id, createdAt: TS, updatedAt: TS });

describe('conclusions in the UI', () => {
  it('lists conclusions in numeric id order for the overview', () => {
    const graph: HypothesisGraph = {
      ...sampleGraph,
      nodes: { ...sampleGraph.nodes, C10: conclusion('C10'), C2: conclusion('C2') },
    };
    expect(listConclusions(graph).map((n) => n.id)).toEqual(['C1', 'C2', 'C10']);
    expect(listConclusions({ nodes: {}, edges: {}, version: 0 })).toEqual([]);
  });

  it('paints conclusions emerald on the minimap and the concludes edge as a solid emerald arrow', () => {
    const c1 = sampleGraph.nodes.C1!;
    expect(minimapColor(c1, 'dark')).toBe('#34d399');
    expect(minimapColor(c1, 'light')).toBe('#059669');
    expect(CANVAS_PALETTE.dark.relation.concludes).toBe('#34d399');
    expect(CANVAS_PALETTE.light.relation.concludes).toBe('#059669');
    expect(RELATION_META.concludes).toEqual({ color: '#34d399', dashed: false });
    expect(KIND_META.conclusion.icon).toBeDefined();
    expect(nodeSource(c1)).toBeUndefined();
  });

  it('paints negative conclusions rose and keeps omitted or positive polarity emerald', () => {
    const negative: ConclusionNode = { ...conclusion('C2'), polarity: 'negative' };
    const positive: ConclusionNode = { ...conclusion('C3'), polarity: 'positive' };
    const plain = conclusion('C4');

    expect(isNegativeConclusion(negative)).toBe(true);
    expect(isNegativeConclusion(positive)).toBe(false);
    expect(isNegativeConclusion(plain)).toBe(false);

    expect(CANVAS_PALETTE.dark.negativeConclusion).toBe('#fb7185');
    expect(CANVAS_PALETTE.light.negativeConclusion).toBe('#e11d48');
    expect(CANVAS_PALETTE.dark.minimap.negativeConclusion).toBe('#fb7185');
    expect(CANVAS_PALETTE.light.minimap.negativeConclusion).toBe('#e11d48');
    expect(minimapColor(negative, 'dark')).toBe('#fb7185');
    expect(minimapColor(negative, 'light')).toBe('#e11d48');
    expect(minimapColor(positive, 'dark')).toBe('#34d399');
    expect(minimapColor(plain, 'light')).toBe('#059669');

    expect(nodeIcon(negative)).not.toBe(KIND_META.conclusion.icon);
    expect(nodeIcon(positive)).toBe(KIND_META.conclusion.icon);
    expect(nodeIcon(plain)).toBe(KIND_META.conclusion.icon);
    expect(nodeIcon(sampleGraph.nodes.H1!)).toBe(KIND_META.hypothesis.icon);

    const concludes = { relation: 'concludes' as const, target: 'C2' };
    expect(isNegativeConclusionEdge(concludes, negative)).toBe(true);
    expect(isNegativeConclusionEdge(concludes, positive)).toBe(false);
    expect(isNegativeConclusionEdge(concludes, plain)).toBe(false);
    expect(isNegativeConclusionEdge(concludes, undefined)).toBe(false);
    expect(isNegativeConclusionEdge({ relation: 'proposes', target: 'C2' }, negative)).toBe(false);
  });

  it('summarizes a concludes edge in both locales', () => {
    const event: EdgeAddedEvent = {
      id: 'evt-1',
      seq: 1,
      version: 1,
      type: 'edge_added',
      timestamp: TS,
      payload: { edge: { id: 'H5-concludes-C1', source: 'H5', target: 'C1', relation: 'concludes', createdAt: TS } },
    };
    expect(summarizeEvent(event, MESSAGES.ja)).toEqual({ text: 'H5 —結論づけ→ C1', nodeId: 'C1' });
    expect(summarizeEvent(event, MESSAGES.en).text).toBe('H5 —concludes→ C1');
  });

  it('recognizes a concludes edge from an invalidated hypothesis as ruled-out confirmation', () => {
    const hyp = (status: HypothesisNode['status']): HypothesisNode => ({
      id: 'H1',
      kind: 'hypothesis',
      title: 'Cache key collision risk',
      status,
      confidence: 0,
      createdAt: TS,
      updatedAt: TS,
    });
    const edge = { relation: 'concludes' as const, source: 'H1' };
    expect(isRuledOutConclusionEdge(edge, hyp('invalidated'))).toBe(true);
    expect(isRuledOutConclusionEdge(edge, hyp('validated'))).toBe(false);
    expect(isRuledOutConclusionEdge(edge, hyp('investigating'))).toBe(false);
    expect(isRuledOutConclusionEdge(edge, hyp('pending'))).toBe(false);
    expect(isRuledOutConclusionEdge(edge, hyp('inconclusive'))).toBe(false);
    expect(isRuledOutConclusionEdge({ relation: 'derives', source: 'H1' }, hyp('invalidated'))).toBe(false);
    expect(isRuledOutConclusionEdge(edge, undefined)).toBe(false);

    // Canvas edge label: explicit ruled-out confirmation with and without custom label
    expect(formatCanvasEdgeLabel(edge, hyp('invalidated'), MESSAGES.ja)).toBe('棄却により結論');
    expect(formatCanvasEdgeLabel({ ...edge, label: '漏洩リスクなし' }, hyp('invalidated'), MESSAGES.ja)).toBe('棄却確認 · 漏洩リスクなし');
    expect(formatCanvasEdgeLabel(edge, hyp('invalidated'), MESSAGES.en)).toBe('ruled out → concludes');
    expect(formatCanvasEdgeLabel({ ...edge, label: 'no leak risk' }, hyp('invalidated'), MESSAGES.en)).toBe('ruled out · no leak risk');
    // Validated hypothesis keeps normal label behavior
    expect(formatCanvasEdgeLabel(edge, hyp('validated'), MESSAGES.ja)).toBe('結論づけ');
    expect(formatCanvasEdgeLabel({ ...edge, label: '根本原因' }, hyp('validated'), MESSAGES.ja)).toBe('根本原因');
  });

  it('paints outgoing concludes and derives edges from an inconclusive hypothesis violet with explicit conclusion labels', () => {
    const hyp = (status: HypothesisNode['status']): HypothesisNode => ({
      id: 'H3',
      kind: 'hypothesis',
      title: 'Upstream gateway slowdown',
      status,
      confidence: 40,
      createdAt: TS,
      updatedAt: TS,
    });
    const concludesEdge = { relation: 'concludes' as const, source: 'H3' };
    const derivesEdge = { relation: 'derives' as const, source: 'H3' };

    expect(isInconclusiveOutgoingEdge(concludesEdge, hyp('inconclusive'))).toBe(true);
    expect(isInconclusiveOutgoingEdge(derivesEdge, hyp('inconclusive'))).toBe(true);
    expect(isInconclusiveOutgoingEdge(concludesEdge, hyp('validated'))).toBe(false);
    expect(isInconclusiveOutgoingEdge(concludesEdge, hyp('invalidated'))).toBe(false);
    expect(isInconclusiveOutgoingEdge({ relation: 'suggests', source: 'H3' }, hyp('inconclusive'))).toBe(false);

    expect(isInconclusiveConclusionEdge(concludesEdge, hyp('inconclusive'))).toBe(true);
    expect(isInconclusiveConclusionEdge(derivesEdge, hyp('inconclusive'))).toBe(false);

    expect(CANVAS_PALETTE.dark.inconclusiveEdge).toBe('#a78bfa');
    expect(CANVAS_PALETTE.light.inconclusiveEdge).toBe('#7c3aed');

    expect(formatCanvasEdgeLabel(concludesEdge, hyp('inconclusive'), MESSAGES.ja)).toBe('保留のまま結論');
    expect(formatCanvasEdgeLabel({ ...concludesEdge, label: '要経過観察' }, hyp('inconclusive'), MESSAGES.ja)).toBe(
      '判断保留 · 要経過観察',
    );
    expect(formatCanvasEdgeLabel(concludesEdge, hyp('inconclusive'), MESSAGES.en)).toBe('inconclusive → concludes');
    expect(formatCanvasEdgeLabel({ ...concludesEdge, label: 'monitor' }, hyp('inconclusive'), MESSAGES.en)).toBe(
      'inconclusive · monitor',
    );
    // Derives from inconclusive keeps its own label (painted violet via isInconclusiveOutgoingEdge)
    expect(formatCanvasEdgeLabel({ ...derivesEdge, label: '増幅要因のみ' }, hyp('inconclusive'), MESSAGES.ja)).toBe('増幅要因のみ');
  });
});

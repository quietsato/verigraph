import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../../data/sampleGraph';
import type { EdgeAddedEvent } from '../../domain/events';
import type { ConclusionNode, HypothesisGraph } from '../../domain/types';
import { MESSAGES } from '../../i18n/messages';
import { summarizeEvent } from '../eventSummary';
import { listConclusions } from '../InspectorPanel';
import { CANVAS_PALETTE, KIND_META, RELATION_META, minimapColor, nodeSource } from '../presentation';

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
});

import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../../data/sampleGraph.ts';
import type { EdgeAddedEvent } from '../../domain/events.ts';
import {
  isFinishedNextAction,
  isObsoleteNextAction,
  nextActionStatus,
  type HypothesisGraph,
  type HypothesisNode,
  type NextActionNode,
} from '../../domain/types.ts';
import { MESSAGES } from '../../i18n/messages.ts';
import { summarizeEvent } from '../eventSummary.ts';
import { listNextActions } from '../../graph/inspectorSelectors.ts';
import {
  ACTION_STATUS_META,
  CANVAS_PALETTE,
  KIND_META,
  RELATION_META,
  formatCanvasEdgeLabel,
  isInconclusiveConclusionEdge,
  isInconclusiveOutgoingEdge,
  isObsoleteNextActionEdge,
  isRuledOutConclusionEdge,
  minimapColor,
  nodeSource,
} from '../presentation.ts';

const TS = '2026-11-30T09:30:00.000Z';
const nextAction = (id: string): NextActionNode => ({ id, kind: 'next_action', title: id, createdAt: TS, updatedAt: TS });

describe('next actions in the UI', () => {
  it('lists next actions in numeric id order for the overview', () => {
    const graph: HypothesisGraph = {
      ...sampleGraph,
      nodes: { ...sampleGraph.nodes, A10: nextAction('A10'), A2: nextAction('A2') },
    };
    expect(listNextActions(graph).map((n) => n.id)).toEqual(['A1', 'A2', 'A10']);
    expect(listNextActions({ nodes: {}, edges: {}, version: 0 })).toEqual([]);
  });

  it('moves finished and obsolete next actions after the open ones in the overview', () => {
    const graph: HypothesisGraph = {
      ...sampleGraph,
      nodes: {
        ...sampleGraph.nodes,
        A2: { ...nextAction('A2'), status: 'finished' },
        A3: { ...nextAction('A3'), status: 'in_progress' },
        A4: { ...nextAction('A4'), status: 'obsolete' },
        A5: nextAction('A5'),
      },
    };
    expect(listNextActions(graph).map((n) => n.id)).toEqual(['A1', 'A3', 'A5', 'A2', 'A4']);
  });

  it('paints next actions violet on the minimap and the proposes edge as a solid violet arrow', () => {
    const a1 = sampleGraph.nodes.A1!;
    expect(minimapColor(a1, 'dark')).toBe('#a78bfa');
    expect(minimapColor(a1, 'light')).toBe('#7c3aed');
    expect(CANVAS_PALETTE.dark.relation.proposes).toBe('#a78bfa');
    expect(CANVAS_PALETTE.light.relation.proposes).toBe('#7c3aed');
    expect(RELATION_META.proposes).toEqual({ color: '#a78bfa', dashed: false });
    expect(KIND_META.next_action.icon).toBeDefined();
    const otherIcons = (['symptom', 'hypothesis', 'evidence', 'conclusion'] as const).map((k) => KIND_META[k].icon);
    expect(otherIcons).not.toContain(KIND_META.next_action.icon);
    expect(nodeSource(a1)).toBeUndefined();
  });

  it('summarizes a proposes edge in both locales', () => {
    const event: EdgeAddedEvent = {
      id: 'evt-1',
      seq: 1,
      version: 1,
      type: 'edge_added',
      timestamp: TS,
      payload: { edge: { id: 'C1-proposes-A1', source: 'C1', target: 'A1', relation: 'proposes', createdAt: TS } },
    };
    expect(summarizeEvent(event, MESSAGES.ja)).toEqual({ text: 'C1 —提案→ A1', nodeId: 'A1' });
    expect(summarizeEvent(event, MESSAGES.en).text).toBe('C1 —proposes→ A1');
  });

  it('paints proposes from an inconclusive hypothesis dashed violet but keeps its own label', () => {
    const hyp = (status: HypothesisNode['status']): HypothesisNode => ({
      id: 'H3',
      kind: 'hypothesis',
      title: 'Upstream gateway slowdown',
      status,
      createdAt: TS,
      updatedAt: TS,
    });
    const proposes = { relation: 'proposes' as const, source: 'H3' };
    expect(isInconclusiveOutgoingEdge(proposes, hyp('inconclusive'))).toBe(true);
    expect(isInconclusiveOutgoingEdge(proposes, hyp('validated'))).toBe(false);
    expect(isInconclusiveOutgoingEdge(proposes, sampleGraph.nodes.C1)).toBe(false);
    expect(isInconclusiveConclusionEdge(proposes, hyp('inconclusive'))).toBe(false);
    expect(isRuledOutConclusionEdge(proposes, hyp('invalidated'))).toBe(false);
    expect(formatCanvasEdgeLabel(proposes, hyp('inconclusive'), MESSAGES.ja)).toBe('提案');
    expect(formatCanvasEdgeLabel({ ...proposes, label: '再計測' }, hyp('inconclusive'), MESSAGES.en)).toBe('再計測');
  });

  it('tracks execution status: finished in violet, obsolete muted like invalidated', () => {
    const plain = nextAction('A1');
    const finished: NextActionNode = { ...plain, status: 'finished' };
    const obsolete: NextActionNode = { ...plain, status: 'obsolete' };

    expect(nextActionStatus(plain)).toBe('pending');
    expect(isFinishedNextAction(finished)).toBe(true);
    expect(isFinishedNextAction(plain)).toBe(false);
    expect(isObsoleteNextAction(obsolete)).toBe(true);
    expect(isObsoleteNextAction(finished)).toBe(false);

    expect(ACTION_STATUS_META.finished.color).toBe('#a78bfa');
    expect(minimapColor(finished, 'dark')).toBe(CANVAS_PALETTE.dark.minimap.nextAction);
    expect(minimapColor(obsolete, 'dark')).toBe(CANVAS_PALETTE.dark.minimap.invalidated);
    expect(minimapColor(obsolete, 'light')).toBe(CANVAS_PALETTE.light.minimap.invalidated);

    const proposes = { relation: 'proposes' as const, target: 'A1' };
    expect(isObsoleteNextActionEdge(proposes, obsolete)).toBe(true);
    expect(isObsoleteNextActionEdge(proposes, finished)).toBe(false);
    expect(MESSAGES.en.actionStatus).toEqual({
      pending: 'Pending',
      in_progress: 'In progress',
      finished: 'Finished',
      obsolete: 'Obsolete',
    });
    expect(MESSAGES.ja.actionStatus).toEqual({
      pending: '未実施',
      in_progress: '実施中',
      finished: '実施済み',
      obsolete: '不要',
    });
  });
});

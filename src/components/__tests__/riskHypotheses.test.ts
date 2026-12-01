import { describe, expect, it } from 'vitest';
import { Lightbulb, ShieldAlert } from 'lucide-react';
import {
  isRiskHypothesis,
  isValidatedRisk,
  type ConclusionNode,
  type GraphEdge,
  type HypothesisNode,
  type HypothesisStatus,
} from '../../domain/types';
import { MESSAGES } from '../../i18n/messages';
import {
  CANVAS_PALETTE,
  formatCanvasEdgeLabel,
  isRuledOutConclusionEdge,
  isValidatedRiskConclusionEdge,
  minimapColor,
  nodeIcon,
  nodeKindLabel,
} from '../presentation';

const TS = '2026-12-01T09:00:00.000Z';

const hypothesis = (status: HypothesisStatus, risk?: boolean): HypothesisNode => ({
  id: 'H1',
  kind: 'hypothesis',
  title: 'PR leaks the session token into logs',
  status,
  confidence: 50,
  ...(risk !== undefined ? { risk } : {}),
  createdAt: TS,
  updatedAt: TS,
});

const conclusion: ConclusionNode = { id: 'C1', kind: 'conclusion', title: 'Block merge', createdAt: TS, updatedAt: TS };
const concludes: GraphEdge = { id: 'H1-concludes-C1', source: 'H1', target: 'C1', relation: 'concludes', createdAt: TS };

describe('risk hypotheses in the UI', () => {
  it('recognizes risk hypotheses and validated risks', () => {
    expect(isRiskHypothesis(hypothesis('pending', true))).toBe(true);
    expect(isRiskHypothesis(hypothesis('pending', false))).toBe(false);
    expect(isRiskHypothesis(hypothesis('pending'))).toBe(false);
    expect(isRiskHypothesis(conclusion)).toBe(false);
    expect(isValidatedRisk(hypothesis('validated', true))).toBe(true);
    expect(isValidatedRisk(hypothesis('invalidated', true))).toBe(false);
    expect(isValidatedRisk(hypothesis('validated'))).toBe(false);
  });

  it('uses the ShieldAlert icon and the RISK label in both locales', () => {
    expect(nodeIcon(hypothesis('pending', true))).toBe(ShieldAlert);
    expect(nodeIcon(hypothesis('pending'))).toBe(Lightbulb);
    expect(nodeIcon(hypothesis('pending', false))).toBe(Lightbulb);

    expect(MESSAGES.en.riskLabel).toBe('RISK');
    expect(MESSAGES.ja.riskLabel).toBe('RISK');
    for (const t of [MESSAGES.en, MESSAGES.ja]) {
      expect(nodeKindLabel(hypothesis('validated', true), t)).toBe('RISK');
      expect(nodeKindLabel(hypothesis('validated'), t)).toBe(t.kind.hypothesis);
      expect(nodeKindLabel(conclusion, t)).toBe(t.kind.conclusion);
    }
    expect(MESSAGES.ja.kind.symptom).toBe('事象');
  });

  it('paints a validated risk rose on the minimap, unlike a normal validated hypothesis', () => {
    expect(CANVAS_PALETTE.dark.minimap.validatedRisk).toBe('rgba(251, 113, 133, 0.8)');
    expect(CANVAS_PALETTE.light.minimap.validatedRisk).toBe('rgba(225, 29, 72, 0.72)');
    expect(minimapColor(hypothesis('validated', true), 'dark')).toBe('rgba(251, 113, 133, 0.8)');
    expect(minimapColor(hypothesis('validated', true), 'light')).toBe('rgba(225, 29, 72, 0.72)');
    expect(minimapColor(hypothesis('validated'), 'dark')).toBe(CANVAS_PALETTE.dark.minimap.validated);
    expect(minimapColor(hypothesis('validated'), 'light')).toBe(CANVAS_PALETTE.light.minimap.validated);
    // An invalidated risk stays muted like any ruled-out hypothesis.
    expect(minimapColor(hypothesis('invalidated', true), 'dark')).toBe(CANVAS_PALETTE.dark.minimap.invalidated);
  });

  it('marks concludes edges out of a validated risk, while a ruled-out risk stays a ruled-out confirmation', () => {
    expect(isValidatedRiskConclusionEdge(concludes, hypothesis('validated', true))).toBe(true);
    expect(isValidatedRiskConclusionEdge(concludes, hypothesis('validated'))).toBe(false);
    expect(isValidatedRiskConclusionEdge(concludes, hypothesis('invalidated', true))).toBe(false);
    expect(isValidatedRiskConclusionEdge({ ...concludes, relation: 'proposes' }, hypothesis('validated', true))).toBe(false);

    const ruledOut = hypothesis('invalidated', true);
    expect(isRuledOutConclusionEdge(concludes, ruledOut)).toBe(true);
    expect(formatCanvasEdgeLabel(concludes, ruledOut, MESSAGES.ja)).toBe('棄却により結論');
  });
});

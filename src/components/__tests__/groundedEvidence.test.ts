import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../../data/sampleGraph.ts';
import type { StatusChangedEvent } from '../../domain/events.ts';
import { MESSAGES } from '../../i18n/messages.ts';
import { summarizeEvent } from '../eventSummary.ts';
import { rankKeyHypotheses } from '../../graph/inspectorSelectors.ts';

const TS = '2026-01-01T00:00:00Z';

describe('grounded evidence in the UI', () => {
  it('summarizes status changes cleanly', () => {
    const event: StatusChangedEvent = {
      id: 'ev-1',
      seq: 4,
      version: 4,
      type: 'status_changed',
      timestamp: TS,
      payload: { hypothesisId: 'H1', previousStatus: 'investigating', status: 'validated', updatedAt: TS },
    };
    expect(summarizeEvent(event, MESSAGES.ja).text).toBe('H1 · 検証中 → 検証済み');
    expect(summarizeEvent(event, MESSAGES.en).text).toBe('H1 · Investigating → Validated');
  });

  it('ranks key hypotheses by status, then net evidence, then support', () => {
    const visible = new Set(Object.keys(sampleGraph.nodes));
    const ranked = rankKeyHypotheses(sampleGraph, visible, 10);
    expect(ranked.every((r) => r.node.status !== 'invalidated')).toBe(true);
    const priority = { validated: 0, investigating: 1, inconclusive: 2, pending: 3, invalidated: 4 } as const;
    for (let i = 1; i < ranked.length; i++) {
      const a = ranked[i - 1]!;
      const b = ranked[i]!;
      const byStatus = priority[a.node.status] - priority[b.node.status];
      expect(byStatus).toBeLessThanOrEqual(0);
      if (byStatus === 0) {
        const netA = a.evidence.supports - a.evidence.refutes;
        const netB = b.evidence.supports - b.evidence.refutes;
        expect(netA).toBeGreaterThanOrEqual(netB);
        if (netA === netB) expect(a.evidence.supports).toBeGreaterThanOrEqual(b.evidence.supports);
      }
    }
    expect(ranked.find((r) => r.node.id === 'H1')?.evidence).toEqual({ supports: 2, refutes: 0 });
  });
});

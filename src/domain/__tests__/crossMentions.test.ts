import { describe, expect, it } from 'vitest';
import { collectCrossMentions } from '../crossMentions.ts';
import type { HypothesisGraph } from '../types.ts';

const graph = (nodes: Record<string, { title: string; summary?: string; detail?: string }>): HypothesisGraph =>
  ({
    nodes: Object.fromEntries(Object.entries(nodes).map(([id, n]) => [id, { id, kind: 'evidence', ...n }])),
    edges: {},
    version: 1,
  }) as unknown as HypothesisGraph;

describe('collectCrossMentions', () => {
  it('finds node and investigation mentions in title, summary and detail, once per target', () => {
    const mentions = collectCrossMentions(
      [
        {
          projectId: 'demo',
          investigationId: 'inc-1',
          graph: graph({
            E1: { title: 'see demo/pool-sizing/H1', summary: 'and demo/pool-sizing の H1 again', detail: 'also demo/other' },
            E2: { title: 'own demo/inc-1/E1 is skipped' },
          }),
        },
      ],
      ['demo'],
    );
    expect(mentions).toEqual([
      { from: 'demo/inc-1/E1', to: 'demo/pool-sizing', toNodeId: 'H1' },
      { from: 'demo/inc-1/E1', to: 'demo/other' },
    ]);
  });

  it('finds nothing without projects', () => {
    expect(collectCrossMentions([{ projectId: 'demo', investigationId: 'a', graph: graph({ E1: { title: 'demo/b' } }) }], [])).toEqual([]);
  });
});

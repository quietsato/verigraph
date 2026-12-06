import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HypothesisGraph } from '../../domain/types.ts';
import { clearForeignGraphs, loadForeignGraph } from '../foreignGraph.ts';

const EMPTY: HypothesisGraph = { nodes: {}, edges: {}, version: 1 };

describe('loadForeignGraph', () => {
  beforeEach(() => clearForeignGraphs());

  it('fetches each investigation once per version, however many mentions ask', async () => {
    const fetcher = vi.fn(async () => EMPTY);
    await Promise.all([
      loadForeignGraph('demo', 'inc-4127', 3, fetcher),
      loadForeignGraph('demo', 'inc-4127', 3, fetcher),
      loadForeignGraph('demo', 'pool-sizing', 1, fetcher),
    ]);
    await loadForeignGraph('demo', 'inc-4127', 2, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);

    await loadForeignGraph('demo', 'inc-4127', 4, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('retries after a failed fetch', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(EMPTY);
    await expect(loadForeignGraph('demo', 'inc-4127', 1, fetcher)).rejects.toThrow('offline');
    await expect(loadForeignGraph('demo', 'inc-4127', 1, fetcher)).resolves.toEqual(EMPTY);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

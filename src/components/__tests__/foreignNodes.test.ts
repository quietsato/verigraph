import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearForeignNodes, loadForeignNodes } from '../foreignNodes.ts';

describe('loadForeignNodes', () => {
  beforeEach(() => clearForeignNodes());

  it('fetches each investigation once per version, however many mentions ask', async () => {
    const fetcher = vi.fn(async () => ({}));
    await Promise.all([
      loadForeignNodes('demo', 'inc-4127', 3, fetcher),
      loadForeignNodes('demo', 'inc-4127', 3, fetcher),
      loadForeignNodes('demo', 'pool-sizing', 1, fetcher),
    ]);
    await loadForeignNodes('demo', 'inc-4127', 2, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);

    await loadForeignNodes('demo', 'inc-4127', 4, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('retries after a failed fetch', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({});
    await expect(loadForeignNodes('demo', 'inc-4127', 1, fetcher)).rejects.toThrow('offline');
    await expect(loadForeignNodes('demo', 'inc-4127', 1, fetcher)).resolves.toEqual({});
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

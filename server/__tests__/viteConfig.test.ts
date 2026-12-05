import { describe, expect, it } from 'vitest';
import config from '../../vite.config.ts';

describe('vite.config', () => {
  it('does not mount the Verigraph runtime under Vitest, so tests never touch ~/.verigraph', () => {
    const names = (config.plugins ?? []).flat().map((p) => (p && typeof p === 'object' && 'name' in p ? p.name : undefined));
    expect(names).not.toContain('verigraph-sse');
  });
});
